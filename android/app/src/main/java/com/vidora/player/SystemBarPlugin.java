package com.vidora.player;

import android.app.Activity;
import android.graphics.Color;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemBar")
public class SystemBarPlugin extends Plugin {

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        String navColorHex = call.getString("navigationBarColor");
        String statusColorHex = call.getString("statusBarColor");
        Boolean isLight = call.getBoolean("isLight", false);

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity not available");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (navColorHex != null && !navColorHex.trim().isEmpty()) {
                    MainActivity.currentNavigationBarColor = Color.parseColor(navColorHex.trim());
                    MainActivity.currentLightNavigationBar = isLight != null && isLight;
                }

                if (statusColorHex != null && !statusColorHex.trim().isEmpty()) {
                    MainActivity.currentStatusBarColor = Color.parseColor(statusColorHex.trim());
                    // Status bar icons should be light/white on vibrant colored headers
                    MainActivity.currentLightStatusBar = false;
                }

                MainActivity.applyCurrentSystemBars(activity);

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("navBarHeight", MainActivity.currentNavBarHeightDp);
                res.put("statusBarHeight", MainActivity.currentStatusBarHeightDp);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to set system bars: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getSystemInsets(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null && MainActivity.currentNavBarHeightDp == 0) {
            try {
                android.view.View decor = activity.getWindow().getDecorView();
                androidx.core.view.WindowInsetsCompat insets = androidx.core.view.ViewCompat.getRootWindowInsets(decor);
                if (insets != null) {
                    float density = decor.getResources().getDisplayMetrics().density;
                    if (density > 0) {
                        androidx.core.graphics.Insets bars = insets.getInsets(
                            androidx.core.view.WindowInsetsCompat.Type.systemBars() |
                            androidx.core.view.WindowInsetsCompat.Type.displayCutout()
                        );
                        if (bars.bottom > 0) {
                            MainActivity.currentNavBarHeightDp = Math.round(bars.bottom / density);
                        }
                        if (bars.top > 0) {
                            MainActivity.currentStatusBarHeightDp = Math.round(bars.top / density);
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        JSObject res = new JSObject();
        res.put("navBarHeight", MainActivity.currentNavBarHeightDp);
        res.put("statusBarHeight", MainActivity.currentStatusBarHeightDp);
        call.resolve(res);
    }
}
