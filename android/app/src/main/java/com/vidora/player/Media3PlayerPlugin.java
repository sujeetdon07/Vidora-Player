package com.vidora.player;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.app.PendingIntent;
import android.app.RemoteAction;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Build;
import android.util.Rational;
import android.view.OrientationEventListener;
import android.view.Surface;
import androidx.core.content.ContextCompat;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.content.ContentValues;
import android.graphics.Bitmap;
import android.os.Environment;
import android.view.TextureView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.media.AudioManager;
import android.content.BroadcastReceiver;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.AssetFileDescriptor;
import android.media.audiofx.Equalizer;
import android.media.audiofx.BassBoost;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

import androidx.annotation.NonNull;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ColorInfo;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.ContentDataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.FileDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.SeekParameters;
import androidx.media3.exoplayer.audio.AudioCapabilities;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.MergingMediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import com.vidora.player.smartmux.AudioCandidate;
import com.vidora.player.smartmux.SmartMuxManager;
import com.vidora.player.smartmux.SmartMuxState;
import com.vidora.player.smartmux.VideoTrackInspector;
import androidx.media3.exoplayer.upstream.DefaultAllocator;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.mkv.PatchedMatroskaExtractor;
import androidx.media3.extractor.mp4.FragmentedMp4Extractor;
import androidx.media3.extractor.mp4.Mp4Extractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.SubtitleParser;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.text.TextOutput;
import androidx.media3.exoplayer.text.TextRenderer;
import android.os.Looper;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.Locale;

@UnstableApi
@CapacitorPlugin(name = "Media3Player")
public class Media3PlayerPlugin extends Plugin {

    private static final String TAG = "VidoraMedia3";
    private static final long POSITION_INTERVAL = 250L;

    private ExoPlayer player;
    private PlayerView playerView;
    private ViewGroup rootContainer;
    private HandlerThread playerThread;
    private Handler playerHandler;

    // Hardware Display Screen Brightness state
    private View videoBrightnessOverlay;
    private float currentVideoBrightness = -1.0f;

    // Seek Coordinator state
    private final AtomicLong seekIdGenerator = new AtomicLong(0);
    private long currentSeekId = 0;
    private boolean isSeekingActive = false;
    private long pendingSeekTargetMs = -1;
    private long loadedMediaDurationMs = 0;

    // Progress-aware buffering stall watchdog (never aborts active seek/loading progress)
    private Runnable bufferingStallRunnable = null;
    private Runnable seekWatchdogRunnable = null;
    private static final long BUFFERING_STALL_CHECK_MS = 4500L;
    private static final int MAX_STALL_NUDGE_ATTEMPTS = 1;
    private long lastWatchdogBufferedPosMs = -1;
    private boolean stallGraceCheckUsed = false;
    private int stallNudgeAttempts = 0;
    private int stallPlayerRebuildAttempts = 0;

    // Bounded Error Recovery state
    private int recoveryAttempts = 0;
    private static final int MAX_RECOVERY_ATTEMPTS = 2;
    private long lastSafePlaybackPositionMs = 0;
    private boolean wasPlayingBeforeError = false;

    private Equalizer equalizer = null;
    private BassBoost bassBoost = null;
    private boolean equalizerEnabled = true;
    private short currentEqualizerPreset = 0;
    private int currentBassBoostStrength = 0;

    private boolean fullscreen = false;
    private boolean pictureInPicture = false;
    private boolean loopEnabled = false;
    private float currentVolume = 1.0f;
    private float currentPlaybackRate = 1.0f;
    private String currentResizeMode = "fit";
    private String currentDecoderMode = "HW";
    private Uri currentMediaUri = null;
    private String currentMediaFilePath = null; // Physical path for Smart Mux pre-inspection
    private BroadcastReceiver volumeReceiver = null;
    private SmartMuxManager smartMuxManager = null;
    private DefaultMediaSourceFactory currentMediaSourceFactory = null;

    // Orientation and Rotation Lock State
    private OrientationEventListener orientationEventListener = null;
    private boolean isRotationLocked = false;

    // Picture-in-Picture (PiP) State & Constants
    private static final String ACTION_PIP_CONTROL = "com.vidora.player.PIP_CONTROL";
    private static final String EXTRA_PIP_ACTION = "pip_action";
    private static final String PIP_ACTION_PLAY = "play";
    private static final String PIP_ACTION_PAUSE = "pause";
    private static final String PIP_ACTION_PREV = "prev";
    private static final String PIP_ACTION_NEXT = "next";

    private static Media3PlayerPlugin instance;

    public static Media3PlayerPlugin getInstance() {
        return instance;
    }

    private boolean isPlayerActive = false;
    private volatile boolean isHostPaused = false;
    private boolean isDecoderSwitching = false;
    private long decoderSwitchTargetPositionMs = -1;
    private long lastSafePlaybackDurationMs = 0;
    private long lastSentStatePosMs = -1L;
    private long lastSentStateDurMs = -1L;
    private boolean lastSentStatePlaying = false;
    private int lastSentStatePlaybackState = -1;
    private float lastSentStateVolume = -1f;
    private float lastSentStatePlaybackRate = -1f;
    private boolean lastSentStateLoop = false;
    private ImageView freezeFrameOverlay = null;
    private BroadcastReceiver pipReceiver = null;
    private int lastBoundsLeft = 0;
    private int lastBoundsTop = 0;
    private int lastBoundsWidth = 0;
    private int lastBoundsHeight = 0;
    private View.OnLayoutChangeListener pipExitLayoutListener = null;
    // Current video presentation rotation (0, 90, 180, 270 degrees) and scale
    private int currentVideoRotation = 0;
    private float currentVideoScale = 1.0f;

    public boolean isPlayerActive() {
        return isPlayerActive;
    }

    @Override
    public void load() {
        super.load();
        instance = this;
        registerVolumeReceiver();
        registerPipReceiver();
        initSmartMux();
    }

    private void initSmartMux() {
        if (smartMuxManager != null) return;
        smartMuxManager = new SmartMuxManager(getContext());
        smartMuxManager.setListener(new SmartMuxManager.SmartMuxListener() {
            @Override
            public void onSmartMuxStatusChanged(SmartMuxState state, AudioCandidate candidate, String message) {
                JSObject event = new JSObject();
                event.put("state", state.name());
                event.put("message", message != null ? message : "");
                if (candidate != null) {
                    event.put("audio", candidate.toJSObject());
                }
                notifyListeners("smartMuxStatusChanged", event);

                // If Smart Mux could not find audio (or confidence too low) AND the player
                // is still idle (i.e. we entered via the VIDEO_ONLY pre-inspection path and
                // never called player.prepare()), load the original video as a silent fallback
                // so the user at least sees the video rather than a frozen screen.
                if ((state == SmartMuxState.NO_AUDIO_FOUND || state == SmartMuxState.LOW_CONFIDENCE
                    || state == SmartMuxState.FAILED) && currentMediaUri != null) {
                    runOnPlayerThread(() -> {
                        if (player != null && player.getPlaybackState() == Player.STATE_IDLE
                            && player.getCurrentMediaItem() == null) {
                            Log.i("VidoraSmartMux", "No audio found — falling back to silent video playback.");
                            player.setMediaItem(MediaItem.fromUri(currentMediaUri));
                            player.prepare();
                        }
                    });
                }
            }

            @Override
            public void onApplyMergingMediaSource(@NonNull MediaSource mergingMediaSource, @NonNull AudioCandidate candidate) {
                runOnPlayerThread(() -> {
                    if (player != null) {
                        long currentPos = Math.max(0, player.getCurrentPosition());
                        boolean wasPlaying = player.isPlaying();
                        player.setMediaSource(mergingMediaSource, currentPos);
                        player.prepare();
                        if (wasPlaying) {
                            player.play();
                        }
                        emitMediaInfoChanged();
                    }
                });
            }
        });
    }

    private void registerPipReceiver() {
        if (pipReceiver != null) return;
        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || !ACTION_PIP_CONTROL.equals(intent.getAction())) return;
                String action = intent.getStringExtra(EXTRA_PIP_ACTION);
                if (action == null) return;

                Log.d(TAG, "PiP broadcast received action: " + action);

