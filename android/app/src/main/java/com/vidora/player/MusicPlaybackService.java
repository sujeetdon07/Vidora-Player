package com.vidora.player;

import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.media.audiofx.BassBoost;
import android.media.audiofx.Virtualizer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionError;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.SettableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Background Media3 Audio Playback Service for VidoVista / Chaupal Player Music mode.
 * Features:
 * - System MediaSession notifications, lock-screen & Bluetooth/headset controls, noisy disconnect pause
 * - Persistent playback state & queue recovery + MediaStore validation
 * - Service-owned Sleep Timer (custom duration, End of Song, End of Queue + smooth fade-out)
 * - Centralized Audio DSP: 10-band Parametric EQ, Preamp, BassBoost, Virtualizer, ReplayGain,
 *   Mono & L/R Balance, Fade In/Out, safe dual-player Crossfade, Skip intervals & Visualizer tap
 */
@OptIn(markerClass = UnstableApi.class)
public class MusicPlaybackService extends MediaLibraryService {

    private static final String TAG = "MusicPlaybackService";
    public static final String PREFS_NAME = "chaupal_music_engine_prefs";

    // Equalizer & DSP keys
    private static final String KEY_EQ_ENABLED = "eq_enabled";
    private static final String KEY_EQ_PRESET_NAME = "eq_10_preset_name";
    private static final String KEY_EQ_PREAMP_DB = "eq_10_preamp_db";
    private static final String KEY_EQ_10_BANDS = "eq_10_bands";
    private static final String KEY_EQ_PROFILES_JSON = "eq_custom_profiles_json";
    private static final String KEY_BASS_ENABLED = "eq_bass_enabled";
    private static final String KEY_BASS_STRENGTH = "eq_bass_strength";
    private static final String KEY_VIRT_ENABLED = "dsp_virt_enabled";
    private static final String KEY_VIRT_STRENGTH = "dsp_virt_strength";
    private static final String KEY_REPLAYGAIN_MODE = "dsp_replaygain_mode";
    private static final String KEY_MONO_ENABLED = "dsp_mono_enabled";
    private static final String KEY_BALANCE = "dsp_balance";
    private static final String KEY_FADE_ENABLED = "dsp_fade_enabled";
    private static final String KEY_FADE_DURATION_MS = "dsp_fade_duration_ms";
    private static final String KEY_CROSSFADE_ENABLED = "dsp_crossfade_enabled";
    private static final String KEY_CROSSFADE_SEC = "dsp_crossfade_sec";
    private static final String KEY_SKIP_BACK_SEC = "dsp_skip_back_sec";
    private static final String KEY_SKIP_FWD_SEC = "dsp_skip_fwd_sec";
    private static final String KEY_VIS_MODE = "dsp_vis_mode";

    // Playback recovery & settings keys
    private static final String KEY_QUEUE_JSON = "queue_json";
    private static final String KEY_CURRENT_INDEX = "current_index";
    private static final String KEY_CURRENT_TRACK_ID = "current_track_id";
    private static final String KEY_POSITION_MS = "position_ms";
    private static final String KEY_SHUFFLE = "shuffle_enabled";
    private static final String KEY_REPEAT = "repeat_mode";
    private static final String KEY_SPEED = "playback_speed";
    private static final String KEY_PITCH = "playback_pitch";
    private static final String KEY_LAST_PLAYING = "last_was_playing";
    private static final String KEY_AUTO_RESUME_ON_LAUNCH = "auto_resume_on_launch";

    private static final long POSITION_SAVE_INTERVAL_MS = 5000L;
    private static final long SLEEP_FADE_WINDOW_MS = 15000L;

    public static final String SLEEP_MODE_OFF = "off";
    public static final String SLEEP_MODE_DURATION = "duration";
    public static final String SLEEP_MODE_END_OF_SONG = "end_of_song";
    public static final String SLEEP_MODE_END_OF_QUEUE = "end_of_queue";

    public static final String RG_MODE_OFF = "off";
    public static final String RG_MODE_TRACK = "track";
    public static final String RG_MODE_ALBUM = "album";

    public interface ServiceEventListener {
        void onServiceStateChanged();
        void onVisualizerData(int[] spectrumBars, int[] waveformBars);
    }

    private static volatile MusicPlaybackService activeInstance = null;
    private static volatile ServiceEventListener eventListener = null;

    private ExoPlayer player;
    private ExoPlayer secondaryPlayer = null;
    private MediaLibrarySession mediaSession;
    private Player.Listener activePlayerListener;
    private final ConcurrentHashMap<String, List<MediaItem>> lastAutoSearchResults = new ConcurrentHashMap<>();

    private final MusicAudioProcessor.DspConfig dspConfig = new MusicAudioProcessor.DspConfig();
    private MusicAudioProcessor primaryProcessor;
    private MusicAudioProcessor secondaryProcessor;
    private final MusicReplayGainHelper replayGainHelper = new MusicReplayGainHelper();

    private BassBoost bassBoost = null;
    private Virtualizer virtualizer = null;
    private volatile int lastAudioSessionId = C.AUDIO_SESSION_ID_UNSET;
    private boolean bassBoostSupported = false;
    private boolean virtualizerSupported = false;

    // DSP State
    private String currentPresetName = "Flat";
    private boolean bassBoostEnabled = false;
    private int targetBassStrength = 0;
    private int appliedBassStrength = 0;
    private boolean virtualizerEnabled = false;
    private int virtualizerStrength = 0;
    private String replayGainMode = RG_MODE_OFF;
    private boolean fadeInOutEnabled = false;
    private int fadeDurationMs = 600;
    private boolean crossfadeEnabled = false;
    private int crossfadeDurationSec = 4;
    private int skipBackwardSec = 10;
    private int skipForwardSec = 10;
    private String visualizerMode = "bars";
    private boolean visualizerUiVisible = false;
    private String customProfilesJson = "[]";

    // Playback Parameters & Recovery
    private float savedSpeed = 1.0f;
    private float savedPitch = 1.0f;
    private boolean autoResumeOnLaunch = false;
    private long lastPositionPersistMs = 0L;
    private boolean sessionRestored = false;

    // Centralized Volume State (all volume modulators flow strictly through recomputeVolumes())
    private float sleepFadeFactor = 1.0f;
    private float playFadeFactor = 1.0f;
    private float crossfadeOutgoingFactor = 1.0f;
    private float crossfadeIncomingFactor = 0.0f;

    // Queue metadata synchronized with ExoPlayer queue
    private final List<JSONObject> activeQueueDescriptors = Collections.synchronizedList(new ArrayList<>());
    private volatile long queueVersion = 1L;

    private final Handler serviceHandler = new Handler(Looper.getMainLooper());

    // Sleep Timer
    private String sleepTimerMode = SLEEP_MODE_OFF;
    private long sleepTimerEndMs = 0L;
    private Runnable sleepTickRunnable = null;
    private String fadeBaselineTrackId = "";

    // Smooth Fade-In / Fade-Out & Bass Ramping
    private Runnable playFadeRunnable = null;
    private Runnable bassRampRunnable = null;

    // Crossfade Orchestration & Background Position Checkpoint
    private boolean crossfadeInProgress = false;
    private String crossfadingFromTrackId = "";
    private Runnable crossfadeMonitorRunnable = null;
    private Runnable crossfadeStepRunnable = null;
    private Runnable positionCheckpointRunnable = null;

    // Background Executor & Artwork Cache
    private final ExecutorService serviceIoExecutor = Executors.newSingleThreadExecutor();
    private final ConcurrentHashMap<String, String> cachedArtworkPaths = new ConcurrentHashMap<>();
    private final Set<String> failedArtworkIds = ConcurrentHashMap.newKeySet();
    private volatile String fallbackArtworkPath = null;

    private final MusicAudioProcessor.VisualizerListener visFrameBridge = (spectrum, wave) -> {
        ServiceEventListener listener = eventListener;
        if (listener != null && visualizerUiVisible && !"off".equals(visualizerMode)) {
            listener.onVisualizerData(spectrum, wave);
        }
    };

    @Nullable
    public static MusicPlaybackService getActiveInstance() {
        return activeInstance;
    }

