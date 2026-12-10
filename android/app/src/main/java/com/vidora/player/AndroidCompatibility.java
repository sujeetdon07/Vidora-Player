package com.vidora.player;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Centralized Android Compatibility Layer for Vidora Player.
 *
 * Provides capability detection, version guards, normalized permission evaluation,
 * and safe system bar handling supporting Android 10 (API 29) through Android 16 (API 36),
 * and forward-compatible with future Android releases (API 17+).
 */
public final class AndroidCompatibility {

    private static final String TAG = "VidoraCompatibility";

    public enum PermissionState {
        GRANTED_FULL,
        GRANTED_PARTIAL,
        DENIED,
        UNAVAILABLE
    }

    private AndroidCompatibility() {
        // Utility class; prevent instantiation
    }

    // =========================================================================
    // API LEVEL GUARDS
    // =========================================================================

    public static boolean isAtLeastAndroid10() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q; // API 29
    }

    public static boolean isAtLeastAndroid11() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R; // API 30
    }

    public static boolean isAtLeastAndroid12() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S; // API 31
    }

    public static boolean isAtLeastAndroid12L() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S_V2; // API 32
    }

    public static boolean isAtLeastAndroid13() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU; // API 33
    }

    public static boolean isAtLeastAndroid14() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE; // API 34
    }

    public static boolean isAtLeastAndroid15() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM; // API 35
    }

    public static boolean isAtLeastAndroid16() {
        // API 36 / Android 16 (Baklava)
        return Build.VERSION.SDK_INT >= 36;
    }

    /**
     * Identifies whether the app is executing on an unknown future Android version (API > 36).
     * Vidora Player adopts modern Android APIs by default for future versions with safe runtime fallbacks.
     */
    public static boolean isFutureAndroidVersion() {
        return Build.VERSION.SDK_INT > 36;
    }

    // =========================================================================
    // CAPABILITY & PERMISSION DETECTION
    // =========================================================================

    /**
     * Android 15+ (API 35+) enforces edge-to-edge rendering by default.
     */
    public static boolean isEdgeToEdgeEnforced() {
        return isAtLeastAndroid15();
    }

    /**
     * Granular media permissions (READ_MEDIA_VIDEO) introduced in Android 13 (API 33).
     */
    public static boolean hasGranularMediaPermissions() {
        return isAtLeastAndroid13();
    }

    /**
     * User-selected partial media permissions (READ_MEDIA_VISUAL_USER_SELECTED) introduced in Android 14 (API 34).
     */
    public static boolean supportsPartialMediaAccess() {
        return isAtLeastAndroid14();
    }

    /**
     * Evaluates the current video permission state in a normalized format.
     */
    @NonNull
    public static PermissionState getVideoPermissionState(@Nullable Context context) {
        if (context == null) {
            return PermissionState.UNAVAILABLE;
        }

        if (supportsPartialMediaAccess()) {
            boolean fullGranted = ContextCompat.checkSelfPermission(
                context, Manifest.permission.READ_MEDIA_VIDEO
            ) == PackageManager.PERMISSION_GRANTED;
            if (fullGranted) {
                return PermissionState.GRANTED_FULL;
            }

            boolean partialGranted = ContextCompat.checkSelfPermission(
                context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            ) == PackageManager.PERMISSION_GRANTED;
            if (partialGranted) {
                return PermissionState.GRANTED_PARTIAL;
            }

            return PermissionState.DENIED;
        } else if (hasGranularMediaPermissions()) {
            boolean granted = ContextCompat.checkSelfPermission(
                context, Manifest.permission.READ_MEDIA_VIDEO
            ) == PackageManager.PERMISSION_GRANTED;
            return granted ? PermissionState.GRANTED_FULL : PermissionState.DENIED;
        } else {
            boolean granted = ContextCompat.checkSelfPermission(
                context, Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED;
            return granted ? PermissionState.GRANTED_FULL : PermissionState.DENIED;
        }
    }

    /**
     * Returns true if the user has granted either full or partial video media access.
     */
    public static boolean hasRequiredVideoPermission(@Nullable Context context) {
        PermissionState state = getVideoPermissionState(context);
        return state == PermissionState.GRANTED_FULL || state == PermissionState.GRANTED_PARTIAL;
    }

    /**
     * Checks whether a denied runtime permission can no longer trigger a system prompt
     * ("Don't allow" permanently selected).
     */
    public static boolean isPermissionPermanentlyDenied(
        @Nullable Activity activity,
        @NonNull String permission,
        boolean wasAskedBefore
    ) {
        if (!wasAskedBefore || activity == null) {
            return false;
        }
        if (ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return !ActivityCompat.shouldShowRequestPermissionRationale(activity, permission);
    }

    /**
     * Opens the system App Info / Permissions screen so users can switch to
     * "Always allow all" or re-enable permanently denied media permissions.
     */
    public static boolean openAppSettings(@Nullable Activity activity) {
        if (activity == null) return false;
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", activity.getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "openAppSettings error: " + e.getMessage());
            return false;
        }
    }

    // =========================================================================
    // PICTURE-IN-PICTURE CAPABILITIES
    // =========================================================================

    public static boolean supportsPictureInPicture(@Nullable Context context) {
        if (context == null) return false;
        return context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    public static boolean supportsAutoEnterPiP(@Nullable Context context) {
        return isAtLeastAndroid12() && supportsPictureInPicture(context);
    }

    public static boolean supportsSeamlessResizePiP(@Nullable Context context) {
        return isAtLeastAndroid12() && supportsPictureInPicture(context);
    }

    // =========================================================================
    // SYSTEM BAR & WINDOW MANAGEMENT
    // =========================================================================

    /**
     * Configures the window to extend into display cutout areas (punch-holes, notches)
     * using the modern, non-deprecated LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS for API 30+.
     * On Android 15+ (API 35+), LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS is standard and enforced
     * for non-floating windows, while LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES is deprecated.
     */
    public static void applyDisplayCutoutMode(@Nullable Window window) {
        if (window == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowManager.LayoutParams attrs = window.getAttributes();
                attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
                window.setAttributes(attrs);
            }
        } catch (Exception e) {
            Log.w(TAG, "applyDisplayCutoutMode error: " + e.getMessage());
        }
    }

    /**
     * Applies system bar icon appearance (light vs dark status and navigation bar icons)
     * cleanly using WindowCompat and WindowInsetsControllerCompat without relying on
     * deprecated systemUiVisibility or setStatusBarColor / setNavigationBarColor APIs.
     * System bar backgrounds remain fully transparent for Android 15 edge-to-edge compliance.
     */
    public static void applySystemBars(
        @Nullable Window window,
        boolean lightStatusBar,
        boolean lightNavigationBar,
        int statusBarColor,
        int navigationBarColor
    ) {
        if (window == null) return;

        try {
            View decorView = window.getDecorView();
            WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(window, decorView);

            if (insetsController != null) {
                insetsController.setAppearanceLightStatusBars(lightStatusBar);
                insetsController.setAppearanceLightNavigationBars(lightNavigationBar);
            }
        } catch (Exception e) {
            Log.w(TAG, "applySystemBars error: " + e.getMessage());
        }
    }

    // =========================================================================
    // LOGGING & DIAGNOSTICS
    // =========================================================================

    /**
     * Outputs a structured, non-PII compatibility summary for debug builds.
     */
    public static void logCompatibilitySummary(@Nullable Context context) {
        try {
            int api = Build.VERSION.SDK_INT;
            String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "Unknown";
            String model = Build.MODEL != null ? Build.MODEL : "Unknown";
            boolean pip = supportsPictureInPicture(context);
            boolean e2e = isEdgeToEdgeEnforced();
            PermissionState perm = getVideoPermissionState(context);
            boolean isFuture = isFutureAndroidVersion();

            Log.i(TAG, "==================================================");
            Log.i(TAG, "Vidora Player Android Compatibility Summary");
            Log.i(TAG, "Android API Level: " + api + (isFuture ? " (Future Android Version)" : ""));
            Log.i(TAG, "Device: " + manufacturer + " " + model);
            Log.i(TAG, "PiP Supported: " + pip);
            Log.i(TAG, "Edge-to-Edge Enforced: " + e2e);
            Log.i(TAG, "Video Permission State: " + perm);
            Log.i(TAG, "==================================================");
        } catch (Exception ignored) {
        }
    }
}
