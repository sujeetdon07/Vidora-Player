package com.vidora.player;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;

import java.util.HashMap;
import java.util.Map;

@CapacitorPlugin(name = "ProblemReportPlugin")
public class ProblemReportPlugin extends Plugin {

    private static final String TAG = "VidoraProblemReportPlugin";

    @PluginMethod
    public void submitProblemReport(PluginCall call) {
        String problemType = call.getString("problemType");
        String description = call.getString("description");

        if (problemType == null || problemType.trim().isEmpty()) {
            call.reject("Problem type is required");
            return;
        }
        if (description == null || description.trim().isEmpty()) {
            call.reject("Description is required");
            return;
        }

        problemType = problemType.trim();
        description = description.trim();

        // Enforce Firestore security rules bounds
        if (problemType.length() > 100) {
            problemType = problemType.substring(0, 100);
        }
        if (description.length() > 5000) {
            description = description.substring(0, 5000);
        }

        // App Version
        String appVersion = "";
        try {
            Context context = getContext();
            if (context != null) {
                PackageInfo pInfo = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
                appVersion = pInfo.versionName;
            }
        } catch (Exception ignored) {
        }
        if (appVersion == null || appVersion.trim().isEmpty()) {
            appVersion = call.getString("appVersion", "1.0.0");
        }
        if (appVersion == null || appVersion.trim().isEmpty()) {
            appVersion = "1.0.0";
        }
        if (appVersion.length() > 30) {
            appVersion = appVersion.substring(0, 30);
        }

        // Android Version
        String androidVersion = "Android " + Build.VERSION.RELEASE;
        if (androidVersion.length() > 30) {
            androidVersion = androidVersion.substring(0, 30);
        }

        // Device Model
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
        String model = Build.MODEL != null ? Build.MODEL.trim() : "";
        String deviceModel;
        if (!manufacturer.isEmpty() && !model.isEmpty()) {
            if (model.toLowerCase().startsWith(manufacturer.toLowerCase())) {
                deviceModel = model;
            } else {
                deviceModel = manufacturer + " " + model;
            }
        } else if (!model.isEmpty()) {
            deviceModel = model;
        } else if (!manufacturer.isEmpty()) {
            deviceModel = manufacturer;
        } else {
            deviceModel = "Android Device";
        }
        if (deviceModel.length() > 100) {
            deviceModel = deviceModel.substring(0, 100);
        }

        final String finalProblemType = problemType;
        final String finalDescription = description;
        final String finalAppVersion = appVersion;
        final String finalAndroidVersion = androidVersion;
        final String finalDeviceModel = deviceModel;
        final String finalPlatform = "android";

        FirebaseAuth auth = FirebaseAuth.getInstance();
        FirebaseUser currentUser = auth.getCurrentUser();

        if (currentUser != null) {
            // Already authenticated anonymously (or previous session)
            saveProblemReportToFirestore(call, finalProblemType, finalDescription,
                    finalAppVersion, finalAndroidVersion, finalDeviceModel, finalPlatform);
        } else {
            // Authenticate anonymously
            auth.signInAnonymously()
                .addOnSuccessListener(authResult -> {
                    saveProblemReportToFirestore(call, finalProblemType, finalDescription,
                            finalAppVersion, finalAndroidVersion, finalDeviceModel, finalPlatform);
                })
                .addOnFailureListener(e -> {
                    Log.e(TAG, "Anonymous authentication failed for problem report", e);
                    call.reject("Authentication failed: " + e.getLocalizedMessage(), e);
                });
        }
    }

    private void saveProblemReportToFirestore(PluginCall call,
                                              String problemType,
                                              String description,
                                              String appVersion,
                                              String androidVersion,
                                              String deviceModel,
                                              String platform) {
        FirebaseFirestore db = FirebaseFirestore.getInstance();

        Map<String, Object> data = new HashMap<>();
        data.put("problemType", problemType);
        data.put("description", description);
        data.put("appVersion", appVersion);
        data.put("androidVersion", androidVersion);
        data.put("deviceModel", deviceModel);
        data.put("platform", platform);
        data.put("createdAt", FieldValue.serverTimestamp());
        data.put("status", "new");

        db.collection("problem_reports")
            .add(data)
            .addOnSuccessListener(documentReference -> {
                Log.d(TAG, "Problem report saved successfully with ID: " + documentReference.getId());
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("id", documentReference.getId());
                call.resolve(ret);
            })
            .addOnFailureListener(e -> {
                Log.e(TAG, "Failed to save problem report to Firestore", e);
                call.reject("Failed to submit report: " + e.getLocalizedMessage(), e);
            });
    }
}