    public static void setEventListener(@Nullable ServiceEventListener listener) {
        eventListener = listener;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;

        loadPersistedPreferences();

        primaryProcessor = new MusicAudioProcessor(dspConfig);
        primaryProcessor.setVisualizerListener(visFrameBridge);
        player = buildConfiguredExoPlayer(primaryProcessor);
        player.setPlaybackParameters(new PlaybackParameters(savedSpeed, savedPitch));

        activePlayerListener = createPlayerListener();
        player.addListener(activePlayerListener);

        int initialSessionId = player.getAudioSessionId();
        if (initialSessionId != C.AUDIO_SESSION_ID_UNSET && initialSessionId != 0) {
            initAudioEffects(initialSessionId);
        }

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launchIntent.putExtra("openRoute", "/music");

        PendingIntent sessionActivity = PendingIntent.getActivity(
            this,
            2001,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        mediaSession = new MediaLibrarySession.Builder(this, wrapForSession(player), createMediaLibraryCallback())
            .setSessionActivity(sessionActivity)
            .build();

        serviceIoExecutor.execute(() -> {
            ensureFallbackArtworkFile();
            MusicWidgetHelper.updateAllWidgets(this);
        });
    }

    private ExoPlayer buildConfiguredExoPlayer(MusicAudioProcessor processor) {
        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this) {
            @Override
            protected AudioSink buildAudioSink(
                @NonNull Context context,
                boolean enableFloatOutput,
                boolean enableAudioTrackPlaybackParams
            ) {
                return new DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(new AudioProcessor[]{processor})
                    .build();
            }
        }.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER);

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        return new ExoPlayer.Builder(this, renderersFactory)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build();
    }

    private Player.Listener createPlayerListener() {
        return new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                initAudioEffects(audioSessionId);
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updateVisualizerActiveFlag(isPlaying);
                if (!isPlaying) {
                    if (!SLEEP_MODE_OFF.equals(sleepTimerMode)) {
                        sleepFadeFactor = 1.0f;
                    }
                    playFadeFactor = 1.0f;
                    recomputeVolumes();
                    stopCrossfadeMonitor();
                    stopPositionCheckpoint();
                } else {
                    startCrossfadeMonitorIfNeeded();
                    startPositionCheckpoint();
                }
                persistPlaybackSnapshot(false);
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (!playWhenReady
                    && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM
                    && SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode)) {
                    completeSleepStop();
                    return;
                }
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED
                    && (SLEEP_MODE_END_OF_QUEUE.equals(sleepTimerMode) || SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode))) {
                    completeSleepStop();
                    return;
                } else if (playbackState == Player.STATE_READY || playbackState == Player.STATE_ENDED) {
                    persistPlaybackSnapshot(false);
                }
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    cancelCrossfadeInternal();
                }
                if (SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode)
                    && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    completeSleepStop();
                    return;
                }
                if (SLEEP_MODE_END_OF_QUEUE.equals(sleepTimerMode)
                    && player != null
                    && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    Timeline tl = player.getCurrentTimeline();
                    int firstIdx = !tl.isEmpty() ? tl.getFirstWindowIndex(player.getShuffleModeEnabled()) : 0;
                    int idx = player.getCurrentMediaItemIndex();
                    if (idx == firstIdx && !fadeBaselineTrackId.isEmpty()) {
                        completeSleepStop();
                        return;
                    }
                }
                if (mediaItem != null) {
                    ensureNotificationArtworkForItem(mediaItem);
                    applyReplayGainForMediaId(mediaItem.mediaId);
                }
                persistPlaybackSnapshot(false);
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onShuffleModeEnabledChanged(boolean shuffleModeEnabled) {
                persistPlaybackSnapshot(false);
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onRepeatModeChanged(int repeatMode) {
                persistPlaybackSnapshot(false);
                notifyServiceListener();
                MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
            }

            @Override
            public void onPlaybackParametersChanged(@NonNull PlaybackParameters playbackParameters) {
                savedSpeed = playbackParameters.speed;
                savedPitch = playbackParameters.pitch;
                persistPlaybackParameters();
                notifyServiceListener();
            }
        };
    }

    @Nullable
    @Override
    public MediaLibrarySession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (action != null && action.startsWith("com.vidora.player.action.WIDGET_")) {
            handleWidgetCommand(action);
        }
        return super.onStartCommand(intent, flags, startId);
    }

    @Nullable
    public MusicWidgetHelper.WidgetSnapshot getWidgetSnapshot() {
        if (player == null) return null;
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return readWidgetSnapshotOnMainThread();
        }
        final MusicWidgetHelper.WidgetSnapshot[] holder = new MusicWidgetHelper.WidgetSnapshot[1];
        CountDownLatch latch = new CountDownLatch(1);
        serviceHandler.post(() -> {
            try {
                holder[0] = readWidgetSnapshotOnMainThread();
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}
        return holder[0];
    }

    @Nullable
    private MusicWidgetHelper.WidgetSnapshot readWidgetSnapshotOnMainThread() {
        if (player == null) return null;
        int count = player.getMediaItemCount();
        if (count <= 0) {
            return null;
        }
        int idx = Math.max(0, Math.min(player.getCurrentMediaItemIndex(), count - 1));
        MediaItem cur = player.getCurrentMediaItem();
        if (cur == null) return null;
        String trackId = cur.mediaId != null ? cur.mediaId : "";
        String title = cur.mediaMetadata.title != null ? cur.mediaMetadata.title.toString() : "Unknown Track";
        String artist = cur.mediaMetadata.artist != null ? cur.mediaMetadata.artist.toString() : "Unknown Artist";
        String album = cur.mediaMetadata.albumTitle != null ? cur.mediaMetadata.albumTitle.toString() : "";
        String artPath = findExistingArtworkPath(trackId, "");
        return new MusicWidgetHelper.WidgetSnapshot(
            true,
            player.isPlaying(),
            trackId,
            title,
            artist,
            album,
            artPath != null ? artPath : "",
            idx,
            count,
            player.getShuffleModeEnabled(),
            player.getRepeatMode()
        );
    }

    private void handleWidgetCommand(@NonNull String action) {
        serviceHandler.post(() -> {
            if (player == null) return;
            if (player.getMediaItemCount() > 0) {
                executeWidgetPlayerAction(action);
                return;
            }
            serviceIoExecutor.execute(() -> {
                JSObject restored = restoreSavedSession(this, false);
                boolean hasQueue = restored.optBoolean("restored", false);
                if (!hasQueue) {
                    seedQueueFromLibraryForAutoOrWidget();
                }
                serviceHandler.post(() -> executeWidgetPlayerAction(action));
            });
        });
    }

    private void executeWidgetPlayerAction(@NonNull String action) {
        if (player == null) return;
        int count = player.getMediaItemCount();
        if (count == 0) {
            MusicWidgetHelper.updateAllWidgets(this);
            return;
        }
        switch (action) {
            case MusicWidgetHelper.ACTION_WIDGET_PLAY_PAUSE:
                if (player.isPlaying()) {
                    pauseWithFade();
                } else {
                    playWithFade();
                }
                break;
            case MusicWidgetHelper.ACTION_WIDGET_PREV:
                if (player.getCurrentPosition() > 3500L) {
                    player.seekTo(0L);
                } else if (player.hasPreviousMediaItem()) {
                    player.seekToPreviousMediaItem();
                } else {
                    player.seekTo(count - 1, 0L);
                }
                if (!player.isPlaying()) playWithFade();
                break;
            case MusicWidgetHelper.ACTION_WIDGET_NEXT:
                if (player.hasNextMediaItem()) {
                    player.seekToNextMediaItem();
                } else {
                    player.seekTo(0, 0L);
                }
                if (!player.isPlaying()) playWithFade();
                break;
            case MusicWidgetHelper.ACTION_WIDGET_SHUFFLE:
                player.setShuffleModeEnabled(!player.getShuffleModeEnabled());
                break;
            case MusicWidgetHelper.ACTION_WIDGET_REPEAT:
                int curRep = player.getRepeatMode();
                int nextRep = curRep == Player.REPEAT_MODE_OFF
                    ? Player.REPEAT_MODE_ALL
                    : (curRep == Player.REPEAT_MODE_ALL ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
                player.setRepeatMode(nextRep);
                break;
            default:
                break;
        }
        persistPlaybackSnapshot(false);
        notifyServiceListener();
        MusicWidgetHelper.updateAllWidgets(this);
    }

    private boolean seedQueueFromLibraryForAutoOrWidget() {
        List<MusicLibraryBrowserHelper.LibraryTrack> tracks = MusicLibraryBrowserHelper.queryAllTracks(this);
        if (tracks.isEmpty()) return false;
        List<JSONObject> descriptors = new ArrayList<>(tracks.size());
        List<MediaItem> items = new ArrayList<>(tracks.size());
        for (MusicLibraryBrowserHelper.LibraryTrack t : tracks) {
            JSONObject d = t.toQueueDescriptor();
            descriptors.add(d);
            items.add(buildMediaItemFromJson(d));
        }
        activeQueueDescriptors.clear();
        activeQueueDescriptors.addAll(descriptors);
        CountDownLatch latch = new CountDownLatch(1);
        serviceHandler.post(() -> {
            try {
                if (player != null) {
                    player.setMediaItems(items, 0, 0L);
                    player.prepare();
                }
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(1500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}
        persistPlaybackSnapshot(true);
        queueVersion++;
        return true;
    }

    private MediaLibrarySession.Callback createMediaLibraryCallback() {
        return new MediaLibrarySession.Callback() {
            @NonNull
            @Override
            public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(
                @NonNull MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo browser,
                @Nullable LibraryParams params
            ) {
                return Futures.immediateFuture(LibraryResult.ofItem(MusicLibraryBrowserHelper.buildRootMediaItem(), params));
            }

            @NonNull
            @Override
            public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(
                @NonNull MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo browser,
                @NonNull String parentId,
                int page,
                int pageSize,
                @Nullable LibraryParams params
            ) {
                SettableFuture<LibraryResult<ImmutableList<MediaItem>>> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    try {
                        List<MediaItem> all = MusicLibraryBrowserHelper.getChildrenForParent(MusicPlaybackService.this, parentId);
                        List<MediaItem> paged = MusicLibraryBrowserHelper.paginate(all, page, pageSize);
                        future.set(LibraryResult.ofItemList(ImmutableList.copyOf(paged), params));
                    } catch (Exception e) {
                        future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                    }
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<LibraryResult<MediaItem>> onGetItem(
                @NonNull MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo browser,
                @NonNull String mediaId
            ) {
                SettableFuture<LibraryResult<MediaItem>> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    try {
                        MediaItem item = MusicLibraryBrowserHelper.getItemById(MusicPlaybackService.this, mediaId);
                        if (item != null) {
                            future.set(LibraryResult.ofItem(item, null));
                        } else {
                            future.set(LibraryResult.ofError(SessionError.ERROR_BAD_VALUE));
                        }
                    } catch (Exception e) {
                        future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                    }
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<LibraryResult<Void>> onSearch(
                @NonNull MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo browser,
                @NonNull String query,
                @Nullable LibraryParams params
            ) {
                SettableFuture<LibraryResult<Void>> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    try {
                        List<MediaItem> results = MusicLibraryBrowserHelper.searchLibrary(MusicPlaybackService.this, query);
                        if (lastAutoSearchResults.size() >= 12) {
                            lastAutoSearchResults.clear();
                        }
                        lastAutoSearchResults.put(query, results);
                        session.notifySearchResultChanged(browser, query, results.size(), params);
                        future.set(LibraryResult.ofVoid());
                    } catch (Exception e) {
                        future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                    }
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetSearchResult(
                @NonNull MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo browser,
                @NonNull String query,
                int page,
                int pageSize,
                @Nullable LibraryParams params
            ) {
                SettableFuture<LibraryResult<ImmutableList<MediaItem>>> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    try {
                        List<MediaItem> cached = lastAutoSearchResults.get(query);
                        if (cached == null) {
                            cached = MusicLibraryBrowserHelper.searchLibrary(MusicPlaybackService.this, query);
                            lastAutoSearchResults.put(query, cached);
                        }
                        List<MediaItem> paged = MusicLibraryBrowserHelper.paginate(cached, page, pageSize);
                        future.set(LibraryResult.ofItemList(ImmutableList.copyOf(paged), params));
                    } catch (Exception e) {
                        future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                    }
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(
                @NonNull MediaSession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull List<MediaItem> mediaItems,
                int startIndex,
                long startPositionMs
            ) {
                // If an internal caller (like MusicPlayerPlugin) passed complete localConfiguration URIs, forward intact
                if (!mediaItems.isEmpty() && mediaItems.get(0).localConfiguration != null) {
                    return Futures.immediateFuture(
                        new MediaSession.MediaItemsWithStartPosition(mediaItems, startIndex, startPositionMs)
                    );
                }

                SettableFuture<MediaSession.MediaItemsWithStartPosition> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    try {
                        MusicLibraryBrowserHelper.ResolvedPlaybackRequest resolved =
                            MusicLibraryBrowserHelper.resolvePlaybackRequest(MusicPlaybackService.this, mediaItems);
                        if (resolved.queueDescriptors.isEmpty()) {
                            future.setException(new IllegalArgumentException("No matching local music found"));
                            return;
                        }
                        List<MediaItem> exoItems = new ArrayList<>(resolved.queueDescriptors.size());
                        for (JSONObject desc : resolved.queueDescriptors) {
                            exoItems.add(buildMediaItemFromJson(desc));
                        }
                        activeQueueDescriptors.clear();
                        activeQueueDescriptors.addAll(resolved.queueDescriptors);
                        queueVersion++;
                        int finalStartIdx = startIndex >= 0 && startIndex < exoItems.size()
                            ? startIndex
                            : resolved.startIndex;
                        long finalPos = startPositionMs != C.TIME_UNSET ? Math.max(0L, startPositionMs) : 0L;
                        persistPlaybackSnapshot(true);
                        serviceHandler.post(() -> {
                            notifyServiceListener();
                            MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
                        });
                        future.set(new MediaSession.MediaItemsWithStartPosition(exoItems, finalStartIdx, finalPos));
                    } catch (Exception e) {
                        future.setException(e);
                    }
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<List<MediaItem>> onAddMediaItems(
                @NonNull MediaSession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull List<MediaItem> mediaItems
            ) {
                if (!mediaItems.isEmpty() && mediaItems.get(0).localConfiguration != null) {
                    return Futures.immediateFuture(mediaItems);
                }
                SettableFuture<List<MediaItem>> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    MusicLibraryBrowserHelper.ResolvedPlaybackRequest resolved =
                        MusicLibraryBrowserHelper.resolvePlaybackRequest(MusicPlaybackService.this, mediaItems);
                    List<MediaItem> exoItems = new ArrayList<>();
                    for (JSONObject desc : resolved.queueDescriptors) {
                        exoItems.add(buildMediaItemFromJson(desc));
                    }
                    future.set(exoItems);
                });
                return future;
            }

            @NonNull
            @Override
            public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(
                @NonNull MediaSession session,
                @NonNull MediaSession.ControllerInfo controller
            ) {
                SettableFuture<MediaSession.MediaItemsWithStartPosition> future = SettableFuture.create();
                serviceIoExecutor.execute(() -> {
                    JSObject restored = restoreSavedSession(MusicPlaybackService.this, false);
                    List<MediaItem> exoItems = new ArrayList<>();
                    int idx = 0;
                    long posMs = 0L;
                    if (restored.optBoolean("restored", false)) {
                        synchronized (activeQueueDescriptors) {
                            for (JSONObject desc : activeQueueDescriptors) {
                                exoItems.add(buildMediaItemFromJson(desc));
                            }
                        }
                        idx = Math.max(0, Math.min(restored.optInt("currentIndex", 0), Math.max(0, exoItems.size() - 1)));
                        posMs = Math.max(0L, Math.round(restored.optDouble("position", 0.0) * 1000.0));
                    } else if (seedQueueFromLibraryForAutoOrWidget()) {
                        synchronized (activeQueueDescriptors) {
                            for (JSONObject desc : activeQueueDescriptors) {
                                exoItems.add(buildMediaItemFromJson(desc));
                            }
                        }
                    }
                    if (exoItems.isEmpty()) {
                        future.setException(new IllegalStateException("No playable music tracks in library"));
                    } else {
                        future.set(new MediaSession.MediaItemsWithStartPosition(exoItems, idx, posMs));
                    }
                });
                return future;
            }
        };
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        cancelPlayFade();
        cancelCrossfadeInternal();
        persistPlaybackSnapshot(true);
        Player currentPlayer = mediaSession != null ? mediaSession.getPlayer() : null;
        if (currentPlayer == null
            || !currentPlayer.getPlayWhenReady()
            || currentPlayer.getMediaItemCount() == 0
            || currentPlayer.getPlaybackState() == Player.STATE_ENDED) {
            stopSelf();
        }
    }

    // =========================================================
    // CENTRALIZED VOLUME ORCHESTRATION (ANTI-CONFLICT MIXER)
    // =========================================================

    private void recomputeVolumes() {
        if (player != null) {
            float primaryVol = clampFloat(sleepFadeFactor * playFadeFactor * crossfadeOutgoingFactor, 0.0f, 1.0f);
            player.setVolume(primaryVol);
        }
        if (crossfadeInProgress && secondaryPlayer != null) {
            float secVol = clampFloat(sleepFadeFactor * crossfadeIncomingFactor, 0.0f, 1.0f);
            secondaryPlayer.setVolume(secVol);
        }
    }

    // =========================================================
    // FADE IN / FADE OUT & SAFE SKIP CONTROLS
    // =========================================================

    private Player wrapForSession(ExoPlayer target) {
        return new ForwardingPlayer(target) {
            @Override
            public void seekToDefaultPosition() {
                if (getPlaybackState() == Player.STATE_ENDED && getMediaItemCount() > 0) {
                    seekToRestartIndex(this);
                } else {
                    super.seekToDefaultPosition();
                }
            }

            @Override
            public void play() {
                if (getPlaybackState() == Player.STATE_ENDED && getMediaItemCount() > 0) {
                    seekToRestartIndex(this);
                }
                super.play();
            }
        };
    }

    private static void seekToRestartIndex(Player p) {
        Timeline tl = p.getCurrentTimeline();
        int restartIdx = (tl != null && !tl.isEmpty())
            ? tl.getFirstWindowIndex(p.getShuffleModeEnabled())
            : 0;
        if (restartIdx < 0 || restartIdx >= p.getMediaItemCount()) {
            restartIdx = 0;
        }
        p.seekTo(restartIdx, 0L);
    }

    public void playWithFade() {
        Runnable task = () -> {
            if (player == null) return;
            cancelPlayFade();
            if (player.getPlaybackState() == Player.STATE_ENDED && player.getMediaItemCount() > 0) {
                seekToRestartIndex(player);
            }
            if (!fadeInOutEnabled || fadeDurationMs <= 50) {
                playFadeFactor = 1.0f;
                recomputeVolumes();
                player.play();
                return;
            }
            playFadeFactor = 0.05f;
            recomputeVolumes();
            player.play();

            final long startMs = System.currentTimeMillis();
            final int dur = Math.max(150, Math.min(3000, fadeDurationMs));
            playFadeRunnable = new Runnable() {
                @Override
                public void run() {
                    if (player == null || !player.isPlaying()) {
                        playFadeFactor = 1.0f;
                        recomputeVolumes();
                        return;
                    }
                    long elapsed = System.currentTimeMillis() - startMs;
                    float frac = Math.min(1.0f, (float) elapsed / dur);
                    playFadeFactor = 0.05f + 0.95f * frac;
                    recomputeVolumes();
                    if (frac < 1.0f) {
                        serviceHandler.postDelayed(this, 35L);
                    } else {
                        playFadeRunnable = null;
                    }
                }
            };
            serviceHandler.postDelayed(playFadeRunnable, 35L);
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run();
        } else {
            serviceHandler.post(task);
        }
    }

    public void pauseWithFade() {
        serviceHandler.post(() -> {
            if (player == null) return;
            cancelPlayFade();
            cancelCrossfadeInternal();
            if (!fadeInOutEnabled || fadeDurationMs <= 50 || !player.isPlaying()) {
                playFadeFactor = 1.0f;
                recomputeVolumes();
                player.pause();
                return;
            }
            final long startMs = System.currentTimeMillis();
            final int dur = Math.max(150, Math.min(2500, fadeDurationMs));
            playFadeRunnable = new Runnable() {
                @Override
                public void run() {
                    if (player == null) return;
                    long elapsed = System.currentTimeMillis() - startMs;
                    float frac = Math.min(1.0f, (float) elapsed / dur);
                    playFadeFactor = Math.max(0.03f, 1.0f - 0.97f * frac);
                    recomputeVolumes();
                    if (frac < 1.0f) {
                        serviceHandler.postDelayed(this, 35L);
                    } else {
                        playFadeRunnable = null;
                        player.pause();
                        playFadeFactor = 1.0f;
                        recomputeVolumes();
                    }
                }
            };
            serviceHandler.postDelayed(playFadeRunnable, 35L);
        });
    }

    private void cancelPlayFade() {
        if (playFadeRunnable != null) {
            serviceHandler.removeCallbacks(playFadeRunnable);
            playFadeRunnable = null;
        }
        playFadeFactor = 1.0f;
        recomputeVolumes();
    }

    public void seekByDeltaSeconds(int deltaSeconds) {
        serviceHandler.post(() -> {
            if (player == null || player.getMediaItemCount() == 0) return;
            cancelCrossfadeInternal();
            long posMs = Math.max(0L, player.getCurrentPosition());
            long durMs = player.getDuration();
            long targetMs = posMs + (deltaSeconds * 1000L);
            if (targetMs < 0L) targetMs = 0L;
            if (durMs > 0L && durMs != C.TIME_UNSET && targetMs > durMs) {
                targetMs = Math.max(0L, durMs - 500L);
            }
            player.seekTo(targetMs);
            persistPlaybackSnapshot(false);
            notifyServiceListener();
        });
    }

    public int getSkipBackwardSec() {
        return skipBackwardSec;
    }

    public int getSkipForwardSec() {
        return skipForwardSec;
    }

    // =========================================================
    // SAFE DUAL-PLAYER CROSSFADE ORCHESTRATION
    // =========================================================

    private void startCrossfadeMonitorIfNeeded() {
        stopCrossfadeMonitor();
        if (!crossfadeEnabled || crossfadeDurationSec <= 0 || player == null || !player.isPlaying()) {
            return;
        }
        crossfadeMonitorRunnable = new Runnable() {
            @Override
            public void run() {
                if (!crossfadeEnabled || crossfadeDurationSec <= 0 || player == null || !player.isPlaying()) {
                    return;
                }
                if (!crossfadeInProgress && !SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode)) {
                    maybeStartCrossfadeTransition();
                }
                serviceHandler.postDelayed(this, 250L);
            }
        };
        serviceHandler.postDelayed(crossfadeMonitorRunnable, 250L);
    }

    private void stopCrossfadeMonitor() {
        if (crossfadeMonitorRunnable != null) {
            serviceHandler.removeCallbacks(crossfadeMonitorRunnable);
            crossfadeMonitorRunnable = null;
        }
    }

    private void maybeStartCrossfadeTransition() {
        if (player == null || crossfadeInProgress) return;
        Timeline tl = player.getCurrentTimeline();
        if (tl.isEmpty()) return;

        int curIdx = player.getCurrentMediaItemIndex();
        int nextIdx = tl.getNextWindowIndex(curIdx, player.getRepeatMode(), player.getShuffleModeEnabled());
        if (nextIdx == C.INDEX_UNSET || nextIdx < 0 || nextIdx >= player.getMediaItemCount()) {
            return;
        }
        if (player.getRepeatMode() == Player.REPEAT_MODE_ONE) {
            return;
        }

        long durMs = player.getDuration();
        long posMs = player.getCurrentPosition();
        long cfMs = crossfadeDurationSec * 1000L;
        // Skip crossfade cleanly on short tracks (< 2.5x crossfade window)
        if (durMs <= 0 || durMs == C.TIME_UNSET || durMs < (long) (cfMs * 2.5)) {
            return;
        }

        long remMs = durMs - posMs;
        MediaItem curItem = player.getCurrentMediaItem();
        String curId = curItem != null ? curItem.mediaId : "";
        if (remMs <= cfMs && remMs > 800L && !curId.equals(crossfadingFromTrackId)) {
            beginDualPlayerCrossfade(nextIdx, remMs, curId);
        }
    }

    private void beginDualPlayerCrossfade(int nextIdx, long fadeMs, String curTrackId) {
        if (player == null) return;
        List<MediaItem> queueCopy = new ArrayList<>();
        int count = player.getMediaItemCount();
        for (int i = 0; i < count; i++) {
            queueCopy.add(player.getMediaItemAt(i));
        }
        if (nextIdx < 0 || nextIdx >= queueCopy.size()) return;

        if (secondaryPlayer == null) {
            secondaryProcessor = new MusicAudioProcessor(dspConfig);
            secondaryPlayer = buildConfiguredExoPlayer(secondaryProcessor);
        }

        crossfadeInProgress = true;
        crossfadingFromTrackId = curTrackId;
        crossfadeOutgoingFactor = 1.0f;
        crossfadeIncomingFactor = 0.0f;

        secondaryPlayer.setPlaybackParameters(player.getPlaybackParameters());
        secondaryPlayer.setShuffleModeEnabled(player.getShuffleModeEnabled());
        secondaryPlayer.setRepeatMode(player.getRepeatMode());
        secondaryPlayer.setMediaItems(queueCopy, nextIdx, 0L);
        secondaryPlayer.setVolume(0.0f);
        secondaryPlayer.prepare();
        secondaryPlayer.play();

        final long totalFadeMs = Math.max(1000L, fadeMs);
        final long startTime = System.currentTimeMillis();

        if (crossfadeStepRunnable != null) {
            serviceHandler.removeCallbacks(crossfadeStepRunnable);
        }
        crossfadeStepRunnable = new Runnable() {
            @Override
            public void run() {
                if (!crossfadeInProgress || player == null || secondaryPlayer == null || !player.isPlaying()) {
                    cancelCrossfadeInternal();
                    return;
                }
                long elapsed = System.currentTimeMillis() - startTime;
                float t = Math.min(1.0f, (float) elapsed / totalFadeMs);
                // Equal-power fade curves keep perceived loudness constant without dips or jumps
                crossfadeOutgoingFactor = (float) Math.cos(t * Math.PI * 0.5);
                crossfadeIncomingFactor = (float) Math.sin(t * Math.PI * 0.5);
                recomputeVolumes();

                if (t < 1.0f) {
                    serviceHandler.postDelayed(this, 50L);
                } else {
                    completeDualPlayerCrossfadeSwap();
                }
            }
        };
        serviceHandler.postDelayed(crossfadeStepRunnable, 50L);
    }

    private void completeDualPlayerCrossfadeSwap() {
        if (player == null || secondaryPlayer == null) {
            cancelCrossfadeInternal();
            return;
        }
        ExoPlayer outgoing = player;
        ExoPlayer incoming = secondaryPlayer;
        MusicAudioProcessor outgoingProc = primaryProcessor;
        MusicAudioProcessor incomingProc = secondaryProcessor;

        // Swap visualizer listener strictly to the new active processor
        outgoingProc.setVisualizerListener(null);
        incomingProc.setVisualizerListener(visFrameBridge);

        outgoing.removeListener(activePlayerListener);
        outgoing.pause();
        outgoing.stop();
        outgoing.clearMediaItems();

        player = incoming;
        primaryProcessor = incomingProc;
        secondaryPlayer = outgoing;
        secondaryProcessor = outgoingProc;

        player.addListener(activePlayerListener);
        if (mediaSession != null) {
            mediaSession.setPlayer(wrapForSession(player));
        }

        crossfadeInProgress = false;
        crossfadingFromTrackId = "";
        crossfadeOutgoingFactor = 1.0f;
        crossfadeIncomingFactor = 0.0f;
        recomputeVolumes();

        int newSid = player.getAudioSessionId();
        if (newSid != C.AUDIO_SESSION_ID_UNSET && newSid != 0) {
            initAudioEffects(newSid);
        }
        MediaItem curItem = player.getCurrentMediaItem();
        if (curItem != null) {
            ensureNotificationArtworkForItem(curItem);
            applyReplayGainForMediaId(curItem.mediaId);
        }
        persistPlaybackSnapshot(false);
        notifyServiceListener();
    }

    public void cancelCrossfadeInternal() {
        if (crossfadeStepRunnable != null) {
            serviceHandler.removeCallbacks(crossfadeStepRunnable);
            crossfadeStepRunnable = null;
        }
        crossfadeInProgress = false;
        crossfadingFromTrackId = "";
        crossfadeOutgoingFactor = 1.0f;
        crossfadeIncomingFactor = 0.0f;
        if (secondaryPlayer != null) {
            try {
                secondaryPlayer.pause();
                secondaryPlayer.stop();
                secondaryPlayer.clearMediaItems();
            } catch (Exception ignored) {}
            if (!crossfadeEnabled || crossfadeDurationSec <= 0) {
                try {
                    secondaryPlayer.release();
                } catch (Exception ignored) {}
                secondaryPlayer = null;
                secondaryProcessor = null;
            }
        }
        recomputeVolumes();
    }

    // =========================================================
    // REPLAYGAIN METADATA APPLICATION
    // =========================================================

    public void applyReplayGainForMediaId(@Nullable String trackId) {
        if (RG_MODE_OFF.equals(replayGainMode) || trackId == null || trackId.isEmpty()) {
            if (dspConfig.replayGainActive || dspConfig.replayGainDb != 0f) {
                dspConfig.replayGainActive = false;
                dspConfig.replayGainDb = 0f;
                dspConfig.replayGainPeak = 1.0f;
                dspConfig.bumpVersion();
            }
            return;
        }

        String foundUri = "";
        String foundPath = "";
        synchronized (activeQueueDescriptors) {
            for (JSONObject desc : activeQueueDescriptors) {
                if (trackId.equals(desc.optString("id", ""))) {
                    foundUri = desc.optString("uri", "");
                    foundPath = desc.optString("path", "");
                    break;
                }
            }
        }
        final String uri = foundUri;
        final String path = foundPath;
        final String modeSnapshot = replayGainMode;

        serviceIoExecutor.execute(() -> {
            MusicReplayGainHelper.ReplayGainInfo info = replayGainHelper.getOrExtract(this, trackId, uri, path);
            boolean hasAnyGain = info.hasTrackGain || info.hasAlbumGain;
            if (!hasAnyGain || RG_MODE_OFF.equals(modeSnapshot)) {
                dspConfig.replayGainActive = false;
                dspConfig.replayGainDb = 0f;
                dspConfig.replayGainPeak = 1.0f;
            } else if (RG_MODE_ALBUM.equals(modeSnapshot) && info.hasAlbumGain) {
                dspConfig.replayGainActive = true;
                dspConfig.replayGainDb = info.albumGainDb;
                dspConfig.replayGainPeak = info.albumPeak;
            } else {
                dspConfig.replayGainActive = info.hasTrackGain;
                dspConfig.replayGainDb = info.trackGainDb;
                dspConfig.replayGainPeak = info.trackPeak;
            }
            dspConfig.bumpVersion();
        });
    }

    // =========================================================
    // PLAYBACK & QUEUE SNAPSHOT PERSISTENCE + RECOVERY
    // =========================================================

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private void loadPersistedPreferences() {
        try {
            SharedPreferences sp = prefs();
            dspConfig.eqEnabled = sp.getBoolean(KEY_EQ_ENABLED, false);
            currentPresetName = sp.getString(KEY_EQ_PRESET_NAME, "Flat");
            dspConfig.preampDb = clampFloat(sp.getFloat(KEY_EQ_PREAMP_DB, 0f), -12f, 12f);

            String rawBands = sp.getString(KEY_EQ_10_BANDS, null);
            if (rawBands != null && !rawBands.trim().isEmpty()) {
                String[] parts = rawBands.split(",");
                for (int i = 0; i < Math.min(parts.length, MusicAudioProcessor.NUM_BANDS); i++) {
                    int val = Integer.parseInt(parts[i].trim());
                    dspConfig.bandLevelsMb[i] = Math.max(
                        MusicAudioProcessor.MIN_BAND_MB,
                        Math.min(MusicAudioProcessor.MAX_BAND_MB, val)
                    );
                }
            }

            customProfilesJson = sp.getString(KEY_EQ_PROFILES_JSON, "[]");
            targetBassStrength = Math.max(0, Math.min(1000, sp.getInt(KEY_BASS_STRENGTH, 0)));
            appliedBassStrength = targetBassStrength;
            bassBoostEnabled = sp.getBoolean(KEY_BASS_ENABLED, dspConfig.eqEnabled && targetBassStrength > 0);
            virtualizerStrength = Math.max(0, Math.min(1000, sp.getInt(KEY_VIRT_STRENGTH, 0)));
            virtualizerEnabled = sp.getBoolean(KEY_VIRT_ENABLED, false);

            replayGainMode = sp.getString(KEY_REPLAYGAIN_MODE, RG_MODE_OFF);
            dspConfig.monoEnabled = sp.getBoolean(KEY_MONO_ENABLED, false);
            dspConfig.balance = clampFloat(sp.getFloat(KEY_BALANCE, 0f), -1f, 1f);

            fadeInOutEnabled = sp.getBoolean(KEY_FADE_ENABLED, false);
            fadeDurationMs = Math.max(150, Math.min(2500, sp.getInt(KEY_FADE_DURATION_MS, 600)));
            crossfadeEnabled = sp.getBoolean(KEY_CROSSFADE_ENABLED, false);
            crossfadeDurationSec = Math.max(0, Math.min(12, sp.getInt(KEY_CROSSFADE_SEC, 4)));
            skipBackwardSec = validateSkipInterval(sp.getInt(KEY_SKIP_BACK_SEC, 10));
            skipForwardSec = validateSkipInterval(sp.getInt(KEY_SKIP_FWD_SEC, 10));
            visualizerMode = sp.getString(KEY_VIS_MODE, "bars");

            savedSpeed = clampFloat(sp.getFloat(KEY_SPEED, 1.0f), 0.5f, 2.0f);
            savedPitch = clampFloat(sp.getFloat(KEY_PITCH, 1.0f), 0.5f, 2.0f);
            autoResumeOnLaunch = sp.getBoolean(KEY_AUTO_RESUME_ON_LAUNCH, false);
            dspConfig.bumpVersion();
        } catch (Exception e) {
            Log.w(TAG, "Failed reading persisted DSP prefs: " + e.getMessage());
        }
    }

    private static int validateSkipInterval(int sec) {
        if (sec == 5 || sec == 10 || sec == 15 || sec == 30) return sec;
        return 10;
    }

    private void persistDspPreferences() {
        try {
            SharedPreferences.Editor ed = prefs().edit();
            ed.putBoolean(KEY_EQ_ENABLED, dspConfig.eqEnabled);
            ed.putString(KEY_EQ_PRESET_NAME, currentPresetName);
            ed.putFloat(KEY_EQ_PREAMP_DB, dspConfig.preampDb);

            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < MusicAudioProcessor.NUM_BANDS; i++) {
                if (i > 0) sb.append(',');
                sb.append(dspConfig.bandLevelsMb[i]);
            }
            ed.putString(KEY_EQ_10_BANDS, sb.toString());
            ed.putString(KEY_EQ_PROFILES_JSON, customProfilesJson);

            ed.putBoolean(KEY_BASS_ENABLED, bassBoostEnabled);
            ed.putInt(KEY_BASS_STRENGTH, targetBassStrength);
            ed.putBoolean(KEY_VIRT_ENABLED, virtualizerEnabled);
            ed.putInt(KEY_VIRT_STRENGTH, virtualizerStrength);
            ed.putString(KEY_REPLAYGAIN_MODE, replayGainMode);
            ed.putBoolean(KEY_MONO_ENABLED, dspConfig.monoEnabled);
            ed.putFloat(KEY_BALANCE, dspConfig.balance);
            ed.putBoolean(KEY_FADE_ENABLED, fadeInOutEnabled);
            ed.putInt(KEY_FADE_DURATION_MS, fadeDurationMs);
            ed.putBoolean(KEY_CROSSFADE_ENABLED, crossfadeEnabled);
            ed.putInt(KEY_CROSSFADE_SEC, crossfadeDurationSec);
            ed.putInt(KEY_SKIP_BACK_SEC, skipBackwardSec);
            ed.putInt(KEY_SKIP_FWD_SEC, skipForwardSec);
            ed.putString(KEY_VIS_MODE, visualizerMode);
            ed.apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed persisting DSP prefs: " + e.getMessage());
        }
    }

    private void persistPlaybackParameters() {
        try {
            prefs().edit()
                .putFloat(KEY_SPEED, savedSpeed)
                .putFloat(KEY_PITCH, savedPitch)
                .apply();
        } catch (Exception ignored) {}
    }

    public long getQueueVersion() {
        return queueVersion;
    }

    public JSArray getActiveQueueSnapshotJson() {
        JSArray arr = new JSArray();
        synchronized (activeQueueDescriptors) {
            for (JSONObject desc : activeQueueDescriptors) {
                arr.put(desc);
            }
        }
        return arr;
    }

    public void setActiveQueueDescriptors(List<JSONObject> descriptors) {
        activeQueueDescriptors.clear();
        if (descriptors != null) {
            activeQueueDescriptors.addAll(descriptors);
        }
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    public void appendQueueDescriptors(List<JSONObject> descriptors) {
        if (descriptors == null || descriptors.isEmpty()) return;
        activeQueueDescriptors.addAll(descriptors);
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    public void insertQueueDescriptors(int index, List<JSONObject> descriptors) {
        if (descriptors == null || descriptors.isEmpty()) return;
        synchronized (activeQueueDescriptors) {
            int safeIdx = Math.max(0, Math.min(index, activeQueueDescriptors.size()));
            activeQueueDescriptors.addAll(safeIdx, descriptors);
        }
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    public void removeQueueDescriptorAt(int index) {
        synchronized (activeQueueDescriptors) {
            if (index >= 0 && index < activeQueueDescriptors.size()) {
                activeQueueDescriptors.remove(index);
            }
        }
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    public void moveQueueDescriptor(int fromIndex, int toIndex) {
        synchronized (activeQueueDescriptors) {
            int size = activeQueueDescriptors.size();
            if (fromIndex < 0 || fromIndex >= size || toIndex < 0 || toIndex >= size || fromIndex == toIndex) {
                return;
            }
            JSONObject item = activeQueueDescriptors.remove(fromIndex);
            activeQueueDescriptors.add(toIndex, item);
        }
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    public void clearQueueDescriptors() {
        activeQueueDescriptors.clear();
        queueVersion++;
        persistPlaybackSnapshot(true);
        MusicWidgetHelper.updateAllWidgets(this);
    }

    private void startPositionCheckpoint() {
        stopPositionCheckpoint();
        positionCheckpointRunnable = new Runnable() {
            @Override
            public void run() {
                if (player != null && player.isPlaying()) {
                    persistPlaybackSnapshot(false);
                    serviceHandler.postDelayed(this, 15_000L);
                }
            }
        };
        serviceHandler.postDelayed(positionCheckpointRunnable, 15_000L);
    }

    private void stopPositionCheckpoint() {
        if (positionCheckpointRunnable != null) {
            serviceHandler.removeCallbacks(positionCheckpointRunnable);
            positionCheckpointRunnable = null;
        }
    }

    public void persistPositionIfNeeded() {
        long now = System.currentTimeMillis();
        if (now - lastPositionPersistMs >= POSITION_SAVE_INTERVAL_MS) {
            persistPlaybackSnapshot(false);
        }
    }

    public void persistPlaybackSnapshot(boolean forceSync) {
        if (player == null) return;
        final int itemCount = player.getMediaItemCount();
        final int curIdx = player.getCurrentMediaItemIndex();
        final MediaItem curItem = player.getCurrentMediaItem();
        final String curTrackId = curItem != null ? curItem.mediaId : "";
        final long posMs = Math.max(0L, player.getCurrentPosition());
        final boolean shuffle = player.getShuffleModeEnabled();
        final int repeat = player.getRepeatMode();
        final boolean isPlayingNow = player.isPlaying();
        final PlaybackParameters params = player.getPlaybackParameters();

        final List<JSONObject> snapshotList;
        synchronized (activeQueueDescriptors) {
            snapshotList = new ArrayList<>(activeQueueDescriptors);
        }

        lastPositionPersistMs = System.currentTimeMillis();

        Runnable writeTask = () -> {
            try {
                SharedPreferences.Editor ed = prefs().edit();
                int persistedIndex = curIdx;

                if (!snapshotList.isEmpty() && itemCount > 0) {
                    int total = snapshotList.size();
                    int maxKeep = 500;
                    int safeCur = Math.max(0, Math.min(curIdx, total - 1));
                    int windowStart = total > maxKeep
                        ? Math.max(0, Math.min(safeCur - (maxKeep / 2), total - maxKeep))
                        : 0;
                    int windowEnd = Math.min(total, windowStart + maxKeep);
                    persistedIndex = safeCur - windowStart;

                    JSONArray arr = new JSONArray();
                    for (int i = windowStart; i < windowEnd; i++) {
                        arr.put(snapshotList.get(i));
                    }
                    ed.putString(KEY_QUEUE_JSON, arr.toString());
                } else if (itemCount == 0) {
                    ed.remove(KEY_QUEUE_JSON);
                }

                ed.putInt(KEY_CURRENT_INDEX, persistedIndex);
                ed.putString(KEY_CURRENT_TRACK_ID, curTrackId);
                ed.putLong(KEY_POSITION_MS, posMs);
                ed.putBoolean(KEY_SHUFFLE, shuffle);
                ed.putInt(KEY_REPEAT, repeat);
                ed.putFloat(KEY_SPEED, params.speed);
                ed.putFloat(KEY_PITCH, params.pitch);
                ed.putBoolean(KEY_LAST_PLAYING, isPlayingNow);

                if (forceSync) {
                    ed.commit();
                } else {
                    ed.apply();
                }
            } catch (Exception e) {
                Log.w(TAG, "persistPlaybackSnapshot failed: " + e.getMessage());
            }
        };

        if (forceSync) {
            writeTask.run();
        } else {
            serviceIoExecutor.execute(writeTask);
        }
    }

    public synchronized void setAutoResumeOnLaunch(boolean enabled) {
        autoResumeOnLaunch = enabled;
        prefs().edit().putBoolean(KEY_AUTO_RESUME_ON_LAUNCH, enabled).apply();
    }

    public boolean isAutoResumeOnLaunchEnabled() {
        return autoResumeOnLaunch;
    }

    public JSObject restoreSavedSession(Context context, @Nullable Boolean autoResumeOverride) {
        if (autoResumeOverride != null) {
            setAutoResumeOnLaunch(autoResumeOverride);
        }
        JSObject result = new JSObject();
        if (player == null) {
            result.put("restored", false);
            result.put("queue", new JSArray());
            return result;
        }

        // Check live ExoPlayer state strictly on the main application thread
        CountDownLatch liveLatch = new CountDownLatch(1);
        final int[] liveCount = new int[]{0};
        final int[] liveIdx = new int[]{0};
        final long[] livePos = new long[]{0L};
        serviceHandler.post(() -> {
            try {
                if (player != null) {
                    liveCount[0] = player.getMediaItemCount();
                    if (liveCount[0] > 0) {
                        liveIdx[0] = Math.max(0, player.getCurrentMediaItemIndex());
                        livePos[0] = Math.max(0L, player.getCurrentPosition());
                    }
                }
            } finally {
                liveLatch.countDown();
            }
        });
        try {
            liveLatch.await(1000, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}

        if (liveCount[0] > 0) {
            JSArray currentQueue = new JSArray();
            synchronized (activeQueueDescriptors) {
                for (JSONObject obj : activeQueueDescriptors) {
                    currentQueue.put(obj);
                }
            }
            result.put("restored", true);
            result.put("liveSession", true);
            result.put("queue", currentQueue);
            result.put("currentIndex", liveIdx[0]);
            result.put("position", livePos[0] / 1000.0);
            result.put("droppedMissingCount", 0);
            result.put("autoResumeOnLaunch", autoResumeOnLaunch);
            return result;
        }

        if (sessionRestored) {
            result.put("restored", false);
            result.put("queue", new JSArray());
            return result;
        }
        sessionRestored = true;

        SharedPreferences sp = prefs();
        String rawQueue = sp.getString(KEY_QUEUE_JSON, null);
        if (rawQueue == null || rawQueue.trim().isEmpty()) {
            result.put("restored", false);
            result.put("queue", new JSArray());
            result.put("autoResumeOnLaunch", autoResumeOnLaunch);
            return result;
        }

        try {
            JSONArray rawArr = new JSONArray(rawQueue);
            String savedTrackId = sp.getString(KEY_CURRENT_TRACK_ID, "");
            int savedIndex = Math.max(0, sp.getInt(KEY_CURRENT_INDEX, 0));
            long savedPosMs = Math.max(0L, sp.getLong(KEY_POSITION_MS, 0L));
            boolean savedShuffle = sp.getBoolean(KEY_SHUFFLE, false);
            int savedRepeat = sp.getInt(KEY_REPEAT, Player.REPEAT_MODE_OFF);
            float speed = clampFloat(sp.getFloat(KEY_SPEED, 1.0f), 0.5f, 2.0f);
            float pitch = clampFloat(sp.getFloat(KEY_PITCH, 1.0f), 0.5f, 2.0f);
            boolean lastWasPlaying = sp.getBoolean(KEY_LAST_PLAYING, false);

            List<JSONObject> validDescriptors = new ArrayList<>();
            List<MediaItem> validItems = new ArrayList<>();
            int droppedCount = 0;
            int resolvedIndex = -1;
            int exactIndexMatch = -1;

            for (int i = 0; i < rawArr.length(); i++) {
                JSONObject obj = rawArr.optJSONObject(i);
                if (obj == null) continue;
                String id = obj.optString("id", "");
                String uriStr = obj.optString("uri", "");
                String pathStr = obj.optString("path", "");

                if (!isAudioResourceAccessible(context, uriStr, pathStr)) {
                    droppedCount++;
                    continue;
                }

                int nextValidPos = validDescriptors.size();
                if (!savedTrackId.isEmpty() && savedTrackId.equals(id)) {
                    if (i == savedIndex) {
                        exactIndexMatch = nextValidPos;
                    } else if (resolvedIndex < 0) {
                        resolvedIndex = nextValidPos;
                    }
                } else if (resolvedIndex < 0 && i == savedIndex) {
                    resolvedIndex = nextValidPos;
                }

                validDescriptors.add(obj);
                validItems.add(buildMediaItemFromJson(obj));
            }
            if (exactIndexMatch >= 0) {
                resolvedIndex = exactIndexMatch;
            }

            if (validItems.isEmpty()) {
                sp.edit().remove(KEY_QUEUE_JSON).remove(KEY_CURRENT_TRACK_ID).apply();
                result.put("restored", false);
                result.put("droppedMissingCount", droppedCount);
                result.put("queue", new JSArray());
                result.put("autoResumeOnLaunch", autoResumeOnLaunch);
                return result;
            }

            if (resolvedIndex < 0 || resolvedIndex >= validItems.size()) {
                resolvedIndex = Math.min(savedIndex, validItems.size() - 1);
                savedPosMs = 0L;
            }

            final int finalIdx = Math.max(0, resolvedIndex);
            final long finalPos = Math.max(0L, savedPosMs);

            activeQueueDescriptors.clear();
            activeQueueDescriptors.addAll(validDescriptors);

            CountDownLatch applyLatch = new CountDownLatch(1);
            serviceHandler.post(() -> {
                try {
                    if (player != null) {
                        player.setShuffleModeEnabled(savedShuffle);
                        player.setRepeatMode(savedRepeat);
                        player.setPlaybackParameters(new PlaybackParameters(speed, pitch));
                        player.setMediaItems(validItems, finalIdx, finalPos);
                        player.prepare();
                        if (autoResumeOnLaunch && lastWasPlaying) {
                            player.play();
                        }
                        MediaItem activeItem = validItems.get(finalIdx);
                        ensureNotificationArtworkForItem(activeItem);
                        applyReplayGainForMediaId(activeItem.mediaId);
                        notifyServiceListener();
                    }
                } finally {
                    applyLatch.countDown();
                }
            });
            try {
                applyLatch.await(1500, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {}

            queueVersion++;
            MusicWidgetHelper.updateAllWidgets(this);

            JSArray queueOut = new JSArray();
            for (JSONObject desc : validDescriptors) {
                queueOut.put(desc);
            }
            result.put("restored", true);
            result.put("liveSession", false);
            result.put("queue", queueOut);
            result.put("currentIndex", finalIdx);
            result.put("position", finalPos / 1000.0);
            result.put("droppedMissingCount", droppedCount);
            result.put("autoResumeOnLaunch", autoResumeOnLaunch);
            return result;
        } catch (Exception e) {
            Log.w(TAG, "Corrupted playback recovery snapshot ignored cleanly: " + e.getMessage());
            result.put("restored", false);
            result.put("queue", new JSArray());
            return result;
        }
    }

    private boolean isAudioResourceAccessible(Context context, String uriStr, String pathStr) {
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            File f = new File(pathStr.trim());
            if (f.exists() && f.isFile() && f.length() > 0) {
                return true;
            }
        }
        if (uriStr != null && !uriStr.trim().isEmpty()) {
            try {
                Uri uri = Uri.parse(uriStr.trim());
                if ("file".equalsIgnoreCase(uri.getScheme())) {
                    String p = uri.getPath();
                    return p != null && new File(p).exists();
                }
                ContentResolver resolver = context.getContentResolver();
                try (AssetFileDescriptor afd = resolver.openAssetFileDescriptor(uri, "r")) {
                    if (afd != null) {
                        return true;
                    }
                }
            } catch (Exception ignored) {}
        }
        return false;
    }

    public MediaItem buildMediaItemFromJson(JSONObject obj) {
        String id = obj.optString("id", "0");
        String uriStr = obj.optString("uri", "");
        String title = obj.optString("title", "Unknown Track");
        String artist = obj.optString("artist", "Unknown Artist");
        String album = obj.optString("album", "Unknown Album");
        long albumId = obj.optLong("albumId", 0L);

        MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album);

        String artPath = findExistingArtworkPath(id, obj.optString("artworkPath", ""));
        Uri artUri = MusicLibraryBrowserHelper.resolveShareableArtworkUri(this, id, artPath, albumId);
        if (artUri != null) {
            metaBuilder.setArtworkUri(artUri);
        } else {
            String fallback = ensureFallbackArtworkFile();
            if (fallback != null && !fallback.isEmpty()) {
                Uri fbUri = MusicLibraryBrowserHelper.resolveShareableArtworkUri(this, id, fallback, 0L);
                if (fbUri != null) metaBuilder.setArtworkUri(fbUri);
            }
        }

        android.os.Bundle extras = new android.os.Bundle();
        extras.putLong("albumId", albumId);

        return new MediaItem.Builder()
            .setMediaId(id)
            .setUri(Uri.parse(uriStr))
            .setMediaMetadata(metaBuilder.build())
            .setTag(extras)
            .build();
    }

    // =========================================================
    // NOTIFICATION ALBUM ARTWORK LOADING & CACHE
    // =========================================================

    @Nullable
    private String findExistingArtworkPath(String trackId, String hintPath) {
        if (hintPath != null && !hintPath.isEmpty()) {
            File f = new File(hintPath);
            if (f.exists() && f.length() > 0) {
                cachedArtworkPaths.put(trackId, hintPath);
                return hintPath;
            }
        }
        String inMem = cachedArtworkPaths.get(trackId);
        if (inMem != null) {
            File f = new File(inMem);
            if (f.exists() && f.length() > 0) return inMem;
        }
        File artDir = new File(getCacheDir(), "music_artwork");
        File diskFile = new File(artDir, "art_" + sanitizeId(trackId) + ".jpg");
        if (diskFile.exists() && diskFile.length() > 0) {
            cachedArtworkPaths.put(trackId, diskFile.getAbsolutePath());
            return diskFile.getAbsolutePath();
        }
        return null;
    }

    public void ensureNotificationArtworkForItem(@Nullable MediaItem item) {
        if (item == null || item.localConfiguration == null) return;
        final String trackId = item.mediaId;
        if (trackId == null || trackId.isEmpty() || failedArtworkIds.contains(trackId)) {
            return;
        }

        File existing = new File(new File(getCacheDir(), "music_artwork"), "art_" + sanitizeId(trackId) + ".jpg");
        if (existing.exists() && existing.length() > 0) {
            cachedArtworkPaths.put(trackId, existing.getAbsolutePath());
            applyArtworkUriToMatchingItem(trackId, Uri.fromFile(existing));
            return;
        }

        final Uri uri = item.localConfiguration.uri;
        long albumId = 0L;
        if (item.localConfiguration.tag instanceof android.os.Bundle) {
            albumId = ((android.os.Bundle) item.localConfiguration.tag).getLong("albumId", 0L);
        }
        final long finalAlbumId = albumId;

        serviceIoExecutor.execute(() -> {
            String extracted = MusicPlayerPlugin.extractAndCacheAlbumArtStatic(this, trackId, uri, finalAlbumId);
            if (extracted != null && !extracted.isEmpty()) {
                cachedArtworkPaths.put(trackId, extracted);
                Uri artUri = MusicLibraryBrowserHelper.resolveShareableArtworkUri(this, trackId, extracted, finalAlbumId);
                serviceHandler.post(() -> {
                    if (artUri != null) applyArtworkUriToMatchingItem(trackId, artUri);
                    MusicWidgetHelper.updateAllWidgets(MusicPlaybackService.this);
                });
            } else {
                failedArtworkIds.add(trackId);
                String fallback = ensureFallbackArtworkFile();
                if (fallback != null) {
                    Uri fallbackUri = MusicLibraryBrowserHelper.resolveShareableArtworkUri(this, trackId, fallback, 0L);
                    serviceHandler.post(() -> {
                        if (fallbackUri != null) applyArtworkUriToMatchingItem(trackId, fallbackUri);
                    });
                }
            }
        });
    }

    private void applyArtworkUriToMatchingItem(String trackId, Uri artUri) {
        if (player == null || artUri == null) return;
        int count = player.getMediaItemCount();
        for (int i = 0; i < count; i++) {
            MediaItem existing = player.getMediaItemAt(i);
            if (trackId.equals(existing.mediaId)) {
                Uri curArt = existing.mediaMetadata.artworkUri;
                if (artUri.equals(curArt)) return;
                MediaMetadata updatedMeta = existing.mediaMetadata.buildUpon()
                    .setArtworkUri(artUri)
                    .build();
                MediaItem updatedItem = existing.buildUpon()
                    .setMediaMetadata(updatedMeta)
                    .build();
                try {
                    player.replaceMediaItem(i, updatedItem);
                } catch (Exception e) {
                    Log.w(TAG, "replaceMediaItem artwork update skipped: " + e.getMessage());
                }
            }
        }
    }

    @Nullable
    private String ensureFallbackArtworkFile() {
        if (fallbackArtworkPath != null) {
            File f = new File(fallbackArtworkPath);
            if (f.exists() && f.length() > 0) return fallbackArtworkPath;
        }
        try {
            File artDir = new File(getCacheDir(), "music_artwork");
            if (!artDir.exists()) artDir.mkdirs();
            File fallbackFile = new File(artDir, "fallback_music_note_v1.png");
            if (!fallbackFile.exists() || fallbackFile.length() == 0) {
                int size = 256;
                Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
                bgPaint.setShader(new LinearGradient(
                    0, 0, size, size,
                    Color.parseColor("#6D28D9"),
                    Color.parseColor("#1E1B4B"),
                    Shader.TileMode.CLAMP
                ));
                canvas.drawRoundRect(new RectF(0, 0, size, size), 36f, 36f, bgPaint);

                Paint notePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
                notePaint.setColor(Color.WHITE);
                notePaint.setAlpha(235);
                canvas.drawCircle(96f, 174f, 22f, notePaint);
                canvas.drawCircle(162f, 160f, 22f, notePaint);
                notePaint.setStrokeWidth(14f);
                canvas.drawLine(111f, 170f, 111f, 76f, notePaint);
                canvas.drawLine(177f, 156f, 177f, 64f, notePaint);
                notePaint.setStrokeWidth(18f);
                canvas.drawLine(104f, 76f, 184f, 64f, notePaint);

                try (FileOutputStream fos = new FileOutputStream(fallbackFile)) {
                    bmp.compress(Bitmap.CompressFormat.PNG, 92, fos);
                }
                bmp.recycle();
            }
            fallbackArtworkPath = fallbackFile.getAbsolutePath();
            return fallbackArtworkPath;
        } catch (Exception e) {
            Log.w(TAG, "Failed creating fallback artwork: " + e.getMessage());
            return null;
        }
    }

    // =========================================================
    // SERVICE-OWNED SLEEP TIMER (DURATION / SONG / QUEUE + FADE)
    // =========================================================

    public synchronized void configureSleepTimer(int minutes, String mode) {
        cancelSleepTimerInternal();
        String normalizedMode = mode != null ? mode.trim().toLowerCase() : SLEEP_MODE_DURATION;

        if (SLEEP_MODE_END_OF_SONG.equals(normalizedMode)) {
            sleepTimerMode = SLEEP_MODE_END_OF_SONG;
            cancelCrossfadeInternal();
            if (player != null) {
                sleepFadeFactor = 1.0f;
                recomputeVolumes();
                player.setPauseAtEndOfMediaItems(true);
            }
            startSleepTicker();
            notifyServiceListener();
            return;
        }

        if (SLEEP_MODE_END_OF_QUEUE.equals(normalizedMode)) {
            sleepTimerMode = SLEEP_MODE_END_OF_QUEUE;
            if (player != null) {
                sleepFadeFactor = 1.0f;
                recomputeVolumes();
                player.setPauseAtEndOfMediaItems(false);
                MediaItem cur = player.getCurrentMediaItem();
                fadeBaselineTrackId = cur != null ? cur.mediaId : "";
            }
            startSleepTicker();
            notifyServiceListener();
            return;
        }

        if (minutes > 0 && SLEEP_MODE_DURATION.equals(normalizedMode)) {
            sleepTimerMode = SLEEP_MODE_DURATION;
            sleepTimerEndMs = System.currentTimeMillis() + (minutes * 60_000L);
            if (player != null) {
                sleepFadeFactor = 1.0f;
                recomputeVolumes();
                player.setPauseAtEndOfMediaItems(false);
            }
            startSleepTicker();
            notifyServiceListener();
            return;
        }

        notifyServiceListener();
    }

    public synchronized void cancelSleepTimerInternal() {
        sleepTimerMode = SLEEP_MODE_OFF;
        sleepTimerEndMs = 0L;
        fadeBaselineTrackId = "";
        sleepFadeFactor = 1.0f;
        if (sleepTickRunnable != null) {
            serviceHandler.removeCallbacks(sleepTickRunnable);
            sleepTickRunnable = null;
        }
        recomputeVolumes();
        if (player != null) {
            player.setPauseAtEndOfMediaItems(false);
        }
    }

    private void startSleepTicker() {
        if (sleepTickRunnable != null) {
            serviceHandler.removeCallbacks(sleepTickRunnable);
        }
        sleepTickRunnable = new Runnable() {
            @Override
            public void run() {
                if (SLEEP_MODE_OFF.equals(sleepTimerMode) || player == null) {
                    return;
                }

                if (SLEEP_MODE_DURATION.equals(sleepTimerMode)) {
                    long remainingMs = sleepTimerEndMs - System.currentTimeMillis();
                    if (remainingMs <= 0L) {
                        completeSleepStop();
                        return;
                    }
                    if (remainingMs <= SLEEP_FADE_WINDOW_MS && player.isPlaying()) {
                        sleepFadeFactor = Math.max(0.05f, (float) remainingMs / (float) SLEEP_FADE_WINDOW_MS);
                    } else {
                        sleepFadeFactor = 1.0f;
                    }
                    recomputeVolumes();
                } else if (SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode)) {
                    long durMs = player.getDuration();
                    long posMs = player.getCurrentPosition();
                    if (durMs > 0 && durMs != C.TIME_UNSET && player.isPlaying()) {
                        long remMs = Math.max(0L, durMs - posMs);
                        if (remMs <= 8000L) {
                            sleepFadeFactor = Math.max(0.08f, (float) remMs / 8000f);
                        } else {
                            sleepFadeFactor = 1.0f;
                        }
                        recomputeVolumes();
                    }
                } else if (SLEEP_MODE_END_OF_QUEUE.equals(sleepTimerMode)) {
                    Timeline tl = player.getCurrentTimeline();
                    int idx = player.getCurrentMediaItemIndex();
                    int lastIdx = !tl.isEmpty()
                        ? tl.getLastWindowIndex(player.getShuffleModeEnabled())
                        : (player.getMediaItemCount() - 1);
                    boolean onLastTrack = player.getMediaItemCount() > 0 && idx == lastIdx;
                    if (onLastTrack && player.isPlaying()) {
                        long durMs = player.getDuration();
                        long posMs = player.getCurrentPosition();
                        if (durMs > 0 && durMs != C.TIME_UNSET) {
                            long remMs = Math.max(0L, durMs - posMs);
                            if (remMs <= 8000L) {
                                sleepFadeFactor = Math.max(0.08f, (float) remMs / 8000f);
                            } else {
                                sleepFadeFactor = 1.0f;
                            }
                        }
                    } else {
                        sleepFadeFactor = 1.0f;
                    }
                    recomputeVolumes();
                }

                notifyServiceListener();
                serviceHandler.postDelayed(this, 1000L);
            }
        };
        serviceHandler.post(sleepTickRunnable);
    }

    private void completeSleepStop() {
        cancelCrossfadeInternal();
        if (player != null) {
            player.pause();
            player.setPauseAtEndOfMediaItems(false);
        }
        cancelSleepTimerInternal();
        persistPlaybackSnapshot(true);
        notifyServiceListener();
    }

    public String getSleepTimerMode() {
        return sleepTimerMode;
    }

    public int getSleepTimerRemainingSeconds() {
        if (SLEEP_MODE_DURATION.equals(sleepTimerMode) && sleepTimerEndMs > 0L) {
            long diff = sleepTimerEndMs - System.currentTimeMillis();
            return diff > 0L ? (int) Math.ceil(diff / 1000.0) : 0;
        }
        if (SLEEP_MODE_END_OF_SONG.equals(sleepTimerMode) && player != null) {
            long dur = player.getDuration();
            long pos = player.getCurrentPosition();
            if (dur > 0 && dur != C.TIME_UNSET) {
                return (int) Math.max(0L, (dur - pos) / 1000L);
            }
        }
        return 0;
    }

    // =========================================================
    // CENTRALIZED AUDIO EFFECTS: 10-BAND EQ, BASS BOOST, VIRTUALIZER & DSP
    // =========================================================

    private synchronized void initAudioEffects(int audioSessionId) {
        releaseAudioEffects();
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId == 0) return;
        lastAudioSessionId = audioSessionId;

        try {
            bassBoost = new BassBoost(0, audioSessionId);
            bassBoostSupported = bassBoost.getStrengthSupported();
            if (bassBoostSupported) {
                bassBoost.setEnabled(bassBoostEnabled && targetBassStrength > 0);
                bassBoost.setStrength((short) targetBassStrength);
                appliedBassStrength = targetBassStrength;
                dspConfig.bassFallbackStrength = 0;
            } else {
                dspConfig.bassFallbackStrength = bassBoostEnabled ? targetBassStrength : 0;
                dspConfig.bumpVersion();
            }
        } catch (Exception e) {
            bassBoostSupported = false;
            dspConfig.bassFallbackStrength = bassBoostEnabled ? targetBassStrength : 0;
            dspConfig.bumpVersion();
            Log.w(TAG, "BassBoost unavailable on session " + audioSessionId + ": " + e.getMessage());
        }

        try {
            virtualizer = new Virtualizer(0, audioSessionId);
            virtualizerSupported = virtualizer.getStrengthSupported();
            if (virtualizerSupported) {
                virtualizer.setEnabled(virtualizerEnabled && virtualizerStrength > 0);
                virtualizer.setStrength((short) virtualizerStrength);
            } else {
                virtualizerEnabled = false;
            }
        } catch (Exception e) {
            virtualizerSupported = false;
            virtualizerEnabled = false;
            Log.w(TAG, "Virtualizer unavailable on session " + audioSessionId + ": " + e.getMessage());
        }
    }

    private synchronized void releaseAudioEffects() {
        if (bassRampRunnable != null) {
            serviceHandler.removeCallbacks(bassRampRunnable);
            bassRampRunnable = null;
        }
        if (bassBoost != null) {
            try {
                bassBoost.release();
            } catch (Exception ignored) {}
            bassBoost = null;
        }
        if (virtualizer != null) {
            try {
                virtualizer.release();
            } catch (Exception ignored) {}
            virtualizer = null;
        }
    }

    public synchronized JSObject getDspState() {
        JSObject result = new JSObject();
        result.put("engineType", "dsp-10band");
        result.put("supported", true);
        result.put("eqEnabled", dspConfig.eqEnabled);
        result.put("presetName", currentPresetName);
        result.put("preampDb", dspConfig.preampDb);
        result.put("minBandLevel", MusicAudioProcessor.MIN_BAND_MB);
        result.put("maxBandLevel", MusicAudioProcessor.MAX_BAND_MB);

        JSArray bandsArr = new JSArray();
        for (int i = 0; i < MusicAudioProcessor.NUM_BANDS; i++) {
            JSObject b = new JSObject();
            b.put("index", i);
            b.put("centerFreq", MusicAudioProcessor.BAND_FREQUENCIES_HZ[i]);
            b.put("level", dspConfig.bandLevelsMb[i]);
            bandsArr.put(b);
        }
        result.put("bands", bandsArr);

        result.put("bassBoostSupported", true); // Hardware BassBoost or smooth DSP low-band fallback
        result.put("bassBoostHardware", bassBoostSupported);
        result.put("bassBoostEnabled", bassBoostEnabled);
        result.put("bassBoost", targetBassStrength);

        result.put("virtualizerSupported", virtualizerSupported);
        result.put("virtualizerEnabled", virtualizerSupported && virtualizerEnabled);
        result.put("virtualizerStrength", virtualizerStrength);

        result.put("replayGainMode", replayGainMode);
        result.put("replayGainAppliedDb", dspConfig.replayGainActive ? dspConfig.replayGainDb : 0f);
        result.put("monoEnabled", dspConfig.monoEnabled);
        result.put("balance", dspConfig.balance);
        result.put("fadeInOutEnabled", fadeInOutEnabled);
        result.put("fadeDurationMs", fadeDurationMs);
        result.put("crossfadeEnabled", crossfadeEnabled);
        result.put("crossfadeDurationSec", crossfadeDurationSec);
        result.put("skipBackwardSec", skipBackwardSec);
        result.put("skipForwardSec", skipForwardSec);
        result.put("visualizerMode", visualizerMode);

        try {
            result.put("customProfiles", new JSONArray(customProfilesJson));
        } catch (Exception e) {
            result.put("customProfiles", new JSONArray());
        }
        return result;
    }

    public synchronized JSObject applyDspConfig(JSObject cfg) {
        if (cfg == null) return getDspState();

        if (cfg.has("eqEnabled")) {
            dspConfig.eqEnabled = cfg.optBoolean("eqEnabled", dspConfig.eqEnabled);
        }
        if (cfg.has("presetName")) {
            currentPresetName = cfg.optString("presetName", currentPresetName);
        }
        if (cfg.has("preampDb")) {
            dspConfig.preampDb = clampFloat((float) cfg.optDouble("preampDb", dspConfig.preampDb), -12f, 12f);
        }
        if (cfg.has("bands")) {
            JSONArray arr = cfg.optJSONArray("bands");
            if (arr != null) {
                for (int i = 0; i < Math.min(arr.length(), MusicAudioProcessor.NUM_BANDS); i++) {
                    int lvl = arr.optInt(i, dspConfig.bandLevelsMb[i]);
                    dspConfig.bandLevelsMb[i] = Math.max(
                        MusicAudioProcessor.MIN_BAND_MB,
                        Math.min(MusicAudioProcessor.MAX_BAND_MB, lvl)
                    );
                }
            }
        }
        if (cfg.has("bassBoostEnabled")) {
            bassBoostEnabled = cfg.optBoolean("bassBoostEnabled", bassBoostEnabled);
        }
        if (cfg.has("bassBoost")) {
            targetBassStrength = Math.max(0, Math.min(1000, cfg.optInt("bassBoost", targetBassStrength)));
        }
        if (cfg.has("virtualizerEnabled")) {
            virtualizerEnabled = virtualizerSupported && cfg.optBoolean("virtualizerEnabled", virtualizerEnabled);
        }
        if (cfg.has("virtualizerStrength")) {
            virtualizerStrength = Math.max(0, Math.min(1000, cfg.optInt("virtualizerStrength", virtualizerStrength)));
        }
        if (cfg.has("replayGainMode")) {
            String rg = cfg.optString("replayGainMode", replayGainMode);
            if (RG_MODE_OFF.equals(rg) || RG_MODE_TRACK.equals(rg) || RG_MODE_ALBUM.equals(rg)) {
                replayGainMode = rg;
                serviceHandler.post(() -> {
                    MediaItem cur = player != null ? player.getCurrentMediaItem() : null;
                    applyReplayGainForMediaId(cur != null ? cur.mediaId : null);
                });
            }
        }
        if (cfg.has("monoEnabled")) {
            dspConfig.monoEnabled = cfg.optBoolean("monoEnabled", dspConfig.monoEnabled);
        }
        if (cfg.has("balance")) {
            dspConfig.balance = clampFloat((float) cfg.optDouble("balance", dspConfig.balance), -1f, 1f);
        }
        if (cfg.has("fadeInOutEnabled")) {
            fadeInOutEnabled = cfg.optBoolean("fadeInOutEnabled", fadeInOutEnabled);
        }
        if (cfg.has("fadeDurationMs")) {
            fadeDurationMs = Math.max(150, Math.min(2500, cfg.optInt("fadeDurationMs", fadeDurationMs)));
        }
        if (cfg.has("crossfadeEnabled")) {
            crossfadeEnabled = cfg.optBoolean("crossfadeEnabled", crossfadeEnabled);
        }
        if (cfg.has("crossfadeDurationSec")) {
            crossfadeDurationSec = Math.max(0, Math.min(12, cfg.optInt("crossfadeDurationSec", crossfadeDurationSec)));
        }
        if (cfg.has("skipBackwardSec")) {
            skipBackwardSec = validateSkipInterval(cfg.optInt("skipBackwardSec", skipBackwardSec));
        }
        if (cfg.has("skipForwardSec")) {
            skipForwardSec = validateSkipInterval(cfg.optInt("skipForwardSec", skipForwardSec));
        }
        if (cfg.has("visualizerMode")) {
            visualizerMode = cfg.optString("visualizerMode", visualizerMode);
        }
        if (cfg.has("customProfiles")) {
            JSONArray profArr = cfg.optJSONArray("customProfiles");
            if (profArr != null) {
                customProfilesJson = profArr.toString();
            }
        }

        // Apply hardware / fallback BassBoost smoothly
        applyHardwareEffectsState();
        dspConfig.bumpVersion();

        serviceHandler.post(() -> {
            if (!crossfadeEnabled || crossfadeDurationSec <= 0) {
                cancelCrossfadeInternal();
                stopCrossfadeMonitor();
            } else {
                startCrossfadeMonitorIfNeeded();
            }
            updateVisualizerActiveFlag(player != null && player.isPlaying());
        });

        persistDspPreferences();
        return getDspState();
    }

    private void applyHardwareEffectsState() {
        if (bassBoost != null && bassBoostSupported) {
            try {
                boolean active = bassBoostEnabled && targetBassStrength > 0;
                bassBoost.setEnabled(active);
                dspConfig.bassFallbackStrength = 0;
                if (active) {
                    animateBassStrengthSmoothly(targetBassStrength);
                } else {
                    appliedBassStrength = 0;
                    bassBoost.setStrength((short) 0);
                }
            } catch (Exception ignored) {}
        } else {
            dspConfig.bassFallbackStrength = bassBoostEnabled ? targetBassStrength : 0;
        }

        if (virtualizer != null && virtualizerSupported) {
            try {
                boolean vActive = virtualizerEnabled && virtualizerStrength > 0;
                virtualizer.setEnabled(vActive);
                virtualizer.setStrength((short) (vActive ? virtualizerStrength : 0));
            } catch (Exception ignored) {}
        }
    }

    private void animateBassStrengthSmoothly(int target) {
        if (bassRampRunnable != null) {
            serviceHandler.removeCallbacks(bassRampRunnable);
            bassRampRunnable = null;
        }
        if (bassBoost == null || !bassBoostSupported) return;
        final int start = appliedBassStrength;
        final int diff = target - start;
        if (Math.abs(diff) <= 80) {
            appliedBassStrength = target;
            try {
                bassBoost.setStrength((short) target);
            } catch (Exception ignored) {}
            return;
        }
        final int steps = 5;
        final int[] stepIdx = new int[]{0};
        bassRampRunnable = new Runnable() {
            @Override
            public void run() {
                if (bassBoost == null || !bassBoostSupported) return;
                stepIdx[0]++;
                int cur = start + Math.round(diff * ((float) stepIdx[0] / steps));
                appliedBassStrength = cur;
                try {
                    bassBoost.setStrength((short) Math.max(0, Math.min(1000, cur)));
                } catch (Exception ignored) {}
                if (stepIdx[0] < steps) {
                    serviceHandler.postDelayed(this, 25L);
                } else {
                    bassRampRunnable = null;
                }
            }
        };
        serviceHandler.post(bassRampRunnable);
    }

    public void setVisualizerUiVisible(boolean visible) {
        visualizerUiVisible = visible;
        serviceHandler.post(() -> updateVisualizerActiveFlag(player != null && player.isPlaying()));
    }

    private void updateVisualizerActiveFlag(boolean isPlaying) {
        dspConfig.visualizerActive = visualizerUiVisible && isPlaying && !"off".equals(visualizerMode);
    }

    // Legacy wrappers kept for backward compatibility with older calls
    public JSObject getEqualizerInfo() {
        return getDspState();
    }

    public synchronized void setEqualizerEnabledState(boolean enabled) {
        dspConfig.eqEnabled = enabled;
        dspConfig.bumpVersion();
        persistDspPreferences();
    }

    public synchronized void setEqualizerPresetState(int preset) {
        dspConfig.bumpVersion();
        persistDspPreferences();
    }

    public synchronized void setEqualizerBandState(int band, int level) {
        if (band >= 0 && band < MusicAudioProcessor.NUM_BANDS) {
            currentPresetName = "Custom";
            dspConfig.bandLevelsMb[band] = Math.max(
                MusicAudioProcessor.MIN_BAND_MB,
                Math.min(MusicAudioProcessor.MAX_BAND_MB, level)
            );
            dspConfig.bumpVersion();
            persistDspPreferences();
        }
    }

    public synchronized void setBassBoostState(int strength) {
        targetBassStrength = Math.max(0, Math.min(1000, strength));
        bassBoostEnabled = targetBassStrength > 0;
        applyHardwareEffectsState();
        dspConfig.bumpVersion();
        persistDspPreferences();
    }

    private void notifyServiceListener() {
        ServiceEventListener listener = eventListener;
        if (listener != null) {
            serviceHandler.post(listener::onServiceStateChanged);
        }
    }

    private static float clampFloat(float v, float min, float max) {
        if (Float.isNaN(v) || Float.isInfinite(v)) return min;
        return Math.max(min, Math.min(max, v));
    }

    private static String sanitizeId(String trackId) {
        return trackId == null ? "0" : trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    @Override
    public void onDestroy() {
        cancelPlayFade();
        cancelCrossfadeInternal();
        stopCrossfadeMonitor();
        stopPositionCheckpoint();
        dspConfig.visualizerActive = false;
        if (primaryProcessor != null) primaryProcessor.setVisualizerListener(null);
        if (secondaryProcessor != null) secondaryProcessor.setVisualizerListener(null);
        persistPlaybackSnapshot(true);
        persistDspPreferences();
        cancelSleepTimerInternal();
        activeInstance = null;
        eventListener = null;
        releaseAudioEffects();
        serviceIoExecutor.shutdownNow();
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (secondaryPlayer != null) {
            secondaryPlayer.release();
            secondaryPlayer = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        MusicWidgetHelper.updateAllWidgets(this);
        super.onDestroy();
    }
}
