package com.vidora.player;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.Executor;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

@CapacitorPlugin(name = "VideoVault")
public class VideoVaultPlugin extends Plugin {

    private static final String TAG = "VIDORA_VAULT";
    private static final String PREF_NAME = "vidora_vault_security";
    private static final String KEY_PIN_HASH = "vault_pin_hash";
    private static final String KEY_PIN_SALT = "vault_pin_salt";
    private static final String KEY_BIOMETRIC_ENABLED = "vault_biometric_enabled";

    private static final int PBKDF2_ITERATIONS = 10000;
    private static final int PBKDF2_KEY_LENGTH = 256;

    // Thread-safe tracking of actively transferring video keys to prevent duplicate native operations globally
    private final java.util.Set<String> activeTransferKeys = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
    private ActivityResultLauncher<IntentSenderRequest> intentSenderLauncher = null;
    private PluginCall pendingIntentCall = null;
    private Runnable pendingOnSuccess = null;
    private Runnable pendingOnFailure = null;

    @Override
    public void load() {
        super.load();
        cleanupIncompleteOperations();
        registerIntentSenderLauncher();
    }

    private void registerIntentSenderLauncher() {
        try {
            intentSenderLauncher = getBridge().registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(),
                result -> {
                    Runnable success = pendingOnSuccess;
                    Runnable failure = pendingOnFailure;
                    PluginCall call = pendingIntentCall;
                    pendingOnSuccess = null;
                    pendingOnFailure = null;
                    pendingIntentCall = null;
                    if (result.getResultCode() == Activity.RESULT_OK) {
                        if (success != null) {
                            new Thread(success).start();
                        }
                    } else {
                        if (failure != null) {
                            new Thread(failure).start();
                        } else if (call != null) {
                            call.reject("User cancelled permission request");
                        }
                    }
                }
            );
        } catch (Exception e) {
            Log.e(TAG, "Failed to register intentSenderLauncher: " + e.getMessage());
        }
    }

    private void requestUserPermissionForIntent(PendingIntent pendingIntent, PluginCall call, Runnable onSuccess, Runnable onFailure) {
        if (intentSenderLauncher == null || pendingIntent == null) {
            if (onFailure != null) onFailure.run();
            else if (call != null) call.reject("Unable to request permission for file modification");
            return;
        }
        pendingIntentCall = call;
        pendingOnSuccess = onSuccess;
        pendingOnFailure = onFailure;
        getActivity().runOnUiThread(() -> {
            try {
                IntentSenderRequest request = new IntentSenderRequest.Builder(pendingIntent.getIntentSender()).build();
                intentSenderLauncher.launch(request);
            } catch (Exception e) {
                pendingIntentCall = null;
                pendingOnSuccess = null;
                pendingOnFailure = null;
                if (onFailure != null) onFailure.run();
                else if (call != null) call.reject("Failed to launch confirmation dialog: " + e.getMessage());
            }
        });
    }

    // =========================================================
    // VAULT DIRECTORY SETUP & INCOMPLETE CLEANUP
    // =========================================================

    private File getVaultDir() {
        File dir = new File(getContext().getExternalFilesDir(null), ".vidora_vault");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        ensureNoMedia(dir);
        return dir;
    }

    private File getVaultThumbsDir() {
        File dir = new File(getVaultDir(), "thumbnails");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        ensureNoMedia(dir);
        return dir;
    }

    private void ensureNoMedia(File folder) {
        try {
            File nomedia = new File(folder, ".nomedia");
            if (!nomedia.exists()) {
                nomedia.createNewFile();
            }
        } catch (Exception ignored) {}
    }

    private void cleanupIncompleteOperations() {
        new Thread(() -> {
            try {
                File vaultDir = getVaultDir();
                File[] files = vaultDir.listFiles((dir, name) -> name.endsWith(".tmp"));
                if (files != null) {
                    for (File f : files) {
                        try {
                            f.delete();
                        } catch (Exception ignored) {}
                    }
                }
            } catch (Exception ignored) {}
        }).start();
    }

    // =========================================================
    // PIN SECURITY (PBKDF2WithHmacSHA256 & Salt)
    // =========================================================

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    private static byte[] deriveHash(String pin, byte[] salt) throws Exception {
        KeySpec spec = new PBEKeySpec(pin.toCharArray(), salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH);
        SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        return factory.generateSecret(spec).getEncoded();
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private static byte[] hexToBytes(String hex) {
        int len = hex.length();
        byte[] data = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            data[i / 2] = (byte) ((Character.digit(hex.charAt(i), 16) << 4)
                + Character.digit(hex.charAt(i + 1), 16));
        }
        return data;
    }

    // =========================================================
    // STORAGE ACCESS (SAFE STUBS FOR SCOPED STORAGE)
    // =========================================================

    @PluginMethod
    public void checkStorageAccess(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", true);
        res.put("apiLevel", Build.VERSION.SDK_INT);
        call.resolve(res);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        JSObject res = new JSObject();
        res.put("opened", false);
        res.put("granted", true);
        call.resolve(res);
    }

    @PluginMethod
    public void hasPin(PluginCall call) {
        String hash = getPrefs().getString(KEY_PIN_HASH, null);
        JSObject res = new JSObject();
        res.put("hasPin", hash != null && !hash.isEmpty());
        call.resolve(res);
    }

    @PluginMethod
    public void setPin(PluginCall call) {
        String pin = call.getString("pin");
        if (pin == null || pin.trim().length() < 4) {
            call.reject("PIN must be at least 4 digits");
            return;
        }

        try {
            byte[] salt = new byte[16];
            new SecureRandom().nextBytes(salt);
            byte[] hash = deriveHash(pin.trim(), salt);

            getPrefs().edit()
                .putString(KEY_PIN_SALT, bytesToHex(salt))
                .putString(KEY_PIN_HASH, bytesToHex(hash))
                .apply();

            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to store PIN: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void verifyPin(PluginCall call) {
        String pin = call.getString("pin");
        if (pin == null) {
            JSObject res = new JSObject();
            res.put("valid", false);
            call.resolve(res);
            return;
        }

        String storedSaltHex = getPrefs().getString(KEY_PIN_SALT, null);
        String storedHashHex = getPrefs().getString(KEY_PIN_HASH, null);

        if (storedSaltHex == null || storedHashHex == null) {
            JSObject res = new JSObject();
            res.put("valid", false);
            res.put("hasPin", false);
            call.resolve(res);
            return;
        }

        try {
            byte[] salt = hexToBytes(storedSaltHex);
            byte[] storedHash = hexToBytes(storedHashHex);
            byte[] candidateHash = deriveHash(pin.trim(), salt);

            boolean match = MessageDigest.isEqual(storedHash, candidateHash);
            JSObject res = new JSObject();
            res.put("valid", match);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Verification failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void changePin(PluginCall call) {
        String oldPin = call.getString("oldPin");
        String newPin = call.getString("newPin");

        if (oldPin == null || newPin == null || newPin.trim().length() < 4) {
            call.reject("Invalid old or new PIN provided");
            return;
        }

        String storedSaltHex = getPrefs().getString(KEY_PIN_SALT, null);
        String storedHashHex = getPrefs().getString(KEY_PIN_HASH, null);

        if (storedSaltHex == null || storedHashHex == null) {
            call.reject("No existing PIN found");
            return;
        }

        try {
            byte[] salt = hexToBytes(storedSaltHex);
            byte[] storedHash = hexToBytes(storedHashHex);
            byte[] candidateHash = deriveHash(oldPin.trim(), salt);

            if (!MessageDigest.isEqual(storedHash, candidateHash)) {
                call.reject("Incorrect current PIN");
                return;
            }

            byte[] newSalt = new byte[16];
            new SecureRandom().nextBytes(newSalt);
            byte[] newHash = deriveHash(newPin.trim(), newSalt);

            getPrefs().edit()
                .putString(KEY_PIN_SALT, bytesToHex(newSalt))
                .putString(KEY_PIN_HASH, bytesToHex(newHash))
                .apply();

            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to change PIN: " + e.getMessage(), e);
        }
    }

    // =========================================================
    // BIOMETRIC AUTHENTICATION
    // =========================================================

    @PluginMethod
    public void checkBiometricSupport(PluginCall call) {
        Context context = getContext();
        BiometricManager bm = BiometricManager.from(context);
        int canAuth = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK);

        boolean supported = canAuth == BiometricManager.BIOMETRIC_SUCCESS;
        boolean enrolled = canAuth != BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED;

        JSObject res = new JSObject();
        res.put("supported", supported);
        res.put("enrolled", enrolled);
        res.put("enabled", getPrefs().getBoolean(KEY_BIOMETRIC_ENABLED, false));
        call.resolve(res);
    }

    @PluginMethod
    public void isBiometricEnabled(PluginCall call) {
        boolean enabled = getPrefs().getBoolean(KEY_BIOMETRIC_ENABLED, false);
        JSObject res = new JSObject();
        res.put("enabled", enabled);
        call.resolve(res);
    }

    @PluginMethod
    public void setBiometricEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        getPrefs().edit().putBoolean(KEY_BIOMETRIC_ENABLED, enabled).apply();
        JSObject res = new JSObject();
        res.put("success", true);
        res.put("enabled", enabled);
        call.resolve(res);
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        String title = call.getString("title", "Unlock Private Vault");
        String subtitle = call.getString("subtitle", "Use fingerprint or face unlock");

        getActivity().runOnUiThread(() -> {
            try {
                if (!(getActivity() instanceof AppCompatActivity)) {
                    JSObject res = new JSObject();
                    res.put("success", false);
                    res.put("usePinFallback", true);
                    res.put("error", "Activity does not support BiometricPrompt");
                    call.resolve(res);
                    return;
                }

                AppCompatActivity activity = (AppCompatActivity) getActivity();
                Executor executor = ContextCompat.getMainExecutor(getContext());

                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle)
                    .setNegativeButtonText("Use PIN")
                    .build();

                BiometricPrompt prompt = new BiometricPrompt(activity, executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            super.onAuthenticationError(errorCode, errString);
                            JSObject res = new JSObject();
                            res.put("success", false);
                            res.put("error", errString.toString());
                            res.put("usePinFallback", errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON || errorCode == BiometricPrompt.ERROR_USER_CANCELED);
                            call.resolve(res);
                        }

                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            super.onAuthenticationSucceeded(result);
                            JSObject res = new JSObject();
                            res.put("success", true);
                            call.resolve(res);
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            super.onAuthenticationFailed();
                        }
                    });

                prompt.authenticate(promptInfo);
            } catch (Exception e) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", e.getMessage());
                res.put("usePinFallback", true);
                call.resolve(res);
            }
        });
    }

    // =========================================================
    // PHYSICAL SOURCE FILE RESOLUTION
    // =========================================================

    private File resolvePhysicalSourceFile(Context context, String pathStr, String uriStr, String idStr) {
        // 1. Direct path check
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            String p = pathStr.trim();
            if (p.startsWith("file://")) {
                try {
                    p = Uri.parse(p).getPath();
                } catch (Exception ignored) {}
            }
            if (p != null) {
                File f = new File(p);
                if (f.exists() && f.isFile()) {
                    return f;
                }
                // Check relative to external storage directory
                String norm = p.startsWith("/") ? p.substring(1) : p;
                File relF = new File("/storage/emulated/0", norm);
                if (relF.exists() && relF.isFile()) {
                    return relF;
                }
            }
        }

        // 2. Check uri if it is a file URI
        if (uriStr != null && uriStr.trim().startsWith("file://")) {
            try {
                String p = Uri.parse(uriStr.trim()).getPath();
                if (p != null) {
                    File f = new File(p);
                    if (f.exists() && f.isFile()) {
                        return f;
                    }
                }
            } catch (Exception ignored) {}
        }

        // 3. Query ContentResolver for content:// URI or idStr
        ContentResolver resolver = context.getContentResolver();
        Uri queryUri = null;
        if (uriStr != null && uriStr.trim().startsWith("content://")) {
            queryUri = Uri.parse(uriStr.trim());
        } else if (idStr != null && !idStr.trim().isEmpty()) {
            String cleanId = idStr.replace("device-", "").trim();
            try {
                long id = Long.parseLong(cleanId);
                Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                queryUri = ContentUris.withAppendedId(baseUri, id);
            } catch (Exception ignored) {}
        }

        if (queryUri != null) {
            String[] projection = AndroidCompatibility.isAtLeastAndroid10()
                ? new String[]{ MediaStore.Video.Media.DATA, MediaStore.Video.Media.RELATIVE_PATH, MediaStore.Video.Media.DISPLAY_NAME }
                : new String[]{ MediaStore.Video.Media.DATA, MediaStore.Video.Media.DISPLAY_NAME };

            try (Cursor cursor = resolver.query(queryUri, projection, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int dataIdx = cursor.getColumnIndex(MediaStore.Video.Media.DATA);
                    if (dataIdx >= 0) {
                        String data = cursor.getString(dataIdx);
                        if (data != null && !data.trim().isEmpty()) {
                            File f = new File(data.trim());
                            if (f.exists() && f.isFile()) {
                                return f;
                            }
                        }
                    }

                    if (AndroidCompatibility.isAtLeastAndroid10()) {
                        int relIdx = cursor.getColumnIndex(MediaStore.Video.Media.RELATIVE_PATH);
                        int nameIdx = cursor.getColumnIndex(MediaStore.Video.Media.DISPLAY_NAME);
                        if (relIdx >= 0 && nameIdx >= 0) {
                            String rel = cursor.getString(relIdx);
                            String name = cursor.getString(nameIdx);
                            if (rel != null && name != null) {
                                String combined = rel.trim() + (rel.trim().endsWith("/") ? "" : "/") + name.trim();
                                String cleanCombined = combined.startsWith("/") ? combined.substring(1) : combined;
                                File f = new File("/storage/emulated/0", cleanCombined);
                                if (f.exists() && f.isFile()) {
                                    return f;
                                }
                            }
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed querying MediaStore for physical path: " + e.getMessage());
            }
        }

        return null;
    }

    // =========================================================
    // HIDE VIDEO (SAFE TRANSACTION WITH VERIFIED DELETION & ROLLBACK)
    // =========================================================

    @PluginMethod
    public void hideVideo(PluginCall call) {
        new Thread(() -> {
            File tmpFile = null;
            File destFile = null;
            String activeTransferKey = null;
            long hideStartTime = System.currentTimeMillis();
            try {
                String idStr = call.getString("id");
                String uriStr = call.getString("uri");
                String pathStr = call.getString("path");
                String title = call.getString("title", "Untitled video");
                Long expectedSizeLong = call.getLong("size", 0L);
                long expectedSize = expectedSizeLong != null ? expectedSizeLong : 0L;
                String mimeType = call.getString("mimeType", "video/mp4");
                String folderName = call.getString("folderName", "Other");
                String folderPath = call.getString("folderPath", "");

                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                // 2. Resolve real physical source file
                File srcFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                String resolvedSourcePath = (srcFile != null) ? srcFile.getAbsolutePath() : (pathStr != null ? pathStr : "");

                // Prevent duplicate operations globally (Guardrail 8)
                activeTransferKey = (resolvedSourcePath != null && !resolvedSourcePath.isEmpty())
                    ? resolvedSourcePath
                    : (idStr != null && !idStr.isEmpty() ? idStr : uriStr);
                if (activeTransferKey != null && !activeTransferKeys.add(activeTransferKey)) {
                    Log.w(TAG, "HIDE_REJECTED: Duplicate transfer operation already active for " + activeTransferKey);
                    call.reject("A transfer operation is already in progress for this video.");
                    return;
                }

                // Resolve MediaStore content URI & ID
                Uri contentUri = null;
                long mediaId = -1;
                if (uriStr != null && uriStr.trim().startsWith("content://")) {
                    contentUri = Uri.parse(uriStr.trim());
                    try {
                        mediaId = ContentUris.parseId(contentUri);
                    } catch (Exception ignored) {}
                }
                if (mediaId <= 0 && idStr != null && !idStr.trim().isEmpty()) {
                    try {
                        String cleanId = idStr.replace("device-", "").trim();
                        mediaId = Long.parseLong(cleanId);
                    } catch (Exception ignored) {}
                }
                if (contentUri == null && mediaId > 0) {
                    Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                        ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                        : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                    contentUri = ContentUris.withAppendedId(baseUri, mediaId);
                }
                if (contentUri == null && srcFile != null && srcFile.exists()) {
                    try {
                        Cursor c = resolver.query(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            new String[]{MediaStore.Video.Media._ID},
                            MediaStore.Video.Media.DATA + "=?",
                            new String[]{srcFile.getAbsolutePath()},
                            null
                        );
                        if (c != null) {
                            if (c.moveToFirst()) {
                                long id = c.getLong(c.getColumnIndexOrThrow(MediaStore.Video.Media._ID));
                                Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                                contentUri = ContentUris.withAppendedId(baseUri, id);
                                mediaId = id;
                            }
                            c.close();
                        }
                    } catch (Exception ignored) {}
                }

                long sourceLength = (srcFile != null && srcFile.exists()) ? srcFile.length() : 0;
                if (sourceLength <= 0 && contentUri != null) {
                    try (android.content.res.AssetFileDescriptor afd = resolver.openAssetFileDescriptor(contentUri, "r")) {
                        if (afd != null) {
                            sourceLength = afd.getLength();
                        }
                    } catch (Exception ignored) {}
                }
                if (sourceLength <= 0 && expectedSize > 0) {
                    sourceLength = expectedSize;
                }

                File vaultDir = getVaultDir();
                String vaultId = "vault_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
                destFile = new File(vaultDir, vaultId + ".vsafe");

                // PART A: DIAGNOSTIC TIMING LOGS — HIDE_START
                Log.i(TAG, "HIDE_START");
                Log.i(TAG, "SOURCE_PATH: " + resolvedSourcePath);
                Log.i(TAG, "SOURCE_SIZE: " + sourceLength);
                Log.i(TAG, "DESTINATION_PATH: " + destFile.getAbsolutePath());

                // 4. Verify sufficient destination storage
                long freeSpace = vaultDir.getUsableSpace();
                if (sourceLength > 0 && freeSpace < (sourceLength + 50L * 1024 * 1024)) {
                    Log.e(TAG, "HIDE_RESULT: FAILED_INSUFFICIENT_STORAGE");
                    call.reject("Insufficient storage space to hide video safely (" + (freeSpace / (1024 * 1024)) + "MB available)");
                    return;
                }

                // PART B: TRANSFER PHASE (DIRECT MOVE OR CHUNKED NIO FILE_CHANNEL)
                long transferStart = System.currentTimeMillis();
                Log.i(TAG, "TRANSFER_START: " + transferStart);
                String transferMethod = "FILE_CHANNEL";
                boolean movedViaRename = false;

                // Notify UI of transfer start (UNKNOWN method initially, no misleading percentage)
                JSObject startData = new JSObject();
                startData.put("bytesTransferred", 0);
                startData.put("totalBytes", sourceLength);
                startData.put("percentage", 0);
                startData.put("isFinalizing", false);
                startData.put("transferMethod", "UNKNOWN");
                startData.put("title", title);
                notifyListeners("vaultHideProgress", startData);

                // Guardrail 1: The actual renameTo() result is authoritative
                if (srcFile != null && srcFile.exists() && srcFile.canRead()) {
                    Log.i(TAG, "HIDE: Attempting direct atomic filesystem rename...");
                    try {
                        if (srcFile.renameTo(destFile)) {
                            if (destFile.exists() && (sourceLength <= 0 || destFile.length() == sourceLength)) {
                                movedViaRename = true;
                                transferMethod = "RENAME";
                                Log.i(TAG, "HIDE: Direct atomic rename/move SUCCEEDED!");
                                JSObject renameData = new JSObject();
                                renameData.put("bytesTransferred", sourceLength);
                                renameData.put("totalBytes", sourceLength);
                                renameData.put("percentage", 100);
                                renameData.put("isFinalizing", false);
                                renameData.put("transferMethod", "RENAME");
                                renameData.put("title", title);
                                notifyListeners("vaultHideProgress", renameData);
                            } else {
                                Log.w(TAG, "HIDE: Direct rename returned true but destination verification failed, rolling back");
                                if (destFile.exists()) destFile.renameTo(srcFile);
                            }
                        } else {
                            Log.i(TAG, "HIDE: Direct rename returned false (cross-mount or restricted); safely falling back to FILE_CHANNEL");
                        }
                    } catch (Exception moveErr) {
                        Log.w(TAG, "HIDE: Direct rename attempt threw: " + moveErr.getMessage() + "; falling back to FILE_CHANNEL");
                    }
                }

                // Fallback to NIO FileChannel / stream copying with real progress updates
                if (!movedViaRename) {
                    transferMethod = "FILE_CHANNEL";
                    tmpFile = new File(vaultDir, vaultId + ".tmp");
                    if (tmpFile.exists()) tmpFile.delete();

                    if (srcFile != null && srcFile.exists() && srcFile.canRead()) {
                        try (FileInputStream fis = new FileInputStream(srcFile);
                             FileOutputStream fos = new FileOutputStream(tmpFile);
                             java.nio.channels.FileChannel inChannel = fis.getChannel();
                             java.nio.channels.FileChannel outChannel = fos.getChannel()) {

                            long totalBytes = inChannel.size();
                            long transferred = 0;
                            long chunkSize = 8 * 1024 * 1024; // 8 MB chunks
                            long lastNotifiedTime = 0;

                            while (transferred < totalBytes) {
                                long count = inChannel.transferTo(transferred, chunkSize, outChannel);
                                if (count <= 0) break;
                                transferred += count;

                                long now = System.currentTimeMillis();
                                if (now - lastNotifiedTime >= 250 || transferred >= totalBytes) {
                                    lastNotifiedTime = now;
                                    int percent = totalBytes > 0 ? (int) Math.max(0, Math.min(100, (transferred * 100) / totalBytes)) : 0;
                                    JSObject progressData = new JSObject();
                                    progressData.put("bytesTransferred", transferred);
                                    progressData.put("totalBytes", totalBytes);
                                    progressData.put("percentage", percent);
                                    progressData.put("isFinalizing", false);
                                    progressData.put("transferMethod", "FILE_CHANNEL");
                                    progressData.put("title", title);
                                    notifyListeners("vaultHideProgress", progressData);
                                }
                            }
                            outChannel.force(true);
                        }
                    } else if (contentUri != null) {
                        try (InputStream inStream = resolver.openInputStream(contentUri);
                             OutputStream outStream = new FileOutputStream(tmpFile)) {
                            if (inStream == null) {
                                call.reject("Source stream inaccessible: " + resolvedSourcePath);
                                return;
                            }
                            byte[] buf = new byte[1048576]; // 1MB buffer
                            int r;
                            long transferred = 0;
                            long lastNotifiedTime = 0;
                            while ((r = inStream.read(buf)) != -1) {
                                outStream.write(buf, 0, r);
                                transferred += r;

                                long now = System.currentTimeMillis();
                                if (now - lastNotifiedTime >= 250 || (sourceLength > 0 && transferred >= sourceLength)) {
                                    lastNotifiedTime = now;
                                    int percent = sourceLength > 0 ? (int) Math.max(0, Math.min(100, (transferred * 100) / sourceLength)) : 0;
                                    JSObject progressData = new JSObject();
                                    progressData.put("bytesTransferred", transferred);
                                    progressData.put("totalBytes", sourceLength);
                                    progressData.put("percentage", percent);
                                    progressData.put("isFinalizing", false);
                                    progressData.put("transferMethod", "FILE_CHANNEL");
                                    progressData.put("title", title);
                                    notifyListeners("vaultHideProgress", progressData);
                                }
                            }
                            outStream.flush();
                        }
                    } else {
                        call.reject("Source video file not found or inaccessible: " + resolvedSourcePath);
                        return;
                    }

                    long copySize = tmpFile.exists() ? tmpFile.length() : 0;
                    if (!tmpFile.exists() || copySize == 0 || (sourceLength > 0 && copySize != sourceLength)) {
                        if (tmpFile.exists()) tmpFile.delete();
                        Log.e(TAG, "HIDE_RESULT: FAILED_COPY_VERIFICATION");
                        call.reject("File copy verification failed (copied: " + copySize + ", expected: " + sourceLength + ")");
                        return;
                    }

                    if (!tmpFile.renameTo(destFile)) {
                        tmpFile.delete();
                        Log.e(TAG, "HIDE_RESULT: FAILED_FINALIZE_VAULT_FILE");
                        call.reject("Failed to finalize private vault file");
                        return;
                    }
                }

                long transferEnd = System.currentTimeMillis();
                long transferDurationMs = transferEnd - transferStart;
                Log.i(TAG, "TRANSFER_METHOD: " + transferMethod);
                Log.i(TAG, "TRANSFER_END: " + transferEnd);
                Log.i(TAG, "TRANSFER_TIME_MS: " + transferDurationMs);

                // Notify finalizing state to UI before MediaStore/cleanup
                JSObject finalizeObj = new JSObject();
                finalizeObj.put("bytesTransferred", sourceLength);
                finalizeObj.put("totalBytes", sourceLength);
                finalizeObj.put("percentage", 100);
                finalizeObj.put("isFinalizing", true);
                finalizeObj.put("transferMethod", transferMethod);
                finalizeObj.put("title", title);
                notifyListeners("vaultHideProgress", finalizeObj);

                if (!destFile.exists() || !destFile.canRead() || (sourceLength > 0 && destFile.length() != sourceLength)) {
                    if (destFile.exists()) destFile.delete();
                    Log.e(TAG, "HIDE_RESULT: FAILED_VAULT_VALIDATION");
                    call.reject("Final vault file validation failed");
                    return;
                }

                // 9. DELETION OF ORIGINAL PUBLIC MEDIA AND MEDIASTORE ENTRY
                long mediaStoreStart = System.currentTimeMillis();
                Log.i(TAG, "MEDIASTORE_START: " + mediaStoreStart);

                boolean physicalDeleteResult = false;
                int mediaStoreDeleteRows = 0;

                if (!movedViaRename && srcFile != null && srcFile.exists()) {
                    try {
                        physicalDeleteResult = srcFile.delete();
                    } catch (Exception e) {
                        Log.w(TAG, "Direct physical file delete threw: " + e.getMessage());
                    }
                } else if (movedViaRename) {
                    physicalDeleteResult = true;
                }

                if (contentUri != null) {
                    try {
                        mediaStoreDeleteRows += resolver.delete(contentUri, null, null);
                    } catch (Exception e) {
                        Log.w(TAG, "resolver.delete by URI threw: " + e.getMessage());
                    }
                }

                if (mediaStoreDeleteRows == 0 && mediaId > 0) {
                    try {
                        Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                            : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                        mediaStoreDeleteRows += resolver.delete(baseUri, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(mediaId)});
                    } catch (Exception e) {
                        Log.w(TAG, "resolver.delete by ID threw: " + e.getMessage());
                    }
                }

                if (srcFile != null && srcFile.exists() && !physicalDeleteResult) {
                    try {
                        physicalDeleteResult = srcFile.delete();
                    } catch (Exception ignored) {}
                }

                boolean sourceExistsAfterDelete = (srcFile != null && srcFile.exists());
                Log.i(TAG, "MEDIASTORE_DELETE_RESULT: rows=" + mediaStoreDeleteRows);
                Log.i(TAG, "PHYSICAL_DELETE_RESULT: " + physicalDeleteResult);
                Log.i(TAG, "SOURCE_EXISTS_AFTER_DELETE: " + sourceExistsAfterDelete);

                final File finalDestFile = destFile;
                final String finalVaultId = vaultId;
                final String finalResolvedSourcePath = resolvedSourcePath;
                final Uri finalContentUri = contentUri;
                final long finalMediaId = mediaId;
                final String finalActiveTransferKey = activeTransferKey;
                final File finalSrcFile = srcFile;
                final String finalUriStr = uriStr;

                Runnable onHideSuccess = () -> {
                    try {
                        if (finalSrcFile != null && !finalSrcFile.exists()) {
                            try {
                                MediaScannerConnection.scanFile(context, new String[]{finalSrcFile.getAbsolutePath()}, null, null);
                            } catch (Exception ignored) {}
                        }
                        if (finalMediaId > 0) {
                            try {
                                File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + finalMediaId + ".jpg");
                                if (cachedThumb.exists()) cachedThumb.delete();
                            } catch (Exception ignored) {}
                        }
                        String privateThumbPath = extractPrivateThumbnail(finalDestFile, finalVaultId);
                        JSObject res = new JSObject();
                        res.put("success", true);
                        res.put("vaultId", finalVaultId);
                        res.put("vaultPath", finalDestFile.getAbsolutePath());
                        res.put("vaultUri", Uri.fromFile(finalDestFile).toString());
                        res.put("size", finalDestFile.length());
                        res.put("title", title);
                        res.put("originalPath", finalResolvedSourcePath);
                        res.put("originalUri", finalContentUri != null ? finalContentUri.toString() : (finalUriStr != null ? finalUriStr : ""));
                        res.put("originalFolderName", folderName);
                        res.put("originalFolderPath", folderPath);
                        res.put("mimeType", mimeType);
                        res.put("hiddenAt", System.currentTimeMillis());
                        if (privateThumbPath != null) {
                            res.put("thumbnail", privateThumbPath);
                        }
                        call.resolve(res);
                    } finally {
                        if (finalActiveTransferKey != null) {
                            activeTransferKeys.remove(finalActiveTransferKey);
                        }
                    }
                };

                Runnable onHideFailure = () -> {
                    try {
                        if (finalDestFile != null && finalDestFile.exists()) {
                            finalDestFile.delete();
                        }
                    } finally {
                        if (finalActiveTransferKey != null) {
                            activeTransferKeys.remove(finalActiveTransferKey);
                        }
                    }
                    call.reject("Failed to remove video from public storage. Vault operation rolled back.");
                };

                if (!sourceExistsAfterDelete) {
                    onHideSuccess.run();
                } else if (contentUri != null && AndroidCompatibility.isAtLeastAndroid11()) {
                    try {
                        PendingIntent pi = MediaStore.createDeleteRequest(resolver, Collections.singletonList(contentUri));
                        requestUserPermissionForIntent(pi, call, onHideSuccess, onHideFailure);
                    } catch (Exception e) {
                        onHideFailure.run();
                    }
                } else {
                    onHideFailure.run();
                }

            } catch (Exception error) {
                if (tmpFile != null && tmpFile.exists()) {
                    try { tmpFile.delete(); } catch (Exception ignored) {}
                }
                if (destFile != null && destFile.exists()) {
                    try { destFile.delete(); } catch (Exception ignored) {}
                }
                Log.e(TAG, "HIDE_RESULT: FAILED_EXCEPTION - " + error.getMessage(), error);
                call.reject("Failed to hide video safely: " + error.getMessage(), error);
            } finally {
                if (activeTransferKey != null) {
                    activeTransferKeys.remove(activeTransferKey);
                }
            }
        }).start();
    }

    // =========================================================
    // UNHIDE VIDEO (RESTORE TO PUBLIC STORAGE)
    // =========================================================

    @PluginMethod
    public void unhideVideo(PluginCall call) {
        new Thread(() -> {
            File tmpPublicFile = null;
            String activeTransferKey = null;
            long unhideStartTime = System.currentTimeMillis();
            try {
                String vaultPath = call.getString("vaultPath");
                String originalPath = call.getString("originalPath");
                String originalFolderName = call.getString("originalFolderName", "Movies");
                String title = call.getString("title", "restored_video");
                String mimeType = call.getString("mimeType", "video/mp4");

                if (vaultPath == null || vaultPath.trim().isEmpty()) {
                    call.reject("Vault path is required");
                    return;
                }

                File vaultFile = new File(vaultPath.trim());
                if (!vaultFile.exists() || !vaultFile.canRead()) {
                    call.reject("Vault video file not found on disk");
                    return;
                }

                // Prevent duplicate operations globally (Guardrail 8)
                activeTransferKey = vaultFile.getAbsolutePath();
                if (!activeTransferKeys.add(activeTransferKey)) {
                    Log.w(TAG, "UNHIDE_REJECTED: Duplicate restoration operation already active for " + activeTransferKey);
                    call.reject("A restoration operation is already in progress for this video.");
                    return;
                }

                long vaultLength = vaultFile.length();

                // 1. Determine safe destination folder
                File targetFolder = null;
                if (originalPath != null && !originalPath.trim().isEmpty()) {
                    File origFile = new File(originalPath.trim());
                    File parent = origFile.getParentFile();
                    if (parent != null) {
                        if (!parent.exists()) {
                            parent.mkdirs();
                        }
                        if (parent.exists() && parent.canWrite()) {
                            targetFolder = parent;
                        }
                    }
                }

                // Fallback to public Movies directory
                if (targetFolder == null || !targetFolder.exists() || !targetFolder.canWrite()) {
                    File moviesDir = new File("/storage/emulated/0/Movies");
                    if (!moviesDir.exists()) moviesDir.mkdirs();
                    if (originalFolderName != null && !originalFolderName.trim().isEmpty() && !"Movies".equalsIgnoreCase(originalFolderName)) {
                        File sub = new File(moviesDir, originalFolderName.trim());
                        if (!sub.exists()) sub.mkdirs();
                        if (sub.exists() && sub.canWrite()) {
                            targetFolder = sub;
                        } else {
                            targetFolder = moviesDir;
                        }
                    } else {
                        targetFolder = moviesDir;
                    }
                }

                if (targetFolder == null || !targetFolder.exists()) {
                    targetFolder = new File("/storage/emulated/0/Movies");
                    targetFolder.mkdirs();
                }

                // Extension resolution
                String extension = ".mp4";
                if (mimeType != null && mimeType.contains("mkv")) extension = ".mkv";
                else if (mimeType != null && mimeType.contains("webm")) extension = ".webm";
                else if (mimeType != null && mimeType.contains("avi")) extension = ".avi";
                else if (mimeType != null && mimeType.contains("mov")) extension = ".mov";
                if (originalPath != null && originalPath.contains(".")) {
                    int lastDot = originalPath.lastIndexOf('.');
                    if (lastDot > 0) {
                        extension = originalPath.substring(lastDot);
                    }
                }

                String baseName = title != null && !title.trim().isEmpty() ? title.trim() : "video";
                if (baseName.endsWith(extension)) {
                    baseName = baseName.substring(0, baseName.length() - extension.length());
                }

                // Filename conflict resolution: baseName, baseName (1), baseName (2)
                File targetFile = new File(targetFolder, baseName + extension);
                int counter = 1;
                while (targetFile.exists()) {
                    targetFile = new File(targetFolder, baseName + " (" + counter + ")" + extension);
                    counter++;
                }

                // PART A: DIAGNOSTIC TIMING LOGS — UNHIDE_START
                Log.i(TAG, "UNHIDE_START");
                Log.i(TAG, "VAULT_PATH: " + vaultFile.getAbsolutePath());
                Log.i(TAG, "VAULT_SIZE: " + vaultLength);
                Log.i(TAG, "DESTINATION_PATH: " + targetFile.getAbsolutePath());

                long transferStart = System.currentTimeMillis();
                Log.i(TAG, "TRANSFER_START: " + transferStart);
                String transferMethod = "FILE_CHANNEL";
                boolean restoredViaMove = false;

                // Notify UI of start (UNKNOWN method initially, no misleading percentage)
                JSObject startData = new JSObject();
                startData.put("bytesTransferred", 0);
                startData.put("totalBytes", vaultLength);
                startData.put("percentage", 0);
                startData.put("isFinalizing", false);
                startData.put("transferMethod", "UNKNOWN");
                startData.put("title", title);
                notifyListeners("vaultUnhideProgress", startData);

                // Guardrail 1: The actual renameTo() result is authoritative
                Log.i(TAG, "UNHIDE: Attempting direct atomic filesystem rename/move...");
                try {
                    if (vaultFile.renameTo(targetFile)) {
                        if (targetFile.exists() && (vaultLength <= 0 || targetFile.length() == vaultLength)) {
                            restoredViaMove = true;
                            transferMethod = "RENAME";
                            Log.i(TAG, "UNHIDE: Direct atomic rename/move SUCCEEDED!");
                            JSObject renameData = new JSObject();
                            renameData.put("bytesTransferred", vaultLength);
                            renameData.put("totalBytes", vaultLength);
                            renameData.put("percentage", 100);
                            renameData.put("isFinalizing", false);
                            renameData.put("transferMethod", "RENAME");
                            renameData.put("title", title);
                            notifyListeners("vaultUnhideProgress", renameData);
                        } else {
                            Log.w(TAG, "UNHIDE: Direct rename returned true but target verification failed, rolling back");
                            targetFile.renameTo(vaultFile);
                        }
                    } else {
                        Log.i(TAG, "UNHIDE: Direct rename returned false (cross-mount or restricted); safely falling back to FILE_CHANNEL");
                    }
                } catch (Exception moveErr) {
                    Log.w(TAG, "UNHIDE: Direct rename attempt threw: " + moveErr.getMessage() + "; falling back to FILE_CHANNEL");
                }

                boolean restoredViaMediaStore = false;
                Uri mediaStoreRestoredUri = null;

                // Fallback: If not moved via atomic rename, use efficient FileChannel NIO transfer with real progress
                if (!restoredViaMove) {
                    transferMethod = "FILE_CHANNEL";
                    boolean fileChannelSucceeded = false;
                    try {
                        tmpPublicFile = new File(targetFolder, targetFile.getName() + ".tmp");
                        if (tmpPublicFile.exists()) tmpPublicFile.delete();

                        try (FileInputStream fis = new FileInputStream(vaultFile);
                             FileOutputStream fos = new FileOutputStream(tmpPublicFile);
                             java.nio.channels.FileChannel inChannel = fis.getChannel();
                             java.nio.channels.FileChannel outChannel = fos.getChannel()) {

                            long totalBytes = inChannel.size();
                            long transferred = 0;
                            long chunkSize = 8 * 1024 * 1024; // 8 MB chunks
                            long lastNotifiedTime = 0;

                            while (transferred < totalBytes) {
                                long count = inChannel.transferTo(transferred, chunkSize, outChannel);
                                if (count <= 0) break;
                                transferred += count;

                                long now = System.currentTimeMillis();
                                if (now - lastNotifiedTime >= 250 || transferred >= totalBytes) {
                                    lastNotifiedTime = now;
                                    int percent = totalBytes > 0 ? (int) Math.max(0, Math.min(100, (transferred * 100) / totalBytes)) : 0;
                                    JSObject progressData = new JSObject();
                                    progressData.put("bytesTransferred", transferred);
                                    progressData.put("totalBytes", totalBytes);
                                    progressData.put("percentage", percent);
                                    progressData.put("isFinalizing", false);
                                    progressData.put("transferMethod", "FILE_CHANNEL");
                                    progressData.put("title", title);
                                    notifyListeners("vaultUnhideProgress", progressData);
                                }
                            }
                            outChannel.force(true);
                        }

                        // Verify transferred file
                        if (tmpPublicFile.exists() && (vaultLength <= 0 || tmpPublicFile.length() == vaultLength)) {
                            if (tmpPublicFile.renameTo(targetFile)) {
                                fileChannelSucceeded = true;
                            } else {
                                tmpPublicFile.delete();
                            }
                        } else {
                            if (tmpPublicFile.exists()) tmpPublicFile.delete();
                        }
                    } catch (Exception copyErr) {
                        Log.w(TAG, "UNHIDE: Direct FileChannel copy failed: " + copyErr.getMessage() + "; falling back to MediaStore insert");
                        if (tmpPublicFile != null && tmpPublicFile.exists()) {
                            try { tmpPublicFile.delete(); } catch (Exception ignored) {}
                        }
                    }

                    if (!fileChannelSucceeded) {
                        if (AndroidCompatibility.isAtLeastAndroid10()) {
                            // Scoped Storage fallback: Write directly into MediaStore Movies
                            try {
                                ContentResolver resolver = getContext().getContentResolver();
                                ContentValues values = new ContentValues();
                                values.put(MediaStore.Video.Media.DISPLAY_NAME, targetFile.getName());
                                values.put(MediaStore.Video.Media.MIME_TYPE, mimeType);
                                String relPath = Environment.DIRECTORY_MOVIES;
                                if (originalFolderName != null && !originalFolderName.trim().isEmpty() && !originalFolderName.equalsIgnoreCase("Movies") && !originalFolderName.equalsIgnoreCase("Internal Storage")) {
                                    relPath = relPath + "/" + originalFolderName.trim();
                                }
                                values.put(MediaStore.Video.Media.RELATIVE_PATH, relPath);
                                values.put(MediaStore.Video.Media.IS_PENDING, 1);

                                Uri insertedUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
                                if (insertedUri == null) {
                                    if (activeTransferKey != null) activeTransferKeys.remove(activeTransferKey);
                                    call.reject("Failed to create MediaStore entry for restoration");
                                    return;
                                }

                                try (InputStream in = new FileInputStream(vaultFile);
                                     OutputStream out = resolver.openOutputStream(insertedUri)) {
                                    if (out == null) {
                                        if (activeTransferKey != null) activeTransferKeys.remove(activeTransferKey);
                                        call.reject("Failed to open MediaStore output stream");
                                        return;
                                    }
                                    byte[] buf = new byte[65536];
                                    int len;
                                    long transferred = 0;
                                    long lastNotifiedTime = 0;
                                    while ((len = in.read(buf)) > 0) {
                                        out.write(buf, 0, len);
                                        transferred += len;
                                        long now = System.currentTimeMillis();
                                        if (now - lastNotifiedTime >= 250 || transferred >= vaultLength) {
                                            lastNotifiedTime = now;
                                            int percent = vaultLength > 0 ? (int) Math.max(0, Math.min(100, (transferred * 100) / vaultLength)) : 0;
                                            JSObject progressData = new JSObject();
                                            progressData.put("bytesTransferred", transferred);
                                            progressData.put("totalBytes", vaultLength);
                                            progressData.put("percentage", percent);
                                            progressData.put("isFinalizing", false);
                                            progressData.put("transferMethod", "MEDIASTORE_STREAM");
                                            progressData.put("title", title);
                                            notifyListeners("vaultUnhideProgress", progressData);
                                        }
                                    }
                                    out.flush();
                                }
                                ContentValues pendingVal = new ContentValues();
                                pendingVal.put(MediaStore.Video.Media.IS_PENDING, 0);
                                resolver.update(insertedUri, pendingVal, null, null);
                                restoredViaMediaStore = true;
                                mediaStoreRestoredUri = insertedUri;
                                targetFile = new File("/storage/emulated/0/" + relPath + "/" + targetFile.getName());
                                transferMethod = "MEDIASTORE_STREAM";
                            } catch (Exception msErr) {
                                Log.e(TAG, "UNHIDE: MediaStore insert streaming failed: " + msErr.getMessage(), msErr);
                                if (activeTransferKey != null) activeTransferKeys.remove(activeTransferKey);
                                call.reject("Failed to restore video via MediaStore: " + msErr.getMessage());
                                return;
                            }
                        } else {
                            if (activeTransferKey != null) activeTransferKeys.remove(activeTransferKey);
                            call.reject("Restoration verification failed: could not write to target destination");
                            return;
                        }
                    }
                }

                long transferEnd = System.currentTimeMillis();
                long transferDurationMs = transferEnd - transferStart;
                Log.i(TAG, "TRANSFER_METHOD: " + transferMethod);
                Log.i(TAG, "TRANSFER_END: " + transferEnd);
                Log.i(TAG, "TRANSFER_TIME_MS: " + transferDurationMs);

                // Notify finalizing state to UI before MediaStore/indexing
                JSObject finalizeObj = new JSObject();
                finalizeObj.put("bytesTransferred", vaultLength);
                finalizeObj.put("totalBytes", vaultLength);
                finalizeObj.put("percentage", 100);
                finalizeObj.put("isFinalizing", true);
                finalizeObj.put("transferMethod", transferMethod);
                finalizeObj.put("title", title);
                notifyListeners("vaultUnhideProgress", finalizeObj);

                if (restoredViaMediaStore) {
                    try {
                        vaultFile.delete();
                    } catch (Exception ignored) {}
                    try {
                        String name = vaultFile.getName();
                        int dot = name.lastIndexOf('.');
                        String id = dot > 0 ? name.substring(0, dot) : name;
                        File thumb = new File(getVaultThumbsDir(), id + ".jpg");
                        if (thumb.exists()) thumb.delete();
                    } catch (Exception ignored) {}

                    long unhideComplete = System.currentTimeMillis();
                    long totalTimeMs = unhideComplete - unhideStartTime;
                    Log.i(TAG, "UNHIDE_COMPLETE: " + unhideComplete);
                    Log.i(TAG, "TOTAL_TIME_MS: " + totalTimeMs);
                    Log.i(TAG, "TIMING_BREAKDOWN (UNHIDE): TRANSFER=" + transferDurationMs + "ms (" + transferMethod + "), TOTAL=" + totalTimeMs + "ms");

                    if (activeTransferKey != null) {
                        activeTransferKeys.remove(activeTransferKey);
                    }

                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("restoredPath", targetFile.getAbsolutePath());
                    res.put("restoredUri", mediaStoreRestoredUri != null ? mediaStoreRestoredUri.toString() : Uri.fromFile(targetFile).toString());
                    call.resolve(res);
                    return;
                }

                long mediaStoreStart = System.currentTimeMillis();
                Log.i(TAG, "MEDIASTORE_START: " + mediaStoreStart);

                Long originalDateModifiedLong = call.getLong("originalDateModified", 0L);
                if (originalDateModifiedLong != null && originalDateModifiedLong > 0) {
                    try {
                        targetFile.setLastModified(originalDateModifiedLong);
                    } catch (Exception ignored) {}
                }

                long scanStart = System.currentTimeMillis();
                Log.i(TAG, "SCAN_START: " + scanStart);

                final File finalTargetFile = targetFile;
                final boolean wasRestoredViaMove = restoredViaMove;
                final String finalTransferMethod = transferMethod;
                final String cleanupKey = activeTransferKey;
                final Context context = getContext();

                // Index restored public file in Android MediaStore
                MediaScannerConnection.scanFile(
                    context,
                    new String[]{finalTargetFile.getAbsolutePath()},
                    new String[]{mimeType},
                    (scannedPath, scannedUri) -> {
                        try {
                            long scanEnd = System.currentTimeMillis();
                            long scanDurationMs = scanEnd - scanStart;
                            Log.i(TAG, "SCAN_END: " + scanEnd);
                            Log.i(TAG, "SCAN_TIME_MS: " + scanDurationMs);
                            Log.i(TAG, "MEDIASTORE_END: " + scanEnd);

                            // Only delete vault file if copy fallback was used; if moved, it is already relocated
                            if (!wasRestoredViaMove) {
                                try {
                                    vaultFile.delete();
                                } catch (Exception ignored) {}
                            }

                            // Also delete private thumbnail
                            try {
                                String name = vaultFile.getName();
                                int dot = name.lastIndexOf('.');
                                String id = dot > 0 ? name.substring(0, dot) : name;
                                File thumb = new File(getVaultThumbsDir(), id + ".jpg");
                                if (thumb.exists()) thumb.delete();
                            } catch (Exception ignored) {}

                            long unhideComplete = System.currentTimeMillis();
                            long totalTimeMs = unhideComplete - unhideStartTime;
                            Log.i(TAG, "UNHIDE_COMPLETE: " + unhideComplete);
                            Log.i(TAG, "TOTAL_TIME_MS: " + totalTimeMs);
                            Log.i(TAG, "TIMING_BREAKDOWN (UNHIDE): TRANSFER=" + transferDurationMs + "ms (" + finalTransferMethod + "), SCAN=" + scanDurationMs + "ms, TOTAL=" + totalTimeMs + "ms");

                            JSObject res = new JSObject();
                            res.put("success", true);
                            res.put("restoredPath", finalTargetFile.getAbsolutePath());
                            res.put("restoredUri", scannedUri != null ? scannedUri.toString() : Uri.fromFile(finalTargetFile).toString());
                            call.resolve(res);
                        } finally {
                            if (cleanupKey != null) {
                                activeTransferKeys.remove(cleanupKey);
                            }
                        }
                    }
                );

            } catch (Exception error) {
                if (activeTransferKey != null) {
                    activeTransferKeys.remove(activeTransferKey);
                }
                if (tmpPublicFile != null && tmpPublicFile.exists()) {
                    try { tmpPublicFile.delete(); } catch (Exception ignored) {}
                }
                Log.e(TAG, "UNHIDE_RESULT: FAILED - " + error.getMessage(), error);
                call.reject("Failed to unhide video: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // DELETE VAULT VIDEO PERMANENTLY
    // =========================================================

    @PluginMethod
    public void deleteVaultVideo(PluginCall call) {
        new Thread(() -> {
            try {
                String vaultPath = call.getString("vaultPath");
                if (vaultPath != null && !vaultPath.trim().isEmpty()) {
                    File f = new File(vaultPath.trim());
                    if (f.exists()) {
                        f.delete();
                    }
                    String name = f.getName();
                    int dot = name.lastIndexOf('.');
                    String id = dot > 0 ? name.substring(0, dot) : name;
                    File thumb = new File(getVaultThumbsDir(), id + ".jpg");
                    if (thumb.exists()) thumb.delete();
                }
                JSObject res = new JSObject();
                res.put("success", true);
                call.resolve(res);
            } catch (Exception error) {
                call.reject("Failed to delete private video: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // PRIVATE THUMBNAIL EXTRACTION
    // =========================================================

    private String extractPrivateThumbnail(File videoFile, String vaultId) {
        if (!videoFile.exists()) return null;
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(videoFile.getAbsolutePath());
            Bitmap frame = retriever.getFrameAtTime(1000000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (frame == null) {
                frame = retriever.getFrameAtTime();
            }
            if (frame != null) {
                Bitmap thumb = scaleVaultBitmap(frame, 480);
                File thumbFile = new File(getVaultThumbsDir(), vaultId + ".jpg");
                try (FileOutputStream fos = new FileOutputStream(thumbFile)) {
                    thumb.compress(Bitmap.CompressFormat.JPEG, 80, fos);
                    fos.flush();
                }
                if (thumb != frame) {
                    thumb.recycle();
                }
                frame.recycle();
                return thumbFile.getAbsolutePath();
            }
        } catch (Exception ignored) {
        } finally {
            try { retriever.release(); } catch (Exception ignored) {}
        }
        return null;
    }

    private Bitmap scaleVaultBitmap(Bitmap src, int maxDim) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= maxDim && h <= maxDim) return src;
        float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
        int nw = Math.max(1, Math.round(w * ratio));
        int nh = Math.max(1, Math.round(h * ratio));
        return Bitmap.createScaledBitmap(src, nw, nh, true);
    }
}
