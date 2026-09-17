package com.vidora.player;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static int currentNavigationBarColor = Color.parseColor("#070913");
    public static boolean currentLightNavigationBar = false;
    public static int currentStatusBarColor = Color.parseColor("#070913");
    public static boolean currentLightStatusBar = false;
    public static int currentNavBarHeightDp = 0;
    public static int currentStatusBarHeightDp = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        /*
         * EdgeToEdge.enable() must be called FIRST, before registering plugins or
         * initializing Capacitor. This is the modern backward-compatible replacement
         * for manual window flag manipulation (LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES)
         * and satisfies the Android 15 edge-to-edge Play Console requirement.
         */
        EdgeToEdge.enable(this);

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

        super.onCreate(savedInstanceState);
        Window window = getWindow();
        if (window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, false);
            AndroidCompatibility.applyDisplayCutoutMode(window);
        }
        AndroidCompatibility.logCompatibilitySummary(this);
        setupWindowInsetsListener();
        applyCurrentSystemBars(this);
        syncFontScale();
    }

    @Override
    public void onResume() {
        super.onResume();
        applyCurrentSystemBars(this);
        syncFontScale();
        applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyCurrentSystemBars(this);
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
                        applySystemBarsToWebView(currentNavBarHeightDp, currentStatusBarHeightDp);
                    }
                    return insets;
                });
            }
        } catch (Exception ignored) {
        }
    }

    public void applySystemBarsToWebView(int navDp, int statusDp) {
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
                                  + "document.documentElement.style.setProperty('--sat', '" + statusDp + "px');";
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