                if (PIP_ACTION_PLAY.equals(action)) {
                    runOnPlayerThread(() -> {
                        if (player != null) {
                            isHostPaused = false;
                            if (player.getPlaybackState() == Player.STATE_ENDED) {
                                player.seekTo(0);
                            }
                            player.play();
                            startPositionUpdates();
                            sendState(true);
                            updatePictureInPictureParams();
                        }
                    });
                } else if (PIP_ACTION_PAUSE.equals(action)) {
                    runOnPlayerThread(() -> {
                        if (player != null) {
                            player.pause();
                            sendState(true);
                            updatePictureInPictureParams();
                        }
                    });
                } else if (PIP_ACTION_PREV.equals(action)) {
                    getActivity().runOnUiThread(() -> {
                        JSObject prevData = new JSObject();
                        prevData.put("action", "previous");
                        notifyListeners("pipAction", prevData);
                    });
                } else if (PIP_ACTION_NEXT.equals(action)) {
                    getActivity().runOnUiThread(() -> {
                        JSObject nextData = new JSObject();
                        nextData.put("action", "next");
                        notifyListeners("pipAction", nextData);
                    });
                }
            }
        };

        IntentFilter filter = new IntentFilter(ACTION_PIP_CONTROL);
        ContextCompat.registerReceiver(getContext(), pipReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void registerVolumeReceiver() {
        try {
            volumeReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if ("android.media.VOLUME_CHANGED_ACTION".equals(intent.getAction())) {
                        int streamType = intent.getIntExtra("android.media.EXTRA_VOLUME_STREAM_TYPE", -1);
                        if (streamType == AudioManager.STREAM_MUSIC) {
                            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                            if (am != null) {
                                int current = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                                int pct = max > 0 ? Math.round(((float) current / (float) max) * 100f) : 0;
                                JSObject data = new JSObject();
                                data.put("currentVolume", current);
                                data.put("maxVolume", max);
                                data.put("percentage", pct);
                                notifyListeners("systemVolumeChanged", data);
                            }
                        }
                    }
                }
            };
            IntentFilter filter = new IntentFilter("android.media.VOLUME_CHANGED_ACTION");
            ContextCompat.registerReceiver(getContext(), volumeReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        } catch (Exception e) {
            Log.w(TAG, "Could not register volume receiver: " + e.getMessage());
        }
    }


    private final Runnable positionUpdater = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            Activity act = getActivity();
            boolean inPip = pictureInPicture || (act != null && act.isInPictureInPictureMode());
            if (isHostPaused && !inPip) {
                return;
            }
            boolean playing = player.isPlaying();
            int pbState = player.getPlaybackState();
            boolean shouldPoll = playing || pbState == Player.STATE_BUFFERING || isDecoderSwitching;

            if (!isSeekingActive) {
                long cur = player.getCurrentPosition();
                if (!isDecoderSwitching) {
                    if (cur > 0) {
                        lastSafePlaybackPositionMs = cur;
                    }
                    sendState();
                } else if (decoderSwitchTargetPositionMs > 0 && cur >= decoderSwitchTargetPositionMs - 500) {
                    lastSafePlaybackPositionMs = cur;
                    sendState();
                }
            }
            if (shouldPoll && playerHandler != null && player != null) {
                playerHandler.postDelayed(this, POSITION_INTERVAL);
            }
        }
    };

    // =========================================================
    // LOAD
    // =========================================================

    @PluginMethod
    public void load(PluginCall call) {
        String uriString = call.getString("uri");
        if (uriString == null || uriString.trim().isEmpty()) {
            call.reject("Video URI is required.");
            return;
        }

        String filePath = call.getString("filePath");
        String folderPath = call.getString("folderPath");
        String title = call.getString("title");
        Long duration = call.getLong("duration");
        Long size = call.getLong("size");
        String requestedDecoderMode = call.getString("decoderMode");
        if (requestedDecoderMode != null && !requestedDecoderMode.trim().isEmpty()) {
            currentDecoderMode = requestedDecoderMode.trim();
        } else {
            currentDecoderMode = "HW";
        }

        Uri mediaUri;
        try {
            Log.d("VIDORA_PLAYBACK", "Original URI: " + uriString);
            if (filePath != null && !filePath.trim().isEmpty()) {
                File directFile = new File(filePath.trim());
                if (directFile.exists() && directFile.canRead()) {
                    mediaUri = Uri.fromFile(directFile);
                } else {
                    mediaUri = resolveMediaUri(uriString);
                }
            } else {
                mediaUri = resolveMediaUri(uriString);
            }
            Log.d("VIDORA_PLAYBACK", "Resolved Media URI: " + mediaUri);

            if (!validateUriAccessible(getContext(), mediaUri)) {
                Log.w("VIDORA_PLAYBACK", "Warning: URI accessibility check note: " + mediaUri);
                if ("file".equalsIgnoreCase(mediaUri.getScheme())) {
                    call.reject("Media file not found or inaccessible: " + mediaUri);
                    return;
                }
            }
        } catch (Exception error) {
            Log.e("VIDORA_PLAYBACK", "Failed to resolve media URI.", error);
            call.reject("Invalid video URI.", error);
            return;
        }

        Double startPositionSec = call.getDouble("startPosition");
        Boolean autoPlayParam = call.getBoolean("autoPlay", false);
        final long startPositionMs = (startPositionSec != null && startPositionSec > 0)
            ? Math.round(startPositionSec * 1000.0)
            : 0L;
        final boolean initialPlayWhenReady = Boolean.TRUE.equals(autoPlayParam);

        ensurePlayerThread();
        final Uri finalMediaUri = mediaUri;
        currentMediaUri = finalMediaUri;
        currentMediaFilePath = (filePath != null && !filePath.isEmpty()) ? filePath : null;
        loadedMediaDurationMs = (duration != null && duration > 0) ? duration : 0L;
        lastSafePlaybackDurationMs = loadedMediaDurationMs;
        recoveryAttempts = 0;
        lastSafePlaybackPositionMs = startPositionMs;
        isSeekingActive = false;
        stallNudgeAttempts = 0;
        stallPlayerRebuildAttempts = 0;
        lastWatchdogBufferedPosMs = -1;
        isPlayerActive = true;

        playerHandler.post(() -> {
            try {
                if (smartMuxManager != null) {
                    smartMuxManager.resetForNewMedia(
                        finalMediaUri,
                        filePath,
                        title,
                        duration != null ? duration : 0,
                        size != null ? size : 0
                    );
                }
                createPlayer(finalMediaUri, startPositionMs, initialPlayWhenReady);
                updatePictureInPictureParams();

                JSObject result = new JSObject();
                result.put("uri", finalMediaUri.toString());
                result.put("loaded", true);
                call.resolve(result);
            } catch (Exception error) {
                Log.e("VIDORA_PLAYBACK", "Failed to load video.", error);
                call.reject("Failed to load video: " + error.getMessage(), error);
            }
        });
    }

    // =========================================================
    // CREATE PLAYER (Hardware Decoding & Format Optimization)
    // =========================================================

    private void createPlayer(Uri mediaUri) {
        createPlayer(mediaUri, 0, false);
    }

    private void createPlayer(Uri mediaUri, long startPositionMs, boolean playWhenReady) {
        releasePlayerInternal();

        Context context = getContext();
        // 1. Hardware Accelerated Renderers with FFmpeg Software Fallback and Universal Audio Sink
        DefaultRenderersFactory renderersFactory = new NextRenderersFactory(context) {
            @Override
            protected AudioSink buildAudioSink(
                Context context,
                boolean enableFloatOutput,
                boolean enableAudioTrackPlaybackParams
            ) {
                // Set enableFloatOutput to false for universal 5.1 / 6-channel surround sound downmixing.
                // Android's AudioTrack fails with ERROR_BAD_VALUE when given 6-channel float PCM on phones,
                // whereas 16-bit integer PCM is supported universally on 100% of devices.
                return new DefaultAudioSink.Builder(context)
                    .setAudioCapabilities(AudioCapabilities.getCapabilities(context))
                    .setEnableFloatOutput(false)
                    .setEnableAudioTrackPlaybackParams(true)
                    .build();
            }

            @Override
            protected void buildTextRenderers(
                Context context,
                TextOutput output,
                Looper outputLooper,
                int extensionRendererMode,
                ArrayList<Renderer> out
            ) {
                super.buildTextRenderers(context, output, outputLooper, extensionRendererMode, out);
                for (Renderer r : out) {
                    if (r instanceof TextRenderer) {
                        ((TextRenderer) r).experimentalSetLegacyDecodingEnabled(true);
                    }
                }
            }
        };

        // Decoder configuration based on currentDecoderMode:
        // setEnableDecoderFallback(true) allows ExoPlayer to try the next available decoder
        // (including FFmpeg FfmpegVideoRenderer) when the preferred hardware decoder fails
        // on 10-bit HEVC (Main 10@L4), high bitrates, or unsupported color profiles.
        renderersFactory.setEnableDecoderFallback(true);
        renderersFactory.setAllowedVideoJoiningTimeMs(5000L);
        if ("SW".equalsIgnoreCase(currentDecoderMode)) {
            // Software mode: Prefer FFmpeg software video & audio renderers ahead of MediaCodec
            renderersFactory.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER);
            renderersFactory.setMediaCodecSelector((mimeType, requiresSecureDecoder, requiresTunnelingDecoder) -> {
                List<MediaCodecInfo> decoders = MediaCodecUtil.getDecoderInfos(mimeType, requiresSecureDecoder, requiresTunnelingDecoder);
                // Only sort video decoders for SW; never restrict audio decoders!
                if (MimeTypes.isVideo(mimeType)) {
                    List<MediaCodecInfo> sorted = new ArrayList<>();
                    // Software decoders first
                    for (MediaCodecInfo info : decoders) {
                        if (info.softwareOnly || !info.hardwareAccelerated || (info.name != null && (info.name.startsWith("c2.android.") || info.name.startsWith("OMX.google.")))) {
                            sorted.add(info);
                        }
                    }
                    // Retain HW decoders as secondary fallback
                    for (MediaCodecInfo info : decoders) {
                        if (!sorted.contains(info)) {
                            sorted.add(info);
                        }
                    }
                    return sorted.isEmpty() ? decoders : sorted;
                }
                return decoders;
            });
        } else if ("HW+".equalsIgnoreCase(currentDecoderMode)) {
            // HW+ mode: Hardware first with FFmpeg fallback if hardware decoder fails on 10-bit HEVC
            renderersFactory.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
            renderersFactory.setMediaCodecSelector((mimeType, requiresSecureDecoder, requiresTunnelingDecoder) -> {
                List<MediaCodecInfo> decoders = MediaCodecUtil.getDecoderInfos(mimeType, requiresSecureDecoder, requiresTunnelingDecoder);
                // Only sort video decoders for HW+; never restrict audio decoders!
                if (MimeTypes.isVideo(mimeType)) {
                    List<MediaCodecInfo> sorted = new ArrayList<>();
                    // Hardware-accelerated decoders first
                    for (MediaCodecInfo info : decoders) {
                        if (info.hardwareAccelerated) {
                            sorted.add(info);
                        }
                    }
                    // Software decoders appended as fallback for 10-bit HEVC (Main 10) on devices without 10-bit HW support
                    for (MediaCodecInfo info : decoders) {
                        if (!sorted.contains(info)) {
                            sorted.add(info);
                        }
                    }
                    return sorted.isEmpty() ? decoders : sorted;
                }
                return decoders;
            });
        } else {
            // Default HW mode: keep synchronous MediaCodec queueing on TextureView so seek flushes never stall output buffers
            renderersFactory.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
            renderersFactory.setMediaCodecSelector((mimeType, requiresSecureDecoder, requiresTunnelingDecoder) -> {
                List<MediaCodecInfo> decoders = MediaCodecUtil.getDecoderInfos(mimeType, requiresSecureDecoder, requiresTunnelingDecoder);
                if (MimeTypes.isVideo(mimeType)) {
                    List<MediaCodecInfo> sorted = new ArrayList<>();
                    for (MediaCodecInfo info : decoders) {
                        if (info.hardwareAccelerated) {
                            sorted.add(info);
                        }
                    }
                    for (MediaCodecInfo info : decoders) {
                        if (!sorted.contains(info)) {
                            sorted.add(info);
                        }
                    }
                    return sorted.isEmpty() ? decoders : sorted;
                }
                return decoders;
            });
        }

        // 2. Comprehensive Extractor Factory for All Containers (True Keyframe Index Seeking & Large-File Support)
        DefaultExtractorsFactory defaultExtractorsFactory = new DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
            .setMp4ExtractorFlags(Mp4Extractor.FLAG_WORKAROUND_IGNORE_EDIT_LISTS)
            .setFragmentedMp4ExtractorFlags(
                FragmentedMp4Extractor.FLAG_WORKAROUND_IGNORE_EDIT_LISTS
                | FragmentedMp4Extractor.FLAG_MERGE_FRAGMENTED_SIDX
            )
            .setTsExtractorFlags(
                DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
            )
            .setTsExtractorTimestampSearchBytes(600 * 1024);

        ExtractorsFactory extractorsFactory = new ExtractorsFactory() {
            @Override
            public Extractor[] createExtractors() {
                return patch(defaultExtractorsFactory.createExtractors());
            }

            @Override
            public Extractor[] createExtractors(Uri uri, Map<String, List<String>> responseHeaders) {
                return patch(defaultExtractorsFactory.createExtractors(uri, responseHeaders));
            }

            private Extractor[] patch(Extractor[] defaultExtractors) {
                Extractor[] result = new Extractor[defaultExtractors.length];
                for (int i = 0; i < defaultExtractors.length; i++) {
                    if (defaultExtractors[i] instanceof MatroskaExtractor) {
                        result[i] = new PatchedMatroskaExtractor(
                            new DefaultSubtitleParserFactory(),
                            0
                        );
                    } else {
                        result[i] = defaultExtractors[i];
                    }
                }
                return result;
            }
        };

        // 3. High-Quality Track Selector — allow exceeding renderer capabilities so ExoPlayer
        // attempts 10-bit HEVC and multichannel 5.1 playback even when hardware decoders report limited capabilities.
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(context);
        DefaultTrackSelector.Parameters parameters = trackSelector.buildUponParameters()
            .setAllowVideoMixedMimeTypeAdaptiveness(true)
            .setAllowVideoNonSeamlessAdaptiveness(true)
            .setAllowAudioMixedMimeTypeAdaptiveness(true)
            .setAllowAudioMixedChannelCountAdaptiveness(true)
            .setExceedRendererCapabilitiesIfNecessary(true)  // Critical for 4K/10-bit HEVC & multichannel 5.1
            .build();
        trackSelector.setParameters(parameters);

        // 4. Memory-Bounded Load Control for Large 4K/MKV Drag-Seeking & Playback.
        // Uses 64KB allocator segments and enforces the 48MB byte cap cleanly (prioritizeTimeOverSizeThresholds=false)
        // while keeping 400ms/500ms playback start/rebuffer thresholds so high-bitrate seeks never OOM or deadlock.
        DefaultAllocator allocator = new DefaultAllocator(true, 64 * 1024);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setAllocator(allocator)
            .setBufferDurationsMs(
                2000, // Min buffer: 2.0s
                6000, // Max buffer: 6.0s
                400,  // Playback start buffer: 0.4s
                500   // Rebuffer threshold: 0.5s (quick recovery after drag-seeks)
            )
            .setTargetBufferBytes(48 * 1024 * 1024) // Strict 48 MB RAM cap prevents OOM crashes on large files
            .setPrioritizeTimeOverSizeThresholds(false)
            .setBackBuffer(1000, false) // 1s back buffer
            .build();

        // 5. Robust Universal DataSource with ContentResolver support
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(context);
        DefaultMediaSourceFactory mediaSourceFactory =
            new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory);
        currentMediaSourceFactory = mediaSourceFactory;

        // 6. Build ExoPlayer
        player = new ExoPlayer.Builder(context, renderersFactory)
            .setTrackSelector(trackSelector)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .build();

        // 7. Audio Attributes for Multichannel Downmixing & System Audio Routing
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        player.setAudioAttributes(audioAttributes, true);

        if (playerView != null) {
            Runnable attachAndApply = () -> {
                if (playerView != null) {
                    playerView.setPlayer(player);
                    Activity act = getActivity();
                    if (pictureInPicture || (act != null && act.isInPictureInPictureMode())) {
                        if (playerView.getParent() instanceof ViewGroup) {
                            applyPipPlayerViewLayout((ViewGroup) playerView.getParent());
                        }
                    } else {
                        playerView.setVisibility(View.VISIBLE);
                    }
                }
            };
            if (Looper.myLooper() == Looper.getMainLooper()) {
                attachAndApply.run();
            } else if (getActivity() != null) {
                getActivity().runOnUiThread(attachAndApply);
            }
        }

        if (isDecoderSwitching) {
            player.setVolume(0f); // Silence initial audio buffer during decoder handover
        } else {
            player.setVolume(currentVolume);
        }
        player.setPlaybackSpeed(currentPlaybackRate);
        player.setRepeatMode(loopEnabled ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
        player.setSeekParameters(SeekParameters.CLOSEST_SYNC);

        player.addListener(new Player.Listener() {
            @Override
            public void onPositionDiscontinuity(
                @NonNull Player.PositionInfo oldPosition,
                @NonNull Player.PositionInfo newPosition,
                @Player.DiscontinuityReason int reason
            ) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                    Log.d("VIDORA_SEEK", "Discontinuity seek processed to: " + newPosition.positionMs + "ms");
                    checkAndCompleteSeek();
                }
            }

            @Override
            public void onRenderedFirstFrame() {
                hideFreezeFrameOverlay();
                recoveryAttempts = 0;
                stallNudgeAttempts = 0;
                stallPlayerRebuildAttempts = 0;
                lastWatchdogBufferedPosMs = -1;
                if (isDecoderSwitching) {
                    isDecoderSwitching = false;
                    decoderSwitchTargetPositionMs = -1;
                    if (player != null) {
                        player.setVolume(currentVolume);
                    }
                    startPositionUpdates();
                    JSObject data = new JSObject();
                    data.put("position", player != null ? player.getCurrentPosition() / 1000.0 : 0);
                    long dur = player != null ? player.getDuration() : 0;
                    if (dur <= 0 && lastSafePlaybackDurationMs > 0) dur = lastSafePlaybackDurationMs;
                    data.put("duration", dur > 0 ? dur / 1000.0 : 0);
                    notifyListeners("playbackRenderedFirstFrame", data);
                }
                checkAndCompleteSeek();
                ensureVideoBrightnessOverlay();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    cancelBufferingStallWatchdog();
                    stallNudgeAttempts = 0;
                    lastWatchdogBufferedPosMs = -1;
                    stopPositionUpdates();
                    notifyListeners("ended", new JSObject());
                } else if (playbackState == Player.STATE_READY) {
                    cancelBufferingStallWatchdog();
                    recoveryAttempts = 0;
                    stallNudgeAttempts = 0;
                    stallPlayerRebuildAttempts = 0;
                    lastWatchdogBufferedPosMs = -1;
                    if (player != null) {
                        player.setSeekParameters(SeekParameters.CLOSEST_SYNC);
                    }
                    // NOTE: During decoder switching, DO NOT hide overlay or clear isDecoderSwitching here!
                    // Wait for onRenderedFirstFrame() so the surface has drawn the target frame.
                    if (!isDecoderSwitching) {
                        hideFreezeFrameOverlay();
                        checkAndCompleteSeek();
                    }
                    emitMediaInfoChanged();
                    if (player != null && player.isPlaying()) {
                        startPositionUpdates();
                    }
                } else if (playbackState == Player.STATE_BUFFERING) {
                    lastWatchdogBufferedPosMs = player != null ? player.getBufferedPosition() : -1;
                    stallGraceCheckUsed = false;
                    scheduleBufferingStallWatchdog();
                    startPositionUpdates();
                } else if (playbackState == Player.STATE_IDLE) {
                    cancelBufferingStallWatchdog();
                    stopPositionUpdates();
                }
                emitPlaybackStateChanged(playbackState);
                sendState(true);
                updatePictureInPictureParams();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                wasPlayingBeforeError = isPlaying;
                sendState(true);
                updatePictureInPictureParams();
                if (isPlaying || isDecoderSwitching || (player != null && player.getPlaybackState() == Player.STATE_BUFFERING)) {
                    startPositionUpdates();
                } else {
                    stopPositionUpdates();
                }
            }

            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                initAudioEffects(audioSessionId);
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                emitMediaInfoChanged();
                updatePictureInPictureParams();
            }

            @Override
            public void onTracksChanged(@NonNull Tracks tracks) {
                emitMediaInfoChanged();
                checkAndTriggerSmartMux(tracks);
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                handlePlaybackError(error);
            }
        });

        // ── Smart Mux Media Source Setup ──────────────────────────────────────────────────
        AudioCandidate cachedAudio = smartMuxManager != null ? smartMuxManager.checkCachedPairing() : null;

        if (cachedAudio != null) {
            // Fast path: cached pairing — apply MergingMediaSource immediately
            Log.i("VidoraSmartMux", "Pre-pairing video with cached audio: " + cachedAudio.getDisplayName());
            MediaSource mergedSource = SmartMuxManager.createMergingMediaSource(
                mediaSourceFactory, mediaUri, cachedAudio.getUri());
            if (startPositionMs > 0) {
                player.setMediaSource(mergedSource, startPositionMs);
            } else {
                player.setMediaSource(mergedSource);
            }
            player.setPlayWhenReady(playWhenReady);
            player.prepare();
        } else {
            // Always prepare the media item in ExoPlayer so its native MatroskaExtractor parses
            // all container tracks (10-bit HEVC, 5.1 HE-AAC audio, and subtitles).
            // onTracksChanged will automatically trigger Smart Mux if the file is truly video-only.
            MediaItem mediaItem = MediaItem.fromUri(mediaUri);
            if (startPositionMs > 0) {
                player.setMediaItem(mediaItem, startPositionMs);
            } else {
                player.setMediaItem(mediaItem);
            }
            player.setPlayWhenReady(playWhenReady);
            player.prepare();
        }

        int audioSessionId = player.getAudioSessionId();
        if (audioSessionId != C.AUDIO_SESSION_ID_UNSET && audioSessionId != 0) {
            initAudioEffects(audioSessionId);
        }

        if (!isDecoderSwitching) {
            startPositionUpdates();
        }
    }

    private void initAudioEffects(int audioSessionId) {
        releaseAudioEffects();
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId == 0) return;
        try {
            equalizer = new Equalizer(0, audioSessionId);
            equalizer.setEnabled(equalizerEnabled);
            if (currentEqualizerPreset >= 0 && currentEqualizerPreset < equalizer.getNumberOfPresets()) {
                equalizer.usePreset(currentEqualizerPreset);
            }
            bassBoost = new BassBoost(0, audioSessionId);
            bassBoost.setEnabled(equalizerEnabled && bassBoost.getStrengthSupported());
            if (bassBoost.getStrengthSupported()) {
                bassBoost.setStrength((short) currentBassBoostStrength);
            }
        } catch (Exception e) {
            Log.w(TAG, "Audio effect initialization note: " + e.getMessage());
        }
    }

    private void releaseAudioEffects() {
        if (equalizer != null) {
            try {
                equalizer.release();
            } catch (Exception ignored) {}
            equalizer = null;
        }
        if (bassBoost != null) {
            try {
                bassBoost.release();
            } catch (Exception ignored) {}
            bassBoost = null;
        }
    }


    // =========================================================
    // ATTACH PLAYER VIEW
    // =========================================================

    @PluginMethod
    public void attachView(PluginCall call) {
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        Double width = call.getDouble("width");
        Double height = call.getDouble("height");

        if (x == null || y == null || width == null || height == null) {
            call.reject("PlayerView bounds are required.");
            return;
        }

        final int left = Math.max(0, x.intValue());
        final int top = Math.max(0, y.intValue());
        final int viewWidth = Math.max(1, width.intValue());
        final int viewHeight = Math.max(1, height.intValue());

        Activity act = getActivity();
        if (pictureInPicture || (act != null && act.isInPictureInPictureMode())) {
            call.resolve();
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                Activity activity = getActivity();
                if (pictureInPicture || (activity != null && activity.isInPictureInPictureMode())) {
                    call.resolve();
                    return;
                }

                ensurePlayerView();

                if (activity != null) {
                    Window window = activity.getWindow();
                    if (window != null) {
                        AndroidCompatibility.applyDisplayCutoutMode(window);
                        WindowCompat.setDecorFitsSystemWindows(window, false);
                        WindowInsetsControllerCompat insetsController =
                            WindowCompat.getInsetsController(window, window.getDecorView());
                        if (insetsController != null) {
                            // Ensure white status bar and navigation bar icons for cinematic dark/Royal Amethyst player
                            insetsController.setAppearanceLightStatusBars(false);
                            insetsController.setAppearanceLightNavigationBars(false);
                        }
                    }
                }

                getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
                if (player != null && playerView != null && playerView.getPlayer() == null) {
                    playerView.setPlayer(player);
                }
                lastBoundsLeft = left;
                lastBoundsTop = top;
                lastBoundsWidth = viewWidth;
                lastBoundsHeight = viewHeight;
                isPlayerActive = true;
                updatePictureInPictureParams();

                updatePlayerViewLayout(left, top, viewWidth, viewHeight);
                if (playerView != null) {
                    playerView.setVisibility(View.VISIBLE);
                }

                if (!isRotationLocked && activity != null) {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                    enableOrientationListener();
                }

                call.resolve();
            } catch (Exception error) {
                Log.e(TAG, "Failed to attach PlayerView.", error);
                call.reject("Failed to attach PlayerView.", error);
            }
        });
    }

    // =========================================================
    // UPDATE PLAYER VIEW BOUNDS
    // =========================================================

    @PluginMethod
    public void updateViewBounds(PluginCall call) {
        Double x = call.getDouble("x");
        Double y = call.getDouble("y");
        Double width = call.getDouble("width");
        Double height = call.getDouble("height");

        if (x == null || y == null || width == null || height == null) {
            call.reject("PlayerView bounds are required.");
            return;
        }

        final int left = Math.max(0, x.intValue());
        final int top = Math.max(0, y.intValue());
        final int viewWidth = Math.max(1, width.intValue());
        final int viewHeight = Math.max(1, height.intValue());

        Activity act = getActivity();
        if (pictureInPicture || (act != null && act.isInPictureInPictureMode())) {
            call.resolve();
            return;
        }

        getActivity().runOnUiThread(() -> {
            Activity currentAct = getActivity();
            if (pictureInPicture || (currentAct != null && currentAct.isInPictureInPictureMode())) {
                call.resolve();
                return;
            }

            if (playerView == null) {
                ensurePlayerView();
            }
            if (playerView != null) {
                if (player != null && playerView.getPlayer() == null) {
                    playerView.setPlayer(player);
                }
                getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
                lastBoundsLeft = left;
                lastBoundsTop = top;
                lastBoundsWidth = viewWidth;
                lastBoundsHeight = viewHeight;
                isPlayerActive = true;
                updatePictureInPictureParams();

                updatePlayerViewLayout(left, top, viewWidth, viewHeight);
                playerView.setVisibility(View.VISIBLE);
            }
            call.resolve();
        });
    }

    // =========================================================
    // ENSURE PLAYER VIEW
    // =========================================================

    private void ensurePlayerView() {
        Activity activity = getActivity();
        if (activity == null || playerView != null) {
            return;
        }

        ViewGroup webViewParent = (ViewGroup) getBridge().getWebView().getParent();
        playerView = (PlayerView) activity.getLayoutInflater().inflate(
            R.layout.native_player_view,
            webViewParent,
            false
        );

        freezeFrameOverlay = new ImageView(activity);
        freezeFrameOverlay.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        freezeFrameOverlay.setScaleType(ImageView.ScaleType.FIT_CENTER);
        freezeFrameOverlay.setVisibility(View.GONE);
        playerView.addView(freezeFrameOverlay);

        if (player != null) {
            playerView.setPlayer(player);
        }

        applyResizeMode();

        ViewGroup.LayoutParams params = createLayoutParams(webViewParent, 0, 0, 1, 1);
        int webViewIndex = webViewParent.indexOfChild(getBridge().getWebView());
        webViewParent.addView(playerView, webViewIndex, params);
        rootContainer = webViewParent;
        getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
        ensureVideoBrightnessOverlay();
    }

    private ViewGroup.LayoutParams createLayoutParams(ViewGroup parent, int x, int y, int width, int height) {
        if (parent instanceof androidx.coordinatorlayout.widget.CoordinatorLayout) {
            androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams params =
                new androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams(width, height);
            params.leftMargin = x;
            params.topMargin = y;
            params.gravity = Gravity.TOP | Gravity.START;
            return params;
        } else if (parent instanceof FrameLayout) {
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(width, height);
            params.leftMargin = x;
            params.topMargin = y;
            params.gravity = Gravity.TOP | Gravity.START;
            return params;
        } else {
            ViewGroup.MarginLayoutParams params = new ViewGroup.MarginLayoutParams(width, height);
            params.leftMargin = x;
            params.topMargin = y;
            return params;
        }
    }

    private void updatePlayerViewLayout(int x, int y, int width, int height) {
        if (playerView == null) return;
        ViewGroup parent = (ViewGroup) playerView.getParent();
        if (parent == null) return;

        Activity act = getActivity();
        if (pictureInPicture || (act != null && act.isInPictureInPictureMode())) {
            applyPipPlayerViewLayout(parent);
            return;
        }

        // Allow the rotated PlayerView to draw outside its layout bounds without clipping
        parent.setClipChildren(false);
        parent.setClipToPadding(false);

        int rot = currentVideoRotation;
        if (rot == 90 || rot == 270) {
            // For 90° / 270° rotations the PlayerView is physically swapped (portrait↔landscape).
            // We keep the layout bounds matching the container rectangle (width × height)
            // but transpose the view's own w/h so aspect-ratio fitting works correctly,
            // then shift the view's pivot so it stays centred inside the container.
            int layoutW = height;  // transposed: view's own width = container height
            int layoutH = width;   // transposed: view's own height = container width
            int centerX = x + width / 2;
            int centerY = y + height / 2;
            int layoutLeft = centerX - layoutW / 2;
            int layoutTop  = centerY - layoutH / 2;
            ViewGroup.LayoutParams params = createLayoutParams(parent, layoutLeft, layoutTop, layoutW, layoutH);
            playerView.setLayoutParams(params);
        } else {
            // 0° / 180° — normal bounds
            ViewGroup.LayoutParams params = createLayoutParams(parent, x, y, width, height);
            playerView.setLayoutParams(params);
        }
        // Apply the visual rotation after layout so the view rotates around its centre
        playerView.setRotation(rot);
    }

    // =========================================================
    // DETACH VIEW
    // =========================================================

    @PluginMethod
    public void detachView(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            detachPipExitLayoutListener(getActivity());
            if (freezeFrameOverlay != null && freezeFrameOverlay.getParent() instanceof ViewGroup) {
                ((ViewGroup) freezeFrameOverlay.getParent()).removeView(freezeFrameOverlay);
            }
            freezeFrameOverlay = null;
            if (playerView != null && playerView.getParent() instanceof ViewGroup) {
                ViewGroup parent = (ViewGroup) playerView.getParent();
                parent.removeView(playerView);
            }
            if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
                ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
            }
            videoBrightnessOverlay = null;
            playerView = null;
            rootContainer = null;
            currentVideoRotation = 0;
            currentVideoScale = 1.0f;
            pictureInPicture = false;
            isPlayerActive = false;
            updatePictureInPictureParams();

            getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);

            disableOrientationListener();
            isRotationLocked = false;

            Activity activity = getActivity();
            if (activity != null) {
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                Window window = activity.getWindow();
                if (window != null) {
                    WindowInsetsControllerCompat insetsController =
                        WindowCompat.getInsetsController(window, window.getDecorView());
                    if (insetsController != null) {
                        insetsController.show(WindowInsetsCompat.Type.systemBars());
                    }
                }
                MainActivity.applyCurrentSystemBars(activity);
            }
            call.resolve();
        });
    }

    // =========================================================
    // PLAYBACK CONTROLS
    // =========================================================

    @PluginMethod
    public void play(PluginCall call) {
        runOnPlayerThread(() -> {
            if (player == null) {
                call.reject("Player is not initialized.");
                return;
            }
            player.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        runOnPlayerThread(() -> {
            if (player == null) {
                call.reject("Player is not initialized.");
                return;
            }
            player.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        runOnPlayerThread(() -> {
            if (player == null) {
                call.reject("Player is not initialized.");
                return;
            }
            stopPositionUpdates();
            player.stop();
            isPlayerActive = false;
            lastSentStatePosMs = -1L;
            lastSentStatePlaybackState = -1;
            updatePictureInPictureParams();
            call.resolve();
        });
    }

    @PluginMethod
    public void seek(PluginCall call) {
        Double position = call.getDouble("position");
        if (position == null) {
            call.reject("Position is required.");
            return;
        }

        Long passedSeekId = call.hasOption("seekId") ? call.getLong("seekId") : null;
        final long seekId = passedSeekId != null ? passedSeekId : seekIdGenerator.incrementAndGet();
        final double posSec = position;

        runOnPlayerThread(() -> {
            if (player == null) {
                call.reject("Player is not initialized.");
                return;
            }

            long dur = player.getDuration();
            long effectiveDur = dur > 0 ? dur : loadedMediaDurationMs;
            long targetMs = (long) Math.round(posSec * 1000.0);

            if (effectiveDur > 0) {
                targetMs = Math.max(0, Math.min(effectiveDur, targetMs));
            } else {
                targetMs = Math.max(0, targetMs);
            }

            currentSeekId = seekId;
            pendingSeekTargetMs = targetMs;
            isSeekingActive = true;
            stallNudgeAttempts = 0;
            stallPlayerRebuildAttempts = 0;
            lastWatchdogBufferedPosMs = -1;

            Log.d("VIDORA_SEEK", "Seek request id=" + seekId + " target=" + targetMs + "ms (dur=" + effectiveDur + "ms, isSeekable=" + player.isCurrentMediaItemSeekable() + ")");

            JSObject startData = new JSObject();
            startData.put("seekId", seekId);
            startData.put("targetPosition", targetMs / 1000.0);
            notifyListeners("playbackSeekStarted", startData);

            if (player.getPlaybackState() == Player.STATE_IDLE) {
                player.prepare();
            }
            player.setSeekParameters(SeekParameters.CLOSEST_SYNC);
            player.seekTo(targetMs);

            // Watchdog fallback: cancel any previous timer so rapid drag-seeks only track the latest seekId
            final long watchdogSeekId = seekId;
            if (playerHandler != null) {
                if (seekWatchdogRunnable != null) {
                    playerHandler.removeCallbacks(seekWatchdogRunnable);
                }
                seekWatchdogRunnable = () -> {
                    if (isSeekingActive && currentSeekId == watchdogSeekId) {
                        checkAndCompleteSeek();
                    }
                };
                playerHandler.postDelayed(seekWatchdogRunnable, 5000L);
            }

            JSObject res = new JSObject();
            res.put("seekId", seekId);
            res.put("targetPosition", targetMs / 1000.0);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        Double volume = call.getDouble("volume");
        if (volume == null) {
            call.reject("Volume is required.");
            return;
        }
        currentVolume = (float) Math.max(0.0, Math.min(1.0, volume));
        runOnPlayerThread(() -> {
            if (player != null) {
                player.setVolume(currentVolume);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getSystemMediaVolume(PluginCall call) {
        try {
            AudioManager audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) {
                call.reject("AudioManager not available");
                return;
            }
            int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int percentage = max > 0 ? Math.round(((float) current / (float) max) * 100f) : 0;

            JSObject res = new JSObject();
            res.put("currentVolume", current);
            res.put("maxVolume", max);
            res.put("percentage", percentage);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to get system media volume: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void setSystemMediaVolume(PluginCall call) {
        try {
            AudioManager audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) {
                call.reject("AudioManager not available");
                return;
            }
            int max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int targetVolume = current;

            if (call.hasOption("percentage")) {
                double pct = call.getDouble("percentage", 0.0);
                pct = Math.max(0.0, Math.min(100.0, pct));
                targetVolume = (int) Math.round((pct / 100.0) * max);
            } else if (call.hasOption("volume")) {
                double vol = call.getDouble("volume", (double) current);
                if (vol >= 0.0 && vol <= 1.0 && max > 1) {
                    targetVolume = (int) Math.round(vol * max);
                } else {
                    targetVolume = (int) Math.round(vol);
                }
            }

            targetVolume = Math.max(0, Math.min(max, targetVolume));
            if (targetVolume != current) {
                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, targetVolume, 0);
            }

            int actualCurrent = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int actualPercentage = max > 0 ? Math.round(((float) actualCurrent / (float) max) * 100f) : 0;

            JSObject res = new JSObject();
            res.put("currentVolume", actualCurrent);
            res.put("maxVolume", max);
            res.put("percentage", actualPercentage);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to set system media volume: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void setLoop(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("Loop boolean is required.");
            return;
        }
        loopEnabled = enabled;
        runOnPlayerThread(() -> {
            if (player != null) {
                player.setRepeatMode(loopEnabled ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setPlaybackRate(PluginCall call) {
        Double rate = call.getDouble("rate");
        if (rate == null) {
            call.reject("Rate is required.");
            return;
        }
        currentPlaybackRate = (float) Math.max(0.25, Math.min(4.0, rate));
        runOnPlayerThread(() -> {
            if (player != null) {
                player.setPlaybackSpeed(currentPlaybackRate);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setResizeMode(PluginCall call) {
        String mode = call.getString("mode");
        if (mode == null || mode.trim().isEmpty()) {
            call.reject("Resize mode is required.");
            return;
        }
        currentResizeMode = mode;
        getActivity().runOnUiThread(() -> {
            applyResizeMode();
            call.resolve();
        });
    }

    private void applyResizeMode() {
        if (playerView == null) return;
        Activity act = getActivity();
        if (pictureInPicture || (act != null && act.isInPictureInPictureMode())) {
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
            return;
        }
        switch (currentResizeMode) {
            case "fill":
            case "stretch":
            case "16:9":
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL);
                break;
            case "zoom":
            case "crop":
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM);
                break;
            case "fixed_width":
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIXED_WIDTH);
                break;
            case "fixed_height":
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIXED_HEIGHT);
                break;
            case "fit":
            default:
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
                break;
        }
    }

    // =========================================================
    // FULLSCREEN & PIP
    // =========================================================

    @PluginMethod
    public void toggleFullscreen(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity is unavailable.");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                fullscreen = !fullscreen;
                Window window = activity.getWindow();
                if (window != null) {
                    WindowInsetsControllerCompat insetsController =
                        WindowCompat.getInsetsController(window, window.getDecorView());
                    if (fullscreen) {
                        AndroidCompatibility.applyDisplayCutoutMode(window);
                        if (insetsController != null) {
                            insetsController.hide(WindowInsetsCompat.Type.systemBars());
                            insetsController.setSystemBarsBehavior(
                                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                            );
                            insetsController.setAppearanceLightStatusBars(false);
                            insetsController.setAppearanceLightNavigationBars(false);
                        }
                    } else {
                        if (insetsController != null) {
                            insetsController.show(WindowInsetsCompat.Type.systemBars());
                            insetsController.setAppearanceLightStatusBars(false);
                            insetsController.setAppearanceLightNavigationBars(false);
                        }
                    }
                }

                JSObject data = new JSObject();
                data.put("fullscreen", fullscreen);
                notifyListeners("fullscreen", data);

                JSObject result = new JSObject();
                result.put("fullscreen", fullscreen);
                call.resolve(result);
            } catch (Exception error) {
                fullscreen = false;
                call.reject("Fullscreen failed.", error);
            }
        });
    }

    @PluginMethod
    public void setSystemBarsVisible(PluginCall call) {
        Boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        if (pictureInPicture || activity.isInPictureInPictureMode()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    WindowInsetsControllerCompat insetsController =
                        WindowCompat.getInsetsController(window, window.getDecorView());
                    if (insetsController != null) {
                        insetsController.setSystemBarsBehavior(
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                        if (Boolean.TRUE.equals(visible)) {
                            insetsController.show(WindowInsetsCompat.Type.systemBars());
                            insetsController.setAppearanceLightStatusBars(false);
                            insetsController.setAppearanceLightNavigationBars(false);
                        } else {
                            insetsController.hide(WindowInsetsCompat.Type.systemBars());
                        }
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to set system bars visibility: " + e.getMessage(), e);
            }
        });
    }

    // =========================================================
    // PICTURE-IN-PICTURE (PiP) COORDINATOR & CONTROLS
    // =========================================================

    public boolean canAutoEnterPiP() {
        Activity activity = getActivity();
        if (activity == null || !AndroidCompatibility.supportsAutoEnterPiP(activity)) {
            return false;
        }
        if (activity.isInPictureInPictureMode()) {
            return false;
        }
        boolean isPlayingOrStarting = player != null && (
            player.isPlaying() ||
            (player.getPlayWhenReady() &&
             player.getPlaybackState() != Player.STATE_ENDED &&
             player.getPlaybackState() != Player.STATE_IDLE)
        );
        return isPlayerActive &&
               isPlayingOrStarting &&
               currentMediaUri != null;
    }

    private int getGcd(int a, int b) {
        return b == 0 ? a : getGcd(b, a % b);
    }

    private Rational getClampedVideoAspectRatio() {
        int width = 16;
        int height = 9;
        float pixelRatio = 1.0f;
        int unappliedRot = 0;

        if (player != null) {
            VideoSize videoSize = player.getVideoSize();
            if (videoSize.width > 0 && videoSize.height > 0) {
                width = videoSize.width;
                height = videoSize.height;
                pixelRatio = videoSize.pixelWidthHeightRatio > 0f ? videoSize.pixelWidthHeightRatio : 1.0f;
                unappliedRot = ((videoSize.unappliedRotationDegrees % 360) + 360) % 360;
            } else {
                Format videoFormat = player.getVideoFormat();
                if (videoFormat != null && videoFormat.width > 0 && videoFormat.height > 0) {
                    width = videoFormat.width;
                    height = videoFormat.height;
                    pixelRatio = videoFormat.pixelWidthHeightRatio > 0f ? videoFormat.pixelWidthHeightRatio : 1.0f;
                    unappliedRot = videoFormat.rotationDegrees != Format.NO_VALUE
                        ? ((videoFormat.rotationDegrees % 360) + 360) % 360
                        : 0;
                }
            }
        }

        int displayWidth = Math.max(1, Math.round(width * pixelRatio));
        int displayHeight = Math.max(1, height);

        if (unappliedRot == 90 || unappliedRot == 270) {
            int tmp = displayWidth;
            displayWidth = displayHeight;
            displayHeight = tmp;
        }

        float ratio = (float) displayWidth / (float) displayHeight;
        final float minRatio = 100f / 239f; // Android PiP minimum (~0.41841f)
        final float maxRatio = 239f / 100f; // Android PiP maximum (2.39f)

        if (ratio > maxRatio) {
            return new Rational(239, 100);
        } else if (ratio < minRatio) {
            return new Rational(100, 239);
        } else {
            int gcd = getGcd(displayWidth, displayHeight);
            if (gcd > 0) {
                return new Rational(displayWidth / gcd, displayHeight / gcd);
            }
            return new Rational(displayWidth, displayHeight);
        }
    }

    private List<RemoteAction> buildPipRemoteActions() {
        Context context = getContext();
        if (context == null) return null;

        List<RemoteAction> actions = new ArrayList<>();

        try {
            // Previous Action
            Intent prevIntent = new Intent(ACTION_PIP_CONTROL).putExtra(EXTRA_PIP_ACTION, PIP_ACTION_PREV);
            prevIntent.setPackage(context.getPackageName());
            PendingIntent prevPendingIntent = PendingIntent.getBroadcast(
                context,
                101,
                prevIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Icon prevIcon = Icon.createWithResource(context, android.R.drawable.ic_media_previous);
            actions.add(new RemoteAction(prevIcon, "Previous", "Previous Video", prevPendingIntent));

            // Play / Pause Action
            boolean isPlaying = player != null && player.isPlaying();
            if (isPlaying) {
                Intent pauseIntent = new Intent(ACTION_PIP_CONTROL).putExtra(EXTRA_PIP_ACTION, PIP_ACTION_PAUSE);
                pauseIntent.setPackage(context.getPackageName());
                PendingIntent pausePendingIntent = PendingIntent.getBroadcast(
                    context,
                    102,
                    pauseIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                Icon pauseIcon = Icon.createWithResource(context, android.R.drawable.ic_media_pause);
                actions.add(new RemoteAction(pauseIcon, "Pause", "Pause Playback", pausePendingIntent));
            } else {
                Intent playIntent = new Intent(ACTION_PIP_CONTROL).putExtra(EXTRA_PIP_ACTION, PIP_ACTION_PLAY);
                playIntent.setPackage(context.getPackageName());
                PendingIntent playPendingIntent = PendingIntent.getBroadcast(
                    context,
                    103,
                    playIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                Icon playIcon = Icon.createWithResource(context, android.R.drawable.ic_media_play);
                actions.add(new RemoteAction(playIcon, "Play", "Resume Playback", playPendingIntent));
            }

            // Next Action
            Intent nextIntent = new Intent(ACTION_PIP_CONTROL).putExtra(EXTRA_PIP_ACTION, PIP_ACTION_NEXT);
            nextIntent.setPackage(context.getPackageName());
            PendingIntent nextPendingIntent = PendingIntent.getBroadcast(
                context,
                104,
                nextIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Icon nextIcon = Icon.createWithResource(context, android.R.drawable.ic_media_next);
            actions.add(new RemoteAction(nextIcon, "Next", "Next Video", nextPendingIntent));
        } catch (Exception e) {
            Log.w(TAG, "Failed to build PiP actions: " + e.getMessage());
        }

        return actions;
    }

    private PictureInPictureParams buildPictureInPictureParams() {
        if (!AndroidCompatibility.supportsPictureInPicture(getContext())) {
            return null;
        }

        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder();

        Rational aspectRatio = getClampedVideoAspectRatio();
        if (aspectRatio != null) {
            builder.setAspectRatio(aspectRatio);
        }

        Activity activity = getActivity();
        boolean inPip = activity != null && activity.isInPictureInPictureMode();

        // Compute centered video content rect matching PiP aspectRatio for smooth transition alignment
        if (!inPip && currentVideoRotation == 0 && playerView != null && playerView.isAttachedToWindow() && playerView.getWidth() > 0 && playerView.getHeight() > 0) {
            Rect sourceRect = new Rect();
            if (playerView.getGlobalVisibleRect(sourceRect) && !sourceRect.isEmpty() && aspectRatio != null && aspectRatio.getDenominator() > 0) {
                float targetRatio = aspectRatio.floatValue();
                int rectW = sourceRect.width();
                int rectH = sourceRect.height();
                if (rectW > 0 && rectH > 0) {
                    float viewRatio = (float) rectW / (float) rectH;
                    if (viewRatio > targetRatio) {
                        int fittedW = Math.max(1, Math.round(rectH * targetRatio));
                        int dx = (rectW - fittedW) / 2;
                        sourceRect.left += dx;
                        sourceRect.right = sourceRect.left + fittedW;
                    } else if (viewRatio < targetRatio) {
                        int fittedH = Math.max(1, Math.round(rectW / targetRatio));
                        int dy = (rectH - fittedH) / 2;
                        sourceRect.top += dy;
                        sourceRect.bottom = sourceRect.top + fittedH;
                    }
                    builder.setSourceRectHint(sourceRect);
                }
            }
        }

        if (AndroidCompatibility.isAtLeastAndroid12()) {
            builder.setAutoEnterEnabled(canAutoEnterPiP());
            builder.setSeamlessResizeEnabled(true);
        }

        List<RemoteAction> actions = buildPipRemoteActions();
        if (actions != null && !actions.isEmpty()) {
            builder.setActions(actions);
        }

        return builder.build();
    }

    private void applyPipPlayerViewLayout(ViewGroup parent) {
        if (playerView == null || parent == null) return;
        parent.setClipChildren(true);
        parent.setClipToPadding(true);

        ViewGroup.LayoutParams p = createLayoutParams(
            parent, 0, 0, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        );
        if (p instanceof FrameLayout.LayoutParams) {
            ((FrameLayout.LayoutParams) p).gravity = Gravity.CENTER;
        } else if (p instanceof androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams) {
            ((androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams) p).gravity = Gravity.CENTER;
        }
        playerView.setLayoutParams(p);
        playerView.setPadding(0, 0, 0, 0);
        playerView.setTranslationX(0f);
        playerView.setTranslationY(0f);
        playerView.setScaleX(1.0f);
        playerView.setScaleY(1.0f);
        playerView.setRotation(0f);
        playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        playerView.setVisibility(View.VISIBLE);
        // Put PlayerView on top of WebView so video is 100% visible,
        // while keeping WebView alive and active behind it for JS event delivery
        playerView.bringToFront();
        playerView.requestLayout();
    }

    private void updatePictureInPictureParams() {
        Activity activity = getActivity();
        if (activity == null || !AndroidCompatibility.supportsPictureInPicture(activity)) return;

        activity.runOnUiThread(() -> {
            try {
                PictureInPictureParams params = buildPictureInPictureParams();
                if (params != null) {
                    activity.setPictureInPictureParams(params);
                }
            } catch (Exception e) {
                Log.w(TAG, "updatePictureInPictureParams: " + e.getMessage());
            }
        });
    }

    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode) {
        this.pictureInPicture = isInPictureInPictureMode;
        Activity activity = getActivity();
        if (activity == null) return;

        activity.runOnUiThread(() -> {
            try {
                detachPipExitLayoutListener(activity);
                if (playerView != null && playerView.getParent() instanceof ViewGroup) {
                    ViewGroup parent = (ViewGroup) playerView.getParent();
                    if (isInPictureInPictureMode) {
                        // In PiP mode, restore system brightness so tiny window doesn't override device display
                        Window window = activity.getWindow();
                        if (window != null) {
                            WindowManager.LayoutParams layout = window.getAttributes();
                            layout.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                            window.setAttributes(layout);
                        }

                        // In PiP mode, configure PlayerView to occupy the complete PiP window cleanly centered
                        disableOrientationListener();
                        applyPipPlayerViewLayout(parent);

                        // Re-assert layout one frame later after Android completes PiP window transition
                        parent.post(() -> {
                            Activity act = getActivity();
                            if (playerView != null && (pictureInPicture || (act != null && act.isInPictureInPictureMode()))) {
                                applyPipPlayerViewLayout(parent);
                            }
                        });
                    } else {
                        // Exiting PiP mode: restore PlayerView scale, resize mode, rotation, and fullscreen container bounds
                        playerView.setScaleX(currentVideoScale);
                        playerView.setScaleY(currentVideoScale);
                        applyResizeMode();
                        if (lastBoundsWidth > 0 && lastBoundsHeight > 0) {
                            updatePlayerViewLayout(lastBoundsLeft, lastBoundsTop, lastBoundsWidth, lastBoundsHeight);
                        }
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().bringToFront();
                            getBridge().getWebView().setVisibility(View.VISIBLE);
                        }

                        Window window = activity.getWindow();
                        if (window != null) {
                            View decorView = window.getDecorView();
                            // Wait for actual non-PiP window resize completion instead of reading transitional decorView bounds
                            pipExitLayoutListener = new View.OnLayoutChangeListener() {
                                @Override
                                public void onLayoutChange(View v, int left, int top, int right, int bottom,
                                                           int oldLeft, int oldTop, int oldRight, int oldBottom) {
                                    if (pictureInPicture || activity.isInPictureInPictureMode() || playerView == null || !isPlayerActive) {
                                        decorView.removeOnLayoutChangeListener(this);
                                        if (pipExitLayoutListener == this) pipExitLayoutListener = null;
                                        return;
                                    }
                                    int w = right - left;
                                    int h = bottom - top;
                                    if (w > 400 && h > 400) {
                                        lastBoundsLeft = 0;
                                        lastBoundsTop = 0;
                                        lastBoundsWidth = w;
                                        lastBoundsHeight = h;
                                        updatePlayerViewLayout(0, 0, w, h);
                                        applyResizeMode();
                                        if (getBridge() != null && getBridge().getWebView() != null) {
                                            getBridge().getWebView().bringToFront();
                                        }
                                        decorView.removeOnLayoutChangeListener(this);
                                        if (pipExitLayoutListener == this) pipExitLayoutListener = null;
                                    }
                                }
                            };
                            decorView.addOnLayoutChangeListener(pipExitLayoutListener);
                        }

                        if (isPlayerActive) {
                            if (!isRotationLocked) {
                                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                                enableOrientationListener();
                            }
                        }

                        // Restore customized screen brightness if active
                        if (currentVideoBrightness >= 0.0f && window != null) {
                            WindowManager.LayoutParams layout = window.getAttributes();
                            layout.screenBrightness = currentVideoBrightness;
                            window.setAttributes(layout);
                        }
                    }
                }

                if (player != null && isPlayerActive && playerHandler != null && isInPictureInPictureMode) {
                    playerHandler.post(() -> {
                        if (player != null && (player.isPlaying() || player.getPlaybackState() == Player.STATE_BUFFERING)) {
                            startPositionUpdates();
                        }
                    });
                }

                JSObject data = new JSObject();
                data.put("pip", isInPictureInPictureMode);
                notifyListeners("pip", data);

                updatePictureInPictureParams();
            } catch (Exception e) {
                Log.e(TAG, "Error in onPictureInPictureModeChanged", e);
            }
        });
    }

    private void detachPipExitLayoutListener(Activity activity) {
        if (activity == null || pipExitLayoutListener == null) return;
        Window window = activity.getWindow();
        if (window != null) {
            window.getDecorView().removeOnLayoutChangeListener(pipExitLayoutListener);
        }
        pipExitLayoutListener = null;
    }

    public void onUserLeaveHint() {
        Activity activity = getActivity();
        if (activity == null) return;
        // Android 12+ (API 31+) seamlessly transitions into PiP via PictureInPictureParams.setAutoEnterEnabled(true).
        // Calling enterPictureInPictureMode() manually here on API 31+ interrupts the system morph gesture.
        if (AndroidCompatibility.supportsAutoEnterPiP(activity)) {
            updatePictureInPictureParams();
            return;
        }
        if (canAutoEnterPiP()) {
            activity.runOnUiThread(() -> enterPictureInPictureInternal(null));
        }
    }

    private void enterPictureInPictureInternal(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            if (call != null) call.reject("Activity is unavailable.");
            return;
        }
        if (!AndroidCompatibility.supportsPictureInPicture(activity)) {
            if (call != null) call.reject("Picture-in-picture is not supported on this device.");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (activity.isInPictureInPictureMode()) {
                    if (call != null) {
                        JSObject res = new JSObject();
                        res.put("pip", true);
                        res.put("success", true);
                        call.resolve(res);
                    }
                    return;
                }

                PictureInPictureParams params = buildPictureInPictureParams();
                boolean success = activity.enterPictureInPictureMode(params);
                // Note: MainActivity.onPictureInPictureModeChanged(...) will fire once Android transitions the window.
                if (!success) {
                    pictureInPicture = false;
                }

                if (call != null) {
                    JSObject res = new JSObject();
                    res.put("pip", success);
                    res.put("success", success);
                    call.resolve(res);
                }
            } catch (Exception error) {
                Log.e(TAG, "enterPictureInPicture failed", error);
                if (call != null) {
                    call.reject("Picture-in-picture failed: " + error.getMessage(), error);
                }
            }
        });
    }

    @PluginMethod
    public void enterPictureInPicture(PluginCall call) {
        enterPictureInPictureInternal(call);
    }

    @PluginMethod
    public void isPictureInPictureSupported(PluginCall call) {
        Activity activity = getActivity();
        boolean supported = AndroidCompatibility.supportsPictureInPicture(activity);
        JSObject res = new JSObject();
        res.put("supported", supported);
        call.resolve(res);
    }

    @PluginMethod
    public void isInPictureInPictureMode(PluginCall call) {
        Activity activity = getActivity();
        boolean inPip = false;
        if (activity != null) {
            inPip = activity.isInPictureInPictureMode();
        }
        JSObject res = new JSObject();
        res.put("pip", inPip);
        call.resolve(res);
    }

    @PluginMethod
    public void togglePictureInPicture(PluginCall call) {
        enterPictureInPictureInternal(call);
    }

    // =========================================================
    // VIDEO SCALE (PINCH ZOOM)
    // =========================================================

    @PluginMethod
    public void setVideoScale(PluginCall call) {
        Double scale = call.getDouble("scale", 1.0);
        getActivity().runOnUiThread(() -> {
            if (playerView != null) {
                Activity act = getActivity();
                boolean inPip = pictureInPicture || (act != null && act.isInPictureInPictureMode());
                if (inPip) {
                    playerView.setScaleX(1.0f);
                    playerView.setScaleY(1.0f);
                    call.resolve();
                    return;
                }
                float s = (float) Math.max(0.5f, Math.min(5.0f, scale));
                currentVideoScale = s;
                playerView.setScaleX(s);
                playerView.setScaleY(s);
            }
            call.resolve();
        });
    }

    // =========================================================
    // SCREENSHOT CAPTURE (PixelCopy for SurfaceView + TextureView Fallback)
    // =========================================================

    @PluginMethod
    public void captureScreenshot(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (playerView == null) {
                    call.reject("Player view is not active.");
                    return;
                }
                View videoSurface = playerView.getVideoSurfaceView();
                if (videoSurface instanceof SurfaceView) {
                    SurfaceView sv = (SurfaceView) videoSurface;
                    int w = sv.getWidth();
                    int h = sv.getHeight();
                    if (w > 0 && h > 0) {
                        Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                        PixelCopy.request(sv, bitmap, copyResult -> {
                            if (copyResult == PixelCopy.SUCCESS) {
                                saveBitmapAndResolve(bitmap, call);
                            } else {
                                captureScreenshotFallback(call);
                            }
                        }, new Handler(Looper.getMainLooper()));
                        return;
                    }
                }

                captureScreenshotFallback(call);
            } catch (Exception error) {
                Log.e(TAG, "Failed to capture screenshot.", error);
                call.reject("Screenshot failed: " + error.getMessage(), error);
            }
        });
    }

    private void captureScreenshotFallback(PluginCall call) {
        try {
            if (playerView == null) {
                call.reject("Player view is not active.");
                return;
            }
            View videoSurface = playerView.getVideoSurfaceView();
            Bitmap bitmap = null;
            if (videoSurface instanceof TextureView) {
                bitmap = ((TextureView) videoSurface).getBitmap();
            }

            if (bitmap == null && playerView.getWidth() > 0 && playerView.getHeight() > 0) {
                bitmap = Bitmap.createBitmap(playerView.getWidth(), playerView.getHeight(), Bitmap.Config.ARGB_8888);
                android.graphics.Canvas canvas = new android.graphics.Canvas(bitmap);
                playerView.draw(canvas);
            }

            if (bitmap == null) {
                call.reject("Failed to capture video frame.");
                return;
            }

            saveBitmapAndResolve(bitmap, call);
        } catch (Exception e) {
            Log.e(TAG, "Screenshot fallback error", e);
            call.reject("Screenshot failed: " + e.getMessage(), e);
        }
    }

    private void saveBitmapAndResolve(Bitmap bitmap, PluginCall call) {
        try {
            String filename = "VIDORA_" + System.currentTimeMillis() + ".jpg";
            File dir = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES), "VidoraPlayer");
            if (!dir.exists()) dir.mkdirs();
            File file = new File(dir, filename);
            FileOutputStream out = new FileOutputStream(file);
            bitmap.compress(Bitmap.CompressFormat.JPEG, 92, out);
            out.flush();
            out.close();

            // Save to public gallery via MediaStore where possible
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (AndroidCompatibility.isAtLeastAndroid10()) {
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/VidoraPlayer");
                }
                Uri uri = getContext().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    OutputStream os = getContext().getContentResolver().openOutputStream(uri);
                    if (os != null) {
                        bitmap.compress(Bitmap.CompressFormat.JPEG, 92, os);
                        os.close();
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "MediaStore gallery export warning: " + e.getMessage());
            }

            JSObject res = new JSObject();
            res.put("success", true);
            res.put("path", file.getAbsolutePath());
            call.resolve(res);
        } catch (Exception error) {
            Log.e(TAG, "Failed to save screenshot bitmap.", error);
            call.reject("Failed to save screenshot: " + error.getMessage(), error);
        }
    }

    // =========================================================
    // DECODER SWITCHING (HW / SW / HW+)
    // =========================================================

    private void captureFreezeFrame(Runnable onCaptured) {
        Activity activity = getActivity();
        if (activity == null || playerView == null || freezeFrameOverlay == null) {
            if (onCaptured != null) onCaptured.run();
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (freezeFrameOverlay != null) {
                    if ("fill".equals(currentResizeMode) || "stretch".equals(currentResizeMode) || "16:9".equals(currentResizeMode)) {
                        freezeFrameOverlay.setScaleType(ImageView.ScaleType.FIT_XY);
                    } else if ("zoom".equals(currentResizeMode) || "crop".equals(currentResizeMode)) {
                        freezeFrameOverlay.setScaleType(ImageView.ScaleType.CENTER_CROP);
                    } else {
                        freezeFrameOverlay.setScaleType(ImageView.ScaleType.FIT_CENTER);
                    }
                }

                View videoSurface = playerView.getVideoSurfaceView();
                if (videoSurface instanceof SurfaceView && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    SurfaceView sv = (SurfaceView) videoSurface;
                    int w = sv.getWidth();
                    int h = sv.getHeight();
                    if (w > 0 && h > 0) {
                        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                        PixelCopy.request(sv, bmp, copyResult -> {
                            if (copyResult == PixelCopy.SUCCESS && freezeFrameOverlay != null) {
                                freezeFrameOverlay.setImageBitmap(bmp);
                                freezeFrameOverlay.setVisibility(View.VISIBLE);
                                freezeFrameOverlay.bringToFront();
                            }
                            if (onCaptured != null) onCaptured.run();
                        }, new Handler(Looper.getMainLooper()));
                        // Safeguard timeout to ensure overlay never gets stuck
                        playerHandler.postDelayed(this::completeDecoderSwitchSafetyFallback, 2000);
                        return;
                    }
                } else if (videoSurface instanceof TextureView) {
                    Bitmap bmp = ((TextureView) videoSurface).getBitmap();
                    if (bmp != null && freezeFrameOverlay != null) {
                        freezeFrameOverlay.setImageBitmap(bmp);
                        freezeFrameOverlay.setVisibility(View.VISIBLE);
                        freezeFrameOverlay.bringToFront();
                    }
                    if (onCaptured != null) onCaptured.run();
                    playerHandler.postDelayed(this::completeDecoderSwitchSafetyFallback, 2000);
                    return;
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed to capture freeze frame overlay", e);
            }
            if (onCaptured != null) onCaptured.run();
        });
    }

    private void completeDecoderSwitchSafetyFallback() {
        hideFreezeFrameOverlay();
        if (isDecoderSwitching) {
            isDecoderSwitching = false;
            decoderSwitchTargetPositionMs = -1;
            if (player != null) {
                player.setVolume(currentVolume);
            }
            startPositionUpdates();
        }
    }

    private void hideFreezeFrameOverlay() {
        Activity activity = getActivity();
        if (activity == null || freezeFrameOverlay == null) return;
        activity.runOnUiThread(() -> {
            if (freezeFrameOverlay != null && freezeFrameOverlay.getVisibility() != View.GONE) {
                freezeFrameOverlay.setVisibility(View.GONE);
                freezeFrameOverlay.setImageDrawable(null);
            }
        });
    }

    @PluginMethod
    public void setDecoderMode(PluginCall call) {
        String mode = call.getString("mode", "HW");
        String validMode = ("HW+".equalsIgnoreCase(mode) || "SW".equalsIgnoreCase(mode)) ? mode.toUpperCase() : "HW";
        currentDecoderMode = validMode;
        recoveryAttempts = 0;
        if (currentMediaUri != null && player != null) {
            runOnPlayerThread(() -> {
                long curPos = Math.max(0, player.getCurrentPosition());
                if (curPos <= 0 && lastSafePlaybackPositionMs > 0) {
                    curPos = lastSafePlaybackPositionMs;
                }
                final long pos = curPos;
                decoderSwitchTargetPositionMs = pos;
                lastSafePlaybackPositionMs = pos;
                long curDur = player.getDuration();
                if (curDur > 0) {
                    lastSafePlaybackDurationMs = curDur;
                }
                final boolean wasPlaying = player.isPlaying() || player.getPlayWhenReady();
                isDecoderSwitching = true;

                captureFreezeFrame(() -> {
                    runOnPlayerThread(() -> {
                        try {
                            createPlayer(currentMediaUri, pos, wasPlaying);
                            if (player != null) {
                                player.setPlayWhenReady(wasPlaying);
                                if (wasPlaying) {
                                    player.play();
                                }
                            }
                        } catch (Exception e) {
                            Log.e(TAG, "Failed to switch decoder mode", e);
                            completeDecoderSwitchSafetyFallback();
                        }
                        JSObject res = new JSObject();
                        res.put("mode", currentDecoderMode);
                        res.put("success", true);
                        call.resolve(res);
                        emitMediaInfoChanged();
                    });
                });
            });
        } else {
            JSObject res = new JSObject();
            res.put("mode", currentDecoderMode);
            res.put("success", true);
            call.resolve(res);
        }
    }

    // =========================================================
    // SAFE AREA INSETS (ANDROID 15 EDGE-TO-EDGE)
    // =========================================================

    @PluginMethod
    public void getSafeArea(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject fallback = new JSObject();
            fallback.put("top", 0);
            fallback.put("bottom", 0);
            fallback.put("left", 0);
            fallback.put("right", 0);
            call.resolve(fallback);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                View decor = activity.getWindow().getDecorView();
                WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
                JSObject res = new JSObject();
                float density = decor.getResources().getDisplayMetrics().density;
                if (insets != null) {
                    Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    res.put("top", Math.round(bars.top / density));
                    res.put("bottom", Math.round(bars.bottom / density));
                    res.put("left", Math.round(bars.left / density));
                    res.put("right", Math.round(bars.right / density));
                } else {
                    res.put("top", 0);
                    res.put("bottom", 0);
                    res.put("left", 0);
                    res.put("right", 0);
                }
                call.resolve(res);
            } catch (Exception e) {
                JSObject fallback = new JSObject();
                fallback.put("top", 0);
                fallback.put("bottom", 0);
                fallback.put("left", 0);
                fallback.put("right", 0);
                call.resolve(fallback);
            }
        });
    }

    // =========================================================
    // AUDIO & SUBTITLE TRACKS
    // =========================================================

    @PluginMethod
    public void getAudioTracks(PluginCall call) {
        if (player == null) {
            call.reject("Player is not initialized.");
            return;
        }
        runOnPlayerThread(() -> {
            try {
                JSArray tracksArray = new JSArray();
                Tracks tracks = player.getCurrentTracks();

                int index = 0;
                for (Tracks.Group group : tracks.getGroups()) {
                    if (group.getType() == C.TRACK_TYPE_AUDIO) {
                        for (int i = 0; i < group.length; i++) {
                            Format format = group.getTrackFormat(i);
                            String language = format.language;
                            String fullLanguage = resolveFullLanguage(language, format.label);
                            String label = format.label;
                            String name = "";
                            boolean labelHasWebSpam = isWebSpamLabel(label);
                            if (label != null && !label.trim().isEmpty() && !labelHasWebSpam) {
                                name = label;
                            } else if (!fullLanguage.isEmpty()) {
                                name = fullLanguage;
                            } else if (label != null && !label.trim().isEmpty()) {
                                name = cleanLabel(label);
                            } else {
                                name = "Audio Track " + (index + 1);
                            }

                            JSObject trackObj = new JSObject();
                            trackObj.put("index", index);
                            trackObj.put("groupIndex", tracks.getGroups().indexOf(group));
                            trackObj.put("trackIndex", i);
                            trackObj.put("name", name);
                            trackObj.put("language", !fullLanguage.isEmpty() ? fullLanguage : (language != null ? language : "und"));
                            trackObj.put("languageCode", language != null ? language : "und");
                            trackObj.put("channels", format.channelCount);
                            trackObj.put("channelsLabel", getChannelsLabel(format.channelCount));
                            trackObj.put("sampleRate", format.sampleRate);
                            trackObj.put("sampleRateLabel", format.sampleRate > 0 ? (format.sampleRate / 1000.0) + " kHz" : "");
                            trackObj.put("codec", getCleanAudioCodec(format.sampleMimeType));
                            trackObj.put("bitrate", format.bitrate);
                            trackObj.put("isSelected", group.isTrackSelected(i));
                            tracksArray.put(trackObj);
                            index++;
                        }
                    }
                }

                JSObject result = new JSObject();
                result.put("tracks", tracksArray);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to get audio tracks: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void selectAudioTrack(PluginCall call) {
        if (player == null) {
            call.reject("Player is not initialized.");
            return;
        }
        Integer groupIndex = call.getInt("groupIndex");
        Integer trackIndex = call.getInt("trackIndex");
        if (groupIndex == null || trackIndex == null) {
            call.reject("groupIndex and trackIndex are required.");
            return;
        }
        runOnPlayerThread(() -> {
            try {
                Tracks tracks = player.getCurrentTracks();
                if (groupIndex < 0 || groupIndex >= tracks.getGroups().size()) {
                    call.reject("Invalid groupIndex.");
                    return;
                }
                player.setTrackSelectionParameters(
                    player.getTrackSelectionParameters()
                        .buildUpon()
                        .setOverrideForType(
                            new TrackSelectionOverride(
                                tracks.getGroups().get(groupIndex).getMediaTrackGroup(),
                                trackIndex
                            )
                        )
                        .build()
                );
                sendState();
                emitMediaInfoChanged();
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to select audio track: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getSubtitleTracks(PluginCall call) {
        if (player == null) {
            call.reject("Player is not initialized.");
            return;
        }
        runOnPlayerThread(() -> {
            try {
                JSArray tracksArray = new JSArray();
                Tracks tracks = player.getCurrentTracks();

                int index = 0;
                for (Tracks.Group group : tracks.getGroups()) {
                    if (group.getType() == C.TRACK_TYPE_TEXT) {
                        for (int i = 0; i < group.length; i++) {
                            Format format = group.getTrackFormat(i);
                            String language = format.language;
                            String fullLanguage = resolveFullLanguage(language, format.label);
                            String label = format.label;
                            String name = "";
                            if (label != null && !label.trim().isEmpty()) {
                                name = label;
                            } else if (!fullLanguage.isEmpty()) {
                                name = fullLanguage;
                            } else if (language != null && !language.trim().isEmpty()) {
                                name = language.toUpperCase(Locale.US);
                            } else {
                                name = "Subtitle " + (index + 1);
                            }

                            JSObject trackObj = new JSObject();
                            trackObj.put("index", index);
                            trackObj.put("groupIndex", tracks.getGroups().indexOf(group));
                            trackObj.put("trackIndex", i);
                            trackObj.put("name", name);
                            trackObj.put("language", !fullLanguage.isEmpty() ? fullLanguage : (language != null ? language : "und"));
                            trackObj.put("languageCode", language != null ? language : "und");
                            trackObj.put("format", getCleanSubtitleFormat(format.sampleMimeType));
                            trackObj.put("isEmbedded", true);
                            trackObj.put("isSelected", group.isTrackSelected(i));
                            tracksArray.put(trackObj);
                            index++;
                        }
                    }
                }

                JSObject result = new JSObject();
                result.put("tracks", tracksArray);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to get subtitle tracks: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void selectSubtitleTrack(PluginCall call) {
        if (player == null) {
            call.reject("Player is not initialized.");
            return;
        }
        Integer groupIndex = call.getInt("groupIndex");
        Integer trackIndex = call.getInt("trackIndex");
        Boolean disable = call.getBoolean("disable", false);

        runOnPlayerThread(() -> {
            try {
                TrackSelectionParameters.Builder builder = player.getTrackSelectionParameters().buildUpon();
                if (Boolean.TRUE.equals(disable) || groupIndex == null || trackIndex == null || groupIndex < 0) {
                    builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
                } else {
                    builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false);
                    builder.setOverrideForType(
                        new TrackSelectionOverride(
                            player.getCurrentTracks().getGroups().get(groupIndex).getMediaTrackGroup(),
                            trackIndex
                        )
                    );
                }
                player.setTrackSelectionParameters(builder.build());
                sendState();
                emitMediaInfoChanged();
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to select subtitle track: " + e.getMessage(), e);
            }
        });
    }

    // =========================================================
    // EQUALIZER & AUDIO FX CONTROLS
    // =========================================================

    @PluginMethod
    public void getEqualizer(PluginCall call) {
        JSObject result = new JSObject();
        if (equalizer == null) {
            result.put("supported", false);
            result.put("enabled", false);
            result.put("currentPreset", 0);
            result.put("presets", new JSArray());
            result.put("bands", new JSArray());
            result.put("bassBoost", 0);
            call.resolve(result);
            return;
        }
        try {
            result.put("supported", true);
            result.put("enabled", equalizer.getEnabled());
            result.put("currentPreset", (int) equalizer.getCurrentPreset());

            JSArray presetsArr = new JSArray();
            short numPresets = equalizer.getNumberOfPresets();
            for (short i = 0; i < numPresets; i++) {
                presetsArr.put(equalizer.getPresetName(i));
            }
            result.put("presets", presetsArr);

            short numBands = equalizer.getNumberOfBands();
            result.put("numBands", (int) numBands);
            short[] bandLevelRange = equalizer.getBandLevelRange();
            result.put("minBandLevel", (int) bandLevelRange[0]);
            result.put("maxBandLevel", (int) bandLevelRange[1]);

            JSArray bandsArr = new JSArray();
            for (short i = 0; i < numBands; i++) {
                JSObject bandObj = new JSObject();
                bandObj.put("index", (int) i);
                bandObj.put("centerFreq", equalizer.getCenterFreq(i) / 1000); // Hz
                bandObj.put("level", (int) equalizer.getBandLevel(i));
                bandsArr.put(bandObj);
            }
            result.put("bands", bandsArr);

            int bassStrength = 0;
            if (bassBoost != null && bassBoost.getStrengthSupported()) {
                bassStrength = bassBoost.getRoundedStrength();
            }
            result.put("bassBoost", bassStrength);

            call.resolve(result);
        } catch (Exception e) {
            JSObject fallback = new JSObject();
            fallback.put("supported", false);
            fallback.put("enabled", false);
            fallback.put("presets", new JSArray());
            fallback.put("bands", new JSArray());
            fallback.put("bassBoost", 0);
            call.resolve(fallback);
        }
    }

    @PluginMethod
    public void setEqualizerEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", true);
        equalizerEnabled = Boolean.TRUE.equals(enabled);
        if (equalizer != null) {
            try {
                equalizer.setEnabled(equalizerEnabled);
                if (bassBoost != null && bassBoost.getStrengthSupported()) {
                    bassBoost.setEnabled(equalizerEnabled);
                }
            } catch (Exception ignored) {}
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
        currentEqualizerPreset = preset.shortValue();
        if (equalizer != null) {
            try {
                if (currentEqualizerPreset >= 0 && currentEqualizerPreset < equalizer.getNumberOfPresets()) {
                    equalizer.usePreset(currentEqualizerPreset);
                }
            } catch (Exception ignored) {}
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
        if (equalizer != null) {
            try {
                equalizer.setBandLevel(band.shortValue(), level.shortValue());
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void setBassBoost(PluginCall call) {
        Integer strength = call.getInt("strength", 0);
        currentBassBoostStrength = Math.max(0, Math.min(1000, strength));
        if (bassBoost != null && bassBoost.getStrengthSupported()) {
            try {
                bassBoost.setStrength((short) currentBassBoostStrength);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    // =========================================================
    // SCREEN ORIENTATION & ROTATION LOCK
    // =========================================================

    private boolean isSystemAutoRotateEnabled(Context context) {
        if (context == null) return true;
        try {
            return Settings.System.getInt(
                context.getContentResolver(),
                Settings.System.ACCELEROMETER_ROTATION,
                0
            ) == 1;
        } catch (Exception e) {
            return true;
        }
    }

    private int lastSensorOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private long lastSensorOrientationTime = 0;

    private void setupOrientationListener() {
        if (orientationEventListener != null) {
            return;
        }
        Context context = getContext();
        if (context == null) return;

        try {
            orientationEventListener = new OrientationEventListener(context, SensorManager.SENSOR_DELAY_NORMAL) {
                @Override
                public void onOrientationChanged(int orientation) {
                    if (orientation == ORIENTATION_UNKNOWN) {
                        return;
                    }

                    if (isRotationLocked) {
                        return;
                    }

                    Activity activity = getActivity();
                    if (activity == null || !isPlayerActive) {
                        return;
                    }

                    // Map device physical rotation angle with hysteresis
                    int targetOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
                    if (orientation >= 330 || orientation <= 30) {
                        targetOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
                    } else if (orientation >= 240 && orientation <= 300) {
                        targetOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
                    } else if (orientation >= 60 && orientation <= 120) {
                        targetOrientation = ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE;
                    } else if (orientation >= 150 && orientation <= 210) {
                        targetOrientation = ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT;
                    }

                    if (targetOrientation != ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) {
                        long now = System.currentTimeMillis();
                        if (targetOrientation != lastSensorOrientation && (now - lastSensorOrientationTime) > 300) {
                            lastSensorOrientation = targetOrientation;
                            lastSensorOrientationTime = now;
                            final int finalOrientation = targetOrientation;
                            activity.runOnUiThread(() -> {
                                try {
                                    if (!isRotationLocked && isPlayerActive) {
                                        activity.setRequestedOrientation(finalOrientation);
                                    }
                                } catch (Exception ignored) {}
                            });
                        }
                    }
                }
            };
        } catch (Exception e) {
            Log.w(TAG, "Failed to setup orientation listener: " + e.getMessage());
        }
    }

    private void enableOrientationListener() {
        try {
            setupOrientationListener();
            if (orientationEventListener != null && orientationEventListener.canDetectOrientation()) {
                orientationEventListener.enable();
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed to enable orientation listener: " + e.getMessage());
        }
    }

    private void disableOrientationListener() {
        try {
            if (orientationEventListener != null) {
                orientationEventListener.disable();
            }
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void setOrientation(PluginCall call) {
        String orientation = call.getString("orientation", "unspecified");
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if ("unspecified".equalsIgnoreCase(orientation) || "reset".equalsIgnoreCase(orientation)) {
                    isRotationLocked = false;
                    disableOrientationListener();
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                } else if ("sensor".equalsIgnoreCase(orientation) || "auto".equalsIgnoreCase(orientation) || "unlocked".equalsIgnoreCase(orientation)) {
                    isRotationLocked = false;
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                    enableOrientationListener();
                } else if ("portrait".equalsIgnoreCase(orientation)) {
                    isRotationLocked = true;
                    disableOrientationListener();
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } else if ("landscape".equalsIgnoreCase(orientation)) {
                    isRotationLocked = true;
                    disableOrientationListener();
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                } else if ("reverse_landscape".equalsIgnoreCase(orientation)) {
                    isRotationLocked = true;
                    disableOrientationListener();
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE);
                } else if ("lock".equalsIgnoreCase(orientation) || "locked".equalsIgnoreCase(orientation)) {
                    isRotationLocked = true;
                    disableOrientationListener();
                    int displayRotation = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && activity.getDisplay() != null)
                        ? activity.getDisplay().getRotation()
                        : activity.getWindowManager().getDefaultDisplay().getRotation();
                    int configOrientation = activity.getResources().getConfiguration().orientation;
                    int targetOrientation;
                    if (configOrientation == Configuration.ORIENTATION_LANDSCAPE) {
                        targetOrientation = (displayRotation == Surface.ROTATION_270)
                            ? ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                            : ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
                    } else {
                        targetOrientation = (displayRotation == Surface.ROTATION_180)
                            ? ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
                            : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
                    }
                    activity.setRequestedOrientation(targetOrientation);
                }
                call.resolve();
            } catch (Exception e) {
                Log.w(TAG, "setOrientation error: " + e.getMessage());
                call.reject("Failed to set orientation: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void setRotationLock(PluginCall call) {
        Boolean locked = call.getBoolean("locked", true);
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity not available");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (Boolean.TRUE.equals(locked)) {
                    isRotationLocked = true;
                    disableOrientationListener();

                    int displayRotation = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && activity.getDisplay() != null)
                        ? activity.getDisplay().getRotation()
                        : activity.getWindowManager().getDefaultDisplay().getRotation();
                    int configOrientation = activity.getResources().getConfiguration().orientation;

                    int targetOrientation;
                    if (configOrientation == Configuration.ORIENTATION_LANDSCAPE) {
                        targetOrientation = (displayRotation == Surface.ROTATION_270)
                            ? ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                            : ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
                    } else {
                        targetOrientation = (displayRotation == Surface.ROTATION_180)
                            ? ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
                            : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
                    }

                    activity.setRequestedOrientation(targetOrientation);

                    JSObject ret = new JSObject();
                    ret.put("locked", true);
                    ret.put("orientation", configOrientation == Configuration.ORIENTATION_LANDSCAPE ? "landscape" : "portrait");
                    ret.put("rotation", displayRotation);
                    call.resolve(ret);
                } else {
                    isRotationLocked = false;
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                    enableOrientationListener();

                    JSObject ret = new JSObject();
                    ret.put("locked", false);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                Log.w(TAG, "setRotationLock error: " + e.getMessage());
                call.reject("Failed to set rotation lock: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getOrientationStatus(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity not available");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                int displayRotation = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && activity.getDisplay() != null)
                    ? activity.getDisplay().getRotation()
                    : activity.getWindowManager().getDefaultDisplay().getRotation();
                int configOrientation = activity.getResources().getConfiguration().orientation;
                boolean autoRotate = isSystemAutoRotateEnabled(activity);

                JSObject ret = new JSObject();
                ret.put("locked", isRotationLocked);
                ret.put("orientation", configOrientation == Configuration.ORIENTATION_LANDSCAPE ? "landscape" : "portrait");
                ret.put("rotation", displayRotation);
                ret.put("systemAutoRotateEnabled", autoRotate);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to get orientation status: " + e.getMessage(), e);
            }
        });
    }

    @Override
    public void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        Activity activity = getActivity();
        if (activity == null || playerView == null || !isPlayerActive) {
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (pictureInPicture || activity.isInPictureInPictureMode()) {
                    if (playerView != null && playerView.getParent() instanceof ViewGroup) {
                        applyPipPlayerViewLayout((ViewGroup) playerView.getParent());
                    }
                    return;
                }
                View decorView = activity.getWindow().getDecorView();
                decorView.post(() -> {
                    if (pictureInPicture || activity.isInPictureInPictureMode() || playerView == null || !isPlayerActive) {
                        return;
                    }
                    int w = decorView.getWidth();
                    int h = decorView.getHeight();
                    if (w > 0 && h > 0) {
                        lastBoundsLeft = 0;
                        lastBoundsTop = 0;
                        lastBoundsWidth = w;
                        lastBoundsHeight = h;
                        updatePlayerViewLayout(0, 0, w, h);
                    }
                });
            } catch (Exception ignored) {}
        });
    }

    // =========================================================
    // VIDEO PRESENTATION ROTATION
    // =========================================================

    @PluginMethod
    public void setVideoRotation(PluginCall call) {
        Integer rotation = call.getInt("rotation", 0);
        // Normalise to the four cardinal presentation angles
        int rot = ((rotation % 360) + 360) % 360;
        if (rot != 0 && rot != 90 && rot != 180 && rot != 270) {
            call.reject("Rotation must be 0, 90, 180, or 270 degrees.");
            return;
        }
        currentVideoRotation = rot;

        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (playerView != null) {
                    updatePlayerViewLayout(
                        lastBoundsLeft,
                        lastBoundsTop,
                        lastBoundsWidth,
                        lastBoundsHeight
                    );
                }
                call.resolve();
            } catch (Exception e) {
                Log.w(TAG, "setVideoRotation error: " + e.getMessage());
                call.reject("Failed to apply video rotation: " + e.getMessage());
            }
        });
    }

    // =========================================================
    // DETAILED MEDIA INFO EXTRACTION & DETECTION
    // =========================================================

    @PluginMethod
    public void getMediaInfo(PluginCall call) {
        if (player == null) {
            call.reject("Player is not initialized.");
            return;
        }
        runOnPlayerThread(() -> {
            try {
                JSObject info = buildMediaInfoObject();
                call.resolve(info);
            } catch (Exception e) {
                call.reject("Failed to get media info: " + e.getMessage(), e);
            }
        });
    }

    private void emitMediaInfoChanged() {
        if (player == null) return;
        try {
            JSObject info = buildMediaInfoObject();
            notifyListeners("mediaInfoChanged", info);
        } catch (Exception e) {
            Log.w(TAG, "Failed to emit mediaInfoChanged: " + e.getMessage());
        }
    }

    private JSObject buildMediaInfoObject() {
        JSObject info = new JSObject();
        if (player == null) return info;

        Format videoFormat = player.getVideoFormat();
        Format audioFormat = player.getAudioFormat();
        Tracks tracks = player.getCurrentTracks();

        // 1. Container detection
        String container = detectContainer(currentMediaUri, videoFormat);
        info.put("container", container);

        // 2. Video Specs
        int width = 0;
        int height = 0;
        float frameRate = 0f;
        long bitrate = 0;
        String videoCodec = "Unknown";
        String resolutionLabel = "HD";
        String aspectRatio = "16:9";

        if (videoFormat != null) {
            width = videoFormat.width != Format.NO_VALUE ? videoFormat.width : 0;
            height = videoFormat.height != Format.NO_VALUE ? videoFormat.height : 0;
            frameRate = videoFormat.frameRate != Format.NO_VALUE ? videoFormat.frameRate : 0f;
            bitrate = videoFormat.bitrate != Format.NO_VALUE ? videoFormat.bitrate : 0;
            videoCodec = getCleanVideoCodec(videoFormat.sampleMimeType, videoFormat.codecs);
            resolutionLabel = getResolutionLabel(width, height);
            if (width > 0 && height > 0) {
                aspectRatio = getSimplifiedAspectRatio(width, height);
            }
        }

        info.put("videoCodec", videoCodec);
        info.put("width", width);
        info.put("height", height);
        info.put("resolutionLabel", resolutionLabel);
        info.put("aspectRatio", aspectRatio);
        info.put("frameRate", frameRate > 0 ? (double) Math.round(frameRate * 100.0) / 100.0 : 0.0);
        info.put("frameRateLabel", getFrameRateLabel(frameRate));
        info.put("bitrate", bitrate);
        info.put("bitrateLabel", getBitrateLabel(bitrate));

        // 3. Duration & Size
        long duration = Math.max(0, player.getDuration());
        info.put("duration", duration);
        info.put("durationFormatted", formatDuration(duration));

        long fileSize = getFileSize(currentMediaUri);
        info.put("fileSize", fileSize);
        info.put("fileSizeFormatted", formatFileSize(fileSize));
        info.put("filePath", currentMediaUri != null ? currentMediaUri.toString() : "");

        // 4. HDR & Color Specs
        JSObject hdrObj = new JSObject();
        boolean isHdr = false;
        String hdrType = "SDR";
        String colorSpace = "BT.709";
        String colorRange = "Limited Range";
        String colorTransfer = "SDR";
        int bitDepth = 8;

        if (videoFormat != null && videoFormat.colorInfo != null) {
            ColorInfo color = videoFormat.colorInfo;
            if (color.colorTransfer == C.COLOR_TRANSFER_ST2084) {
                isHdr = true;
                hdrType = "HDR10 / Dolby Vision";
                colorTransfer = "SMPTE ST 2084 (PQ)";
                bitDepth = 10;
            } else if (color.colorTransfer == C.COLOR_TRANSFER_HLG) {
                isHdr = true;
                hdrType = "HLG";
                colorTransfer = "ARIB STD-B67 (HLG)";
                bitDepth = 10;
            }

            if (color.colorSpace == C.COLOR_SPACE_BT2020) {
                colorSpace = "BT.2020 (Wide Color Gamut)";
                if (!isHdr) {
                    bitDepth = 10;
                }
            } else if (color.colorSpace == C.COLOR_SPACE_BT601) {
                colorSpace = "BT.601 (Standard Definition)";
            }

            if (color.colorRange == C.COLOR_RANGE_FULL) {
                colorRange = "Full Range (0-255)";
            }
        }

        hdrObj.put("isHdr", isHdr);
        hdrObj.put("hdrType", hdrType);
        hdrObj.put("colorSpace", colorSpace);
        hdrObj.put("colorRange", colorRange);
        hdrObj.put("colorTransfer", colorTransfer);
        hdrObj.put("bitDepth", bitDepth);
        info.put("hdr", hdrObj);

        // 5. Audio Specs
        String audioCodec = "Unknown";
        int channels = 2;
        int sampleRate = 48000;
        if (audioFormat != null) {
            audioCodec = getCleanAudioCodec(audioFormat.sampleMimeType);
            channels = audioFormat.channelCount != Format.NO_VALUE ? audioFormat.channelCount : 2;
            sampleRate = audioFormat.sampleRate != Format.NO_VALUE ? audioFormat.sampleRate : 48000;
        }
        info.put("audioCodec", audioCodec);
        info.put("channels", channels);
        info.put("channelsLabel", getChannelsLabel(channels));
        info.put("sampleRate", sampleRate);
        info.put("sampleRateLabel", (sampleRate / 1000.0) + " kHz");

        // 6. Audio Tracks List
        JSArray audioTracksArray = new JSArray();
        JSArray subtitleTracksArray = new JSArray();

        int aIndex = 0;
        int sIndex = 0;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() == C.TRACK_TYPE_AUDIO) {
                for (int i = 0; i < group.length; i++) {
                    Format fmt = group.getTrackFormat(i);
                    String fullLang = resolveFullLanguage(fmt.language, fmt.label);
                    boolean labelHasWebSpam = isWebSpamLabel(fmt.label);
                    String cleanName = "";
                    if (fmt.label != null && !fmt.label.trim().isEmpty() && !labelHasWebSpam) {
                        cleanName = fmt.label;
                    } else if (!fullLang.isEmpty()) {
                        cleanName = fullLang;
                    } else if (fmt.label != null && !fmt.label.trim().isEmpty()) {
                        cleanName = cleanLabel(fmt.label);
                    } else {
                        cleanName = "Audio " + (aIndex + 1);
                    }
                    JSObject t = new JSObject();
                    t.put("index", aIndex);
                    t.put("name", cleanName);
                    t.put("language", !fullLang.isEmpty() ? fullLang : (fmt.language != null ? fmt.language : "und"));
                    t.put("languageCode", fmt.language != null ? fmt.language : "und");
                    t.put("channels", fmt.channelCount);
                    t.put("channelsLabel", getChannelsLabel(fmt.channelCount));
                    t.put("sampleRate", fmt.sampleRate);
                    t.put("sampleRateLabel", fmt.sampleRate > 0 ? (fmt.sampleRate / 1000.0) + " kHz" : "");
                    t.put("codec", getCleanAudioCodec(fmt.sampleMimeType));
                    t.put("isSelected", group.isTrackSelected(i));
                    audioTracksArray.put(t);
                    aIndex++;
                }
            } else if (group.getType() == C.TRACK_TYPE_TEXT) {
                for (int i = 0; i < group.length; i++) {
                    Format fmt = group.getTrackFormat(i);
                    JSObject t = new JSObject();
                    t.put("index", sIndex);
                    t.put("name", fmt.label != null && !fmt.label.isEmpty() ? fmt.label : (fmt.language != null ? fmt.language.toUpperCase(Locale.US) : "Subtitle " + (sIndex + 1)));
                    t.put("language", fmt.language != null ? fmt.language : "und");
                    t.put("format", getCleanSubtitleFormat(fmt.sampleMimeType));
                    t.put("isEmbedded", true);
                    t.put("isSelected", group.isTrackSelected(i));
                    subtitleTracksArray.put(t);
                    sIndex++;
                }
            }
        }

        info.put("audioTracks", audioTracksArray);
        info.put("subtitleTracks", subtitleTracksArray);
        info.put("decoderMode", currentDecoderMode);
        if ("SW".equalsIgnoreCase(currentDecoderMode)) {
            info.put("decoder", "Software (FFmpeg libavcodec Engine)");
        } else if ("HW+".equalsIgnoreCase(currentDecoderMode)) {
            info.put("decoder", "Hardware+ (Async MediaCodec + FFmpeg Fallback)");
        } else {
            info.put("decoder", "Hardware Accelerated (MediaCodec + FFmpeg Fallback)");
        }

        if (smartMuxManager != null) {
            info.put("smartMux", smartMuxManager.getStatusAsJSObject());
        }

        return info;
    }

    // =========================================================
    // HELPER FORMATTERS
    // =========================================================

    private boolean isWebSpamLabel(String label) {
        if (label == null || label.trim().isEmpty()) return false;
        String lower = label.toLowerCase(Locale.ROOT);
        return lower.matches(".*\\b[a-z0-9_-]+\\.(ag|com|net|org|in|me|cc|to|is|xyz|site|vip|pro|tv|co|info|biz|top|club|link|live|fun|guru|download|film|movie|press|zone)\\b.*")
            || lower.contains("www.") || lower.contains("http://") || lower.contains("https://")
            || lower.contains("hdhub4u") || lower.contains("vegamovies") || lower.contains("bolly4u")
            || lower.contains("tamilrockers") || lower.contains("1xbet") || lower.contains("katmoviehd")
            || lower.contains("moviesflix") || lower.contains("cinemavilla") || lower.contains("pagalworld");
    }

    private String cleanLabel(String label) {
        if (label == null) return "";
        String cleaned = label.replaceAll("(?i)https?://\\S+|www\\.\\S+", "")
            .replaceAll("(?i)\\b[a-z0-9_-]+\\.(ag|com|net|org|in|me|cc|to|is|xyz|site|vip|pro|tv|co|info|biz|top|club|link|live|fun|guru|download|film|movie|press|zone)\\b", "")
            .replaceAll("(?i)\\[[^\\]]*\\]|\\([^\\)]*\\)", " ")
            .replaceAll("[_.-]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        return cleaned.isEmpty() ? label : cleaned;
    }

    private String resolveFullLanguage(String code, String label) {
        if (code != null && !code.trim().isEmpty() && !"und".equalsIgnoreCase(code.trim())) {
            String clean = code.trim().toLowerCase(Locale.ROOT);
            switch (clean) {
                case "hi": case "hin": return "Hindi";
                case "ta": case "tam": return "Tamil";
                case "te": case "tel": return "Telugu";
                case "en": case "eng": return "English";
                case "ml": case "mal": return "Malayalam";
                case "kn": case "kan": return "Kannada";
                case "bn": case "ben": return "Bengali";
                case "mr": case "mar": return "Marathi";
                case "pa": case "pan": return "Punjabi";
                case "gu": case "guj": return "Gujarati";
                case "ur": case "urd": return "Urdu";
                case "bho": return "Bhojpuri";
                case "or": case "ori": return "Odia";
                case "as": case "asm": return "Assamese";
                case "sa": case "san": return "Sanskrit";
                case "ne": case "nep": return "Nepali";
                case "si": case "sin": return "Sinhala";
                case "es": case "spa": return "Spanish";
                case "fr": case "fre": case "fra": return "French";
                case "de": case "ger": case "deu": return "German";
                case "it": case "ita": return "Italian";
                case "pt": case "por": return "Portuguese";
                case "ru": case "rus": return "Russian";
                case "ja": case "jpn": return "Japanese";
                case "ko": case "kor": return "Korean";
                case "zh": case "chi": case "zho": return "Chinese";
                case "ar": case "ara": return "Arabic";
                case "fa": case "per": case "fas": return "Persian";
                case "tr": case "tur": return "Turkish";
                case "vi": case "vie": return "Vietnamese";
                case "th": case "tha": return "Thai";
                case "id": case "ind": return "Indonesian";
                case "ms": case "may": case "msa": return "Malay";
                case "sv": case "swe": return "Swedish";
                case "nl": case "nld": return "Dutch";
                case "pl": case "pol": return "Polish";
                case "el": case "ell": return "Greek";
                case "he": case "heb": return "Hebrew";
                case "uk": case "ukr": return "Ukrainian";
            }

            try {
                Locale loc = new Locale(clean);
                String display = loc.getDisplayLanguage(Locale.ENGLISH);
                if (display != null && !display.trim().isEmpty() && !display.equalsIgnoreCase(clean)) {
                    return display.substring(0, 1).toUpperCase(Locale.ENGLISH) + display.substring(1);
                }
            } catch (Exception ignored) {}
        }

        // Fallback: check if label contains a known language name
        if (label != null && !label.trim().isEmpty()) {
            String lower = label.trim().toLowerCase(Locale.ROOT);
            if (lower.contains("hindi") || lower.contains("hin")) return "Hindi";
            if (lower.contains("tamil") || lower.contains("tam")) return "Tamil";
            if (lower.contains("telugu") || lower.contains("tel")) return "Telugu";
            if (lower.contains("english") || lower.contains("eng")) return "English";
            if (lower.contains("malayalam") || lower.contains("mal")) return "Malayalam";
            if (lower.contains("kannada") || lower.contains("kan")) return "Kannada";
            if (lower.contains("bengali") || lower.contains("ben")) return "Bengali";
            if (lower.contains("marathi") || lower.contains("mar")) return "Marathi";
            if (lower.contains("punjabi") || lower.contains("pan")) return "Punjabi";
            if (lower.contains("gujarati") || lower.contains("guj")) return "Gujarati";
            if (lower.contains("urdu") || lower.contains("urd")) return "Urdu";
            if (lower.contains("bhojpuri")) return "Bhojpuri";
            if (lower.contains("odia") || lower.contains("oriya")) return "Odia";
            if (lower.contains("assamese")) return "Assamese";
            if (lower.contains("spanish") || lower.contains("esp")) return "Spanish";
            if (lower.contains("french") || lower.contains("fra")) return "French";
            if (lower.contains("german") || lower.contains("deu")) return "German";
            if (lower.contains("japanese") || lower.contains("jpn")) return "Japanese";
            if (lower.contains("korean") || lower.contains("kor")) return "Korean";
            if (lower.contains("chinese") || lower.contains("zho")) return "Chinese";
            if (lower.contains("russian") || lower.contains("rus")) return "Russian";
            if (lower.contains("arabic") || lower.contains("ara")) return "Arabic";
        }

        return (code != null && !code.trim().isEmpty() && !"und".equalsIgnoreCase(code.trim())) ? code.toUpperCase(Locale.ROOT) : "";
    }

    private String detectContainer(Uri uri, Format format) {
        if (uri != null) {
            String path = uri.getPath();
            if (path != null) {
                String lower = path.toLowerCase(Locale.ROOT);
                if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "MP4 (MPEG-4 Part 14)";
                if (lower.endsWith(".mkv")) return "MKV (Matroska)";
                if (lower.endsWith(".webm")) return "WebM (VP9/AV1/Opus)";
                if (lower.endsWith(".avi")) return "AVI (Audio Video Interleaved)";
                if (lower.endsWith(".mov") || lower.endsWith(".qt")) return "MOV (QuickTime)";
                if (lower.endsWith(".flv") || lower.endsWith(".f4v")) return "FLV (Flash Video)";
                if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".m2ts")) return "MPEG-TS (Transport Stream)";
                if (lower.endsWith(".3gp") || lower.endsWith(".3g2")) return "3GP (3GPP Mobile)";
                if (lower.endsWith(".mpg") || lower.endsWith(".mpeg") || lower.endsWith(".vob")) return "MPEG-PS (Program Stream)";
                if (lower.endsWith(".ogg") || lower.endsWith(".ogv")) return "Ogg Media";
                if (lower.endsWith(".wmv") || lower.endsWith(".asf")) return "WMV / ASF (Windows Media)";
            }
        }
        if (format != null && format.containerMimeType != null) {
            String mime = format.containerMimeType.toLowerCase(Locale.ROOT);
            if (mime.contains("matroska")) return "MKV (Matroska)";
            if (mime.contains("mp4")) return "MP4";
            if (mime.contains("webm")) return "WebM";
            if (mime.contains("avi")) return "AVI";
            if (mime.contains("quicktime")) return "QuickTime (MOV)";
        }
        return "MP4 / Media Container";
    }

    private String getCleanVideoCodec(String mimeType, String codecs) {
        if (mimeType == null) return codecs != null ? codecs : "H.264 / AVC";
        String m = mimeType.toLowerCase(Locale.ROOT);
        if (m.contains("hevc") || m.contains("h265")) return "H.265 / HEVC (High Efficiency)";
        if (m.contains("avc") || m.contains("h264")) return "H.264 / AVC (Advanced Video Coding)";
        if (m.contains("av01") || m.contains("av1")) return "AV1 (AOMedia Video 1)";
        if (m.contains("vp9")) return "VP9 (Google Open Video)";
        if (m.contains("vp8")) return "VP8";
        if (m.contains("mp4v") || m.contains("mpeg4")) return "MPEG-4 Visual";
        if (m.contains("mpeg2")) return "MPEG-2 Video";
        if (m.contains("wvc1") || m.contains("wmv")) return "VC-1 / WMV";
        if (m.contains("3gpp") || m.contains("h263")) return "H.263 / 3GPP";
        return mimeType;
    }

    private String getCleanAudioCodec(String mimeType) {
        if (mimeType == null) return "AAC-LC";
        String m = mimeType.toLowerCase(Locale.ROOT);
        if (m.contains("mp4a-latm") || m.contains("aac")) return "AAC (Advanced Audio Coding)";
        if (m.contains("eac3") || m.contains("enhanced-ac3")) return "E-AC-3 (Dolby Digital Plus)";
        if (m.contains("ac3")) return "AC-3 (Dolby Digital)";
        if (m.contains("dts")) return "DTS Surround Audio";
        if (m.contains("opus")) return "Opus (Low Latency HD Audio)";
        if (m.contains("flac")) return "FLAC (Free Lossless Audio)";
        if (m.contains("mpeg") || m.contains("mp3")) return "MP3 (MPEG-1 Audio Layer III)";
        if (m.contains("vorbis")) return "Ogg Vorbis";
        if (m.contains("pcm") || m.contains("raw")) return "PCM Uncompressed Audio";
        return mimeType;
    }

    private String getCleanSubtitleFormat(String mimeType) {
        if (mimeType == null) return "SubRip (SRT)";
        String m = mimeType.toLowerCase(Locale.ROOT);
        if (m.contains("subrip") || m.contains("srt")) return "SubRip (SRT)";
        if (m.contains("ssa") || m.contains("ass")) return "Advanced SubStation (ASS/SSA)";
        if (m.contains("vtt")) return "WebVTT";
        if (m.contains("ttml")) return "TTML / XML";
        if (m.contains("pgs") || m.contains("dvdsub")) return "HD-PGS Bitmap Subtitle";
        return "Embedded Subtitle";
    }

    private String getResolutionLabel(int width, int height) {
        int maxDim = Math.max(width, height);
        int minDim = Math.min(width, height);

        if (maxDim >= 7600 || minDim >= 4300) return "8K Ultra HD (4320p)";
        if (maxDim >= 3800 || minDim >= 2100) return "4K Ultra HD (2160p)";
        if (maxDim >= 2500 || minDim >= 1400) return "2K Quad HD (1440p)";
        if (maxDim >= 1900 || minDim >= 1000) return "Full HD (1080p)";
        if (maxDim >= 1200 || minDim >= 700) return "HD (720p)";
        if (minDim >= 480) return "SD (480p)";
        if (minDim > 0) return minDim + "p";
        return "HD Video";
    }

    private String getChannelsLabel(int channels) {
        if (channels >= 8) return "7.1 Surround Sound";
        if (channels >= 6) return "5.1 Surround Sound";
        if (channels == 2) return "Stereo (2.0)";
        if (channels == 1) return "Mono (1.0)";
        return channels + " Channels";
    }

    private String getFrameRateLabel(float fps) {
        if (fps >= 115) return String.format(Locale.US, "%.0f FPS (120Hz Ultra Smooth)", fps);
        if (fps >= 55) return String.format(Locale.US, "%.0f FPS (60Hz Smooth)", fps);
        if (fps > 0) return String.format(Locale.US, "%.2f FPS", fps);
        return "Standard FPS";
    }

    private String getBitrateLabel(long bps) {
        if (bps <= 0) return "Variable Bitrate";
        double mbps = bps / 1_000_000.0;
        if (mbps >= 1.0) {
            return String.format(Locale.US, "%.2f Mbps", mbps);
        }
        double kbps = bps / 1_000.0;
        return String.format(Locale.US, "%.0f kbps", kbps);
    }

    private String getSimplifiedAspectRatio(int w, int h) {
        int gcd = getGCD(w, h);
        int rw = w / gcd;
        int rh = h / gcd;
        double ratio = (double) w / h;
        if (Math.abs(ratio - 16.0 / 9.0) < 0.05) return "16:9 (Widescreen)";
        if (Math.abs(ratio - 21.0 / 9.0) < 0.08 || Math.abs(ratio - 2.39) < 0.08) return "21:9 (Cinemascope)";
        if (Math.abs(ratio - 4.0 / 3.0) < 0.05) return "4:3 (Standard)";
        if (Math.abs(ratio - 1.0) < 0.05) return "1:1 (Square)";
        return rw + ":" + rh;
    }

    private int getGCD(int a, int b) {
        return b == 0 ? a : getGCD(b, a % b);
    }

    private String formatDuration(long ms) {
        if (ms <= 0) return "00:00";
        long totalSec = ms / 1000;
        long h = totalSec / 3600;
        long m = (totalSec % 3600) / 60;
        long s = totalSec % 60;
        if (h > 0) {
            return String.format(Locale.US, "%02d:%02d:%02d", h, m, s);
        } else {
            return String.format(Locale.US, "%02d:%02d", m, s);
        }
    }

    private String formatFileSize(long bytes) {
        if (bytes <= 0) return "Unknown";
        if (bytes >= 1024 * 1024 * 1024) {
            return String.format(Locale.US, "%.2f GB", bytes / (1024.0 * 1024 * 1024));
        }
        if (bytes >= 1024 * 1024) {
            return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024));
        }
        return String.format(Locale.US, "%.0f KB", bytes / 1024.0);
    }

    private long getFileSize(Uri uri) {
        if (uri == null) return 0;
        try {
            if ("file".equalsIgnoreCase(uri.getScheme())) {
                File f = new File(uri.getPath());
                if (f.exists()) return f.length();
            }
        } catch (Exception ignored) {}
        return 0;
    }

    // =========================================================
    // STATE
    // =========================================================

    @PluginMethod
    public void getState(PluginCall call) {
        runOnPlayerThread(() -> {
            if (player == null) {
                JSObject result = new JSObject();
                result.put("initialized", false);
                result.put("position", 0);
                result.put("duration", 0);
                result.put("isPlaying", false);
                result.put("playbackState", Player.STATE_IDLE);
                result.put("volume", currentVolume);
                result.put("loop", loopEnabled);
                result.put("playbackRate", currentPlaybackRate);
                result.put("resizeMode", currentResizeMode);
                call.resolve(result);
                return;
            }
            call.resolve(createState());
        });
    }

    private JSObject createState() {
        JSObject result = new JSObject();
        long duration = player.getDuration();
        long position = player.getCurrentPosition();

        if (isDecoderSwitching && decoderSwitchTargetPositionMs > 0) {
            if (position < decoderSwitchTargetPositionMs - 500) {
                position = decoderSwitchTargetPositionMs;
            }
        } else if (isDecoderSwitching && position <= 0 && lastSafePlaybackPositionMs > 0) {
            position = lastSafePlaybackPositionMs;
        }

        if (duration <= 0 && lastSafePlaybackDurationMs > 0) {
            duration = lastSafePlaybackDurationMs;
        } else if (duration > 0) {
            lastSafePlaybackDurationMs = duration;
        }
        if (duration < 0) duration = 0;
        if (position < 0) position = 0;

        result.put("initialized", true);
        result.put("position", position);
        result.put("duration", duration);
        result.put("isPlaying", player.isPlaying());
        result.put("playbackState", player.getPlaybackState());
        result.put("volume", currentVolume);
        result.put("loop", loopEnabled);
        result.put("playbackRate", currentPlaybackRate);
        result.put("resizeMode", currentResizeMode);

        return result;
    }

    private void sendState() {
        sendState(false);
    }

    private void sendState(boolean force) {
        if (player == null) return;
        JSObject state = createState();
        long pos = state.optLong("position", 0L);
        long dur = state.optLong("duration", 0L);
        boolean playing = state.optBoolean("isPlaying", false);
        int pbState = state.optInt("playbackState", -1);
        float vol = (float) state.optDouble("volume", currentVolume);
        boolean loop = state.optBoolean("loop", loopEnabled);
        float rate = (float) state.optDouble("playbackRate", currentPlaybackRate);

        if (!force
            && pos == lastSentStatePosMs
            && dur == lastSentStateDurMs
            && playing == lastSentStatePlaying
            && pbState == lastSentStatePlaybackState
            && Float.compare(vol, lastSentStateVolume) == 0
            && loop == lastSentStateLoop
            && Float.compare(rate, lastSentStatePlaybackRate) == 0) {
            return;
        }

        lastSentStatePosMs = pos;
        lastSentStateDurMs = dur;
        lastSentStatePlaying = playing;
        lastSentStatePlaybackState = pbState;
        lastSentStateVolume = vol;
        lastSentStateLoop = loop;
        lastSentStatePlaybackRate = rate;
        notifyListeners("state", state);
    }

    private void checkAndCompleteSeek() {
        if (isSeekingActive && player != null) {
            isSeekingActive = false;
            long pos = player.getCurrentPosition();
            long dur = player.getDuration();
            lastSafePlaybackPositionMs = pos;
            Log.d("VIDORA_SEEK", "Seek completed: id=" + currentSeekId + ", resolvedPos=" + pos + "ms");
            JSObject data = new JSObject();
            data.put("seekId", currentSeekId);
            data.put("position", pos / 1000.0);
            data.put("duration", dur > 0 ? dur / 1000.0 : 0);
            notifyListeners("playbackSeekCompleted", data);
            sendState();
        }
    }

    private void scheduleBufferingStallWatchdog() {
        cancelBufferingStallWatchdog();
        if (playerHandler == null || player == null) return;
        bufferingStallRunnable = () -> {
            if (player == null || !isPlayerActive || player.getPlaybackState() != Player.STATE_BUFFERING) {
                return;
            }
            if (!player.getPlayWhenReady()) {
                return;
            }
            long bufferedPos = player.getBufferedPosition();
            if (bufferedPos > lastWatchdogBufferedPosMs) {
                // Seek/demux is actively progressing through large file; never abort an in-flight seek.
                lastWatchdogBufferedPosMs = bufferedPos;
                stallGraceCheckUsed = false;
                if (playerHandler != null) {
                    playerHandler.postDelayed(bufferingStallRunnable, BUFFERING_STALL_CHECK_MS);
                }
                return;
            }
            if (player.isLoading() && !stallGraceCheckUsed) {
                // Extractor is actively reading data from disk/Cues/GOP; allow one extra grace window.
                stallGraceCheckUsed = true;
                if (playerHandler != null) {
                    playerHandler.postDelayed(bufferingStallRunnable, BUFFERING_STALL_CHECK_MS);
                }
                return;
            }

            long target = (pendingSeekTargetMs >= 0 && isSeekingActive)
                ? pendingSeekTargetMs
                : Math.max(0, player.getCurrentPosition());

            if (stallNudgeAttempts < MAX_STALL_NUDGE_ATTEMPTS) {
                stallNudgeAttempts++;
                stallGraceCheckUsed = false;
                Log.w("VIDORA_SEEK", "Buffering stall detected at " + bufferedPos + "ms. Snapping to PREVIOUS_SYNC at " + target + "ms...");
                try {
                    player.setSeekParameters(SeekParameters.PREVIOUS_SYNC);
                    player.seekTo(target);
                    player.play();
                } catch (Exception e) {
                    Log.w("VIDORA_SEEK", "Stall recovery nudge error: " + e.getMessage());
                }
                if (playerHandler != null) {
                    playerHandler.postDelayed(bufferingStallRunnable, BUFFERING_STALL_CHECK_MS);
                }
            } else if (stallPlayerRebuildAttempts < 1 && currentMediaUri != null) {
                stallPlayerRebuildAttempts++;
                String prevMode = currentDecoderMode;
                if ("HW".equalsIgnoreCase(currentDecoderMode)) {
                    currentDecoderMode = "SW";
                }
                Log.w("VIDORA_SEEK", "Stall persisted after keyframe nudge; rebuilding player at " + target + "ms (" + prevMode + " -> " + currentDecoderMode + ")");
                try {
                    if (!currentDecoderMode.equalsIgnoreCase(prevMode)) {
                        JSObject recoveringData = new JSObject();
                        recoveringData.put("attempt", 1);
                        recoveringData.put("maxAttempts", 1);
                        recoveringData.put("decoderMode", currentDecoderMode);
                        notifyListeners("playbackRecovering", recoveringData);
                    }
                    isSeekingActive = false;
                    createPlayer(currentMediaUri, target, true);
                    if (player != null) {
                        player.setPlayWhenReady(true);
                        player.play();
                    }
                } catch (Exception recError) {
                    Log.e("VIDORA_SEEK", "Player rebuild after seek stall failed", recError);
                }
            }
        };
        playerHandler.postDelayed(bufferingStallRunnable, BUFFERING_STALL_CHECK_MS);
    }

    private void cancelBufferingStallWatchdog() {
        if (playerHandler != null && bufferingStallRunnable != null) {
            playerHandler.removeCallbacks(bufferingStallRunnable);
            bufferingStallRunnable = null;
        }
    }

    private void emitPlaybackStateChanged(int playbackState) {
        if (player == null) return;
        String stateName;
        switch (playbackState) {
            case Player.STATE_IDLE: stateName = "IDLE"; break;
            case Player.STATE_BUFFERING: stateName = "BUFFERING"; break;
            case Player.STATE_READY: stateName = "READY"; break;
            case Player.STATE_ENDED: stateName = "ENDED"; break;
            default: stateName = "UNKNOWN"; break;
        }
        JSObject data = new JSObject();
        data.put("playbackState", playbackState);
        data.put("stateName", stateName);
        data.put("isPlaying", player.isPlaying());
        long pos = player.getCurrentPosition();
        if (isDecoderSwitching && decoderSwitchTargetPositionMs > 0) {
            if (pos < decoderSwitchTargetPositionMs - 500) {
                pos = decoderSwitchTargetPositionMs;
            }
        } else if (isDecoderSwitching && pos <= 0 && lastSafePlaybackPositionMs > 0) {
            pos = lastSafePlaybackPositionMs;
        }
        long dur = player.getDuration();
        if (dur <= 0 && lastSafePlaybackDurationMs > 0) {
            dur = lastSafePlaybackDurationMs;
        } else if (dur > 0) {
            lastSafePlaybackDurationMs = dur;
        }
        data.put("position", pos / 1000.0);
        data.put("duration", dur > 0 ? dur / 1000.0 : 0);
        notifyListeners("playbackStateChanged", data);
    }

    private void handlePlaybackError(@NonNull PlaybackException error) {
        Log.e("VIDORA_PLAYBACK", "Playback error: " + error.getMessage() + " [code=" + error.errorCode + " " + error.getErrorCodeName() + "]", error);

        boolean isVideoDecoderError = false;
        if (error instanceof ExoPlaybackException) {
            ExoPlaybackException exoError = (ExoPlaybackException) error;
            if (exoError.type == ExoPlaybackException.TYPE_RENDERER) {
                Format format = exoError.rendererFormat;
                if (format != null && format.sampleMimeType != null && MimeTypes.isVideo(format.sampleMimeType)) {
                    isVideoDecoderError = true;
                }
            }
        }

        if (!isVideoDecoderError) {
            boolean hasDecoderCode = error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED
                || error.errorCode == PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED
                || error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES
                || error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED;
            if (hasDecoderCode) {
                Throwable cause = error.getCause();
                if (cause != null) {
                    String causeName = cause.getClass().getName();
                    String causeMsg = cause.getMessage() != null ? cause.getMessage().toLowerCase() : "";
                    if (!causeName.contains("Audio") && !causeMsg.contains("audio") && !causeMsg.contains("sink") && !causeMsg.contains("track")) {
                        isVideoDecoderError = true;
                    }
                }
            }
        }

        boolean isAudioSinkError = error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED
            || error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED;
        boolean isTransient = error.errorCode == PlaybackException.ERROR_CODE_IO_UNSPECIFIED
            || error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW;
        boolean isParsingError = error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED
            || error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED;
        boolean isRuntimeCheckError = error.errorCode == PlaybackException.ERROR_CODE_FAILED_RUNTIME_CHECK;

        boolean canRecover = (isVideoDecoderError || isAudioSinkError || isTransient || isParsingError || isRuntimeCheckError || error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED) && recoveryAttempts < MAX_RECOVERY_ATTEMPTS;

        if (canRecover && currentMediaUri != null) {
            recoveryAttempts++;
            long resumePositionMs = Math.max(0, lastSafePlaybackPositionMs);
            boolean shouldResumePlay = wasPlayingBeforeError 
                || (player != null && (player.isPlaying() || player.getPlayWhenReady()))
                || resumePositionMs == 0;

            String oldMode = currentDecoderMode;
            if (isVideoDecoderError) {
                if ("HW".equalsIgnoreCase(currentDecoderMode)) {
                    if (recoveryAttempts == 1) {
                        currentDecoderMode = "HW+";
                    } else {
                        currentDecoderMode = "SW";
                    }
                } else if ("HW+".equalsIgnoreCase(currentDecoderMode)) {
                    currentDecoderMode = "SW";
                }
            }

            Log.w("VIDORA_RECOVERY", "Attempting automatic recovery " + recoveryAttempts + "/" + MAX_RECOVERY_ATTEMPTS
                + " at " + resumePositionMs + "ms. Decoder mode: " + oldMode + " -> " + currentDecoderMode);

            if (isVideoDecoderError && !currentDecoderMode.equalsIgnoreCase(oldMode)) {
                JSObject recoveringData = new JSObject();
                recoveringData.put("attempt", recoveryAttempts);
                recoveringData.put("maxAttempts", MAX_RECOVERY_ATTEMPTS);
                recoveringData.put("decoderMode", currentDecoderMode);
                notifyListeners("playbackRecovering", recoveringData);
            }

            playerHandler.post(() -> {
                try {
                    createPlayer(currentMediaUri, resumePositionMs, shouldResumePlay);
                    if (player != null) {
                        player.setPlayWhenReady(shouldResumePlay);
                        if (shouldResumePlay) {
                            player.play();
                        }
                    }
                } catch (Exception recError) {
                    Log.e("VIDORA_RECOVERY", "Automatic recovery failed", recError);
                    emitUnrecoverableError(error);
                }
            });
        } else {
            emitUnrecoverableError(error);
        }
    }

    private void emitUnrecoverableError(PlaybackException error) {
        JSObject data = new JSObject();
        data.put("message", error.getMessage());
        data.put("errorCode", error.errorCode);
        data.put("errorName", error.getErrorCodeName());
        data.put("isRecoverable", false);
        notifyListeners("error", data);
    }

    private boolean validateUriAccessible(Context context, Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if ("content".equalsIgnoreCase(scheme)) {
            try (AssetFileDescriptor afd = context.getContentResolver().openAssetFileDescriptor(uri, "r")) {
                return afd != null;
            } catch (Exception e) {
                Log.w("VIDORA_PLAYBACK", "Content URI validation check: " + uri + " (" + e.getMessage() + ")");
                return false;
            }
        } else if ("file".equalsIgnoreCase(scheme)) {
            String path = uri.getPath();
            if (path != null) {
                File f = new File(path);
                return f.exists() && f.canRead();
            }
        }
        return true;
    }

    private void startPositionUpdates() {
        if (playerHandler == null) return;
        playerHandler.removeCallbacks(positionUpdater);
        playerHandler.post(positionUpdater);
    }

    private void stopPositionUpdates() {
        if (playerHandler == null) return;
        playerHandler.removeCallbacks(positionUpdater);
    }

    private void ensurePlayerThread() {
        if (playerHandler != null) return;
        playerHandler = new Handler(Looper.getMainLooper());
    }

    private void runOnPlayerThread(Runnable action) {
        ensurePlayerThread();
        playerHandler.post(action);
    }

    private Uri resolveMediaUri(String uriString) {
        if (uriString == null || uriString.trim().isEmpty()) {
            return Uri.EMPTY;
        }
        uriString = uriString.trim();

        if (uriString.startsWith("content://")) {
            return Uri.parse(uriString);
        }

        String marker = "/media/external/video/media/";
        int index = uriString.indexOf(marker);
        if (index >= 0) {
            try {
                String idString = uriString.substring(index + marker.length());
                int slash = idString.indexOf('/');
                if (slash >= 0) {
                    idString = idString.substring(0, slash);
                }
                long mediaId = Long.parseLong(idString);
                return Uri.withAppendedPath(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, String.valueOf(mediaId));
            } catch (Exception ignored) {}
        }

        if (uriString.startsWith("/")) {
            return Uri.fromFile(new File(uriString));
        }

        return Uri.parse(uriString);
    }

    private void releasePlayerInternal() {
        stopPositionUpdates();
        cancelBufferingStallWatchdog();
        lastSentStatePosMs = -1L;
        lastSentStatePlaybackState = -1;
        if (playerHandler != null && seekWatchdogRunnable != null) {
            playerHandler.removeCallbacks(seekWatchdogRunnable);
            seekWatchdogRunnable = null;
        }
        if (playerView != null) {
            playerView.setPlayer(null);
        }
        if (player == null) return;
        try {
            player.stop();
            player.clearMediaItems();
        } catch (Exception error) {
            Log.w(TAG, "Player stop failed.", error);
        }
        player.release();
        player = null;
    }

    // =========================================================
    // HARDWARE DISPLAY SCREEN BRIGHTNESS
    // =========================================================

    private void ensureVideoBrightnessOverlay() {
        // Obsolete: Hardware screen brightness is controlled directly via WindowManager.LayoutParams.screenBrightness
        if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
            ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
            videoBrightnessOverlay = null;
        }
    }

    private void applyVideoBrightness() {
        // Obsolete
        if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
            ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
            videoBrightnessOverlay = null;
        }
    }

    @PluginMethod
    public void setScreenBrightness(PluginCall call) {
        Double brightness = call.getDouble("brightness");
        if (brightness == null) {
            call.reject("Brightness value is required");
            return;
        }
        float target = (float) Math.max(0.01, Math.min(1.0, brightness));
        currentVideoBrightness = target;
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity is null");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    WindowManager.LayoutParams layout = window.getAttributes();
                    layout.screenBrightness = target;
                    window.setAttributes(layout);
                }
                if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
                    ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
                    videoBrightnessOverlay = null;
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to set screen brightness: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getScreenBrightness(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("brightness", 0.5);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                float brightness = -1.0f;
                if (window != null) {
                    brightness = window.getAttributes().screenBrightness;
                }
                if (brightness < 0.0f) {
                    try {
                        int sysBrightness = Settings.System.getInt(
                            activity.getContentResolver(),
                            Settings.System.SCREEN_BRIGHTNESS
                        );
                        brightness = Math.max(0.01f, Math.min(1.0f, sysBrightness / 255.0f));
                    } catch (Exception e) {
                        brightness = 0.5f;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("brightness", (double) brightness);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("brightness", 0.5);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void resetScreenBrightness(PluginCall call) {
        currentVideoBrightness = -1.0f;
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    WindowManager.LayoutParams layout = window.getAttributes();
                    layout.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    window.setAttributes(layout);
                }
                if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
                    ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
                    videoBrightnessOverlay = null;
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to reset screen brightness: " + e.getMessage());
            }
        });
    }

    @Override
    public void handleOnResume() {
        super.handleOnResume();
        isHostPaused = false;
        if (playerView != null) {
            playerView.setVisibility(View.VISIBLE);
        }
        if (isPlayerActive && !isRotationLocked) {
            enableOrientationListener();
        }
        if (player != null && isPlayerActive && playerHandler != null) {
            playerHandler.post(() -> {
                if (player != null && (player.isPlaying() || player.getPlaybackState() == Player.STATE_BUFFERING || isDecoderSwitching)) {
                    startPositionUpdates();
                }
            });
        }
    }

    @Override
    public void handleOnPause() {
        super.handleOnPause();
        isHostPaused = true;
        disableOrientationListener();
        Activity act = getActivity();
        boolean inPip = pictureInPicture || (act != null && act.isInPictureInPictureMode());
        if (!inPip && playerHandler != null) {
            playerHandler.post(this::stopPositionUpdates);
        }
    }

    @Override
    public void handleOnStop() {
        super.handleOnStop();
        Activity act = getActivity();
        if (act != null && act.isChangingConfigurations()) {
            return;
        }
        boolean inPip = act != null && act.isInPictureInPictureMode();
        if (inPip) {
            return;
        }
        // When Activity is genuinely stopped (including when user taps X / dismisses PiP window),
        // pause active video playback immediately so audio does not continue playing in the background.
        pictureInPicture = false;
        isHostPaused = true;
        if (playerHandler != null) {
            playerHandler.post(() -> {
                stopPositionUpdates();
                if (player != null && (player.isPlaying() || player.getPlayWhenReady())) {
                    player.pause();
                    sendState(true);
                    updatePictureInPictureParams();
                }
            });
        }
    }

    @Override
    protected void handleOnDestroy() {
        detachPipExitLayoutListener(getActivity());
        disableOrientationListener();
        orientationEventListener = null;
        isRotationLocked = false;
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                } catch (Exception ignored) {}
                try {
                    Window window = activity.getWindow();
                    if (window != null) {
                        WindowManager.LayoutParams layout = window.getAttributes();
                        layout.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                        window.setAttributes(layout);
                    }
                } catch (Exception ignored) {}
                if (videoBrightnessOverlay != null && videoBrightnessOverlay.getParent() instanceof ViewGroup) {
                    ((ViewGroup) videoBrightnessOverlay.getParent()).removeView(videoBrightnessOverlay);
                }
                videoBrightnessOverlay = null;
                if (playerView != null) {
                    playerView.setPlayer(null);
                    if (playerView.getParent() instanceof ViewGroup) {
                        ViewGroup parent = (ViewGroup) playerView.getParent();
                        parent.removeView(playerView);
                    }
                }
                playerView = null;
                rootContainer = null;
            });
        }
        if (playerHandler != null) {
            playerHandler.post(() -> {
                stopPositionUpdates();
                releasePlayerInternal();
                if (playerThread != null) {
                    playerThread.quitSafely();
                }
            });
        }
        playerHandler = null;
        playerThread = null;
        if (volumeReceiver != null) {
            try {
                getContext().unregisterReceiver(volumeReceiver);
            } catch (Exception ignored) {}
            volumeReceiver = null;
        }
        if (pipReceiver != null) {
            try {
                getContext().unregisterReceiver(pipReceiver);
            } catch (Exception ignored) {}
            pipReceiver = null;
        }
        if (instance == this) {
            instance = null;
        }
        super.handleOnDestroy();
    }

    private void checkAndTriggerSmartMux(@NonNull Tracks tracks) {
        if (smartMuxManager == null || currentMediaSourceFactory == null) return;
        boolean hasVideo = false;
        boolean hasAudio = false;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() == C.TRACK_TYPE_VIDEO && group.length > 0) {
                hasVideo = true;
            } else if (group.getType() == C.TRACK_TYPE_AUDIO && group.length > 0) {
                hasAudio = true;
            }
        }
        if (hasVideo && !hasAudio) {
            smartMuxManager.handleVideoOnlyDetected(currentMediaSourceFactory);
        } else if (hasVideo && hasAudio) {
            smartMuxManager.onNormalMediaDetected();
        }
    }

    @PluginMethod
    public void getSmartMuxStatus(PluginCall call) {
        if (smartMuxManager != null) {
            call.resolve(smartMuxManager.getStatusAsJSObject());
        } else {
            JSObject obj = new JSObject();
            obj.put("state", "NOT_REQUIRED");
            obj.put("isPaired", false);
            call.resolve(obj);
        }
    }

    @PluginMethod
    public void confirmSmartMux(PluginCall call) {
        if (smartMuxManager != null && currentMediaSourceFactory != null) {
            smartMuxManager.confirmPendingPairing(currentMediaSourceFactory);
            call.resolve(smartMuxManager.getStatusAsJSObject());
        } else {
            call.reject("SmartMux not available or player not ready.");
        }
    }

    @PluginMethod
    public void playSilently(PluginCall call) {
        if (smartMuxManager != null) {
            smartMuxManager.playSilently();
            call.resolve();
        } else {
            call.resolve();
        }
    }
}
