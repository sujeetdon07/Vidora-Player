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
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@UnstableApi
@CapacitorPlugin(
    name = "Media3Player"
)
public class Media3PlayerPlugin extends Plugin {

    private static final String TAG =
        "ChaupalMedia3";

    private static final long POSITION_INTERVAL =
        250L;

    private ExoPlayer player;

    private PlayerView playerView;

    private ViewGroup rootContainer;

    private HandlerThread playerThread;

    private Handler playerHandler;

    private boolean fullscreen =
        false;

    private boolean pictureInPicture =
        false;

    private boolean loopEnabled =
        false;

    private float currentVolume =
        1.0f;

    private float currentPlaybackRate =
        1.0f;

    private String currentResizeMode =
        "fit";

    private final Runnable positionUpdater =
        new Runnable() {

            @Override
            public void run() {

                if (player != null) {

                    sendState();

                    if (
                        playerHandler != null &&
                        player != null
                    ) {

                        playerHandler.postDelayed(
                            this,
                            POSITION_INTERVAL
                        );
                    }
                }
            }
        };

    // =========================================================
    // LOAD
    // =========================================================

    @PluginMethod
    public void load(
        PluginCall call
    ) {

        String uriString =
            call.getString("uri");

        if (
            uriString == null ||
            uriString.trim().isEmpty()
        ) {

            call.reject(
                "Video URI is required."
            );

            return;
        }

        Uri mediaUri;

        try {

            Log.d(
                TAG,
                "Original URI: " +
                uriString
            );

            mediaUri =
                resolveMediaUri(
                    uriString
                );

            Log.d(
                TAG,
                "Resolved Media URI: " +
                mediaUri
            );

        } catch (Exception error) {

            Log.e(
                TAG,
                "Failed to resolve media URI.",
                error
            );

            call.reject(
                "Invalid video URI.",
                error
            );

            return;
        }

        ensurePlayerThread();

        Uri finalMediaUri =
            mediaUri;

        playerHandler.post(
            () -> {

                try {

                    createPlayer(
                        finalMediaUri
                    );

                    JSObject result =
                        new JSObject();

                    result.put(
                        "uri",
                        finalMediaUri.toString()
                    );

                    result.put(
                        "loaded",
                        true
                    );

                    call.resolve(
                        result
                    );

                } catch (Exception error) {

                    Log.e(
                        TAG,
                        "Failed to load video.",
                        error
                    );

                    call.reject(
                        "Failed to load video: " +
                        error.getMessage(),
                        error
                    );
                }
            }
        );
    }

    // =========================================================
    // CREATE PLAYER
    // =========================================================

    private void createPlayer(
        Uri mediaUri
    ) {

        releasePlayerInternal();

        player =
            new ExoPlayer.Builder(
                getContext()
            ).build();

        if (playerView != null) {
            getActivity().runOnUiThread(() -> {
                playerView.setPlayer(player);
            });
        }

        player.setVolume(
            currentVolume
        );

        player.setPlaybackSpeed(
            currentPlaybackRate
        );

        player.setRepeatMode(
            loopEnabled
                ? Player.REPEAT_MODE_ONE
                : Player.REPEAT_MODE_OFF
        );

        player.addListener(
            new Player.Listener() {

                @Override
                public void onPlaybackStateChanged(
                    int playbackState
                ) {

                    Log.d(
                        TAG,
                        "Playback state: " +
                        playbackState
                    );

                    if (
                        playbackState ==
                        Player.STATE_ENDED
                    ) {

                        notifyListeners(
                            "ended",
                            new JSObject()
                        );
                    }

                    sendState();
                }

                @Override
                public void onIsPlayingChanged(
                    boolean isPlaying
                ) {

                    Log.d(
                        TAG,
                        "Is playing: " +
                        isPlaying
                    );

                    sendState();
                }

                @Override
                public void onPlayerError(
                    PlaybackException error
                ) {

                    Log.e(
                        TAG,
                        "Playback error: " +
                        error.getMessage(),
                        error
                    );

                    JSObject data =
                        new JSObject();

                    data.put(
                        "message",
                        error.getMessage()
                    );

                    data.put(
                        "errorCode",
                        error.errorCode
                    );

                    data.put(
                        "errorName",
                        error.getErrorCodeName()
                    );

                    notifyListeners(
                        "error",
                        data
                    );
                }
            }
        );

        MediaItem mediaItem =
            MediaItem.fromUri(
                mediaUri
            );

        player.setMediaItem(
            mediaItem
        );

        player.prepare();

        startPositionUpdates();
    }

