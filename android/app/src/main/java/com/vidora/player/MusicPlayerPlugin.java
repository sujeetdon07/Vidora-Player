package com.vidora.player;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.util.Size;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Music Scanner + Media3 MediaController Bridge for Chaupal Player.
 * Scans MediaStore.Audio.Media, caches album artwork lazily, and binds to
 * MusicPlaybackService via Media3 MediaSession/MediaController so playback
 * continues seamlessly in the background and on the lock screen.
 */
@CapacitorPlugin(
    name = "MusicPlayer",
    permissions = {
        @Permission(
            alias = "audio",
            strings = { Manifest.permission.READ_MEDIA_AUDIO }
        ),
        @Permission(
            alias = "legacyAudio",
            strings = { Manifest.permission.READ_EXTERNAL_STORAGE }
        ),
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class MusicPlayerPlugin extends Plugin {

    private static final String TAG = "MusicPlayerPlugin";
    private static volatile MusicPlayerPlugin instance = null;

    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(2);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ConcurrentHashMap<String, JSObject> lazyMetadataCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, JSObject> lazyLyricsCache = new ConcurrentHashMap<>();

    private MediaController mediaController = null;
    private ListenableFuture<MediaController> controllerFuture = null;
    private final List<ControllerCallback> pendingCallbacks = new ArrayList<>();

    private Runnable stateTickRunnable = null;
    private String pendingDeepLinkRoute = null;
    private volatile boolean uiInForeground = true;

    // Activity launchers for Scoped Storage write/delete, Write Settings (Ringtone), and Lyrics Picker
    private ActivityResultLauncher<IntentSenderRequest> intentSenderLauncher;
    private PluginCall pendingIntentCall;
    private Runnable pendingOnSuccess;
    private Runnable pendingOnFailure;

    private ActivityResultLauncher<Intent> writeSettingsLauncher;
    private PluginCall pendingRingtoneCall;
    private Runnable pendingRingtoneAction;

    private ActivityResultLauncher<String[]> lyricsPickerLauncher;
    private PluginCall pendingLyricsPickerCall;
    private String pendingLyricsTrackId;

    private ActivityResultLauncher<String[]> m3uPickerLauncher;
    private PluginCall pendingM3uPickerCall;

    private ActivityResultLauncher<String> m3uCreateLauncher;
    private PluginCall pendingM3uCreateCall;
    private String pendingM3uExportContent;

    private ActivityResultLauncher<String[]> backupPickerLauncher;
    private PluginCall pendingBackupPickerCall;

    private ActivityResultLauncher<String> backupCreateLauncher;
    private PluginCall pendingBackupCreateCall;
    private String pendingBackupExportContent;

    private interface ControllerCallback {
        void onReady(MediaController controller);
    }

    @Nullable
    public static MusicPlayerPlugin getInstance() {
        return instance;
    }

    public void emitOpenRoute(@Nullable String route) {
        if (route == null || route.trim().isEmpty()) return;
        String cleanRoute = route.trim();
        mainHandler.post(() -> {
            pendingDeepLinkRoute = cleanRoute;
            JSObject payload = new JSObject();
            payload.put("route", cleanRoute);
            payload.put("nowPlaying", cleanRoute.startsWith("/music"));
            notifyListeners("musicOpenRoute", payload);
        });
    }

    @Override
    public void load() {
        super.load();
        instance = this;
        MusicPlaybackService.setEventListener(new MusicPlaybackService.ServiceEventListener() {
            @Override
            public void onServiceStateChanged() {
                emitPlaybackState();
            }

            @Override
            public void onVisualizerData(int[] spectrumBars, int[] waveformBars) {
                emitVisualizerData(spectrumBars, waveformBars);
            }
        });
        String activityRoute = MainActivity.consumePendingOpenRoute();
        if (activityRoute != null && !activityRoute.trim().isEmpty()) {
            pendingDeepLinkRoute = activityRoute.trim();
        }
        mainHandler.post(this::ensureController);
        try {
            intentSenderLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(),
                result -> {
                    PluginCall call = pendingIntentCall;
                    Runnable success = pendingOnSuccess;
                    Runnable failure = pendingOnFailure;
                    pendingIntentCall = null;
                    pendingOnSuccess = null;
                    pendingOnFailure = null;
                    if (result.getResultCode() == Activity.RESULT_OK) {
                        if (success != null) {
                            ioExecutor.execute(success);
                        } else if (call != null) {
                            call.resolve();
                        }
                    } else {
                        if (failure != null) {
                            ioExecutor.execute(failure);
                        } else if (call != null) {
                            call.reject("User cancelled permission request");
                        }
                    }
                }
            );
            writeSettingsLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    PluginCall call = pendingRingtoneCall;
                    Runnable action = pendingRingtoneAction;
                    pendingRingtoneCall = null;
                    pendingRingtoneAction = null;
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.System.canWrite(getContext())) {
                        if (action != null) {
                            ioExecutor.execute(action);
                        } else if (call != null) {
                            JSObject res = new JSObject();
                            res.put("success", true);
                            call.resolve(res);
                        }
                    } else if (call != null) {
                        JSObject res = new JSObject();
                        res.put("success", false);
                        res.put("needsPermission", true);
                        res.put("error", "Modify system settings permission is required to set ringtone.");
                        call.resolve(res);
                    }
                }
            );
            lyricsPickerLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.OpenDocument(),
                uri -> {
                    PluginCall call = pendingLyricsPickerCall;
                    String targetTrackId = pendingLyricsTrackId;
                    pendingLyricsPickerCall = null;
                    pendingLyricsTrackId = null;
                    if (call == null) return;
                    if (uri == null) {
                        JSObject cancelled = new JSObject();
                        cancelled.put("success", false);
                        cancelled.put("cancelled", true);
                        call.resolve(cancelled);
                        return;
                    }
                    ioExecutor.execute(() -> {
                        String text = MusicLyricsHelper.readTextFromUri(getContext(), uri);
                        if (text == null || text.trim().isEmpty()) {
                            JSObject err = new JSObject();
                            err.put("success", false);
                            err.put("error", "Selected file is empty, too large, or not readable UTF/text lyrics.");
                            call.resolve(err);
                            return;
                        }
                        boolean saved = MusicLyricsHelper.saveImportedLyrics(getContext(), targetTrackId, text);
                        if (saved && targetTrackId != null) {
                            lazyLyricsCache.remove(targetTrackId);
                        }
                        JSObject ok = new JSObject();
                        ok.put("success", saved);
                        ok.put("cancelled", false);
                        ok.put("trackId", targetTrackId != null ? targetTrackId : "");
                        ok.put("source", "imported");
                        ok.put("rawText", text);
                        call.resolve(ok);
                    });
                }
            );
            m3uPickerLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.OpenDocument(),
                uri -> {
                    PluginCall call = pendingM3uPickerCall;
                    pendingM3uPickerCall = null;
                    if (call == null) return;
                    if (uri == null) {
                        JSObject cancelled = new JSObject();
                        cancelled.put("success", false);
                        cancelled.put("cancelled", true);
                        call.resolve(cancelled);
                        return;
                    }
                    ioExecutor.execute(() -> {
                        String text = readDocumentText(getContext(), uri, 4 * 1024 * 1024);
                        if (text == null || text.trim().isEmpty()) {
                            JSObject err = new JSObject();
                            err.put("success", false);
                            err.put("error", "Selected M3U playlist file is empty or unreadable.");
                            call.resolve(err);
                            return;
                        }
                        JSObject ok = new JSObject();
                        ok.put("success", true);
                        ok.put("cancelled", false);
                        ok.put("fileName", resolveDocumentDisplayName(getContext(), uri, "playlist.m3u8"));
                        ok.put("content", text);
                        call.resolve(ok);
                    });
                }
            );
            m3uCreateLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.CreateDocument("audio/x-mpegurl"),
                uri -> {
                    PluginCall call = pendingM3uCreateCall;
                    String content = pendingM3uExportContent;
                    pendingM3uCreateCall = null;
                    pendingM3uExportContent = null;
                    if (call == null) return;
                    if (uri == null) {
                        JSObject cancelled = new JSObject();
                        cancelled.put("success", false);
                        cancelled.put("cancelled", true);
                        call.resolve(cancelled);
                        return;
                    }
                    ioExecutor.execute(() -> {
                        boolean wrote = writeDocumentText(getContext(), uri, content != null ? content : "");
                        JSObject res = new JSObject();
                        res.put("success", wrote);
                        res.put("cancelled", false);
                        res.put("fileName", resolveDocumentDisplayName(getContext(), uri, "playlist.m3u8"));
                        if (!wrote) {
                            res.put("error", "Failed to save M3U playlist to selected destination.");
                        }
                        call.resolve(res);
                    });
                }
            );
            backupPickerLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.OpenDocument(),
                uri -> {
                    PluginCall call = pendingBackupPickerCall;
                    pendingBackupPickerCall = null;
                    if (call == null) return;
                    if (uri == null) {
                        JSObject cancelled = new JSObject();
                        cancelled.put("success", false);
                        cancelled.put("cancelled", true);
                        call.resolve(cancelled);
                        return;
                    }
                    ioExecutor.execute(() -> {
                        String text = readDocumentText(getContext(), uri, 16 * 1024 * 1024);
                        if (text == null || text.trim().isEmpty()) {
                            JSObject err = new JSObject();
                            err.put("success", false);
                            err.put("error", "Selected backup file is empty, too large, or unreadable.");
                            call.resolve(err);
                            return;
                        }
                        JSObject ok = new JSObject();
                        ok.put("success", true);
                        ok.put("cancelled", false);
                        ok.put("fileName", resolveDocumentDisplayName(getContext(), uri, "backup.json"));
                        ok.put("content", text);
                        call.resolve(ok);
                    });
                }
            );
            backupCreateLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.CreateDocument("application/json"),
                uri -> {
                    PluginCall call = pendingBackupCreateCall;
                    String content = pendingBackupExportContent;
                    pendingBackupCreateCall = null;
                    pendingBackupExportContent = null;
                    if (call == null) return;
                    if (uri == null) {
                        JSObject cancelled = new JSObject();
                        cancelled.put("success", false);
                        cancelled.put("cancelled", true);
                        call.resolve(cancelled);
                        return;
                    }
                    ioExecutor.execute(() -> {
                        boolean wrote = writeDocumentText(getContext(), uri, content != null ? content : "");
                        JSObject res = new JSObject();
                        res.put("success", wrote);
                        res.put("cancelled", false);
                        res.put("fileName", resolveDocumentDisplayName(getContext(), uri, "vidovista_music_backup.json"));
                        if (!wrote) {
                            res.put("error", "Failed to save backup file to selected destination.");
                        }
                        call.resolve(res);
                    });
                }
            );
        } catch (Exception e) {
            Log.e(TAG, "Failed to register ActivityResultLaunchers: " + e.getMessage());
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        uiInForeground = false;
        stopTicker();
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setVisualizerUiVisible(false);
            service.persistPlaybackSnapshot(true);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        uiInForeground = true;
        if (mediaController != null) {
            emitPlaybackState();
            if (mediaController.isPlaying()) {
                startTicker();
            }
        }
    }

    private void emitVisualizerData(int[] spectrumBars, int[] waveformBars) {
        if (!hasListeners("visualizerData")) return;
        mainHandler.post(() -> {
            JSArray specArr = new JSArray();
            for (int v : spectrumBars) specArr.put(v);
            JSArray waveArr = new JSArray();
            for (int v : waveformBars) waveArr.put(v);
            JSObject payload = new JSObject();
            payload.put("spectrum", specArr);
            payload.put("waveform", waveArr);
            notifyListeners("visualizerData", payload);
        });
    }

    @Override
    protected void handleOnDestroy() {
        stopTicker();
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.persistPlaybackSnapshot(true);
        }
        MusicPlaybackService.setEventListener(null);
        if (instance == this) {
            instance = null;
        }
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
        mediaController = null;
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    // =========================================================
    // PERMISSIONS & AUDIO SCANNING
    // =========================================================

    private JSObject buildAudioPermissionResult() {
        boolean granted = hasAudioPermission();
        boolean wasAsked = getContext().getSharedPreferences("vidora_perm_prefs", Context.MODE_PRIVATE)
            .getBoolean("asked_audio_perm", false);
        String perm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? Manifest.permission.READ_MEDIA_AUDIO
            : Manifest.permission.READ_EXTERNAL_STORAGE;
        boolean permanentlyDenied = !granted
            && AndroidCompatibility.isPermissionPermanentlyDenied(getActivity(), perm, wasAsked);

        JSObject res = new JSObject();
        res.put("granted", granted);
        res.put("permanentlyDenied", permanentlyDenied);
        res.put("apiLevel", Build.VERSION.SDK_INT);
        return res;
    }

    @PluginMethod
    public void checkPermission(PluginCall call) {
        call.resolve(buildAudioPermissionResult());
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (hasAudioPermission()) {
            call.resolve(buildAudioPermissionResult());
            return;
        }
        getContext().getSharedPreferences("vidora_perm_prefs", Context.MODE_PRIVATE)
            .edit().putBoolean("asked_audio_perm", true).apply();
        String alias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "audio" : "legacyAudio";
        requestPermissionForAlias(alias, call, "audioPermissionCallback");
    }

    @PermissionCallback
    private void audioPermissionCallback(PluginCall call) {
        call.resolve(buildAudioPermissionResult());
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        boolean opened = AndroidCompatibility.openAppSettings(getActivity());
        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }

    private boolean hasAudioPermission() {
        String perm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? Manifest.permission.READ_MEDIA_AUDIO
            : Manifest.permission.READ_EXTERNAL_STORAGE;
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    private void ensureNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                try {
                    // Best-effort non-blocking request so playback notification shows on Android 13+
                    requestPermissionForAlias("notifications", new PluginCall(null, "MusicPlayer", "noop", "noop", new JSObject()), "noopPermCallback");
                } catch (Exception ignored) {
                }
            }
        }
    }

    @PermissionCallback
    private void noopPermCallback(PluginCall call) {
        // Intentional no-op
    }

    @PluginMethod
    public void scanMusic(PluginCall call) {
        if (!hasAudioPermission()) {
            JSObject res = new JSObject();
            res.put("granted", false);
            res.put("tracks", new JSArray());
            call.resolve(res);
            return;
        }

        ioExecutor.execute(() -> {
            try {
                JSArray tracks = queryAudioTracks();
                JSObject res = new JSObject();
                res.put("granted", true);
                res.put("tracks", tracks);
                res.put("count", tracks.length());
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "scanMusic failed: " + e.getMessage(), e);
                call.reject("Failed to scan audio library: " + e.getMessage());
            }
        });
    }

    // =========================================================
    // DSP ENGINE PRO: 10-BAND EQ, BASS, VIRTUALIZER, REPLAYGAIN, VISUALIZER
    // =========================================================

    @PluginMethod
    public void getDspState(PluginCall call) {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            call.resolve(service.getDspState());
            return;
        }
        withController(controller -> {
            MusicPlaybackService active = MusicPlaybackService.getActiveInstance();
            call.resolve(active != null ? active.getDspState() : buildFallbackDspState());
        }, err -> call.resolve(buildFallbackDspState()));
    }

    @PluginMethod
    public void setDspConfig(PluginCall call) {
        JSObject data = call.getData();
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            call.resolve(service.applyDspConfig(data));
            return;
        }
        withController(controller -> {
            MusicPlaybackService active = MusicPlaybackService.getActiveInstance();
            call.resolve(active != null ? active.applyDspConfig(data) : buildFallbackDspState());
        }, err -> call.resolve(buildFallbackDspState()));
    }

    @PluginMethod
    public void setVisualizerEnabled(PluginCall call) {
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", false));
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setVisualizerUiVisible(visible);
        }
        call.resolve();
    }

    private JSObject buildFallbackDspState() {
        JSObject obj = new JSObject();
        obj.put("engineType", "dsp-10band");
        obj.put("supported", false);
        obj.put("eqEnabled", false);
        obj.put("presetName", "Flat");
        obj.put("preampDb", 0);
        obj.put("bands", new JSArray());
        obj.put("bassBoost", 0);
        obj.put("virtualizerSupported", false);
        obj.put("virtualizerEnabled", false);
        obj.put("virtualizerStrength", 0);
        return obj;
    }

    @PluginMethod
    public void getEqualizer(PluginCall call) {
        getDspState(call);
    }

    @PluginMethod
    public void setEqualizerEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setEqualizerEnabledState(enabled);
        }
        call.resolve();
    }

    @PluginMethod
    public void setEqualizerPreset(PluginCall call) {
        Integer preset = call.getInt("preset");
        if (preset == null) {
            call.reject("Preset index is required.");
            return;
        }
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setEqualizerPresetState(preset);
        }
        call.resolve();
    }

    @PluginMethod
    public void setEqualizerBand(PluginCall call) {
        Integer band = call.getInt("band");
        Integer level = call.getInt("level");
        if (band == null || level == null) {
            call.reject("Band and level are required.");
            return;
        }
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setEqualizerBandState(band, level);
        }
        call.resolve();
    }

    @PluginMethod
    public void setBassBoost(PluginCall call) {
        int strength = call.getInt("strength", 0);
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            service.setBassBoostState(strength);
        }
        call.resolve();
    }

    @PluginMethod
    public void getAlbumArt(PluginCall call) {
        String trackId = call.getString("id");
        String uriStr = call.getString("uri");
        long albumId = call.getLong("albumId", 0L);

        if (trackId == null || uriStr == null) {
            JSObject res = new JSObject();
            res.put("artworkPath", "");
            call.resolve(res);
            return;
        }

        ioExecutor.execute(() -> {
            String path = extractAndCacheAlbumArtStatic(getContext(), trackId, Uri.parse(uriStr), albumId);
            JSObject res = new JSObject();
            res.put("artworkPath", path != null ? path : "");
            call.resolve(res);
        });
    }

    @PluginMethod
    public void consumePendingRoute(PluginCall call) {
        String route = pendingDeepLinkRoute;
        if (route == null || route.isEmpty()) {
            route = MainActivity.consumePendingOpenRoute();
        }
        pendingDeepLinkRoute = null;
        JSObject res = new JSObject();
        res.put("route", route != null ? route : "");
        call.resolve(res);
    }

    @PluginMethod
    public void getTrackMetadata(PluginCall call) {
        String trackId = call.getString("id", "");
        String uriStr = call.getString("uri", "");
        String pathStr = call.getString("path", "");

        if (trackId != null && !trackId.isEmpty() && lazyMetadataCache.containsKey(trackId)) {
            call.resolve(lazyMetadataCache.get(trackId));
            return;
        }

        ioExecutor.execute(() -> {
            JSObject meta = extractTechnicalMetadata(trackId, uriStr, pathStr);
            if (trackId != null && !trackId.isEmpty()) {
                lazyMetadataCache.put(trackId, meta);
            }
            call.resolve(meta);
        });
    }

    // =========================================================
    // PHASE 4: LYRICS RESOLUTION & PRIVATE IMPORT STORAGE
    // =========================================================

    @PluginMethod
    public void getTrackLyrics(PluginCall call) {
        String trackId = call.getString("id", "");
        String uriStr = call.getString("uri", "");
        String pathStr = call.getString("path", "");
        String fileNameStr = call.getString("fileName", "");

        if (trackId != null && !trackId.isEmpty() && lazyLyricsCache.containsKey(trackId)) {
            call.resolve(lazyLyricsCache.get(trackId));
            return;
        }

        ioExecutor.execute(() -> {
            JSObject resolved = MusicLyricsHelper.resolveTrackLyrics(
                getContext(),
                trackId,
                uriStr,
                pathStr,
                fileNameStr
            );
            if (trackId != null && !trackId.isEmpty()) {
                lazyLyricsCache.put(trackId, resolved);
            }
            call.resolve(resolved);
        });
    }

    @PluginMethod
    public void pickAndImportLyrics(PluginCall call) {
        String trackId = call.getString("trackId", "");
        if (trackId == null || trackId.trim().isEmpty()) {
            call.reject("trackId is required to import lyrics.");
            return;
        }
        if (lyricsPickerLauncher == null || getActivity() == null) {
            call.reject("Document picker unavailable.");
            return;
        }
        pendingLyricsPickerCall = call;
        pendingLyricsTrackId = trackId.trim();
        mainHandler.post(() -> {
            try {
                // Allow */* because many Android file providers tag .lrc as application/octet-stream
                lyricsPickerLauncher.launch(new String[]{ "*/*" });
            } catch (Exception e) {
                pendingLyricsPickerCall = null;
                pendingLyricsTrackId = null;
                call.reject("Failed to open lyrics picker: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveImportedLyrics(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String rawText = call.getString("rawText", "");
        if (trackId == null || trackId.trim().isEmpty() || rawText == null || rawText.trim().isEmpty()) {
            JSObject res = new JSObject();
            res.put("success", false);
            res.put("error", "Valid trackId and non-empty lyrics text are required.");
            call.resolve(res);
            return;
        }
        ioExecutor.execute(() -> {
            boolean saved = MusicLyricsHelper.saveImportedLyrics(getContext(), trackId.trim(), rawText);
            if (saved) {
                lazyLyricsCache.remove(trackId.trim());
            }
            JSObject res = new JSObject();
            res.put("success", saved);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void removeImportedLyrics(PluginCall call) {
        String trackId = call.getString("trackId", "");
        if (trackId == null || trackId.trim().isEmpty()) {
            JSObject res = new JSObject();
            res.put("success", false);
            call.resolve(res);
            return;
        }
        ioExecutor.execute(() -> {
            boolean removed = MusicLyricsHelper.removeImportedLyrics(getContext(), trackId.trim());
            lazyLyricsCache.remove(trackId.trim());
            JSObject res = new JSObject();
            res.put("success", removed);
            call.resolve(res);
        });
    }

    // =========================================================
    // MEDIA3 PLAYBACK CONTROLS & STATE RECOVERY
    // =========================================================

    @PluginMethod
    public void playQueue(PluginCall call) {
        JSArray tracksArray = call.getArray("tracks");
        int startIndex = Math.max(0, call.getInt("startIndex", 0));
        boolean autoPlay = call.getBoolean("autoPlay", true);

        if (tracksArray == null || tracksArray.length() == 0) {
            call.reject("Empty audio queue");
            return;
        }

        List<JSONObject> descriptors = new ArrayList<>();
        try {
            for (int i = 0; i < tracksArray.length(); i++) {
                JSONObject obj = tracksArray.getJSONObject(i);
                if (!obj.optString("uri", "").isEmpty()) {
                    descriptors.add(obj);
                }
            }
        } catch (Exception e) {
            call.reject("Failed to build audio queue: " + e.getMessage());
            return;
        }

        if (descriptors.isEmpty()) {
            call.reject("No playable tracks in queue");
            return;
        }

        int safeIndex = Math.min(startIndex, descriptors.size() - 1);
        ensureNotificationPermissionIfNeeded();

        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            List<MediaItem> mediaItems = new ArrayList<>();
            for (JSONObject obj : descriptors) {
                if (service != null) {
                    mediaItems.add(service.buildMediaItemFromJson(obj));
                } else {
                    String id = obj.optString("id", "0");
                    String uriStr = obj.optString("uri", "");
                    MediaMetadata meta = new MediaMetadata.Builder()
                        .setTitle(obj.optString("title", "Unknown Track"))
                        .setArtist(obj.optString("artist", "Unknown Artist"))
                        .setAlbumTitle(obj.optString("album", "Unknown Album"))
                        .build();
                    mediaItems.add(new MediaItem.Builder()
                        .setMediaId(id)
                        .setUri(Uri.parse(uriStr))
                        .setMediaMetadata(meta)
                        .build());
                }
            }
            if (service != null) {
                service.cancelCrossfadeInternal();
                service.setActiveQueueDescriptors(descriptors);
            }
            controller.setMediaItems(mediaItems, safeIndex, 0L);
            controller.prepare();
            if (autoPlay) {
                if (service != null) {
                    service.playWithFade();
                } else {
                    controller.play();
                }
            }
            if (service != null) {
                if (safeIndex < mediaItems.size()) {
                    MediaItem curItem = mediaItems.get(safeIndex);
                    service.ensureNotificationArtworkForItem(curItem);
                    service.applyReplayGainForMediaId(curItem.mediaId);
                }
                if (safeIndex + 1 < mediaItems.size()) {
                    service.ensureNotificationArtworkForItem(mediaItems.get(safeIndex + 1));
                }
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    @PluginMethod
    public void addToQueue(PluginCall call) {
        JSArray tracksArray = call.getArray("tracks");
        if (tracksArray == null || tracksArray.length() == 0) {
            call.reject("No tracks to add to queue");
            return;
        }

        List<JSONObject> descriptors = new ArrayList<>();
        try {
            for (int i = 0; i < tracksArray.length(); i++) {
                JSONObject obj = tracksArray.getJSONObject(i);
                if (!obj.optString("uri", "").isEmpty()) {
                    descriptors.add(obj);
                }
            }
        } catch (Exception e) {
            call.reject("Failed to parse tracks for queue: " + e.getMessage());
            return;
        }

        if (descriptors.isEmpty()) {
            call.reject("No playable tracks to add");
            return;
        }

        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            List<MediaItem> mediaItems = new ArrayList<>();
            for (JSONObject obj : descriptors) {
                if (service != null) {
                    mediaItems.add(service.buildMediaItemFromJson(obj));
                } else {
                    String id = obj.optString("id", "0");
                    String uriStr = obj.optString("uri", "");
                    MediaMetadata meta = new MediaMetadata.Builder()
                        .setTitle(obj.optString("title", "Unknown Track"))
                        .setArtist(obj.optString("artist", "Unknown Artist"))
                        .setAlbumTitle(obj.optString("album", "Unknown Album"))
                        .build();
                    mediaItems.add(new MediaItem.Builder()
                        .setMediaId(id)
                        .setUri(Uri.parse(uriStr))
                        .setMediaMetadata(meta)
                        .build());
                }
            }
            if (controller.getMediaItemCount() == 0) {
                if (service != null) {
                    service.setActiveQueueDescriptors(descriptors);
                }
                controller.setMediaItems(mediaItems, 0, 0L);
                controller.prepare();
            } else {
                if (service != null) {
                    service.appendQueueDescriptors(descriptors);
                }
                controller.addMediaItems(mediaItems);
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    private List<JSONObject> parseTrackDescriptors(@Nullable JSArray tracksArray) {
        List<JSONObject> descriptors = new ArrayList<>();
        if (tracksArray == null) return descriptors;
        try {
            for (int i = 0; i < tracksArray.length(); i++) {
                JSONObject obj = tracksArray.getJSONObject(i);
                if (!obj.optString("uri", "").isEmpty()) {
                    descriptors.add(obj);
                }
            }
        } catch (Exception ignored) {}
        return descriptors;
    }

    private List<MediaItem> buildMediaItemsFromDescriptors(
        @Nullable MusicPlaybackService service,
        List<JSONObject> descriptors
    ) {
        List<MediaItem> mediaItems = new ArrayList<>();
        for (JSONObject obj : descriptors) {
            if (service != null) {
                mediaItems.add(service.buildMediaItemFromJson(obj));
            } else {
                String id = obj.optString("id", "0");
                String uriStr = obj.optString("uri", "");
                MediaMetadata meta = new MediaMetadata.Builder()
                    .setTitle(obj.optString("title", "Unknown Track"))
                    .setArtist(obj.optString("artist", "Unknown Artist"))
                    .setAlbumTitle(obj.optString("album", "Unknown Album"))
                    .build();
                mediaItems.add(new MediaItem.Builder()
                    .setMediaId(id)
                    .setUri(Uri.parse(uriStr))
                    .setMediaMetadata(meta)
                    .build());
            }
        }
        return mediaItems;
    }

    @PluginMethod
    public void playNext(PluginCall call) {
        List<JSONObject> descriptors = parseTrackDescriptors(call.getArray("tracks"));
        if (descriptors.isEmpty()) {
            call.reject("No playable tracks to play next");
            return;
        }
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            List<MediaItem> mediaItems = buildMediaItemsFromDescriptors(service, descriptors);
            int count = controller.getMediaItemCount();
            if (count == 0) {
                if (service != null) {
                    service.cancelCrossfadeInternal();
                    service.setActiveQueueDescriptors(descriptors);
                }
                controller.setMediaItems(mediaItems, 0, 0L);
                controller.prepare();
                if (service != null) {
                    service.playWithFade();
                } else {
                    controller.play();
                }
            } else {
                int curIdx = Math.max(0, controller.getCurrentMediaItemIndex());
                int insertIdx = Math.min(count, curIdx + 1);
                if (service != null) {
                    service.insertQueueDescriptors(insertIdx, descriptors);
                }
                controller.addMediaItems(insertIdx, mediaItems);
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    @PluginMethod
    public void removeFromQueue(PluginCall call) {
        int index = call.getInt("index", -1);
        withController(controller -> {
            int count = controller.getMediaItemCount();
            if (index < 0 || index >= count) {
                call.resolve(buildStateObject(controller));
                return;
            }
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            int curIdx = controller.getCurrentMediaItemIndex();

            if (count == 1) {
                if (service != null) {
                    service.cancelCrossfadeInternal();
                    service.cancelSleepTimerInternal();
                    service.clearQueueDescriptors();
                }
                controller.stop();
                controller.clearMediaItems();
                stopTicker();
                emitPlaybackState();
                call.resolve(buildStateObject(controller));
                return;
            }

            if (index != curIdx) {
                if (service != null) {
                    service.cancelCrossfadeInternal();
                    service.removeQueueDescriptorAt(index);
                }
                controller.removeMediaItem(index);
                emitPlaybackState();
                call.resolve(buildStateObject(controller));
                return;
            }

            // Removing the currently playing item: move predictably to next track (or previous if removing tail)
            boolean wasPlaying = controller.isPlaying() || controller.getPlayWhenReady();
            int oldNext = C.INDEX_UNSET;
            Timeline tl = controller.getCurrentTimeline();
            if (!tl.isEmpty()) {
                oldNext = tl.getNextWindowIndex(curIdx, controller.getRepeatMode(), controller.getShuffleModeEnabled());
            }
            int targetNewIdx;
            if (oldNext != C.INDEX_UNSET && oldNext >= 0 && oldNext < count && oldNext != curIdx) {
                targetNewIdx = oldNext > index ? oldNext - 1 : oldNext;
            } else {
                targetNewIdx = index < count - 1 ? index : index - 1;
            }
            targetNewIdx = Math.max(0, Math.min(targetNewIdx, count - 2));

            if (service != null) {
                service.cancelCrossfadeInternal();
                service.removeQueueDescriptorAt(index);
            }
            controller.removeMediaItem(index);
            controller.seekTo(targetNewIdx, 0L);
            controller.prepare();
            if (wasPlaying) {
                controller.play();
            } else {
                controller.pause();
            }
            if (service != null) {
                MediaItem nextItem = controller.getCurrentMediaItem();
                if (nextItem != null) {
                    service.ensureNotificationArtworkForItem(nextItem);
                    service.applyReplayGainForMediaId(nextItem.mediaId);
                }
                service.persistPlaybackSnapshot(true);
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    @PluginMethod
    public void moveQueueItem(PluginCall call) {
        int fromIndex = call.getInt("fromIndex", -1);
        int toIndex = call.getInt("toIndex", -1);
        withController(controller -> {
            int count = controller.getMediaItemCount();
            if (fromIndex < 0 || fromIndex >= count || toIndex < 0 || toIndex >= count || fromIndex == toIndex) {
                call.resolve(buildStateObject(controller));
                return;
            }
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.cancelCrossfadeInternal();
                service.moveQueueDescriptor(fromIndex, toIndex);
            }
            controller.moveMediaItem(fromIndex, toIndex);
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    @PluginMethod
    public void clearQueue(PluginCall call) {
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.cancelCrossfadeInternal();
                service.cancelSleepTimerInternal();
                service.clearQueueDescriptors();
            }
            controller.stop();
            controller.clearMediaItems();
            stopTicker();
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, error -> call.reject("Playback controller error: " + error));
    }

    @PluginMethod
    public void restoreSavedSession(PluginCall call) {
        Boolean autoResume = call.getData().has("autoResumeOnLaunch")
            ? call.getBoolean("autoResumeOnLaunch")
            : null;
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service == null) {
                JSObject empty = new JSObject();
                empty.put("restored", false);
                empty.put("queue", new JSArray());
                empty.put("state", buildStateObject(controller));
                call.resolve(empty);
                return;
            }
            ioExecutor.execute(() -> {
                JSObject restored = service.restoreSavedSession(getContext(), autoResume);
                mainHandler.post(() -> {
                    restored.put("state", buildStateObject(controller));
                    call.resolve(restored);
                });
            });
        }, err -> {
            JSObject empty = new JSObject();
            empty.put("restored", false);
            empty.put("queue", new JSArray());
            empty.put("state", buildEmptyState());
            call.resolve(empty);
        });
    }

    @PluginMethod
    public void setPlaybackSettings(PluginCall call) {
        Boolean autoResume = call.getBoolean("autoResumeOnLaunch");
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null && autoResume != null) {
                service.setAutoResumeOnLaunch(autoResume);
            }
            JSObject res = new JSObject();
            res.put("autoResumeOnLaunch", service != null && service.isAutoResumeOnLaunchEnabled());
            call.resolve(res);
        }, err -> {
            JSObject res = new JSObject();
            res.put("autoResumeOnLaunch", false);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getPlaybackSettings(PluginCall call) {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        JSObject res = new JSObject();
        res.put("autoResumeOnLaunch", service != null && service.isAutoResumeOnLaunchEnabled());
        call.resolve(res);
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.playWithFade();
            } else {
                if (controller.getPlaybackState() == Player.STATE_ENDED && controller.getMediaItemCount() > 0) {
                    Timeline tl = controller.getCurrentTimeline();
                    int restartIdx = (tl != null && !tl.isEmpty())
                        ? tl.getFirstWindowIndex(controller.getShuffleModeEnabled())
                        : 0;
                    if (restartIdx < 0 || restartIdx >= controller.getMediaItemCount()) {
                        restartIdx = 0;
                    }
                    controller.seekTo(restartIdx, 0L);
                }
                controller.play();
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.pauseWithFade();
            } else {
                controller.pause();
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        withController(controller -> {
            controller.stop();
            controller.clearMediaItems();
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.cancelCrossfadeInternal();
                service.cancelSleepTimerInternal();
                service.setActiveQueueDescriptors(null);
            }
            stopTicker();
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        double positionSec = call.getDouble("position", 0.0);
        long positionMs = Math.max(0L, Math.round(positionSec * 1000.0));
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) service.cancelCrossfadeInternal();
            controller.seekTo(positionMs);
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void seekBy(PluginCall call) {
        int deltaSec = call.getInt("deltaSeconds", 10);
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.seekByDeltaSeconds(deltaSec);
            } else {
                long nextMs = Math.max(0L, controller.getCurrentPosition() + (deltaSec * 1000L));
                controller.seekTo(nextMs);
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void next(PluginCall call) {
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) service.cancelCrossfadeInternal();
            if (controller.hasNextMediaItem()) {
                controller.seekToNextMediaItem();
            } else if (controller.getMediaItemCount() > 0) {
                controller.seekTo(0, 0L);
            }
            controller.play();
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void previous(PluginCall call) {
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) service.cancelCrossfadeInternal();
            if (controller.getCurrentPosition() > 3500L) {
                controller.seekTo(0L);
            } else if (controller.hasPreviousMediaItem()) {
                controller.seekToPreviousMediaItem();
            } else {
                controller.seekTo(0L);
            }
            controller.play();
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void skipToIndex(PluginCall call) {
        int index = Math.max(0, call.getInt("index", 0));
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) service.cancelCrossfadeInternal();
            int count = controller.getMediaItemCount();
            if (count > 0 && index < count) {
                controller.seekTo(index, 0L);
                controller.play();
            }
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void setShuffleEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        withController(controller -> {
            controller.setShuffleModeEnabled(enabled);
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void setRepeatMode(PluginCall call) {
        String mode = call.getString("mode", "off");
        int repeatMode = Player.REPEAT_MODE_OFF;
        if ("all".equalsIgnoreCase(mode)) {
            repeatMode = Player.REPEAT_MODE_ALL;
        } else if ("one".equalsIgnoreCase(mode)) {
            repeatMode = Player.REPEAT_MODE_ONE;
        }
        final int finalMode = repeatMode;
        withController(controller -> {
            controller.setRepeatMode(finalMode);
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void setPlaybackSpeed(PluginCall call) {
        boolean hasSpeed = call.getData().has("speed");
        boolean hasPitch = call.getData().has("pitch");
        float speedArg = hasSpeed ? call.getFloat("speed", 1.0f) : -1f;
        float pitchArg = hasPitch ? call.getFloat("pitch", 1.0f) : -1f;
        withController(controller -> {
            PlaybackParameters cur = controller.getPlaybackParameters();
            float targetSpeed = speedArg > 0f
                ? Math.max(0.5f, Math.min(2.0f, speedArg))
                : cur.speed;
            float targetPitch = pitchArg > 0f
                ? Math.max(0.5f, Math.min(2.0f, pitchArg))
                : cur.pitch;
            controller.setPlaybackParameters(new PlaybackParameters(targetSpeed, targetPitch));
            emitPlaybackState();
            call.resolve(buildStateObject(controller));
        }, err -> call.reject(err));
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        int minutes = Math.max(0, call.getInt("minutes", 0));
        String mode = call.getString("mode", minutes > 0 ? MusicPlaybackService.SLEEP_MODE_DURATION : MusicPlaybackService.SLEEP_MODE_OFF);
        withController(controller -> {
            MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
            if (service != null) {
                service.configureSleepTimer(minutes, mode);
            }
            emitPlaybackState();
            JSObject res = new JSObject();
            res.put("remainingSeconds", service != null ? service.getSleepTimerRemainingSeconds() : 0);
            res.put("mode", service != null ? service.getSleepTimerMode() : MusicPlaybackService.SLEEP_MODE_OFF);
            call.resolve(res);
        }, err -> {
            JSObject res = new JSObject();
            res.put("remainingSeconds", 0);
            res.put("mode", MusicPlaybackService.SLEEP_MODE_OFF);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        if (mediaController != null) {
            mainHandler.post(() -> call.resolve(buildStateObject(mediaController)));
        } else {
            withController(
                controller -> call.resolve(buildStateObject(controller)),
                err -> call.resolve(buildEmptyState())
            );
        }
    }

    // =========================================================
    // CONTROLLER LIFECYCLE & TICKER
    // =========================================================

    private interface ErrorCallback {
        void onError(String message);
    }

    private void ensureController() {
        if (mediaController != null || controllerFuture != null) return;
        try {
            SessionToken token = new SessionToken(
                getContext(),
                new ComponentName(getContext(), MusicPlaybackService.class)
            );
            controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
            controllerFuture.addListener(() -> {
                try {
                    MediaController controller = controllerFuture.get();
                    mediaController = controller;
                    attachPlayerListeners(controller);
                    List<ControllerCallback> queued = new ArrayList<>(pendingCallbacks);
                    pendingCallbacks.clear();
                    for (ControllerCallback cb : queued) {
                        cb.onReady(controller);
                    }
                    if (controller.isPlaying()) {
                        startTicker();
                    }
                    emitPlaybackState();
                } catch (Exception e) {
                    Log.e(TAG, "Failed to connect MediaController: " + e.getMessage(), e);
                    controllerFuture = null;
                    pendingCallbacks.clear();
                }
            }, MoreExecutors.directExecutor());
        } catch (Exception e) {
            Log.e(TAG, "ensureController error: " + e.getMessage(), e);
        }
    }

    private void withController(ControllerCallback onReady, ErrorCallback onError) {
        mainHandler.post(() -> {
            if (mediaController != null) {
                onReady.onReady(mediaController);
                return;
            }
            pendingCallbacks.add(onReady);
            ensureController();
            if (controllerFuture == null && mediaController == null) {
                pendingCallbacks.remove(onReady);
                onError.onError("Unable to initialize Media3 audio session");
            }
        });
    }

    private void attachPlayerListeners(MediaController controller) {
        controller.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) {
                    startTicker();
                } else {
                    stopTicker();
                }
                emitPlaybackState();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                emitPlaybackState();
            }

            @Override
            public void onMediaItemTransition(MediaItem mediaItem, int reason) {
                emitPlaybackState();
            }

            @Override
            public void onShuffleModeEnabledChanged(boolean shuffleModeEnabled) {
                emitPlaybackState();
            }

            @Override
            public void onRepeatModeChanged(int repeatMode) {
                emitPlaybackState();
            }

            @Override
            public void onPlaybackParametersChanged(@NonNull PlaybackParameters playbackParameters) {
                emitPlaybackState();
            }
        });
    }

    private void startTicker() {
        stopTicker();
        if (!uiInForeground) return;
        stateTickRunnable = new Runnable() {
            @Override
            public void run() {
                if (uiInForeground && mediaController != null && mediaController.isPlaying()) {
                    emitPlaybackState();
                    mainHandler.postDelayed(this, 500L);
                }
            }
        };
        mainHandler.postDelayed(stateTickRunnable, 500L);
    }

    private void stopTicker() {
        if (stateTickRunnable != null) {
            mainHandler.removeCallbacks(stateTickRunnable);
            stateTickRunnable = null;
        }
    }

    private void emitPlaybackState() {
        mainHandler.post(() -> {
            JSObject payload = mediaController != null
                ? buildStateObject(mediaController)
                : buildEmptyState();
            notifyListeners("musicStateChanged", payload);
        });
    }

    private JSObject buildEmptyState() {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        JSObject obj = new JSObject();
        obj.put("isPlaying", false);
        obj.put("playbackState", Player.STATE_IDLE);
        obj.put("position", 0.0);
        obj.put("duration", 0.0);
        obj.put("currentIndex", -1);
        obj.put("trackId", "");
        obj.put("shuffleEnabled", false);
        obj.put("repeatMode", "off");
        obj.put("playbackSpeed", 1.0);
        obj.put("playbackPitch", 1.0);
        obj.put("sleepTimerMode", service != null ? service.getSleepTimerMode() : MusicPlaybackService.SLEEP_MODE_OFF);
        obj.put("sleepTimerRemainingSeconds", service != null ? service.getSleepTimerRemainingSeconds() : 0);
        return obj;
    }

    private JSObject buildStateObject(MediaController controller) {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        JSObject obj = new JSObject();
        int playbackState = controller.getPlaybackState();
        long posMs = Math.max(0L, controller.getCurrentPosition());
        long durMs = Math.max(0L, controller.getDuration());
        if (durMs == androidx.media3.common.C.TIME_UNSET) durMs = 0L;
        if (playbackState == Player.STATE_ENDED && durMs > 0L) {
            posMs = durMs;
        }

        MediaItem item = controller.getCurrentMediaItem();
        int repeatInt = controller.getRepeatMode();
        String repeatStr = "off";
        if (repeatInt == Player.REPEAT_MODE_ALL) repeatStr = "all";
        else if (repeatInt == Player.REPEAT_MODE_ONE) repeatStr = "one";

        obj.put("isPlaying", controller.isPlaying());
        obj.put("playbackState", playbackState);
        obj.put("position", posMs / 1000.0);
        obj.put("duration", durMs / 1000.0);
        obj.put("currentIndex", controller.getCurrentMediaItemIndex());
        obj.put("trackId", item != null ? item.mediaId : "");
        obj.put("shuffleEnabled", controller.getShuffleModeEnabled());
        obj.put("repeatMode", repeatStr);
        obj.put("playbackSpeed", controller.getPlaybackParameters().speed);
        obj.put("playbackPitch", controller.getPlaybackParameters().pitch);
        obj.put("sleepTimerMode", service != null ? service.getSleepTimerMode() : MusicPlaybackService.SLEEP_MODE_OFF);
        obj.put("sleepTimerRemainingSeconds", service != null ? service.getSleepTimerRemainingSeconds() : 0);
        obj.put("queueVersion", service != null ? service.getQueueVersion() : 0L);
        obj.put("queueCount", controller.getMediaItemCount());
        return obj;
    }

    // =========================================================
    // MEDIASTORE AUDIO QUERY & ARTWORK CACHE
    // =========================================================

    private JSArray queryAudioTracks() {
        JSArray tracks = new JSArray();
        ContentResolver resolver = getContext().getContentResolver();

        List<String> proj = new ArrayList<>();
        proj.add(MediaStore.Audio.Media._ID);
        proj.add(MediaStore.Audio.Media.TITLE);
        proj.add(MediaStore.Audio.Media.DISPLAY_NAME);
        proj.add(MediaStore.Audio.Media.ARTIST);
        proj.add(MediaStore.Audio.Media.ALBUM);
        proj.add(MediaStore.Audio.Media.ALBUM_ID);
        proj.add(MediaStore.Audio.Media.DURATION);
        proj.add(MediaStore.Audio.Media.SIZE);
        proj.add(MediaStore.Audio.Media.MIME_TYPE);
        proj.add(MediaStore.Audio.Media.DATE_ADDED);
        proj.add(MediaStore.Audio.Media.DATA);
        proj.add(MediaStore.Audio.Media.YEAR);
        proj.add(MediaStore.Audio.Media.TRACK);
        proj.add(MediaStore.Audio.Media.COMPOSER);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            proj.add(MediaStore.Audio.Media.RELATIVE_PATH);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            proj.add(MediaStore.Audio.Media.GENRE);
            proj.add(MediaStore.Audio.Media.BITRATE);
            proj.add(MediaStore.Audio.Media.DISC_NUMBER);
        }

        String selection = MediaStore.Audio.Media.DURATION + " >= ?";
        String[] selectionArgs = new String[]{"3000"};

        File artDir = new File(getContext().getCacheDir(), "music_artwork");

        try (Cursor cursor = resolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            proj.toArray(new String[0]),
            selection,
            selectionArgs,
            MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC"
        )) {
            if (cursor == null) return tracks;

            int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
            int titleCol = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE);
            int dispCol = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME);
            int artistCol = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST);
            int albumCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM);
            int albumIdCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID);
            int durCol = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION);
            int sizeCol = cursor.getColumnIndex(MediaStore.Audio.Media.SIZE);
            int mimeCol = cursor.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE);
            int addedCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED);
            int dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA);
            int yearCol = cursor.getColumnIndex(MediaStore.Audio.Media.YEAR);
            int trackCol = cursor.getColumnIndex(MediaStore.Audio.Media.TRACK);
            int composerCol = cursor.getColumnIndex(MediaStore.Audio.Media.COMPOSER);
            int relCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                : -1;
            int genreCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? cursor.getColumnIndex(MediaStore.Audio.Media.GENRE)
                : -1;
            int bitrateCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? cursor.getColumnIndex(MediaStore.Audio.Media.BITRATE)
                : -1;
            int discCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? cursor.getColumnIndex(MediaStore.Audio.Media.DISC_NUMBER)
                : -1;

            while (cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                String path = dataCol >= 0 ? cursor.getString(dataCol) : "";
                String displayName = dispCol >= 0 ? cursor.getString(dispCol) : "";
                String title = titleCol >= 0 ? cursor.getString(titleCol) : "";
                if (title == null || title.trim().isEmpty()) {
                    title = stripAudioExtension(displayName);
                }

                String artist = artistCol >= 0 ? cursor.getString(artistCol) : "";
                if (artist == null || artist.trim().isEmpty() || "<unknown>".equalsIgnoreCase(artist.trim())) {
                    artist = "Unknown Artist";
                }

                String album = albumCol >= 0 ? cursor.getString(albumCol) : "";
                if (album == null || album.trim().isEmpty() || "<unknown>".equalsIgnoreCase(album.trim())) {
                    album = "Unknown Album";
                }

                long albumId = albumIdCol >= 0 ? cursor.getLong(albumIdCol) : 0L;
                long durationMs = durCol >= 0 ? cursor.getLong(durCol) : 0L;
                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                String mimeType = mimeCol >= 0 ? cursor.getString(mimeCol) : "audio/mpeg";
                long dateAdded = addedCol >= 0 ? cursor.getLong(addedCol) * 1000L : 0L;

                int rawYear = yearCol >= 0 ? cursor.getInt(yearCol) : 0;
                int rawTrack = trackCol >= 0 ? cursor.getInt(trackCol) : 0;
                int trackNumber = rawTrack > 0 ? (rawTrack % 1000) : 0;
                int discNumber = discCol >= 0 ? parseIntSafe(cursor.getString(discCol), 0) : (rawTrack >= 1000 ? rawTrack / 1000 : 0);
                String composer = composerCol >= 0 ? safeMetaString(cursor.getString(composerCol)) : "";
                String genre = genreCol >= 0 ? safeMetaString(cursor.getString(genreCol)) : "";
                int rawBitrate = bitrateCol >= 0 ? cursor.getInt(bitrateCol) : 0;
                int bitrateKbps = rawBitrate > 1000 ? Math.round(rawBitrate / 1000f) : rawBitrate;

                String relPath = relCol >= 0 ? cursor.getString(relCol) : "";
                String folderName = extractFolderName(path, relPath);
                String folderPath = extractFolderPath(path, relPath);

                // Skip WhatsApp voice notes, system sounds, or trashed/vault audio files
                if (folderPath.toLowerCase().contains("whatsapp voice notes")
                    || folderPath.toLowerCase().contains("/ringtones")
                    || folderPath.toLowerCase().contains("/notifications")
                    || path.contains(".vidora_trash")
                    || path.contains(".chaupal_trash")
                    || (displayName != null && displayName.startsWith("trash_"))) {
                    continue;
                }

                Uri contentUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);

                String cachedArtPath = "";
                File cachedFile = new File(artDir, "art_" + id + ".jpg");
                if (cachedFile.exists() && cachedFile.length() > 0) {
                    cachedArtPath = cachedFile.getAbsolutePath();
                }

                JSObject item = new JSObject();
                item.put("id", String.valueOf(id));
                item.put("title", title);
                item.put("fileName", displayName);
                item.put("artist", artist);
                item.put("album", album);
                item.put("albumId", albumId);
                item.put("duration", durationMs / 1000.0);
                item.put("size", size);
                item.put("mimeType", mimeType != null ? mimeType : "audio/mpeg");
                item.put("uri", contentUri.toString());
                item.put("path", path != null ? path : "");
                item.put("folderName", folderName);
                item.put("folderPath", folderPath);
                item.put("dateAdded", dateAdded);
                item.put("artworkPath", cachedArtPath);
                if (!genre.isEmpty()) item.put("genre", genre);
                if (rawYear > 0) item.put("year", rawYear);
                if (trackNumber > 0) item.put("trackNumber", trackNumber);
                if (discNumber > 0) item.put("discNumber", discNumber);
                if (!composer.isEmpty()) item.put("composer", composer);
                if (bitrateKbps > 0) item.put("bitrate", bitrateKbps);
                tracks.put(item);
            }
        }
        return tracks;
    }

    private JSObject extractTechnicalMetadata(String trackId, String uriStr, String pathStr) {
        JSObject result = new JSObject();
        result.put("id", trackId != null ? trackId : "");
        Uri targetUri = resolveAudioContentUri(getContext(), uriStr, pathStr, trackId);
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            if (targetUri != null) {
                mmr.setDataSource(getContext(), targetUri);
            } else if (pathStr != null && !pathStr.isEmpty()) {
                mmr.setDataSource(pathStr);
            } else {
                return result;
            }

            String genre = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE));
            String yearStr = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            String trackStr = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER));
            String discStr = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER));
            String composer = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_COMPOSER));
            String bitrateStr = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                String srStr = safeMetaString(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE));
                int sr = parseIntSafe(srStr, 0);
                if (sr > 0) result.put("sampleRate", sr);
            }

            if (!genre.isEmpty()) result.put("genre", genre);
            int year = parseIntSafe(yearStr, 0);
            if (year > 0) result.put("year", year);
            int trackNum = parseLeadingInt(trackStr);
            if (trackNum > 0) result.put("trackNumber", trackNum);
            int discNum = parseLeadingInt(discStr);
            if (discNum > 0) result.put("discNumber", discNum);
            if (!composer.isEmpty()) result.put("composer", composer);
            int br = parseIntSafe(bitrateStr, 0);
            if (br > 0) result.put("bitrate", br > 1000 ? Math.round(br / 1000f) : br);
        } catch (Exception e) {
            Log.w(TAG, "MMR metadata note: " + e.getMessage());
        } finally {
            try {
                mmr.release();
            } catch (Exception ignored) {}
        }

        // MediaExtractor provides sample rate & channel count reliably across API 29+
        MediaExtractor extractor = new MediaExtractor();
        try {
            if (targetUri != null) {
                extractor.setDataSource(getContext(), targetUri, null);
            } else if (pathStr != null && !pathStr.isEmpty()) {
                extractor.setDataSource(pathStr);
            }
            int numTracks = extractor.getTrackCount();
            for (int i = 0; i < numTracks; i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        int sr = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (sr > 0) result.put("sampleRate", sr);
                    }
                    if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        int ch = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (ch > 0) result.put("channels", ch);
                    }
                    if (!result.has("bitrate") && format.containsKey(MediaFormat.KEY_BIT_RATE)) {
                        int br = format.getInteger(MediaFormat.KEY_BIT_RATE);
                        if (br > 0) result.put("bitrate", br > 1000 ? Math.round(br / 1000f) : br);
                    }
                    break;
                }
            }
        } catch (Exception ignored) {
        } finally {
            try {
                extractor.release();
            } catch (Exception ignored) {}
        }
        return result;
    }

    private static String safeMetaString(@Nullable String val) {
        if (val == null) return "";
        String t = val.trim();
        return "<unknown>".equalsIgnoreCase(t) ? "" : t;
    }

    private static int parseIntSafe(@Nullable String val, int fallback) {
        if (val == null || val.trim().isEmpty()) return fallback;
        try {
            return Integer.parseInt(val.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static int parseLeadingInt(@Nullable String val) {
        if (val == null || val.trim().isEmpty()) return 0;
        String clean = val.trim().split("/")[0].trim();
        return parseIntSafe(clean, 0);
    }

    public static String extractAndCacheAlbumArtStatic(Context context, String trackId, Uri trackUri, long albumId) {
        if (context == null || trackId == null || trackUri == null) return null;
        File artDir = new File(context.getCacheDir(), "music_artwork");
        if (!artDir.exists()) {
            artDir.mkdirs();
        }
        File outFile = new File(artDir, "art_" + trackId.replaceAll("[^a-zA-Z0-9_-]", "_") + ".jpg");
        if (outFile.exists() && outFile.length() > 0) {
            return outFile.getAbsolutePath();
        }

        Bitmap bitmap = null;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    bitmap = context.getContentResolver().loadThumbnail(trackUri, new Size(360, 360), null);
                } catch (Exception ignored) {
                }
            }
            if (bitmap == null && albumId > 0L) {
                Uri albumArtUri = ContentUris.withAppendedId(
                    Uri.parse("content://media/external/audio/albumart"),
                    albumId
                );
                try (java.io.InputStream is = context.getContentResolver().openInputStream(albumArtUri)) {
                    if (is != null) {
                        bitmap = BitmapFactory.decodeStream(is);
                    }
                } catch (Exception ignored) {
                }
            }
            if (bitmap == null) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(context, trackUri);
                    byte[] raw = mmr.getEmbeddedPicture();
                    if (raw != null && raw.length > 0) {
                        bitmap = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                    }
                } catch (Exception ignored) {
                } finally {
                    try {
                        mmr.release();
                    } catch (Exception ignored) {
                    }
                }
            }

            if (bitmap != null) {
                Bitmap scaled = scaleSquareStatic(bitmap, 360);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    scaled.compress(Bitmap.CompressFormat.JPEG, 86, fos);
                }
                if (scaled != bitmap) scaled.recycle();
                bitmap.recycle();
                return outFile.getAbsolutePath();
            }
        } catch (Exception e) {
            Log.w(TAG, "extractAndCacheAlbumArtStatic failed: " + e.getMessage());
        }
        return null;
    }

    private static Bitmap scaleSquareStatic(Bitmap src, int maxDim) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= maxDim && h <= maxDim) return src;
        float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
        return Bitmap.createScaledBitmap(
            src,
            Math.max(1, Math.round(w * ratio)),
            Math.max(1, Math.round(h * ratio)),
            true
        );
    }

    private String stripAudioExtension(String name) {
        if (name == null) return "Unknown Track";
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    private String extractFolderName(String fullPath, String relPath) {
        if (fullPath != null && !fullPath.isEmpty()) {
            File f = new File(fullPath);
            File parent = f.getParentFile();
            if (parent != null && parent.getName() != null && !parent.getName().isEmpty()) {
                return parent.getName();
            }
        }
        if (relPath != null && !relPath.isEmpty()) {
            String trimmed = relPath.endsWith("/") ? relPath.substring(0, relPath.length() - 1) : relPath;
            int idx = trimmed.lastIndexOf('/');
            return idx >= 0 ? trimmed.substring(idx + 1) : trimmed;
        }
        return "Music";
    }

    private String extractFolderPath(String fullPath, String relPath) {
        if (fullPath != null && !fullPath.isEmpty()) {
            File parent = new File(fullPath).getParentFile();
            if (parent != null) return parent.getAbsolutePath();
        }
        return relPath != null ? relPath : "";
    }

    // =========================================================
    // AUDIO FILE ACTIONS: RINGTONE, RENAME, TRASH, RESTORE, DELETE
    // =========================================================

    private void requestUserPermissionForIntent(PendingIntent pendingIntent, PluginCall call, Runnable onSuccess, Runnable onFailure) {
        if (intentSenderLauncher == null || pendingIntent == null || getActivity() == null) {
            if (onFailure != null) onFailure.run();
            else if (call != null) call.reject("Unable to request permission for file modification");
            return;
        }
        pendingIntentCall = call;
        pendingOnSuccess = onSuccess;
        pendingOnFailure = onFailure;
        getActivity().runOnUiThread(() -> {
            try {
                IntentSenderRequest request = new IntentSenderRequest.Builder(pendingIntent.getIntentSender()).build();
                intentSenderLauncher.launch(request);
            } catch (Exception e) {
                pendingIntentCall = null;
                pendingOnSuccess = null;
                pendingOnFailure = null;
                if (onFailure != null) onFailure.run();
                else if (call != null) call.reject("Failed to launch confirmation dialog: " + e.getMessage());
            }
        });
    }

    private File getTrashDir() {
        File trashDir = new File(getContext().getExternalFilesDir(null), ".vidora_trash");
        if (!trashDir.exists()) {
            trashDir.mkdirs();
        }
        try {
            File nomedia = new File(trashDir, ".nomedia");
            if (!nomedia.exists()) {
                nomedia.createNewFile();
            }
        } catch (Exception ignored) {}
        return trashDir;
    }

    private Uri resolveAudioContentUri(Context context, String uriStr, String pathStr, String idStr) {
        if (uriStr != null && uriStr.trim().startsWith("content://")) {
            return Uri.parse(uriStr.trim());
        }
        if (idStr != null && !idStr.trim().isEmpty()) {
            try {
                long id = Long.parseLong(idStr.trim());
                Uri baseUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                return ContentUris.withAppendedId(baseUri, id);
            } catch (Exception ignored) {}
        }
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            String p = pathStr.trim();
            if (p.startsWith("file://")) {
                try {
                    p = Uri.parse(p).getPath();
                } catch (Exception ignored) {}
            }
            if (p != null) {
                try (Cursor c = context.getContentResolver().query(
                    MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.Audio.Media._ID},
                    MediaStore.Audio.Media.DATA + "=?",
                    new String[]{p},
                    null)) {
                    if (c != null && c.moveToFirst()) {
                        long id = c.getLong(c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID));
                        Uri baseUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                            : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                        return ContentUris.withAppendedId(baseUri, id);
                    }
                } catch (Exception ignored) {}
            }
        }
        return null;
    }

    private File resolvePhysicalAudioFile(Context context, String pathStr, String uriStr, String idStr) {
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            String p = pathStr.trim();
            if (p.startsWith("file://")) {
                try {
                    p = Uri.parse(p).getPath();
                } catch (Exception ignored) {}
            }
            if (p != null) {
                File f = new File(p);
                if (f.exists() && f.isFile()) return f;
                String norm = p.startsWith("/") ? p.substring(1) : p;
                File relF = new File("/storage/emulated/0", norm);
                if (relF.exists() && relF.isFile()) return relF;
            }
        }
        if (uriStr != null && uriStr.trim().startsWith("file://")) {
            try {
                String p = Uri.parse(uriStr.trim()).getPath();
                if (p != null) {
                    File f = new File(p);
                    if (f.exists() && f.isFile()) return f;
                }
            } catch (Exception ignored) {}
        }
        Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);
        if (contentUri != null) {
            try (Cursor c = context.getContentResolver().query(
                contentUri,
                new String[]{MediaStore.Audio.Media.DATA},
                null,
                null,
                null)) {
                if (c != null && c.moveToFirst()) {
                    String dataPath = c.getString(0);
                    if (dataPath != null && !dataPath.isEmpty()) {
                        File f = new File(dataPath);
                        if (f.exists() && f.isFile()) return f;
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    private boolean copyPhysicalFile(File src, File dest) {
        if (src == null || !src.exists()) return false;
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            int r;
            while ((r = in.read(buf)) != -1) {
                out.write(buf, 0, r);
            }
            out.flush();
            return dest.exists() && (src.length() <= 0 || dest.length() == src.length());
        } catch (Exception e) {
            return false;
        }
    }

    private String guessAudioMimeType(String fileName) {
        String lower = fileName != null ? fileName.toLowerCase() : "";
        if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".opus")) return "audio/opus";
        if (lower.endsWith(".aac")) return "audio/aac";
        if (lower.endsWith(".amr")) return "audio/amr";
        return "audio/mpeg";
    }

    @PluginMethod
    public void setAsRingtone(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");

        Runnable applyRingtone = () -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);

                if (contentUri == null && pathStr != null && !pathStr.isEmpty()) {
                    File f = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);
                    if (f != null && f.exists()) {
                        final Uri[] scanned = new Uri[1];
                        final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
                        MediaScannerConnection.scanFile(context, new String[]{f.getAbsolutePath()}, null, (p, uri) -> {
                            scanned[0] = uri;
                            latch.countDown();
                        });
                        try {
                            latch.await(2500, java.util.concurrent.TimeUnit.MILLISECONDS);
                        } catch (InterruptedException ignored) {}
                        contentUri = scanned[0];
                    }
                }

                if (contentUri == null) {
                    JSObject res = new JSObject();
                    res.put("success", false);
                    res.put("error", "Could not resolve audio MediaStore URI for ringtone.");
                    call.resolve(res);
                    return;
                }

                // Best-effort mark IS_RINGTONE if permitted on this device
                try {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Audio.Media.IS_RINGTONE, 1);
                    resolver.update(contentUri, values, null, null);
                } catch (Exception ignored) {}

                RingtoneManager.setActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE, contentUri);

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("uri", contentUri.toString());
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "setAsRingtone failed: " + e.getMessage(), e);
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", e.getMessage());
                call.resolve(res);
            }
        };

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.System.canWrite(getContext())) {
            if (writeSettingsLauncher != null && getActivity() != null) {
                pendingRingtoneCall = call;
                pendingRingtoneAction = applyRingtone;
                getActivity().runOnUiThread(() -> {
                    try {
                        Intent intent = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS);
                        intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                        writeSettingsLauncher.launch(intent);
                    } catch (Exception e) {
                        pendingRingtoneCall = null;
                        pendingRingtoneAction = null;
                        JSObject res = new JSObject();
                        res.put("success", false);
                        res.put("needsPermission", true);
                        res.put("error", "Unable to open system settings: " + e.getMessage());
                        call.resolve(res);
                    }
                });
            } else {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("needsPermission", true);
                res.put("error", "Modify system settings permission is required.");
                call.resolve(res);
            }
            return;
        }

        ioExecutor.execute(applyRingtone);
    }

    @PluginMethod
    public void renameAudioFile(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String newTitleRaw = call.getString("newTitle");

        if (newTitleRaw == null || newTitleRaw.trim().isEmpty()) {
            call.reject("Must provide a valid new title");
            return;
        }
        final String newTitle = newTitleRaw.trim();

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                Uri targetContentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);
                File oldFile = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);

                String existingDisplayName = oldFile != null ? oldFile.getName() : null;
                if (targetContentUri != null && existingDisplayName == null) {
                    try (Cursor cursor = resolver.query(targetContentUri, new String[]{MediaStore.Audio.Media.DISPLAY_NAME}, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            existingDisplayName = cursor.getString(0);
                        }
                    } catch (Exception ignored) {}
                }

                String extension = ".mp3";
                if (existingDisplayName != null && existingDisplayName.contains(".")) {
                    extension = existingDisplayName.substring(existingDisplayName.lastIndexOf('.'));
                } else if (oldFile != null && oldFile.getName().contains(".")) {
                    extension = oldFile.getName().substring(oldFile.getName().lastIndexOf('.'));
                }

                String finalDisplayName = newTitle.toLowerCase().endsWith(extension.toLowerCase()) ? newTitle : newTitle + extension;
                String finalCleanTitle = newTitle.toLowerCase().endsWith(extension.toLowerCase())
                    ? newTitle.substring(0, newTitle.length() - extension.length())
                    : newTitle;

                ContentValues values = new ContentValues();
                values.put(MediaStore.Audio.Media.DISPLAY_NAME, finalDisplayName);
                values.put(MediaStore.Audio.Media.TITLE, finalCleanTitle);

                final String[] updatedPath = { oldFile != null ? oldFile.getAbsolutePath() : pathStr };

                Runnable performUpdateAndResolve = () -> {
                    if (targetContentUri != null) {
                        try {
                            resolver.update(targetContentUri, values, null, null);
                        } catch (Exception ignored) {}
                    }
                    if (oldFile != null && oldFile.exists()) {
                        try {
                            File parent = oldFile.getParentFile();
                            if (parent != null) {
                                File renamedFile = new File(parent, finalDisplayName);
                                if (oldFile.renameTo(renamedFile)) {
                                    updatedPath[0] = renamedFile.getAbsolutePath();
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("renamed", true);
                    res.put("newTitle", finalCleanTitle);
                    res.put("newFileName", finalDisplayName);
                    res.put("newPath", updatedPath[0] != null ? updatedPath[0] : "");
                    if (targetContentUri != null) {
                        res.put("newUri", targetContentUri.toString());
                    }
                    call.resolve(res);
                };

                try {
                    if (targetContentUri != null && resolver.update(targetContentUri, values, null, null) > 0) {
                        performUpdateAndResolve.run();
                        return;
                    }
                } catch (SecurityException se) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && targetContentUri != null) {
                        PendingIntent pi = MediaStore.createWriteRequest(resolver, Collections.singletonList(targetContentUri));
                        requestUserPermissionForIntent(pi, call, performUpdateAndResolve, () -> call.reject("User denied permission to rename audio"));
                        return;
                    }
                }

                performUpdateAndResolve.run();
            } catch (Exception e) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("renamed", false);
                res.put("error", e.getMessage());
                call.resolve(res);
            }
        });
    }

    @PluginMethod
    public void moveToTrash(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String fileName = call.getString("fileName");
        String title = call.getString("title", "Audio");
        String folderName = call.getString("folderName", "Music");
        String folderPath = call.getString("folderPath", "");

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                File srcFile = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);
                Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);

                if ((srcFile == null || !srcFile.exists()) && contentUri == null) {
                    call.reject("Source audio file could not be found on device storage.");
                    return;
                }

                File trashDir = getTrashDir();
                String srcName = (srcFile != null)
                    ? srcFile.getName()
                    : ((fileName != null && !fileName.isEmpty()) ? fileName : (title.replaceAll("[^a-zA-Z0-9._-]", "_") + ".mp3"));
                String trashId = "trash_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                File destFile = new File(trashDir, trashId + "_" + srcName);

                boolean copied = false;
                if (srcFile != null && srcFile.exists()) {
                    copied = copyPhysicalFile(srcFile, destFile);
                } else if (contentUri != null) {
                    try (InputStream in = resolver.openInputStream(contentUri);
                         OutputStream out = new FileOutputStream(destFile)) {
                        byte[] buf = new byte[65536];
                        int r;
                        while ((r = in.read(buf)) != -1) {
                            out.write(buf, 0, r);
                        }
                        out.flush();
                        copied = destFile.exists() && destFile.length() > 0;
                    } catch (Exception ignored) {}
                }

                if (!copied || !destFile.exists() || destFile.length() == 0) {
                    if (destFile.exists()) destFile.delete();
                    call.reject("Failed to copy audio file to Recycle Bin storage.");
                    return;
                }

                Runnable onSuccess = () -> {
                    if (srcFile != null) {
                        try {
                            MediaScannerConnection.scanFile(context, new String[]{srcFile.getAbsolutePath()}, null, null);
                        } catch (Exception ignored) {}
                    }
                    if (idStr != null) {
                        try {
                            File cachedArt = new File(context.getCacheDir(), "music_artwork/art_" + idStr.replaceAll("[^a-zA-Z0-9_-]", "_") + ".jpg");
                            if (cachedArt.exists()) cachedArt.delete();
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("trashId", trashId);
                    res.put("trashPath", destFile.getAbsolutePath());
                    res.put("trashUri", Uri.fromFile(destFile).toString());
                    res.put("originalPath", srcFile != null ? srcFile.getAbsolutePath() : (pathStr != null ? pathStr : ""));
                    res.put("originalUri", uriStr != null ? uriStr : (contentUri != null ? contentUri.toString() : ""));
                    res.put("originalFolderName", folderName);
                    res.put("originalFolderPath", srcFile != null && srcFile.getParentFile() != null ? srcFile.getParentFile().getAbsolutePath() : folderPath);
                    res.put("size", destFile.length());
                    call.resolve(res);
                };

                Runnable onFailure = () -> {
                    if (destFile.exists()) destFile.delete();
                    call.reject("Permission to move audio to Recycle Bin was denied.");
                };

                boolean sourceDeleted = false;
                if (srcFile != null && srcFile.exists()) {
                    try {
                        sourceDeleted = srcFile.delete();
                    } catch (Exception ignored) {}
                }
                if (contentUri != null) {
                    try {
                        if (resolver.delete(contentUri, null, null) > 0) sourceDeleted = true;
                    } catch (Exception ignored) {}
                }

                if (sourceDeleted || (srcFile != null && !srcFile.exists())) {
                    onSuccess.run();
                } else if (contentUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    try {
                        PendingIntent pi = MediaStore.createDeleteRequest(resolver, Collections.singletonList(contentUri));
                        requestUserPermissionForIntent(pi, call, onSuccess, onFailure);
                    } catch (Exception e) {
                        onFailure.run();
                    }
                } else {
                    onFailure.run();
                }
            } catch (Exception e) {
                call.reject("Move audio to Recycle Bin failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void restoreFromTrash(PluginCall call) {
        String trashPath = call.getString("trashPath");
        String originalFolderName = call.getString("originalFolderName");
        String title = call.getString("title");

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                if (trashPath == null || trashPath.trim().isEmpty()) {
                    call.reject("Missing trashPath");
                    return;
                }

                File trashFile = new File(trashPath.trim());
                if (!trashFile.exists()) {
                    call.reject("Trashed audio file not found on device storage: " + trashPath);
                    return;
                }

                String originalName = trashFile.getName();
                if (originalName.startsWith("trash_") && originalName.length() > 19 && originalName.charAt(18) == '_') {
                    originalName = originalName.substring(19);
                }

                String mimeType = guessAudioMimeType(originalName);
                String folderTarget = (originalFolderName != null && !originalFolderName.trim().isEmpty() && !originalFolderName.equalsIgnoreCase("Internal Storage"))
                    ? originalFolderName.trim()
                    : "Music";

                Uri restoredUri = null;
                String restoredPath = null;
                String restoredId = null;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Audio.Media.DISPLAY_NAME, originalName);
                    values.put(MediaStore.Audio.Media.MIME_TYPE, mimeType);
                    if (title != null && !title.trim().isEmpty()) {
                        values.put(MediaStore.Audio.Media.TITLE, title.trim());
                    }
                    String relPath = Environment.DIRECTORY_MUSIC;
                    if (!folderTarget.equalsIgnoreCase("Music")) {
                        relPath = relPath + "/" + folderTarget;
                    }
                    values.put(MediaStore.Audio.Media.RELATIVE_PATH, relPath);
                    values.put(MediaStore.Audio.Media.IS_PENDING, 1);

                    Uri insertedUri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values);
                    if (insertedUri != null) {
                        try (InputStream in = new FileInputStream(trashFile);
                             OutputStream out = resolver.openOutputStream(insertedUri)) {
                            byte[] buf = new byte[65536];
                            int len;
                            while ((len = in.read(buf)) > 0) {
                                out.write(buf, 0, len);
                            }
                            out.flush();
                        }
                        ContentValues pendingVal = new ContentValues();
                        pendingVal.put(MediaStore.Audio.Media.IS_PENDING, 0);
                        resolver.update(insertedUri, pendingVal, null, null);
                        restoredUri = insertedUri;
                        restoredPath = "/storage/emulated/0/" + relPath + "/" + originalName;
                        try {
                            restoredId = String.valueOf(ContentUris.parseId(insertedUri));
                        } catch (Exception ignored) {}
                    }
                } else {
                    File destDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), folderTarget);
                    if (!destDir.exists()) destDir.mkdirs();
                    File destFile = new File(destDir, originalName);
                    if (destFile.exists()) {
                        destFile = new File(destDir, System.currentTimeMillis() + "_" + originalName);
                    }
                    if (copyPhysicalFile(trashFile, destFile)) {
                        restoredPath = destFile.getAbsolutePath();
                        restoredUri = Uri.fromFile(destFile);
                        MediaScannerConnection.scanFile(context, new String[]{destFile.getAbsolutePath()}, null, null);
                    }
                }

                if (restoredUri == null) {
                    call.reject("Failed to restore audio file to public storage.");
                    return;
                }

                trashFile.delete();

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("restoredId", restoredId != null ? restoredId : "");
                res.put("restoredPath", restoredPath != null ? restoredPath : "");
                res.put("restoredUri", restoredUri.toString());
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Restore audio from Recycle Bin failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteAudioFile(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                if (pathStr != null && pathStr.contains(".vidora_trash")) {
                    File trashFile = new File(pathStr);
                    if (trashFile.exists()) {
                        trashFile.delete();
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("deleted", true);
                    call.resolve(res);
                    return;
                }

                File targetFile = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);
                Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);

                boolean deleted = false;
                if (targetFile != null && targetFile.exists()) {
                    try {
                        deleted = targetFile.delete();
                    } catch (Exception ignored) {}
                }
                if (contentUri != null) {
                    try {
                        if (resolver.delete(contentUri, null, null) > 0) deleted = true;
                    } catch (Exception ignored) {}
                }

                String deletedPath = targetFile != null ? targetFile.getAbsolutePath() : (pathStr != null ? pathStr : "");

                Runnable onSuccess = () -> {
                    if (deletedPath != null && !deletedPath.isEmpty()) {
                        try {
                            MediaScannerConnection.scanFile(context, new String[]{deletedPath}, null, null);
                        } catch (Exception ignored) {}
                    }
                    if (idStr != null) {
                        try {
                            File cachedArt = new File(context.getCacheDir(), "music_artwork/art_" + idStr.replaceAll("[^a-zA-Z0-9_-]", "_") + ".jpg");
                            if (cachedArt.exists()) cachedArt.delete();
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("deleted", true);
                    call.resolve(res);
                };

                if (deleted || (targetFile != null && !targetFile.exists())) {
                    onSuccess.run();
                } else if (contentUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    PendingIntent pi = MediaStore.createDeleteRequest(resolver, Collections.singletonList(contentUri));
                    requestUserPermissionForIntent(pi, call, onSuccess, () -> call.reject("User cancelled audio deletion"));
                } else {
                    call.reject("Failed to delete audio file");
                }
            } catch (Exception e) {
                call.reject("Failed to delete audio: " + e.getMessage(), e);
            }
        });
    }

    // =========================================================
    // PHASE 5: M3U IMPORT/EXPORT, BACKUP/RESTORE & TAG EDITOR
    // =========================================================

    @PluginMethod
    public void pickM3uFile(PluginCall call) {
        if (m3uPickerLauncher == null || getActivity() == null) {
            call.reject("Document picker unavailable");
            return;
        }
        pendingM3uPickerCall = call;
        getActivity().runOnUiThread(() -> {
            try {
                m3uPickerLauncher.launch(new String[]{
                    "audio/x-mpegurl",
                    "audio/mpegurl",
                    "application/vnd.apple.mpegurl",
                    "text/*",
                    "*/*"
                });
            } catch (Exception e) {
                pendingM3uPickerCall = null;
                call.reject("Failed to open playlist file picker: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void createM3uFile(PluginCall call) {
        String suggestedName = call.getString("suggestedName", "playlist.m3u8");
        String content = call.getString("content", "");
        if (m3uCreateLauncher == null || getActivity() == null) {
            call.reject("Document creator unavailable");
            return;
        }
        pendingM3uCreateCall = call;
        pendingM3uExportContent = content;
        getActivity().runOnUiThread(() -> {
            try {
                m3uCreateLauncher.launch(suggestedName != null && !suggestedName.trim().isEmpty() ? suggestedName : "playlist.m3u8");
            } catch (Exception e) {
                pendingM3uCreateCall = null;
                pendingM3uExportContent = null;
                call.reject("Failed to open playlist save dialog: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void pickBackupFile(PluginCall call) {
        if (backupPickerLauncher == null || getActivity() == null) {
            call.reject("Backup picker unavailable");
            return;
        }
        pendingBackupPickerCall = call;
        getActivity().runOnUiThread(() -> {
            try {
                backupPickerLauncher.launch(new String[]{ "application/json", "text/*", "*/*" });
            } catch (Exception e) {
                pendingBackupPickerCall = null;
                call.reject("Failed to open backup file picker: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void createBackupFile(PluginCall call) {
        String suggestedName = call.getString("suggestedName", "vidovista_music_backup.json");
        String content = call.getString("content", "");
        if (backupCreateLauncher == null || getActivity() == null) {
            call.reject("Backup file creator unavailable");
            return;
        }
        pendingBackupCreateCall = call;
        pendingBackupExportContent = content;
        getActivity().runOnUiThread(() -> {
            try {
                backupCreateLauncher.launch(suggestedName != null && !suggestedName.trim().isEmpty() ? suggestedName : "vidovista_music_backup.json");
            } catch (Exception e) {
                pendingBackupCreateCall = null;
                pendingBackupExportContent = null;
                call.reject("Failed to open backup save dialog: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void exportImportedLyricsBundle(PluginCall call) {
        ioExecutor.execute(() -> {
            try {
                List<JSObject> items = MusicLyricsHelper.exportAllImportedLyrics(getContext());
                JSArray arr = new JSArray();
                for (JSObject item : items) {
                    arr.put(item);
                }
                JSObject res = new JSObject();
                res.put("entries", arr);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to bundle imported lyrics: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void restoreImportedLyricsBundle(PluginCall call) {
        boolean replaceExisting = call.getBoolean("replaceExisting", false);
        JSArray arr = call.getArray("entries");
        ioExecutor.execute(() -> {
            try {
                List<JSObject> items = new ArrayList<>();
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject raw = arr.optJSONObject(i);
                        if (raw != null) {
                            JSObject obj = JSObject.fromJSONObject(raw);
                            items.add(obj);
                        }
                    }
                }
                int count = MusicLyricsHelper.restoreImportedLyricsBundle(getContext(), items, replaceExisting);
                lazyLyricsCache.clear();
                JSObject res = new JSObject();
                res.put("restoredCount", count);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to restore imported lyrics: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void inspectTrackTags(PluginCall call) {
        String idStr = call.getString("id", "");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);
                File physicalFile = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);
                JSObject inspection = MusicTagEditorHelper.inspectTrack(
                    context, contentUri, physicalFile, title, artist, album
                );
                call.resolve(inspection);
            } catch (Exception e) {
                call.reject("Failed to inspect audio tags: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void updateTrackTags(PluginCall call) {
        String idStr = call.getString("id", "");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        JSObject tagsObj = call.getObject("tags");
        if (tagsObj == null) {
            call.reject("tags object is required");
            return;
        }
        MusicTagEditorHelper.TagPayload payload = MusicTagEditorHelper.TagPayload.fromJSObject(tagsObj);

        ioExecutor.execute(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                Uri contentUri = resolveAudioContentUri(context, uriStr, pathStr, idStr);
                File physicalFile = resolvePhysicalAudioFile(context, pathStr, uriStr, idStr);

                MusicTagEditorHelper.WriteOutcome outcome = MusicTagEditorHelper.writeTrackTags(
                    context, contentUri, physicalFile, payload
                );

                if (outcome.success) {
                    if (idStr != null && !idStr.isEmpty()) {
                        lazyMetadataCache.remove(idStr);
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("inspection", outcome.verifiedInspection);
                    call.resolve(res);
                    return;
                }

                if (outcome.needsWritePermission && contentUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    PendingIntent pi = MediaStore.createWriteRequest(resolver, Collections.singletonList(contentUri));
                    requestUserPermissionForIntent(
                        pi,
                        call,
                        () -> {
                            MusicTagEditorHelper.WriteOutcome retryOutcome = MusicTagEditorHelper.writeTrackTags(
                                context, contentUri, physicalFile, payload
                            );
                            if (retryOutcome.success) {
                                if (idStr != null && !idStr.isEmpty()) {
                                    lazyMetadataCache.remove(idStr);
                                }
                                JSObject res = new JSObject();
                                res.put("success", true);
                                res.put("inspection", retryOutcome.verifiedInspection);
                                call.resolve(res);
                            } else {
                                JSObject err = new JSObject();
                                err.put("success", false);
                                err.put("error", retryOutcome.error);
                                call.resolve(err);
                            }
                        },
                        () -> {
                            JSObject cancelled = new JSObject();
                            cancelled.put("success", false);
                            cancelled.put("cancelled", true);
                            cancelled.put("error", "Storage write permission was denied.");
                            call.resolve(cancelled);
                        }
                    );
                    return;
                }

                JSObject err = new JSObject();
                err.put("success", false);
                err.put("error", outcome.error != null ? outcome.error : "Unable to update audio tags.");
                call.resolve(err);
            } catch (Exception e) {
                call.reject("Tag update failed: " + e.getMessage(), e);
            }
        });
    }

    // =========================================================
    // PHASE 6: ANDROID AUTO LIBRARY SYNC & LIVE QUEUE BRIDGE
    // =========================================================

    @PluginMethod
    public void syncAutoLibraryMetadata(PluginCall call) {
        JSArray favoriteIds = call.getArray("favoriteIds");
        JSArray playlists = call.getArray("playlists");
        JSArray recentTrackIds = call.getArray("recentTrackIds");
        ioExecutor.execute(() -> {
            try {
                MusicLibraryBrowserHelper.persistAutoLibrarySync(
                    getContext(),
                    favoriteIds,
                    playlists,
                    recentTrackIds
                );
                MusicWidgetHelper.updateAllWidgets(getContext());
                JSObject res = new JSObject();
                res.put("success", true);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to sync Android Auto library metadata: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getLiveQueue(PluginCall call) {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        JSObject res = new JSObject();
        if (service != null) {
            res.put("queueVersion", service.getQueueVersion());
            res.put("queue", service.getActiveQueueSnapshotJson());
        } else {
            res.put("queueVersion", 0L);
            res.put("queue", new JSArray());
        }
        call.resolve(res);
    }

    private static String readDocumentText(Context context, Uri uri, int maxBytes) {
        if (context == null || uri == null) return null;
        try (InputStream is = context.getContentResolver().openInputStream(uri)) {
            if (is == null) return null;
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) return null;
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean writeDocumentText(Context context, Uri uri, String content) {
        if (context == null || uri == null) return false;
        try (OutputStream out = context.getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) return false;
            out.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
            out.flush();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String resolveDocumentDisplayName(Context context, Uri uri, String fallback) {
        if (context == null || uri == null) return fallback;
        try (Cursor c = context.getContentResolver().query(uri, new String[]{ android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.trim().isEmpty()) return name.trim();
            }
        } catch (Exception ignored) {}
        return fallback;
    }
}
