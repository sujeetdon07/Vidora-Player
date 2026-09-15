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

@CapacitorPlugin(name = "FeedbackPlugin")
public class FeedbackPlugin extends Plugin {

    private static final String TAG = "VidoraFeedbackPlugin";

    @PluginMethod
    public void submitFeedback(PluginCall call) {
        String rating = call.getString("rating");
        String category = call.getString("category");
        String comment = call.getString("comment");

        if (rating == null || rating.trim().isEmpty()) {
            call.reject("Rating is required");
            return;
        }
        if (category == null || category.trim().isEmpty()) {
            call.reject("Category is required");
            return;
        }
        if (comment == null || comment.trim().isEmpty()) {
            call.reject("Comment is required");
            return;
        }

        rating = rating.trim();
        category = category.trim();
        comment = comment.trim();

        // Enforce Firestore security rules bounds
        if (rating.length() > 30) {
            rating = rating.substring(0, 30);
        }
        if (category.length() > 50) {
            category = category.substring(0, 50);
        }
        if (comment.length() > 5000) {
            comment = comment.substring(0, 5000);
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

        final String finalRating = rating;
        final String finalCategory = category;
        final String finalComment = comment;
        final String finalAppVersion = appVersion;
        final String finalAndroidVersion = androidVersion;
        final String finalDeviceModel = deviceModel;
        final String finalPlatform = "android";

        FirebaseAuth auth = FirebaseAuth.getInstance();
        FirebaseUser currentUser = auth.getCurrentUser();

        if (currentUser != null) {
            // Already authenticated anonymously (or previous session)
            saveFeedbackToFirestore(call, finalRating, finalCategory, finalComment,
                    finalAppVersion, finalAndroidVersion, finalDeviceModel, finalPlatform);
        } else {
            // Authenticate anonymously
            auth.signInAnonymously()
                .addOnSuccessListener(authResult -> {
                    saveFeedbackToFirestore(call, finalRating, finalCategory, finalComment,
                            finalAppVersion, finalAndroidVersion, finalDeviceModel, finalPlatform);
                })
                .addOnFailureListener(e -> {
                    Log.e(TAG, "Anonymous authentication failed", e);
                    call.reject("Authentication failed: " + e.getLocalizedMessage(), e);
                });
        }
    }

    private void saveFeedbackToFirestore(PluginCall call,
                                         String rating,
                                         String category,
                                         String comment,
                                         String appVersion,
                                         String androidVersion,
                                         String deviceModel,
                                         String platform) {
        FirebaseFirestore db = FirebaseFirestore.getInstance();

        Map<String, Object> data = new HashMap<>();
        data.put("rating", rating);
        data.put("category", category);
        data.put("comment", comment);
        data.put("appVersion", appVersion);
        data.put("androidVersion", androidVersion);
        data.put("deviceModel", deviceModel);
        data.put("platform", platform);
        data.put("createdAt", FieldValue.serverTimestamp());
        data.put("status", "new");

        db.collection("feedback")
            .add(data)
            .addOnSuccessListener(documentReference -> {
                Log.d(TAG, "Feedback saved successfully with ID: " + documentReference.getId());
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("id", documentReference.getId());
                call.resolve(ret);
            })
            .addOnFailureListener(e -> {
                Log.e(TAG, "Failed to save feedback to Firestore", e);
                call.reject("Failed to submit feedback: " + e.getLocalizedMessage(), e);
            });
    }
}
