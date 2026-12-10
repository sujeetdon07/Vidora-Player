package com.vidora.player;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.util.UnstableApi;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static int currentNavigationBarColor = Color.parseColor("#070913");
    public static boolean currentLightNavigationBar = false;
    public static int currentStatusBarColor = Color.parseColor("#070913");
    public static boolean currentLightStatusBar = false;
    public static int currentNavBarHeightDp = 0;
    public static int currentStatusBarHeightDp = 0;
    public static int currentSafeAreaLeftDp = 0;
    public static int currentSafeAreaRightDp = 0;
    private static volatile String pendingOpenRoute = null;

    @Nullable
    public static String consumePendingOpenRoute() {
        String route = pendingOpenRoute;
        pendingOpenRoute = null;
        return route;
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onCreate(Bundle savedInstanceState) {
        /*
         * Register custom native plugins before
         * Capacitor initializes the bridge.
         */
        registerPlugin(VideoScannerPlugin.class);
        registerPlugin(Media3PlayerPlugin.class);
        registerPlugin(AdMobNativePlugin.class);
        registerPlugin(SystemBarPlugin.class);
        registerPlugin(VideoVaultPlugin.class);
        registerPlugin(FeedbackPlugin.class);
        registerPlugin(ProblemReportPlugin.class);
        registerPlugin(WhatsAppStatusPlugin.class);
        registerPlugin(MusicPlayerPlugin.class);

        super.onCreate(savedInstanceState);
        handleDeepLinkIntent(getIntent());
        Window window = getWindow();
        if (window != null) {
            // Draw behind system bars via WindowCompat + theme attributes (values/styles.xml)
            // without invoking androidx.activity.EdgeToEdge (whose EdgeToEdgeApi26/28/29/35
            // helpers call deprecated setStatusBarColor/setNavigationBarColor/SHORT_EDGES).
            WindowCompat.setDecorFitsSystemWindows(window, false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                window.setStatusBarContrastEnforced(false);
                window.setNavigationBarContrastEnforced(true);
            }
            AndroidCompatibility.applyDisplayCutoutMode(window);
        }
        AndroidCompatibility.logCompatibilitySummary(this);
        setupWindowInsetsListener();
        applyCurrentSystemBars(this);
        syncFontScale();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLinkIntent(intent);
    }

    private void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        String openRoute = intent.getStringExtra("openRoute");
        if (openRoute != null && !openRoute.trim().isEmpty()) {
            intent.removeExtra("openRoute");
            String trimmed = openRoute.trim();
            MusicPlayerPlugin musicPlugin = MusicPlayerPlugin.getInstance();
            if (musicPlugin != null) {
                musicPlugin.emitOpenRoute(trimmed);
            } else {
                pendingOpenRoute = trimmed;
            }
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onResume() {
        super.onResume();
        Media3PlayerPlugin plugin = Media3PlayerPlugin.getInstance();
        if (plugin == null || !plugin.isPlayerActive()) {
            applyCurrentSystemBars(this);
        }
        syncFontScale();
        applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp);
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            Media3PlayerPlugin plugin = Media3PlayerPlugin.getInstance();
            if (plugin == null || !plugin.isPlayerActive()) {
                applyCurrentSystemBars(this);
            }
            applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyCurrentSystemBars(this);
        syncFontScale();
        applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp);
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        Media3PlayerPlugin plugin = Media3PlayerPlugin.getInstance();
        if (plugin != null) {
            plugin.onUserLeaveHint();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        handlePictureInPictureModeChanged(isInPictureInPictureMode);
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode);
        handlePictureInPictureModeChanged(isInPictureInPictureMode);
    }

    @OptIn(markerClass = UnstableApi.class)
    private void handlePictureInPictureModeChanged(boolean isInPictureInPictureMode) {
        Media3PlayerPlugin plugin = Media3PlayerPlugin.getInstance();
        if (plugin != null) {
            plugin.onPictureInPictureModeChanged(isInPictureInPictureMode);
        }
    }

    private void syncFontScale() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                float fontScale = getResources().getConfiguration().fontScale;
                int textZoom = Math.round(fontScale * 100);
                WebSettings settings = getBridge().getWebView().getSettings();
                settings.setTextZoom(textZoom);
            }
        } catch (Exception ignored) {
        }
    }

    private void setupWindowInsetsListener() {
        try {
            Window window = getWindow();
            if (window != null) {
                View decorView = window.getDecorView();
                ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
                    Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    float density = getResources().getDisplayMetrics().density;
                    if (density > 0) {
                        currentNavBarHeightDp = Math.round(bars.bottom / density);
                        currentStatusBarHeightDp = Math.round(bars.top / density);
                        currentSafeAreaLeftDp = Math.round(bars.left / density);
                        currentSafeAreaRightDp = Math.round(bars.right / density);
                        applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp, currentSafeAreaLeftDp, currentSafeAreaRightDp);
                    }
                    return insets;
                });
            }
        } catch (Exception ignored) {
        }
    }

    public void applySystemBarsToWebView(int navDp, int statusDp) {
        applySystemBarsToWebView(navDp, statusDp, currentSafeAreaLeftDp, currentSafeAreaRightDp);
    }

    public void applySystemBarsToWebView(int navDp, int statusDp, int leftDp, int rightDp) {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() -> {
                    try {
                        String js = "document.documentElement.style.setProperty('--system-nav-bar-height', '" + navDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-bottom', '" + navDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-inset-bottom', '" + navDp + "px');"
                                  + "document.documentElement.style.setProperty('--sab', '" + navDp + "px');"
                                  + "document.documentElement.style.setProperty('--system-status-bar-height', '" + statusDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-top', '" + statusDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-inset-top', '" + statusDp + "px');"
                                  + "document.documentElement.style.setProperty('--sat', '" + statusDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-left', '" + leftDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-inset-left', '" + leftDp + "px');"
                                  + "document.documentElement.style.setProperty('--sal', '" + leftDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-right', '" + rightDp + "px');"
                                  + "document.documentElement.style.setProperty('--safe-area-inset-right', '" + rightDp + "px');"
                                  + "document.documentElement.style.setProperty('--sar', '" + rightDp + "px');";
                        getBridge().getWebView().evaluateJavascript(js, null);
                    } catch (Exception ignored) {}
                });
            }
        } catch (Exception ignored) {}
    }

    /**
     * Synchronizes the 3-button navigation bar and status bar colors with the active theme.
     * In light mode: navigation bar matches app background (#f8f9fe) and navigation buttons are dark.
     * In dark mode: navigation bar matches app background (#0b0c14) and navigation buttons are light/white.
     */
    public static void applyCurrentSystemBars(Activity activity) {
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    AndroidCompatibility.applySystemBars(
                        window,
                        currentLightStatusBar,
                        currentLightNavigationBar,
                        currentStatusBarColor,
                        currentNavigationBarColor
                    );
                }
            } catch (Exception ignored) {
            }
        });
    }
}