    // =========================================================
    // ATTACH PLAYER VIEW
    // =========================================================

    @PluginMethod
    public void attachView(
        PluginCall call
    ) {

        Double x =
            call.getDouble("x");

        Double y =
            call.getDouble("y");

        Double width =
            call.getDouble("width");

        Double height =
            call.getDouble("height");

        if (
            x == null ||
            y == null ||
            width == null ||
            height == null
        ) {

            call.reject(
                "PlayerView bounds are required."
            );

            return;
        }

        final int left =
            Math.max(
                0,
                x.intValue()
            );

        final int top =
            Math.max(
                0,
                y.intValue()
            );

        final int viewWidth =
            Math.max(
                1,
                width.intValue()
            );

        final int viewHeight =
            Math.max(
                1,
                height.intValue()
            );

        getActivity().runOnUiThread(
            () -> {

                try {

                    ensurePlayerView();

                    // Hide status bar and set immersive fullscreen for video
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

                    // Make WebView background transparent to show the playerView behind it
                    getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);

                    updatePlayerViewLayout(
                        left,
                        top,
                        viewWidth,
                        viewHeight
                    );

                    playerView.setVisibility(
                        View.VISIBLE
                    );

                    call.resolve();

                } catch (Exception error) {

                    Log.e(
                        TAG,
                        "Failed to attach PlayerView.",
                        error
                    );

                    call.reject(
                        "Failed to attach PlayerView.",
                        error
                    );
                }
            }
        );
    }

    // =========================================================
    // UPDATE PLAYER VIEW BOUNDS
    // =========================================================

    @PluginMethod
    public void updateViewBounds(
        PluginCall call
    ) {

        Double x =
            call.getDouble("x");

        Double y =
            call.getDouble("y");

        Double width =
            call.getDouble("width");

        Double height =
            call.getDouble("height");

        if (
            x == null ||
            y == null ||
            width == null ||
            height == null
        ) {

            call.reject(
                "PlayerView bounds are required."
            );

            return;
        }

        final int left =
            Math.max(
                0,
                x.intValue()
            );

        final int top =
            Math.max(
                0,
                y.intValue()
            );

        final int viewWidth =
            Math.max(
                1,
                width.intValue()
            );

        final int viewHeight =
            Math.max(
                1,
                height.intValue()
            );

        getActivity().runOnUiThread(
            () -> {

                if (playerView == null) {

                    ensurePlayerView();
                }

                if (playerView != null) {

                    updatePlayerViewLayout(
                        left,
                        top,
                        viewWidth,
                        viewHeight
                    );
                }

                call.resolve();
            }
        );
    }

    // =========================================================
    // ENSURE PLAYER VIEW
    // =========================================================

    private void ensurePlayerView() {

        Activity activity =
            getActivity();

        if (activity == null) {
            return;
        }

        if (playerView != null) {
            return;
        }

        Window window =
            activity.getWindow();

        View decorView =
            window.getDecorView();

        if (
            !(decorView instanceof ViewGroup)
        ) {

            throw new IllegalStateException(
                "Activity decor view is not a ViewGroup."
            );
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

        // Insert native playerView behind the WebView with correct LayoutParams type
        ViewGroup.LayoutParams params = createLayoutParams(webViewParent, 0, 0, 1, 1);
        int webViewIndex = webViewParent.indexOfChild(getBridge().getWebView());
        webViewParent.addView(
            playerView,
            webViewIndex,
            params
        );

        rootContainer =
             webViewParent;
    }

    // =========================================================
    // PLAYER VIEW LAYOUT
    // =========================================================

    private ViewGroup.LayoutParams createLayoutParams(
        ViewGroup parent,
        int x,
        int y,
        int width,
        int height
    ) {
        if (parent instanceof androidx.coordinatorlayout.widget.CoordinatorLayout) {
            androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams params =
                new androidx.coordinatorlayout.widget.CoordinatorLayout.LayoutParams(
                    width,
                    height
                );
            params.leftMargin = x;
            params.topMargin = y;
            params.gravity = Gravity.TOP | Gravity.START;
            return params;
        } else if (parent instanceof FrameLayout) {
            FrameLayout.LayoutParams params =
                new FrameLayout.LayoutParams(
                    width,
                    height
                );
            params.leftMargin = x;
            params.topMargin = y;
            params.gravity = Gravity.TOP | Gravity.START;
            return params;
        } else {
            ViewGroup.MarginLayoutParams params =
                new ViewGroup.MarginLayoutParams(
                    width,
                    height
                );
            params.leftMargin = x;
            params.topMargin = y;
            return params;
        }
    }

    private void updatePlayerViewLayout(
        int x,
        int y,
        int width,
        int height
    ) {
        if (playerView == null) {
            return;
        }

        ViewGroup parent = (ViewGroup) playerView.getParent();
        if (parent == null) {
            return;
        }

        ViewGroup.LayoutParams params = createLayoutParams(parent, x, y, width, height);
        playerView.setLayoutParams(params);
    }

    // =========================================================
    // DETACH VIEW
    // =========================================================

    @PluginMethod
    public void detachView(
        PluginCall call
    ) {

        getActivity().runOnUiThread(
            () -> {

                if (
                    playerView != null &&
                    playerView.getParent()
                        instanceof ViewGroup
                ) {

                    ViewGroup parent =
                        (ViewGroup)
                        playerView.getParent();

                    parent.removeView(
                        playerView
                    );
                }

                playerView =
                    null;

                rootContainer =
                    null;

                // Restore WebView background and status bar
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
            }
        );
    }

    // =========================================================
    // PLAY
    // =========================================================

    @PluginMethod
    public void play(
        PluginCall call
    ) {

        runOnPlayerThread(
            () -> {

                if (player == null) {

                    call.reject(
                        "Player is not initialized."
                    );

                    return;
                }

                player.play();

                call.resolve();
            }
        );
    }

    // =========================================================
    // PAUSE
    // =========================================================

    @PluginMethod
    public void pause(
        PluginCall call
    ) {

        runOnPlayerThread(
            () -> {

                if (player == null) {

                    call.reject(
                        "Player is not initialized."
                    );

                    return;
                }

                player.pause();

                call.resolve();
            }
        );
    }

    // =========================================================
    // STOP
    // =========================================================

    @PluginMethod
    public void stop(
        PluginCall call
    ) {

        runOnPlayerThread(
            () -> {

                if (player != null) {

                    player.stop();
                }

                call.resolve();
            }
        );
    }

    // =========================================================
    // SEEK
    // =========================================================

    @PluginMethod
    public void seek(
        PluginCall call
    ) {

        Double position =
            call.getDouble(
                "position"
            );

        if (position == null) {

            call.reject(
                "Position is required."
            );

            return;
        }

        runOnPlayerThread(
            () -> {

                if (player == null) {

                    call.reject(
                        "Player is not initialized."
                    );

                    return;
                }

                long positionMs =
                    position.longValue();

                if (positionMs < 0) {

                    positionMs =
                        0;
                }

                long duration =
                    player.getDuration();

                if (
                    duration > 0 &&
                    positionMs > duration
                ) {

                    positionMs =
                        duration;
                }

                player.seekTo(
                    positionMs
                );

                call.resolve();
            }
        );
    }

    // =========================================================
    // VOLUME
    // =========================================================

    @PluginMethod
    public void setVolume(
        PluginCall call
    ) {

        Double volume =
            call.getDouble(
                "volume"
            );

        if (volume == null) {

            call.reject(
                "Volume is required."
            );

            return;
        }

        final float nextVolume =
            Math.max(
                0.0f,
                Math.min(
                    1.0f,
                    volume.floatValue()
                )
            );

        runOnPlayerThread(
            () -> {

                currentVolume =
                    nextVolume;

                if (player != null) {

                    player.setVolume(
                        nextVolume
                    );
                }

                call.resolve();
            }
        );
    }

    // =========================================================
    // LOOP
    // =========================================================

    @PluginMethod
    public void setLoop(
        PluginCall call
    ) {

        Boolean enabled =
            call.getBoolean(
                "enabled"
            );

        if (enabled == null) {

            call.reject(
                "Loop state is required."
            );

            return;
        }

        final boolean nextLoop =
            enabled;

        runOnPlayerThread(
            () -> {

                loopEnabled =
                    nextLoop;

                if (player != null) {

                    player.setRepeatMode(
                        nextLoop
                            ? Player.REPEAT_MODE_ONE
                            : Player.REPEAT_MODE_OFF
                    );
                }

                call.resolve();
            }
        );
    }

    // =========================================================
    // PLAYBACK SPEED
    // =========================================================

    @PluginMethod
    public void setPlaybackRate(
        PluginCall call
    ) {

        Double rate =
            call.getDouble(
                "rate"
            );

        if (rate == null) {

            call.reject(
                "Playback rate is required."
            );

            return;
        }

        final float nextRate =
            Math.max(
                0.1f,
                rate.floatValue()
            );

        runOnPlayerThread(
            () -> {

                currentPlaybackRate =
                    nextRate;

                if (player != null) {

                    player.setPlaybackSpeed(
                        nextRate
                    );
                }

                call.resolve();
            }
        );
    }

    // =========================================================
    // RESIZE MODE
    // =========================================================

    @PluginMethod
    public void setResizeMode(
        PluginCall call
    ) {

        String mode =
            call.getString(
                "mode"
            );

        if (mode == null) {

            mode =
                "fit";
        }

        final String finalMode =
            mode;

        getActivity().runOnUiThread(
            () -> {

                currentResizeMode =
                    finalMode;

                applyResizeMode();

                call.resolve();
            }
        );
    }

    private void applyResizeMode() {

        if (playerView == null) {
            return;
        }

        int resizeMode =
            AspectRatioFrameLayout.RESIZE_MODE_FIT;

        switch (
            currentResizeMode
        ) {

            case "crop":

                resizeMode =
                    AspectRatioFrameLayout
                        .RESIZE_MODE_ZOOM;

                break;

            case "stretch":

                resizeMode =
                    AspectRatioFrameLayout
                        .RESIZE_MODE_FILL;

                break;

            case "100":

                resizeMode =
                    AspectRatioFrameLayout
                        .RESIZE_MODE_FIT;

                break;

            case "fit":

            default:

                resizeMode =
                    AspectRatioFrameLayout
                        .RESIZE_MODE_FIT;

                break;
        }

        playerView.setResizeMode(
            resizeMode
        );
    }

    // =========================================================
    // FULLSCREEN
    // =========================================================

    @PluginMethod
    public void toggleFullscreen(
        PluginCall call
    ) {

        Activity activity =
            getActivity();

        if (activity == null) {

            call.reject(
                "Activity is unavailable."
            );

            return;
        }

        activity.runOnUiThread(
            () -> {

                try {

                    fullscreen =
                        !fullscreen;

                    Window window =
                        activity.getWindow();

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

                        activity.setRequestedOrientation(
                            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        );

                    } else {
                        View decorView = window.getDecorView();
                        decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);

                        activity.setRequestedOrientation(
                            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        );
                    }

                    JSObject data =
                        new JSObject();

                    data.put(
                        "fullscreen",
                        fullscreen
                    );

                    notifyListeners(
                        "fullscreen",
                        data
                    );

                    JSObject result =
                        new JSObject();

                    result.put(
                        "fullscreen",
                        fullscreen
                    );

                    call.resolve(
                        result
                    );

                } catch (Exception error) {

                    fullscreen =
                        false;

                    call.reject(
                        "Fullscreen failed.",
                        error
                    );
                }
            }
        );
    }

    // =========================================================
    // PICTURE IN PICTURE
    // =========================================================

    @PluginMethod
    public void togglePictureInPicture(
        PluginCall call
    ) {

        Activity activity =
            getActivity();

        if (activity == null) {

            call.reject(
                "Activity is unavailable."
            );

            return;
        }

        if (Build.VERSION.SDK_INT < 26) {

            call.reject(
                "Picture-in-picture requires Android 8.0 or newer."
            );

            return;
        }

        activity.runOnUiThread(
            () -> {

                try {

                    if (
                        activity.isInPictureInPictureMode()
                    ) {

                        call.resolve();

                        return;
                    }

                    PictureInPictureParams params =
                        new PictureInPictureParams.Builder()
                            .build();

                    activity.enterPictureInPictureMode(
                        params
                    );

                    pictureInPicture =
                        true;

                    JSObject data =
                        new JSObject();

                    data.put(
                        "pip",
                        true
                    );

                    notifyListeners(
                        "pip",
                        data
                    );

                    JSObject result =
                        new JSObject();

                    result.put(
                        "pip",
                        true
                    );

                    call.resolve(
                        result
                    );

                } catch (Exception error) {

                    call.reject(
                        "Picture-in-picture failed.",
                        error
                    );
                }
            }
        );
    }

    // =========================================================
    // AUDIO TRACK SELECTION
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
                                name = language;
                            } else {
                                name = "Audio Track " + (index + 1);
                            }

                            JSObject trackObj = new JSObject();
                            trackObj.put("index", index);
                            trackObj.put("groupIndex", tracks.getGroups().indexOf(group));
                            trackObj.put("trackIndex", i);
                            trackObj.put("name", name);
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

    // =========================================================
    // GET STATE
    // =========================================================

    @PluginMethod
    public void getState(
        PluginCall call
    ) {

        runOnPlayerThread(
            () -> {

                if (player == null) {

                    JSObject result =
                        new JSObject();

                    result.put(
                        "initialized",
                        false
                    );

                    result.put(
                        "position",
                        0
                    );

                    result.put(
                        "duration",
                        0
                    );

                    result.put(
                        "isPlaying",
                        false
                    );

                    result.put(
                        "playbackState",
                        Player.STATE_IDLE
                    );

                    result.put(
                        "volume",
                        currentVolume
                    );

                    result.put(
                        "loop",
                        loopEnabled
                    );

                    result.put(
                        "playbackRate",
                        currentPlaybackRate
                    );

                    result.put(
                        "resizeMode",
                        currentResizeMode
                    );

                    call.resolve(
                        result
                    );

                    return;
                }

                call.resolve(
                    createState()
                );
            }
        );
    }

    // =========================================================
    // STATE
    // =========================================================

    private JSObject createState() {

        JSObject result =
            new JSObject();

        long duration =
            player.getDuration();

        long position =
            player.getCurrentPosition();

        if (duration < 0) {

            duration =
                0;
        }

        if (position < 0) {

            position =
                0;
        }

        result.put(
            "initialized",
            true
        );

        result.put(
            "position",
            position
        );

        result.put(
            "duration",
            duration
        );

        result.put(
            "isPlaying",
            player.isPlaying()
        );

        result.put(
            "playbackState",
            player.getPlaybackState()
        );

        result.put(
            "volume",
            currentVolume
        );

        result.put(
            "loop",
            loopEnabled
        );

        result.put(
            "playbackRate",
            currentPlaybackRate
        );

        result.put(
            "resizeMode",
            currentResizeMode
        );

        return result;
    }

    // =========================================================
    // SEND STATE
    // =========================================================

    private void sendState() {

        if (player == null) {
            return;
        }

        JSObject state =
            createState();

        notifyListeners(
            "state",
            state
        );
    }

    // =========================================================
    // POSITION UPDATES
    // =========================================================

    private void startPositionUpdates() {

        if (playerHandler == null) {
            return;
        }

        playerHandler.removeCallbacks(
            positionUpdater
        );

        playerHandler.post(
            positionUpdater
        );
    }

    private void stopPositionUpdates() {

        if (playerHandler == null) {
            return;
        }

        playerHandler.removeCallbacks(
            positionUpdater
        );
    }

    // =========================================================
    // PLAYER THREAD
    // =========================================================

    private void ensurePlayerThread() {
        if (playerHandler != null) {
            return;
        }
        playerHandler =
            new Handler(
                Looper.getMainLooper()
            );
    }

    // =========================================================
    // RUN ON PLAYER THREAD
    // =========================================================

    private void runOnPlayerThread(
        Runnable action
    ) {

        ensurePlayerThread();

        playerHandler.post(
            action
        );
    }

    // =========================================================
    // RESOLVE MEDIA URI
    // =========================================================

    private Uri resolveMediaUri(
        String uriString
    ) {

        if (
            uriString.startsWith(
                "content://"
            )
        ) {

            return Uri.parse(
                uriString
            );
        }

        String marker =
            "/media/external/video/media/";

        int index =
            uriString.indexOf(
                marker
            );

        if (index >= 0) {

            String idString =
                uriString.substring(
                    index +
                    marker.length()
                );

            int slash =
                idString.indexOf(
                    '/'
                );

            if (slash >= 0) {

                idString =
                    idString.substring(
                        0,
                        slash
                    );
            }

            long mediaId =
                Long.parseLong(
                    idString
                );

            return Uri.withAppendedPath(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                String.valueOf(
                    mediaId
                )
            );
        }

        return Uri.parse(
            uriString
        );
    }

    // =========================================================
    // RELEASE PLAYER
    // =========================================================

    private void releasePlayerInternal() {

        if (playerView != null) {
            getActivity().runOnUiThread(() -> {
                playerView.setPlayer(null);
            });
        }

        if (player == null) {
            return;
        }

        try {

            player.stop();

        } catch (Exception error) {

            Log.w(
                TAG,
                "Player stop failed.",
                error
            );
        }

        player.release();

        player =
            null;
    }

    // =========================================================
    // ACTIVITY LIFECYCLE
    // =========================================================

    @Override
    public void handleOnResume() {

        super.handleOnResume();

        if (playerView != null) {

            playerView.setVisibility(
                View.VISIBLE
            );
        }
    }

    @Override
    public void handleOnPause() {

        /*
         * Don't automatically stop playback.
         *
         * This allows Android PiP/background
         * behaviour to remain possible.
         */

        super.handleOnPause();
    }

    // =========================================================
    // DESTROY
    // =========================================================

    @Override
    protected void handleOnDestroy() {

        Activity activity =
            getActivity();

        if (activity != null) {

            activity.runOnUiThread(
                () -> {

                    if (
                        playerView != null &&
                        playerView.getParent()
                            instanceof ViewGroup
                    ) {

                        ViewGroup parent =
                            (ViewGroup)
                            playerView.getParent();

                        parent.removeView(
                            playerView
                        );
                    }

                    playerView =
                        null;

                    rootContainer =
                        null;
                }
            );
        }

        if (playerHandler != null) {

            playerHandler.post(
                () -> {

                    stopPositionUpdates();

                    releasePlayerInternal();

                    if (
                        playerThread != null
                    ) {

                        playerThread.quitSafely();
                    }
                }
            );
        }

        playerHandler =
            null;

        playerThread =
            null;

        super.handleOnDestroy();
    }
}
