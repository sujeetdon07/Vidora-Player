package com.chaupal.player;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;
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
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.exoplayer.SeekParameters;
import androidx.media3.extractor.DefaultExtractorsFactory;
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

    private boolean fullscreen = false;
    private boolean pictureInPicture = false;
    private boolean loopEnabled = false;
    private float currentVolume = 1.0f;
    private float currentPlaybackRate = 1.0f;
    private String currentResizeMode = "fit";
    private Uri currentMediaUri = null;

    private final Runnable positionUpdater = new Runnable() {
        @Override
        public void run() {
            if (player != null) {
                sendState();
                if (playerHandler != null && player != null) {
                    playerHandler.postDelayed(this, POSITION_INTERVAL);
                }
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

        Uri mediaUri;
        try {
            Log.d(TAG, "Original URI: " + uriString);
            mediaUri = resolveMediaUri(uriString);
            Log.d(TAG, "Resolved Media URI: " + mediaUri);
        } catch (Exception error) {
            Log.e(TAG, "Failed to resolve media URI.", error);
            call.reject("Invalid video URI.", error);
            return;
        }

        ensurePlayerThread();
        final Uri finalMediaUri = mediaUri;
        currentMediaUri = finalMediaUri;

        playerHandler.post(() -> {
            try {
                createPlayer(finalMediaUri);

                JSObject result = new JSObject();
                result.put("uri", finalMediaUri.toString());
                result.put("loaded", true);
                call.resolve(result);
            } catch (Exception error) {
                Log.e(TAG, "Failed to load video.", error);
                call.reject("Failed to load video: " + error.getMessage(), error);
            }
        });
    }

    // =========================================================
    // CREATE PLAYER (Hardware Decoding & Format Optimization)
    // =========================================================

    private void createPlayer(Uri mediaUri) {
        releasePlayerInternal();

        Context context = getContext();

        // 1. Hardware Accelerated Renderers with Software Fallback
        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
            .setEnableDecoderFallback(true);

        // 2. Comprehensive Extractor Factory for All Containers (MP4, MKV, AVI, MOV, WebM, TS, FLV, OGG, WAV, etc.)
        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true);

        // 3. High-Quality Track Selector with Full 4K/8K/60FPS/120FPS Capabilities
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(context);
        DefaultTrackSelector.Parameters parameters = trackSelector.buildUponParameters()
            .setAllowVideoMixedMimeTypeAdaptiveness(true)
            .setAllowVideoNonSeamlessAdaptiveness(true)
            .setExceedRendererCapabilitiesIfNecessary(true)
            .build();
        trackSelector.setParameters(parameters);

        // 4. High-Bitrate Buffer Management (Prevents Stutter in 4K HDR)
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                15000, // Min buffer: 15s
                50000, // Max buffer: 50s
                1500,  // Playback buffer: 1.5s
                3000   // Rebuffer: 3s
            )
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();

        // 5. Build ExoPlayer
        player = new ExoPlayer.Builder(context, renderersFactory)
            .setTrackSelector(trackSelector)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(context, extractorsFactory))
            .build();

        if (playerView != null) {
            getActivity().runOnUiThread(() -> {
                playerView.setPlayer(player);
            });
        }

        player.setVolume(currentVolume);
        player.setPlaybackSpeed(currentPlaybackRate);
        player.setRepeatMode(loopEnabled ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
        player.setSeekParameters(SeekParameters.CLOSEST_SYNC);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    notifyListeners("ended", new JSObject());
                }
                sendState();
                if (playbackState == Player.STATE_READY) {
                    emitMediaInfoChanged();
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                sendState();
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                emitMediaInfoChanged();
            }

            @Override
            public void onTracksChanged(@NonNull Tracks tracks) {
                emitMediaInfoChanged();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                Log.e(TAG, "Playback error: " + error.getMessage(), error);
                JSObject data = new JSObject();
                data.put("message", error.getMessage());
                data.put("errorCode", error.errorCode);
                data.put("errorName", error.getErrorCodeName());
                notifyListeners("error", data);
            }
        });

        MediaItem mediaItem = MediaItem.fromUri(mediaUri);
        player.setMediaItem(mediaItem);
        player.prepare();
        startPositionUpdates();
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

        getActivity().runOnUiThread(() -> {
            try {
                ensurePlayerView();

                Activity activity = getActivity();
                if (activity != null) {
                    Window window = activity.getWindow();
                    if (window != null) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            window.getAttributes().layoutInDisplayCutoutMode =
                                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                        }
                        window.setStatusBarColor(Color.TRANSPARENT);
                        window.setNavigationBarColor(Color.TRANSPARENT);
                        View decorView = window.getDecorView();
                        decorView.setSystemUiVisibility(
                            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                        );
                    }
                }

                getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
                updatePlayerViewLayout(left, top, viewWidth, viewHeight);
                playerView.setVisibility(View.VISIBLE);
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

        getActivity().runOnUiThread(() -> {
            if (playerView == null) {
                ensurePlayerView();
            }
            if (playerView != null) {
                updatePlayerViewLayout(left, top, viewWidth, viewHeight);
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

        if (player != null) {
            playerView.setPlayer(player);
        }

        playerView.setBackgroundColor(Color.BLACK);
        applyResizeMode();

        ViewGroup.LayoutParams params = createLayoutParams(webViewParent, 0, 0, 1, 1);
        int webViewIndex = webViewParent.indexOfChild(getBridge().getWebView());
        webViewParent.addView(playerView, webViewIndex, params);
        rootContainer = webViewParent;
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
        ViewGroup.LayoutParams params = createLayoutParams(parent, x, y, width, height);
        playerView.setLayoutParams(params);
    }

    // =========================================================
    // DETACH VIEW
    // =========================================================

    @PluginMethod
    public void detachView(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (playerView != null && playerView.getParent() instanceof ViewGroup) {
                ViewGroup parent = (ViewGroup) playerView.getParent();
                parent.removeView(playerView);
            }
            playerView = null;
            rootContainer = null;

            getBridge().getWebView().setBackgroundColor(Color.BLACK);

            Activity activity = getActivity();
            if (activity != null) {
                Window window = activity.getWindow();
                if (window != null) {
                    View decorView = window.getDecorView();
                    decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                }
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
            player.stop();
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

        final double posSec = position;
        runOnPlayerThread(() -> {
            if (player == null) {
                call.reject("Player is not initialized.");
                return;
            }
            long dur = player.getDuration();
            long targetMs = (long) Math.round(posSec * 1000.0);

            if (dur > 0) {
                targetMs = Math.max(0, Math.min(dur, targetMs));
            } else {
                targetMs = Math.max(0, targetMs);
            }

            player.seekTo(targetMs);
            call.resolve();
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
        switch (currentResizeMode) {
            case "fill":
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL);
                break;
            case "zoom":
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
                if (fullscreen) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        window.getAttributes().layoutInDisplayCutoutMode =
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                    }
                    window.setNavigationBarColor(Color.BLACK);
                    window.setStatusBarColor(Color.BLACK);
                    View decorView = window.getDecorView();
                    decorView.setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                    );
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                } else {
                    View decorView = window.getDecorView();
                    decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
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
    public void togglePictureInPicture(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity is unavailable.");
            return;
        }
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("Picture-in-picture requires Android 8.0 or newer.");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (activity.isInPictureInPictureMode()) {
                    call.resolve();
                    return;
                }
                PictureInPictureParams params = new PictureInPictureParams.Builder().build();
                activity.enterPictureInPictureMode(params);
                pictureInPicture = true;

                JSObject data = new JSObject();
                data.put("pip", true);
                notifyListeners("pip", data);

                JSObject result = new JSObject();
                result.put("pip", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Picture-in-picture failed.", error);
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
                            String label = format.label;
                            String name = "";
                            if (label != null && !label.trim().isEmpty()) {
                                name = label;
                            } else if (language != null && !language.trim().isEmpty()) {
                                name = language.toUpperCase(Locale.US);
                            } else {
                                name = "Audio Track " + (index + 1);
                            }

                            JSObject trackObj = new JSObject();
                            trackObj.put("index", index);
                            trackObj.put("groupIndex", tracks.getGroups().indexOf(group));
                            trackObj.put("trackIndex", i);
                            trackObj.put("name", name);
                            trackObj.put("language", language != null ? language : "und");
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
                player.setTrackSelectionParameters(
                    player.getTrackSelectionParameters()
                        .buildUpon()
                        .setOverrideForType(
                            new TrackSelectionOverride(
                                player.getCurrentTracks().getGroups().get(groupIndex).getMediaTrackGroup(),
                                trackIndex
                            )
                        )
                        .build()
                );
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
                            String label = format.label;
                            String name = "";
                            if (label != null && !label.trim().isEmpty()) {
                                name = label;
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
                            trackObj.put("language", language != null ? language : "und");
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
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to select subtitle track: " + e.getMessage(), e);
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
                    JSObject t = new JSObject();
                    t.put("index", aIndex);
                    t.put("name", fmt.label != null && !fmt.label.isEmpty() ? fmt.label : (fmt.language != null ? fmt.language.toUpperCase(Locale.US) : "Audio " + (aIndex + 1)));
                    t.put("language", fmt.language != null ? fmt.language : "und");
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
        info.put("decoder", "Hardware Accelerated (MediaCodec)");

        return info;
    }

    // =========================================================
    // HELPER FORMATTERS
    // =========================================================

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
        if (player == null) return;
        JSObject state = createState();
        notifyListeners("state", state);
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
        if (uriString.startsWith("content://")) {
            return Uri.parse(uriString);
        }

        String marker = "/media/external/video/media/";
        int index = uriString.indexOf(marker);
        if (index >= 0) {
            String idString = uriString.substring(index + marker.length());
            int slash = idString.indexOf('/');
            if (slash >= 0) {
                idString = idString.substring(0, slash);
            }
            long mediaId = Long.parseLong(idString);
            return Uri.withAppendedPath(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, String.valueOf(mediaId));
        }

        return Uri.parse(uriString);
    }

    private void releasePlayerInternal() {
        if (playerView != null) {
            getActivity().runOnUiThread(() -> {
                playerView.setPlayer(null);
            });
        }
        if (player == null) return;
        try {
            player.stop();
        } catch (Exception error) {
            Log.w(TAG, "Player stop failed.", error);
        }
        player.release();
        player = null;
    }

    @Override
    public void handleOnResume() {
        super.handleOnResume();
        if (playerView != null) {
            playerView.setVisibility(View.VISIBLE);
        }
    }

    @Override
    public void handleOnPause() {
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (playerView != null && playerView.getParent() instanceof ViewGroup) {
                    ViewGroup parent = (ViewGroup) playerView.getParent();
                    parent.removeView(playerView);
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
        super.handleOnDestroy();
    }
}
