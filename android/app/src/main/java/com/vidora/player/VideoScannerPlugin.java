package com.vidora.player;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.util.Size;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "VideoScanner",
    permissions = {
        @Permission(
            alias = "videos",
            strings = {
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            }
        ),
        @Permission(
            alias = "legacyVideos",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE
            }
        )
    }
)
public class VideoScannerPlugin extends Plugin {

    private ContentObserver mediaStoreObserver = null;
    private ActivityResultLauncher<IntentSenderRequest> intentSenderLauncher = null;
    private PluginCall pendingIntentCall = null;
    private Runnable pendingOnSuccess = null;
    private Runnable pendingOnFailure = null;
    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService thumbExecutor = Executors.newFixedThreadPool(3);
    private final ConcurrentHashMap<Long, Object> inFlightThumbLocks = new ConcurrentHashMap<>();

    @Override
    public void load() {
        super.load();
        registerMediaStoreObserver();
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
            Log.e("VideoScanner", "Failed to register intentSenderLauncher: " + e.getMessage());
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

    private void registerMediaStoreObserver() {
        if (mediaStoreObserver != null) {
            return;
        }

        try {
            mediaStoreObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
                @Override
                public void onChange(boolean selfChange, Uri uri) {
                    super.onChange(selfChange, uri);
                    JSObject data = new JSObject();
                    if (uri != null) {
                        data.put("uri", uri.toString());
                    }
                    notifyListeners("mediaStoreChanged", data);
                }
            };

            getContext().getContentResolver().registerContentObserver(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                true,
                mediaStoreObserver
            );
        } catch (Exception e) {
            // Observer will be registered once storage permissions are active
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (mediaStoreObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(mediaStoreObserver);
            } catch (Exception ignored) {}
            mediaStoreObserver = null;
        }
        scanExecutor.shutdownNow();
        thumbExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    private SharedPreferences getPermPrefs() {
        return getContext().getSharedPreferences("vidora_perm_prefs", Context.MODE_PRIVATE);
    }

    private JSObject buildVideoPermissionResult() {
        AndroidCompatibility.PermissionState state = AndroidCompatibility.getVideoPermissionState(getContext());
        boolean wasAsked = getPermPrefs().getBoolean("asked_video_perm", false);
        String primaryPerm = AndroidCompatibility.hasGranularMediaPermissions()
            ? Manifest.permission.READ_MEDIA_VIDEO
            : Manifest.permission.READ_EXTERNAL_STORAGE;
        boolean permanentlyDenied = state == AndroidCompatibility.PermissionState.DENIED
            && AndroidCompatibility.isPermissionPermanentlyDenied(getActivity(), primaryPerm, wasAsked);

        JSObject res = new JSObject();
        res.put("state", state.name());
        res.put("granted", state == AndroidCompatibility.PermissionState.GRANTED_FULL || state == AndroidCompatibility.PermissionState.GRANTED_PARTIAL);
        res.put("isPartial", state == AndroidCompatibility.PermissionState.GRANTED_PARTIAL);
        res.put("permanentlyDenied", permanentlyDenied);
        res.put("canSelectMore", AndroidCompatibility.supportsPartialMediaAccess() && state == AndroidCompatibility.PermissionState.GRANTED_PARTIAL);
        return res;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(buildVideoPermissionResult());
    }

    @PluginMethod
    public void requestVideoPermission(PluginCall call) {
        AndroidCompatibility.PermissionState state = AndroidCompatibility.getVideoPermissionState(getContext());
        if (state == AndroidCompatibility.PermissionState.GRANTED_FULL) {
            call.resolve(buildVideoPermissionResult());
            return;
        }

        boolean openSettingsIfBlocked = Boolean.TRUE.equals(call.getBoolean("openSettingsIfBlocked", false));
        JSObject current = buildVideoPermissionResult();
        if (openSettingsIfBlocked && current.optBoolean("permanentlyDenied", false)) {
            boolean opened = AndroidCompatibility.openAppSettings(getActivity());
            current.put("openedSettings", opened);
            call.resolve(current);
            return;
        }

        getPermPrefs().edit().putBoolean("asked_video_perm", true).apply();
        String alias = AndroidCompatibility.hasGranularMediaPermissions() ? "videos" : "legacyVideos";
        requestPermissionForAlias(alias, call, "videoPermRequestCallback");
    }

    @PermissionCallback
    private void videoPermRequestCallback(PluginCall call) {
        if (hasVideoPermission()) {
            registerMediaStoreObserver();
        }
        call.resolve(buildVideoPermissionResult());
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        boolean opened = AndroidCompatibility.openAppSettings(getActivity());
        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }

    @PluginMethod
    public void scanVideos(PluginCall call) {
        if (!hasVideoPermission()) {
            getPermPrefs().edit().putBoolean("asked_video_perm", true).apply();
            String alias = AndroidCompatibility.hasGranularMediaPermissions() ? "videos" : "legacyVideos";
            requestPermissionForAlias(alias, call, "videoPermissionCallback");
            return;
        }

        performVideoScan(call);
    }

    @PermissionCallback
    private void videoPermissionCallback(PluginCall call) {
        if (!hasVideoPermission()) {
            call.reject("Video storage permission was not granted.");
            return;
        }

        // Register observer now that permission has been granted
        registerMediaStoreObserver();
        performVideoScan(call);
    }

    private void performVideoScan(PluginCall call) {
        // Execute scanning on dedicated worker thread so the UI thread remains completely responsive
        scanExecutor.execute(() -> {
            Cursor cursor = null;
            try {
                ContentResolver resolver = getContext().getContentResolver();

                Uri collection;
                if (AndroidCompatibility.isAtLeastAndroid10()) {
                    collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL);
                } else {
                    collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                }

                List<String> projectionList = new ArrayList<>(Arrays.asList(
                    MediaStore.Video.Media._ID,
                    MediaStore.Video.Media.DISPLAY_NAME,
                    MediaStore.Video.Media.DURATION,
                    MediaStore.Video.Media.SIZE,
                    MediaStore.Video.Media.WIDTH,
                    MediaStore.Video.Media.HEIGHT,
                    MediaStore.Video.Media.MIME_TYPE,
                    MediaStore.Video.Media.DATE_MODIFIED,
                    MediaStore.Video.Media.DATE_ADDED,
                    MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
                    MediaStore.Video.Media.DATA
                ));

                if (AndroidCompatibility.isAtLeastAndroid10()) {
                    projectionList.add(MediaStore.Video.Media.RELATIVE_PATH);
                }

                String[] projection = projectionList.toArray(new String[0]);
                String sortOrder = MediaStore.Video.Media.DATE_ADDED + " DESC";

                cursor = resolver.query(
                    collection,
                    projection,
                    null,
                    null,
                    sortOrder
                );

                JSArray videos = new JSArray();

                if (cursor == null) {
                    JSObject result = new JSObject();
                    result.put("videos", videos);
                    result.put("count", 0);
                    call.resolve(result);
                    return;
                }

                int idColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
                int nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME);
                int durationColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION);
                int sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE);
                int widthColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.WIDTH);
                int heightColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.HEIGHT);
                int mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.MIME_TYPE);
                int dateModifiedColumn = cursor.getColumnIndex(MediaStore.Video.Media.DATE_MODIFIED);
                int dateAddedColumn = cursor.getColumnIndex(MediaStore.Video.Media.DATE_ADDED);
                int bucketColumn = cursor.getColumnIndex(MediaStore.Video.Media.BUCKET_DISPLAY_NAME);
                int dataColumn = cursor.getColumnIndex(MediaStore.Video.Media.DATA);
                int relPathColumn = AndroidCompatibility.isAtLeastAndroid10()
                    ? cursor.getColumnIndex(MediaStore.Video.Media.RELATIVE_PATH)
                    : -1;

                File cacheDir = new File(getContext().getCacheDir(), "video_thumbnails");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }

                while (cursor.moveToNext()) {
                    long id = cursor.getLong(idColumn);
                    String name = cursor.getString(nameColumn);
                    long duration = cursor.getLong(durationColumn);
                    long size = cursor.getLong(sizeColumn);
                    int width = cursor.getInt(widthColumn);
                    int height = cursor.getInt(heightColumn);
                    String mimeType = cursor.getString(mimeColumn);

                    long dateModified = dateModifiedColumn >= 0 ? cursor.getLong(dateModifiedColumn) : 0;
                    long dateAdded = dateAddedColumn >= 0 ? cursor.getLong(dateAddedColumn) : 0;

                    String bucketName = bucketColumn >= 0 ? cursor.getString(bucketColumn) : null;
                    String relPath = relPathColumn >= 0 ? cursor.getString(relPathColumn) : null;
                    String dataPath = dataColumn >= 0 ? cursor.getString(dataColumn) : null;

                    // Exclude private vault files and recycle bin files from scanner results
                    if ((dataPath != null && (dataPath.contains(".vidora_vault") || dataPath.contains(".vsafe") || dataPath.contains(".vidora_trash") || dataPath.contains(".chaupal_trash"))) ||
                        (relPath != null && (relPath.contains(".vidora_vault") || relPath.contains(".vsafe") || relPath.contains(".vidora_trash") || relPath.contains(".chaupal_trash"))) ||
                        (name != null && (name.endsWith(".vsafe") || name.startsWith("trash_")))) {
                        continue;
                    }

                    Uri videoUri = Uri.withAppendedPath(collection, String.valueOf(id));

                    // Segment-aware folder detection: WhatsApp Business first, then WhatsApp, then bucket
                    String folderName = determineFolderName(bucketName, relPath, dataPath, name);

                    // Prefer RELATIVE_PATH on Android 10+, fallback to parent of DATA when available
                    String folderPath = "";
                    if (relPath != null && !relPath.trim().isEmpty()) {
                        folderPath = relPath.trim();
                    } else if (dataPath != null && !dataPath.trim().isEmpty()) {
                        File f = new File(dataPath.trim());
                        File parent = f.getParentFile();
                        folderPath = parent != null ? parent.getAbsolutePath() : dataPath.trim();
                    }

                    // Full file path when available as a physical path (content URI remains primary for playback)
                    String filePath = "";
                    if (dataPath != null && !dataPath.trim().isEmpty() && new File(dataPath.trim()).isAbsolute()) {
                        filePath = dataPath.trim();
                    } else if (folderPath.startsWith("/") && name != null && !name.trim().isEmpty()) {
                        filePath = folderPath + (folderPath.endsWith("/") ? "" : "/") + name.trim();
                    } else if (relPath != null && !relPath.trim().isEmpty() && name != null && !name.trim().isEmpty()) {
                        String cleanRel = relPath.trim().startsWith("/") ? relPath.trim().substring(1) : relPath.trim();
                        filePath = "/storage/emulated/0/" + cleanRel + (cleanRel.endsWith("/") ? "" : "/") + name.trim();
                    } else if (dataPath != null && !dataPath.trim().isEmpty()) {
                        filePath = dataPath.trim();
                    }

                    JSObject video = new JSObject();
                    video.put("id", String.valueOf(id));
                    video.put("name", name != null ? name : "Untitled video");
                    video.put("uri", videoUri.toString());
                    video.put("duration", duration);
                    video.put("size", size);
                    video.put("width", width);
                    video.put("height", height);
                    video.put("mimeType", mimeType != null ? mimeType : "video/mp4");
                    video.put("path", filePath);
                    video.put("filePath", filePath);
                    video.put("category", folderName);
                    video.put("folderName", folderName);
                    video.put("folderPath", folderPath);
                    video.put("dateModified", dateModified);
                    video.put("dateAdded", dateAdded);

                    // Fast cache check: attach existing thumbnail if already generated on disk,
                    // without triggering synchronous frame decoding inside the scan loop.
                    File thumbFile = new File(cacheDir, "thumb_" + id + ".jpg");
                    if (thumbFile.exists() && thumbFile.length() > 500) {
                        video.put("thumbnail", thumbFile.getAbsolutePath());
                    }

                    videos.put(video);
                }

                JSObject result = new JSObject();
                result.put("videos", videos);
                result.put("count", videos.length());
                call.resolve(result);
                pruneThumbnailCache(cacheDir, 500);

            } catch (Exception error) {
                call.reject("Failed to scan device videos: " + error.getMessage(), error);
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Exception ignored) {}
                }
            }
        });
    }

    @PluginMethod
    public void getVideoThumbnail(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        Long duration = call.getLong("duration", 0L);
        if (idStr == null || uriStr == null) {
            call.reject("Must provide id and uri");
            return;
        }

        thumbExecutor.execute(() -> {
            try {
                long id = Long.parseLong(idStr);
                Uri videoUri = Uri.parse(uriStr);
                File cacheDir = new File(getContext().getCacheDir(), "video_thumbnails");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }
                Object lock = inFlightThumbLocks.computeIfAbsent(id, k -> new Object());
                String thumbPath;
                try {
                    synchronized (lock) {
                        thumbPath = getOrCreateThumbnail(getContext().getContentResolver(), videoUri, id, duration, cacheDir);
                    }
                } finally {
                    inFlightThumbLocks.remove(id, lock);
                }
                JSObject res = new JSObject();
                res.put("thumbnail", thumbPath != null ? thumbPath : "");
                call.resolve(res);
            } catch (Exception error) {
                call.reject("Failed to get thumbnail: " + error.getMessage(), error);
            }
        });
    }

    private void pruneThumbnailCache(File cacheDir, int maxFiles) {
        try {
            if (cacheDir == null || !cacheDir.isDirectory()) return;
            File[] files = cacheDir.listFiles();
            if (files == null || files.length <= maxFiles) return;
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            int toDelete = files.length - maxFiles;
            for (int i = 0; i < toDelete; i++) {
                try {
                    files[i].delete();
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
    }

    // =========================================================
    // STORAGE ACCESS PERMISSION (SAFE STUBS FOR SCOPED STORAGE)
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

    // =========================================================
    // PHYSICAL SOURCE FILE RESOLUTION & RECYCLE BIN DIRECTORY
    // =========================================================

    private File getTrashDir() {
        File trashDir = new File(getContext().getExternalFilesDir(null), ".vidora_trash");
        if (!trashDir.exists()) {
            trashDir.mkdirs();
        }
        ensureNoMedia(trashDir);
        return trashDir;
    }

    private Uri resolveContentUri(Context context, String uriStr, String pathStr, String idStr) {
        if (uriStr != null && uriStr.trim().startsWith("content://")) {
            return Uri.parse(uriStr.trim());
        }
        if (idStr != null && !idStr.trim().isEmpty()) {
            try {
                String cleanId = idStr.replace("device-", "").trim();
                long id = Long.parseLong(cleanId);
                Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                return ContentUris.withAppendedId(baseUri, id);
            } catch (Exception ignored) {}
        }
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            String p = pathStr.trim();
            if (p.startsWith("file://")) {
                try {
                    p = Uri.parse(p).getPath();
                } catch (Exception ignored) {}
            }
            if (p != null) {
                try (Cursor c = context.getContentResolver().query(
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.Video.Media._ID},
                    MediaStore.Video.Media.DATA + "=?",
                    new String[]{p},
                    null)) {
                    if (c != null && c.moveToFirst()) {
                        long id = c.getLong(c.getColumnIndexOrThrow(MediaStore.Video.Media._ID));
                        Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                            : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                        return ContentUris.withAppendedId(baseUri, id);
                    }
                } catch (Exception ignored) {}
            }
        }
        return null;
    }

    private void ensureNoMedia(File folder) {
        try {
            File nomedia = new File(folder, ".nomedia");
            if (!nomedia.exists()) {
                nomedia.createNewFile();
            }
        } catch (Exception ignored) {}
    }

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
            } catch (Exception ignored) {}
        }

        return null;
    }

    private boolean moveFilePhysically(File srcFile, File destFile) {
        if (srcFile == null || !srcFile.exists()) return false;

        // Try atomic filesystem rename first (instantaneous on same mount)
        try {
            if (srcFile.renameTo(destFile)) {
                if (destFile.exists() && (srcFile.length() <= 0 || destFile.length() == srcFile.length())) {
                    return true;
                }
            }
        } catch (Exception ignored) {}

        // Fallback: NIO FileChannel copy and delete
        try (FileInputStream fis = new FileInputStream(srcFile);
             FileOutputStream fos = new FileOutputStream(destFile);
             java.nio.channels.FileChannel inChannel = fis.getChannel();
             java.nio.channels.FileChannel outChannel = fos.getChannel()) {

            long size = inChannel.size();
            long transferred = 0;
            while (transferred < size) {
                long c = inChannel.transferTo(transferred, 8 * 1024 * 1024, outChannel);
                if (c <= 0) break;
                transferred += c;
            }
            outChannel.force(true);

            if (destFile.exists() && (size <= 0 || destFile.length() == size)) {
                srcFile.delete();
                return true;
            }
        } catch (Exception ignored) {}

        return false;
    }

    private void deleteDirectoryRecursive(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File child : children) {
                if (child.isDirectory()) {
                    deleteDirectoryRecursive(child);
                } else {
                    child.delete();
                }
            }
        }
        dir.delete();
    }

    // =========================================================
    // RECYCLE BIN: MOVE TO TRASH (.vidora_trash)
    // =========================================================

    @PluginMethod
    public void moveToTrash(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String title = call.getString("title", "Untitled video");
        String folderName = call.getString("folderName", "Other");
        String folderPath = call.getString("folderPath", "");

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                File srcFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                Uri contentUri = resolveContentUri(context, uriStr, pathStr, idStr);

                if ((srcFile == null || !srcFile.exists()) && contentUri == null) {
                    call.reject("Source video file could not be found on device storage.");
                    return;
                }

                File trashDir = getTrashDir();
                String srcName = (srcFile != null) ? srcFile.getName() : "video_" + System.currentTimeMillis() + ".mp4";
                String trashId = "trash_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                String safeTrashFileName = trashId + "_" + srcName;
                File destFile = new File(trashDir, safeTrashFileName);

                // Copy source to trash destination
                boolean copied = false;
                if (srcFile != null && srcFile.exists()) {
                    copied = copyPhysicalFile(srcFile, destFile);
                } else if (contentUri != null) {
                    try (InputStream in = resolver.openInputStream(contentUri);
                         OutputStream out = new FileOutputStream(destFile)) {
                        byte[] buf = new byte[65536];
                        int r;
                        while ((r = in.read(buf)) != -1) {
                            out.write(buf, 0, r);
                        }
                        out.flush();
                        copied = destFile.exists() && destFile.length() > 0;
                    } catch (Exception ignored) {}
                }

                if (!copied || !destFile.exists() || destFile.length() == 0) {
                    if (destFile.exists()) destFile.delete();
                    call.reject("Failed to copy video to Recycle Bin storage.");
                    return;
                }

                Runnable onSuccess = () -> {
                    // Purge dead path from MediaStore
                    if (srcFile != null) {
                        try {
                            MediaScannerConnection.scanFile(context, new String[]{srcFile.getAbsolutePath()}, null, null);
                        } catch (Exception ignored) {}
                    }
                    if (idStr != null) {
                        try {
                            String cleanId = idStr.replace("device-", "").trim();
                            File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + cleanId + ".jpg");
                            if (cachedThumb.exists()) cachedThumb.delete();
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("trashId", trashId);
                    res.put("trashPath", destFile.getAbsolutePath());
                    res.put("trashUri", Uri.fromFile(destFile).toString());
                    res.put("originalPath", srcFile != null ? srcFile.getAbsolutePath() : (pathStr != null ? pathStr : ""));
                    res.put("originalUri", uriStr != null ? uriStr : (contentUri != null ? contentUri.toString() : ""));
                    res.put("originalFolderName", folderName);
                    res.put("originalFolderPath", srcFile != null && srcFile.getParentFile() != null ? srcFile.getParentFile().getAbsolutePath() : folderPath);
                    res.put("size", destFile.length());
                    call.resolve(res);
                };

                Runnable onFailure = () -> {
                    // Roll back trash copy if user denied deletion of original
                    if (destFile.exists()) {
                        destFile.delete();
                    }
                    call.reject("Permission to delete original video was denied by user.");
                };

                // Try direct deletion first (if app has permission or created the file)
                boolean sourceDeleted = false;
                if (srcFile != null && srcFile.exists()) {
                    try {
                        sourceDeleted = srcFile.delete();
                    } catch (Exception ignored) {}
                }
                if (contentUri != null) {
                    try {
                        int rows = resolver.delete(contentUri, null, null);
                        if (rows > 0) sourceDeleted = true;
                    } catch (Exception ignored) {}
                }

                if (sourceDeleted || (srcFile != null && !srcFile.exists())) {
                    onSuccess.run();
                } else if (contentUri != null && AndroidCompatibility.isAtLeastAndroid11()) {
                    // Use MediaStore.createDeleteRequest for Scoped Storage deletion consent
                    try {
                        PendingIntent pi = MediaStore.createDeleteRequest(resolver, Collections.singletonList(contentUri));
                        requestUserPermissionForIntent(pi, call, onSuccess, onFailure);
                    } catch (Exception e) {
                        onFailure.run();
                    }
                } else {
                    onFailure.run();
                }
            } catch (Exception error) {
                call.reject("Move to Recycle Bin failed: " + error.getMessage(), error);
            }
        }).start();
    }

    @PluginMethod
    public void moveBatchToTrash(PluginCall call) {
        JSArray items = call.getArray("videos");
        if (items == null || items.length() == 0) {
            JSObject res = new JSObject();
            res.put("success", true);
            res.put("count", 0);
            res.put("trashedVideos", new JSArray());
            call.resolve(res);
            return;
        }

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                File trashDir = getTrashDir();

                class TrashedItemMeta {
                    String id;
                    String trashId;
                    File destFile;
                    File srcFile;
                    Uri contentUri;
                    String uriStr;
                    String folderName;
                    String folderPath;
                }

                ArrayList<TrashedItemMeta> copiedItems = new ArrayList<>();
                ArrayList<Uri> urisNeedingConsent = new ArrayList<>();
                ArrayList<String> purgedPaths = new ArrayList<>();

                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        String idStr = item.getString("id");
                        String uriStr = item.getString("uri");
                        String pathStr = item.getString("path");
                        String folderName = item.getString("folderName", "Other");
                        String folderPath = item.getString("folderPath", "");

                        File srcFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                        Uri contentUri = resolveContentUri(context, uriStr, pathStr, idStr);
                        if ((srcFile == null || !srcFile.exists()) && contentUri == null) continue;

                        String srcName = (srcFile != null) ? srcFile.getName() : "video_" + System.currentTimeMillis() + ".mp4";
                        String trashId = "trash_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                        File destFile = new File(trashDir, trashId + "_" + srcName);

                        boolean copied = false;
                        if (srcFile != null && srcFile.exists()) {
                            copied = copyPhysicalFile(srcFile, destFile);
                        } else if (contentUri != null) {
                            try (InputStream in = resolver.openInputStream(contentUri);
                                 OutputStream out = new FileOutputStream(destFile)) {
                                byte[] buf = new byte[65536];
                                int r;
                                while ((r = in.read(buf)) != -1) out.write(buf, 0, r);
                                out.flush();
                                copied = destFile.exists() && destFile.length() > 0;
                            } catch (Exception ignored) {}
                        }

                        if (!copied || !destFile.exists() || destFile.length() == 0) {
                            if (destFile.exists()) destFile.delete();
                            continue;
                        }

                        TrashedItemMeta meta = new TrashedItemMeta();
                        meta.id = idStr;
                        meta.trashId = trashId;
                        meta.destFile = destFile;
                        meta.srcFile = srcFile;
                        meta.contentUri = contentUri;
                        meta.uriStr = uriStr;
                        meta.folderName = folderName;
                        meta.folderPath = folderPath;
                        copiedItems.add(meta);

                        // Try direct delete
                        boolean deleted = false;
                        if (srcFile != null && srcFile.exists()) {
                            try { deleted = srcFile.delete(); } catch (Exception ignored) {}
                        }
                        if (contentUri != null) {
                            try { if (resolver.delete(contentUri, null, null) > 0) deleted = true; } catch (Exception ignored) {}
                        }

                        if (deleted || (srcFile != null && !srcFile.exists())) {
                            if (srcFile != null) purgedPaths.add(srcFile.getAbsolutePath());
                        } else if (contentUri != null) {
                            urisNeedingConsent.add(contentUri);
                        }
                    } catch (Exception ignored) {}
                }

                if (copiedItems.isEmpty()) {
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("count", 0);
                    res.put("trashedVideos", new JSArray());
                    call.resolve(res);
                    return;
                }

                Runnable onBatchSuccess = () -> {
                    if (!purgedPaths.isEmpty()) {
                        try {
                            MediaScannerConnection.scanFile(context, purgedPaths.toArray(new String[0]), null, null);
                        } catch (Exception ignored) {}
                    }
                    JSArray trashedVideos = new JSArray();
                    for (TrashedItemMeta meta : copiedItems) {
                        JSObject trashedItem = new JSObject();
                        trashedItem.put("id", meta.id != null ? meta.id : meta.trashId);
                        trashedItem.put("trashId", meta.trashId);
                        trashedItem.put("trashPath", meta.destFile.getAbsolutePath());
                        trashedItem.put("trashUri", Uri.fromFile(meta.destFile).toString());
                        trashedItem.put("originalPath", meta.srcFile != null ? meta.srcFile.getAbsolutePath() : "");
                        trashedItem.put("originalUri", meta.uriStr != null ? meta.uriStr : (meta.contentUri != null ? meta.contentUri.toString() : ""));
                        trashedItem.put("originalFolderName", meta.folderName);
                        trashedItem.put("originalFolderPath", meta.srcFile != null && meta.srcFile.getParentFile() != null ? meta.srcFile.getParentFile().getAbsolutePath() : meta.folderPath);
                        trashedItem.put("size", meta.destFile.length());
                        trashedVideos.put(trashedItem);
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("count", trashedVideos.length());
                    res.put("trashedVideos", trashedVideos);
                    call.resolve(res);
                };

                Runnable onBatchFailure = () -> {
                    // Rollback copied items
                    for (TrashedItemMeta meta : copiedItems) {
                        if (meta.destFile != null && meta.destFile.exists()) {
                            meta.destFile.delete();
                        }
                    }
                    call.reject("User cancelled batch delete permission");
                };

                if (urisNeedingConsent.isEmpty()) {
                    onBatchSuccess.run();
                } else if (AndroidCompatibility.isAtLeastAndroid11()) {
                    try {
                        PendingIntent pi = MediaStore.createDeleteRequest(resolver, urisNeedingConsent);
                        requestUserPermissionForIntent(pi, call, onBatchSuccess, onBatchFailure);
                    } catch (Exception e) {
                        onBatchFailure.run();
                    }
                } else {
                    onBatchSuccess.run();
                }
            } catch (Exception error) {
                call.reject("Batch move to Recycle Bin failed: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // RECYCLE BIN: RESTORE FROM TRASH BACK TO STORAGE
    // =========================================================

    @PluginMethod
    public void restoreFromTrash(PluginCall call) {
        String trashPath = call.getString("trashPath");
        String originalPath = call.getString("originalPath");
        String originalFolderName = call.getString("originalFolderName");
        String originalFolderPath = call.getString("originalFolderPath");
        String title = call.getString("title");

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                if (trashPath == null || trashPath.trim().isEmpty()) {
                    call.reject("Missing trashPath");
                    return;
                }

                File trashFile = new File(trashPath.trim());
                if (!trashFile.exists()) {
                    call.reject("Trashed file not found on device storage: " + trashPath);
                    return;
                }

                // Clean original filename (strip trash_<uuid>_ prefix if present)
                String originalName = trashFile.getName();
                if (originalName.startsWith("trash_") && originalName.length() > 19 && originalName.charAt(18) == '_') {
                    originalName = originalName.substring(19);
                }

                String mimeType = "video/mp4";
                String nameLower = originalName.toLowerCase();
                if (nameLower.endsWith(".mkv")) mimeType = "video/x-matroska";
                else if (nameLower.endsWith(".webm")) mimeType = "video/webm";
                else if (nameLower.endsWith(".3gp")) mimeType = "video/3gpp";
                else if (nameLower.endsWith(".mov")) mimeType = "video/quicktime";
                else if (nameLower.endsWith(".avi")) mimeType = "video/x-msvideo";

                String folderTarget = (originalFolderName != null && !originalFolderName.trim().isEmpty() && !originalFolderName.equalsIgnoreCase("Internal Storage"))
                    ? originalFolderName.trim()
                    : "Movies";

                Uri restoredUri = null;
                String restoredPath = null;

                if (AndroidCompatibility.isAtLeastAndroid10()) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Video.Media.DISPLAY_NAME, originalName);
                    values.put(MediaStore.Video.Media.MIME_TYPE, mimeType);
                    String relPath = Environment.DIRECTORY_MOVIES;
                    if (!folderTarget.equalsIgnoreCase("Movies")) {
                        relPath = relPath + "/" + folderTarget;
                    }
                    values.put(MediaStore.Video.Media.RELATIVE_PATH, relPath);
                    values.put(MediaStore.Video.Media.IS_PENDING, 1);

                    Uri insertedUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
                    if (insertedUri != null) {
                        try (InputStream in = new FileInputStream(trashFile);
                             OutputStream out = resolver.openOutputStream(insertedUri)) {
                            byte[] buf = new byte[65536];
                            int len;
                            while ((len = in.read(buf)) > 0) {
                                out.write(buf, 0, len);
                            }
                            out.flush();
                        }
                        ContentValues pendingVal = new ContentValues();
                        pendingVal.put(MediaStore.Video.Media.IS_PENDING, 0);
                        resolver.update(insertedUri, pendingVal, null, null);
                        restoredUri = insertedUri;
                        restoredPath = "/storage/emulated/0/" + relPath + "/" + originalName;
                    }
                } else {
                    File destDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), folderTarget);
                    if (!destDir.exists()) destDir.mkdirs();
                    File destFile = new File(destDir, originalName);
                    if (destFile.exists()) {
                        destFile = new File(destDir, System.currentTimeMillis() + "_" + originalName);
                    }
                    if (copyPhysicalFile(trashFile, destFile)) {
                        restoredPath = destFile.getAbsolutePath();
                        restoredUri = Uri.fromFile(destFile);
                        MediaScannerConnection.scanFile(context, new String[]{destFile.getAbsolutePath()}, null, null);
                    }
                }

                if (restoredUri == null) {
                    call.reject("Failed to restore video file to public storage.");
                    return;
                }

                // Safely delete file from .vidora_trash
                trashFile.delete();

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("restoredPath", restoredPath != null ? restoredPath : "");
                res.put("restoredUri", restoredUri.toString());
                call.resolve(res);
            } catch (Exception error) {
                call.reject("Restore from Recycle Bin failed: " + error.getMessage(), error);
            }
        }).start();
    }

    @PluginMethod
    public void restoreBatchFromTrash(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items == null || items.length() == 0) {
            JSObject res = new JSObject();
            res.put("success", true);
            res.put("count", 0);
            res.put("restoredVideos", new JSArray());
            call.resolve(res);
            return;
        }

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                int count = 0;
                JSArray restoredVideos = new JSArray();

                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        String trashPath = item.getString("trashPath");
                        String originalFolderName = item.getString("originalFolderName");

                        if (trashPath == null) continue;
                        File trashFile = new File(trashPath);
                        if (!trashFile.exists()) continue;

                        String originalName = trashFile.getName();
                        if (originalName.startsWith("trash_") && originalName.length() > 19 && originalName.charAt(18) == '_') {
                            originalName = originalName.substring(19);
                        }

                        String mimeType = "video/mp4";
                        String nameLower = originalName.toLowerCase();
                        if (nameLower.endsWith(".mkv")) mimeType = "video/x-matroska";
                        else if (nameLower.endsWith(".webm")) mimeType = "video/webm";
                        else if (nameLower.endsWith(".3gp")) mimeType = "video/3gpp";
                        else if (nameLower.endsWith(".mov")) mimeType = "video/quicktime";
                        else if (nameLower.endsWith(".avi")) mimeType = "video/x-msvideo";

                        String folderTarget = (originalFolderName != null && !originalFolderName.trim().isEmpty() && !originalFolderName.equalsIgnoreCase("Internal Storage"))
                            ? originalFolderName.trim()
                            : "Movies";

                        Uri restoredUri = null;
                        String restoredPath = null;

                        if (AndroidCompatibility.isAtLeastAndroid10()) {
                            ContentValues values = new ContentValues();
                            values.put(MediaStore.Video.Media.DISPLAY_NAME, originalName);
                            values.put(MediaStore.Video.Media.MIME_TYPE, mimeType);
                            String relPath = Environment.DIRECTORY_MOVIES;
                            if (!folderTarget.equalsIgnoreCase("Movies")) {
                                relPath = relPath + "/" + folderTarget;
                            }
                            values.put(MediaStore.Video.Media.RELATIVE_PATH, relPath);
                            values.put(MediaStore.Video.Media.IS_PENDING, 1);

                            Uri insertedUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
                            if (insertedUri != null) {
                                try (InputStream in = new FileInputStream(trashFile);
                                     OutputStream out = resolver.openOutputStream(insertedUri)) {
                                    byte[] buf = new byte[65536];
                                    int len;
                                    while ((len = in.read(buf)) > 0) {
                                        out.write(buf, 0, len);
                                    }
                                    out.flush();
                                }
                                ContentValues pendingVal = new ContentValues();
                                pendingVal.put(MediaStore.Video.Media.IS_PENDING, 0);
                                resolver.update(insertedUri, pendingVal, null, null);
                                restoredUri = insertedUri;
                                restoredPath = "/storage/emulated/0/" + relPath + "/" + originalName;
                            }
                        } else {
                            File destDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), folderTarget);
                            if (!destDir.exists()) destDir.mkdirs();
                            File destFile = new File(destDir, originalName);
                            if (destFile.exists()) {
                                destFile = new File(destDir, System.currentTimeMillis() + "_" + originalName);
                            }
                            if (copyPhysicalFile(trashFile, destFile)) {
                                restoredPath = destFile.getAbsolutePath();
                                restoredUri = Uri.fromFile(destFile);
                                MediaScannerConnection.scanFile(context, new String[]{destFile.getAbsolutePath()}, null, null);
                            }
                        }

                        if (restoredUri != null) {
                            trashFile.delete();
                            count++;
                            JSObject rItem = new JSObject();
                            rItem.put("id", item.getString("id"));
                            rItem.put("restoredPath", restoredPath != null ? restoredPath : "");
                            rItem.put("restoredUri", restoredUri.toString());
                            restoredVideos.put(rItem);
                        }
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", count);
                res.put("restoredVideos", restoredVideos);
                call.resolve(res);
            } catch (Exception error) {
                call.reject("Batch restore from Recycle Bin failed: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // PERMANENT DELETION (FROM ROOT / DEVICE STORAGE & MEDIASTORE)
    // =========================================================

    @PluginMethod
    public void deleteVideoFile(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                // Check if target file is in .vidora_trash (app-specific storage)
                if (pathStr != null && pathStr.contains(".vidora_trash")) {
                    File trashFile = new File(pathStr);
                    if (trashFile.exists()) {
                        trashFile.delete();
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("deleted", true);
                    call.resolve(res);
                    return;
                }

                File targetFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                Uri contentUri = resolveContentUri(context, uriStr, pathStr, idStr);

                // Try direct delete first
                boolean deleted = false;
                if (targetFile != null && targetFile.exists()) {
                    try { deleted = targetFile.delete(); } catch (Exception ignored) {}
                }
                if (contentUri != null) {
                    try {
                        if (resolver.delete(contentUri, null, null) > 0) deleted = true;
                    } catch (Exception ignored) {}
                }

                String deletedPath = targetFile != null ? targetFile.getAbsolutePath() : (pathStr != null ? pathStr : "");

                Runnable onSuccess = () -> {
                    if (deletedPath != null && !deletedPath.isEmpty()) {
                        try {
                            MediaScannerConnection.scanFile(context, new String[]{deletedPath}, null, null);
                        } catch (Exception ignored) {}
                    }
                    if (idStr != null) {
                        try {
                            String cleanId = idStr.replace("device-", "").trim();
                            File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + cleanId + ".jpg");
                            if (cachedThumb.exists()) cachedThumb.delete();
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("deleted", true);
                    call.resolve(res);
                };

                if (deleted || (targetFile != null && !targetFile.exists())) {
                    onSuccess.run();
                } else if (contentUri != null && AndroidCompatibility.isAtLeastAndroid11()) {
                    PendingIntent pi = MediaStore.createDeleteRequest(resolver, Collections.singletonList(contentUri));
                    requestUserPermissionForIntent(pi, call, onSuccess, () -> call.reject("User cancelled video deletion"));
                } else {
                    call.reject("Failed to delete video file");
                }
            } catch (Exception error) {
                call.reject("Failed to delete video: " + error.getMessage(), error);
            }
        }).start();
    }

    @PluginMethod
    public void deleteVideoFiles(PluginCall call) {
        JSArray items = call.getArray("videos");
        if (items == null || items.length() == 0) {
            JSObject res = new JSObject();
            res.put("success", true);
            res.put("count", 0);
            call.resolve(res);
            return;
        }

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                int deletedCount = 0;
                ArrayList<String> deletedPaths = new ArrayList<>();
                ArrayList<Uri> urisNeedingConsent = new ArrayList<>();

                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        String idStr = item.getString("id");
                        String uriStr = item.getString("uri");
                        String pathStr = item.getString("path");

                        // If in .vidora_trash, delete directly
                        if (pathStr != null && pathStr.contains(".vidora_trash")) {
                            File f = new File(pathStr);
                            if (f.exists() && f.delete()) {
                                deletedCount++;
                            }
                            continue;
                        }

                        File targetFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                        Uri contentUri = resolveContentUri(context, uriStr, pathStr, idStr);

                        boolean fileDeleted = false;
                        if (targetFile != null && targetFile.exists()) {
                            try { fileDeleted = targetFile.delete(); } catch (Exception ignored) {}
                        }
                        if (contentUri != null) {
                            try {
                                if (resolver.delete(contentUri, null, null) > 0) fileDeleted = true;
                            } catch (Exception ignored) {}
                        }

                        if (fileDeleted || (targetFile != null && !targetFile.exists())) {
                            deletedCount++;
                            if (targetFile != null) deletedPaths.add(targetFile.getAbsolutePath());
                            else if (pathStr != null) deletedPaths.add(pathStr);
                            if (idStr != null) {
                                try {
                                    String cleanId = idStr.replace("device-", "").trim();
                                    File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + cleanId + ".jpg");
                                    if (cachedThumb.exists()) cachedThumb.delete();
                                } catch (Exception ignored) {}
                            }
                        } else if (contentUri != null) {
                            urisNeedingConsent.add(contentUri);
                        }
                    } catch (Exception ignored) {}
                }

                final int finalDeletedCount = deletedCount;
                Runnable onBatchDeleteSuccess = () -> {
                    if (!deletedPaths.isEmpty()) {
                        try {
                            MediaScannerConnection.scanFile(context, deletedPaths.toArray(new String[0]), null, null);
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("count", finalDeletedCount + urisNeedingConsent.size());
                    call.resolve(res);
                };

                if (urisNeedingConsent.isEmpty()) {
                    onBatchDeleteSuccess.run();
                } else if (AndroidCompatibility.isAtLeastAndroid11()) {
                    PendingIntent pi = MediaStore.createDeleteRequest(resolver, urisNeedingConsent);
                    requestUserPermissionForIntent(pi, call, onBatchDeleteSuccess, () -> call.reject("User cancelled batch delete"));
                } else {
                    onBatchDeleteSuccess.run();
                }
            } catch (Exception error) {
                call.reject("Failed to delete video files: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // EMPTY RECYCLE BIN (.vidora_trash)
    // =========================================================

    @PluginMethod
    public void emptyTrash(PluginCall call) {
        new Thread(() -> {
            int deletedCount = 0;
            try {
                File trashDir = getTrashDir();
                File[] files = trashDir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        if (f.getName().equals(".nomedia")) continue;
                        try {
                            if (f.isDirectory()) {
                                deleteDirectoryRecursive(f);
                            } else {
                                if (f.delete()) {
                                    deletedCount++;
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                }
                ensureNoMedia(trashDir);

                // Also clean up any legacy .chaupal_trash or .vidora_trash on external storage if accessible
                try {
                    File legacyTrashDir = new File(Environment.getExternalStorageDirectory(), ".vidora_trash");
                    if (legacyTrashDir.exists()) {
                        File[] legacyFiles = legacyTrashDir.listFiles();
                        if (legacyFiles != null) {
                            for (File f : legacyFiles) {
                                if (f.getName().equals(".nomedia")) continue;
                                try {
                                    if (f.isDirectory()) deleteDirectoryRecursive(f);
                                    else if (f.delete()) deletedCount++;
                                } catch (Exception ignored) {}
                            }
                        }
                    }
                } catch (Exception ignored) {}

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", deletedCount);
                call.resolve(res);
            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    @PluginMethod
    public void renameVideoFile(PluginCall call) {
        String idStr = call.getString("id");
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String newTitleRaw = call.getString("newTitle");

        if (newTitleRaw == null || newTitleRaw.trim().isEmpty()) {
            call.reject("Must provide a valid new title");
            return;
        }

        final String newTitle = newTitleRaw.trim();

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();

                Uri targetContentUri = resolveContentUri(context, uriStr, pathStr, idStr);
                File oldFile = (pathStr != null && !pathStr.isEmpty()) ? new File(pathStr) : resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);

                String existingDisplayName = oldFile != null ? oldFile.getName() : null;
                if (targetContentUri != null && existingDisplayName == null) {
                    try (Cursor cursor = resolver.query(targetContentUri, new String[]{MediaStore.Video.Media.DISPLAY_NAME}, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            existingDisplayName = cursor.getString(0);
                        }
                    } catch (Exception ignored) {}
                }

                String extension = ".mp4";
                if (existingDisplayName != null && existingDisplayName.contains(".")) {
                    extension = existingDisplayName.substring(existingDisplayName.lastIndexOf("."));
                } else if (oldFile != null && oldFile.getName().contains(".")) {
                    extension = oldFile.getName().substring(oldFile.getName().lastIndexOf("."));
                }

                String finalDisplayName = newTitle.toLowerCase().endsWith(extension.toLowerCase()) ? newTitle : newTitle + extension;
                String finalCleanTitle = newTitle.toLowerCase().endsWith(extension.toLowerCase())
                    ? newTitle.substring(0, newTitle.length() - extension.length())
                    : newTitle;

                ContentValues values = new ContentValues();
                values.put(MediaStore.Video.Media.DISPLAY_NAME, finalDisplayName);
                values.put(MediaStore.Video.Media.TITLE, finalCleanTitle);

                Runnable performUpdateAndResolve = () -> {
                    boolean mediaStoreUpdated = false;
                    if (targetContentUri != null) {
                        try {
                            mediaStoreUpdated = resolver.update(targetContentUri, values, null, null) > 0;
                        } catch (Exception ignored) {}
                    }
                    if (oldFile != null && oldFile.exists()) {
                        try {
                            File parent = oldFile.getParentFile();
                            if (parent != null) {
                                File renamedFile = new File(parent, finalDisplayName);
                                oldFile.renameTo(renamedFile);
                            }
                        } catch (Exception ignored) {}
                    }
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("renamed", true);
                    res.put("newTitle", finalCleanTitle);
                    res.put("newDisplayName", finalDisplayName);
                    if (targetContentUri != null) {
                        res.put("newUri", targetContentUri.toString());
                    }
                    call.resolve(res);
                };

                // Check if direct update throws SecurityException on Android 11+
                try {
                    if (targetContentUri != null && resolver.update(targetContentUri, values, null, null) > 0) {
                        performUpdateAndResolve.run();
                        return;
                    }
                } catch (SecurityException se) {
                    if (AndroidCompatibility.isAtLeastAndroid11() && targetContentUri != null) {
                        PendingIntent pi = MediaStore.createWriteRequest(resolver, Collections.singletonList(targetContentUri));
                        requestUserPermissionForIntent(pi, call, performUpdateAndResolve, () -> call.reject("User denied permission to rename video"));
                        return;
                    }
                }

                performUpdateAndResolve.run();

            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("renamed", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    @PluginMethod
    public void shareVideoFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String pathStr = call.getString("path");
        String title = call.getString("title", "Video");
        String mimeType = call.getString("mimeType", "video/*");
        String dialogTitle = call.getString("dialogTitle", "Share Video");

        new Thread(() -> {
            try {
                Uri videoUri = resolveVideoUri(uriStr, pathStr);
                if (videoUri == null) {
                    call.reject("Cannot resolve video file URI to share");
                    return;
                }

                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "video/*");
                intent.putExtra(Intent.EXTRA_STREAM, videoUri);
                if (title != null && !title.isEmpty()) {
                    intent.putExtra(Intent.EXTRA_SUBJECT, title);
                }
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.setClipData(ClipData.newRawUri(title != null ? title : "Video", videoUri));

                Intent chooser = Intent.createChooser(intent, dialogTitle);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(chooser);
                        JSObject res = new JSObject();
                        res.put("success", true);
                        call.resolve(res);
                    } catch (Exception e) {
                        call.reject("Failed to open share sheet: " + e.getMessage(), e);
                    }
                });
            } catch (Exception e) {
                call.reject("Failed to share video file: " + e.getMessage(), e);
            }
        }).start();
    }

    @PluginMethod
    public void shareVideoFiles(PluginCall call) {
        JSArray videosArray = call.getArray("videos");
        String dialogTitle = call.getString("dialogTitle", "Share Videos");

        if (videosArray == null || videosArray.length() == 0) {
            call.reject("No videos provided to share");
            return;
        }

        new Thread(() -> {
            try {
                ArrayList<Uri> uris = new ArrayList<>();
                for (int i = 0; i < videosArray.length(); i++) {
                    org.json.JSONObject obj = videosArray.getJSONObject(i);
                    String uriStr = obj.optString("uri", null);
                    String pathStr = obj.optString("path", null);
                    Uri u = resolveVideoUri(uriStr, pathStr);
                    if (u != null) {
                        uris.add(u);
                    }
                }

                if (uris.isEmpty()) {
                    call.reject("Could not resolve any video files to share");
                    return;
                }

                Intent intent;
                if (uris.size() == 1) {
                    intent = new Intent(Intent.ACTION_SEND);
                    intent.setType("video/*");
                    intent.putExtra(Intent.EXTRA_STREAM, uris.get(0));
                    intent.setClipData(ClipData.newRawUri("Video", uris.get(0)));
                } else {
                    intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
                    intent.setType("video/*");
                    intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                    ClipData clipData = ClipData.newRawUri("Videos", uris.get(0));
                    for (int i = 1; i < uris.size(); i++) {
                        clipData.addItem(new ClipData.Item(uris.get(i)));
                    }
                    intent.setClipData(clipData);
                }

                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(intent, dialogTitle);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(chooser);
                        JSObject res = new JSObject();
                        res.put("success", true);
                        res.put("count", uris.size());
                        call.resolve(res);
                    } catch (Exception e) {
                        call.reject("Failed to open share sheet: " + e.getMessage(), e);
                    }
                });
            } catch (Exception e) {
                call.reject("Failed to share video files: " + e.getMessage(), e);
            }
        }).start();
    }

    private Uri resolveVideoUri(String uriStr, String pathStr) {
        if (uriStr != null && uriStr.startsWith("content://")) {
            return Uri.parse(uriStr);
        }
        String targetPath = pathStr != null && !pathStr.isEmpty() ? pathStr : uriStr;
        if (targetPath != null && !targetPath.isEmpty()) {
            if (targetPath.startsWith("file://")) {
                targetPath = Uri.parse(targetPath).getPath();
            }
            // 1. Try to find in MediaStore by DATA path
            try {
                Cursor c = getContext().getContentResolver().query(
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.Video.Media._ID},
                    MediaStore.Video.Media.DATA + "=?",
                    new String[]{targetPath},
                    null
                );
                if (c != null) {
                    if (c.moveToFirst()) {
                        long id = c.getLong(c.getColumnIndexOrThrow(MediaStore.Video.Media._ID));
                        c.close();
                        return ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
                    }
                    c.close();
                }
            } catch (Exception ignored) {}

            // 2. Fallback to FileProvider
            try {
                File file = new File(targetPath);
                if (file.exists()) {
                    return FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        file
                    );
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    private String getOrCreateThumbnail(ContentResolver resolver, Uri videoUri, long id, long duration, File cacheDir) {
        File thumbFile = new File(cacheDir, "thumb_" + id + ".jpg");
        if (thumbFile.exists() && thumbFile.length() > 500) {
            return thumbFile.getAbsolutePath();
        }

        Bitmap bitmap = null;

        // 1. Android 10+ (API 29+) MediaStore system thumbnail cache (fastest & OS-managed)
        if (AndroidCompatibility.isAtLeastAndroid10()) {
            try {
                bitmap = resolver.loadThumbnail(videoUri, new Size(320, 180), null);
            } catch (Throwable ignored) {}
        }

        // 2. Android 9 and older legacy MediaStore thumbnails fallback
        if (bitmap == null && !AndroidCompatibility.isAtLeastAndroid10()) {
            try {
                bitmap = MediaStore.Video.Thumbnails.getThumbnail(
                    resolver,
                    id,
                    MediaStore.Video.Thumbnails.MINI_KIND,
                    null
                );
            } catch (Throwable ignored) {}
        }

        // 3. Fallback: MediaMetadataRetriever (hardware-assisted frame extraction)
        if (bitmap == null || isBitmapAllBlack(bitmap)) {
            MediaMetadataRetriever retriever = null;
            try {
                retriever = new MediaMetadataRetriever();
                retriever.setDataSource(getContext(), videoUri);

                long targetTimeUs = 1000000L; // 1s
                if (duration > 0) {
                    long durUs = duration * 1000L;
                    if (durUs > 2000000L) {
                        targetTimeUs = Math.min(2000000L, durUs / 10L);
                    } else {
                        targetTimeUs = durUs / 2L;
                    }
                }

                Bitmap frame = retriever.getFrameAtTime(targetTimeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if (frame == null) {
                    frame = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                }
                if (frame == null) {
                    frame = retriever.getFrameAtTime();
                }

                // If initial frame is mostly black, try at 3s to skip black fade-ins
                if (frame != null && isBitmapAllBlack(frame) && duration > 3000) {
                    long laterUs = Math.min(3000000L, (duration * 1000L) / 4L);
                    Bitmap laterFrame = retriever.getFrameAtTime(laterUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (laterFrame != null && !isBitmapAllBlack(laterFrame)) {
                        frame.recycle();
                        frame = laterFrame;
                    } else if (laterFrame != null) {
                        laterFrame.recycle();
                    }
                }

                if (frame != null) {
                    if (bitmap != null) {
                        bitmap.recycle();
                    }
                    bitmap = frame;
                }
            } catch (Throwable ignored) {
            } finally {
                if (retriever != null) {
                    try {
                        retriever.release();
                    } catch (Throwable ignored) {}
                }
            }
        }

        if (bitmap != null) {
            if (isBitmapAllBlack(bitmap)) {
                bitmap.recycle();
                return null;
            }

            try {
                int origW = bitmap.getWidth();
                int origH = bitmap.getHeight();
                int targetW = 320;
                int targetH = 180;
                if (origW > 0 && origH > 0) {
                    targetH = Math.max(1, (origH * targetW) / origW);
                }

                Bitmap scaled = Bitmap.createScaledBitmap(bitmap, targetW, targetH, true);
                if (scaled != bitmap) {
                    bitmap.recycle();
                    bitmap = scaled;
                }

                File tempFile = new File(cacheDir, "temp_" + id + ".jpg");
                try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 82, fos);
                    fos.flush();
                }
                tempFile.renameTo(thumbFile);
                bitmap.recycle();
                return thumbFile.getAbsolutePath();
            } catch (Throwable e) {
                if (bitmap != null && !bitmap.isRecycled()) {
                    bitmap.recycle();
                }
            }
        }

        return null;
    }

    private boolean isBitmapAllBlack(Bitmap bitmap) {
        if (bitmap == null) return true;
        int w = bitmap.getWidth();
        int h = bitmap.getHeight();
        if (w <= 0 || h <= 0) return true;

        int[] xs = { w / 4, w / 2, 3 * w / 4, w / 3, 2 * w / 3 };
        int[] ys = { h / 4, h / 2, 3 * h / 4, h / 3, 2 * h / 3 };

        for (int x : xs) {
            for (int y : ys) {
                int pixel = bitmap.getPixel(x, y);
                int r = (pixel >> 16) & 0xff;
                int g = (pixel >> 8) & 0xff;
                int b = pixel & 0xff;
                if (r > 25 || g > 25 || b > 25) {
                    return false;
                }
            }
        }
        return true;
    }

    private boolean hasVideoPermission() {
        return AndroidCompatibility.hasRequiredVideoPermission(getContext());
    }

    private String determineFolderName(String bucketName, String relPath, String dataPath, String fileName) {
        // 1. WhatsApp Business detection MUST happen BEFORE regular WhatsApp (Rule 2 & 4)
        if (matchesWhatsAppBusiness(bucketName, relPath, dataPath)) {
            return "WhatsApp Business";
        }

        // 2. Regular WhatsApp detection using segment-aware matching (Rule 3 & 5)
        if (matchesRegularWhatsApp(bucketName, relPath, dataPath)) {
            return "WhatsApp";
        }

        // 3. Fallback to existing bucket display name if available
        if (bucketName != null && !bucketName.trim().isEmpty()) {
            return bucketName.trim();
        }

        // 4. Fallback to extracting folder name from path (prefer RELATIVE_PATH, then DATA)
        String pathToExtract = (relPath != null && !relPath.trim().isEmpty())
            ? relPath.trim()
            : (dataPath != null ? dataPath.trim() : "");

        String extracted = extractFolderName(pathToExtract, fileName);
        if (extracted != null && !extracted.trim().isEmpty()) {
            return extracted.trim();
        }

        return "Other";
    }

    private boolean matchesWhatsAppBusiness(String bucketName, String relPath, String dataPath) {
        // Check bucket name
        if (bucketName != null) {
            String b = bucketName.trim();
            if (b.equalsIgnoreCase("WhatsApp Business") || b.equalsIgnoreCase("WhatsApp Business Video")) {
                return true;
            }
        }

        // Rule 1: Prefer MediaStore.Video.Media.RELATIVE_PATH for folder detection.
        // Use MediaStore.Video.Media.DATA only as a legacy/fallback value when available.
        String pathToTest = (relPath != null && !relPath.trim().isEmpty())
            ? relPath.trim()
            : (dataPath != null ? dataPath.trim() : null);

        if (pathToTest == null || pathToTest.isEmpty()) {
            return false;
        }

        String normalized = pathToTest.replace('\\', '/').toLowerCase();

        // Rule 4: Use exact/segment-aware matching for:
        // com.whatsapp.w4b, WhatsApp Business, WhatsApp Business Video
        String[] segments = normalized.split("/+");
        for (String seg : segments) {
            String s = seg.trim();
            if (s.equals("com.whatsapp.w4b") ||
                s.equals("whatsapp business") ||
                s.equals("whatsapp business video")) {
                return true;
            }
        }

        // Compound path segment checks (bounded by slashes or edges)
        if (normalized.contains("whatsapp business/media") ||
            normalized.contains("/com.whatsapp.w4b/") ||
            normalized.endsWith("/com.whatsapp.w4b") ||
            normalized.startsWith("com.whatsapp.w4b/") ||
            normalized.contains("/whatsapp business/") ||
            normalized.contains("/whatsapp business video/")) {
            return true;
        }

        return false;
    }

    private boolean matchesRegularWhatsApp(String bucketName, String relPath, String dataPath) {
        // Check bucket name
        if (bucketName != null) {
            String b = bucketName.trim();
            if (b.equalsIgnoreCase("WhatsApp") || b.equalsIgnoreCase("WhatsApp Video")) {
                return true;
            }
        }

        // Rule 1: Prefer RELATIVE_PATH on Android 10+, fallback to DATA
        String pathToTest = (relPath != null && !relPath.trim().isEmpty())
            ? relPath.trim()
            : (dataPath != null ? dataPath.trim() : null);

        if (pathToTest == null || pathToTest.isEmpty()) {
            return false;
        }

        String normalized = pathToTest.replace('\\', '/').toLowerCase();

        // Rule 3: Do NOT use a broad condition such as path.contains("com.whatsapp")
        // Rule 5: Detect regular WhatsApp using segment-aware matching for:
        // com.whatsapp, WhatsApp/Media, WhatsApp Video
        String[] segments = normalized.split("/+");
        for (String seg : segments) {
            String s = seg.trim();
            // Exact segment check: "com.whatsapp" strictly matches only the exact package segment
            // and will NEVER match "com.whatsapp.w4b"
            if (s.equals("com.whatsapp") ||
                s.equals("whatsapp video")) {
                return true;
            }
        }

        // Segment-bounded pattern checks (ensuring no com.whatsapp.w4b or whatsapp business match)
        if (normalized.contains("whatsapp/media") && !normalized.contains("whatsapp business")) {
            return true;
        }

        if ((normalized.contains("/com.whatsapp/") ||
             normalized.startsWith("com.whatsapp/") ||
             normalized.endsWith("/com.whatsapp")) &&
            !normalized.contains("com.whatsapp.w4b")) {
            return true;
        }

        if ((normalized.contains("/whatsapp video/") || normalized.endsWith("/whatsapp video")) &&
            !normalized.contains("whatsapp business")) {
            return true;
        }

        return false;
    }

    private boolean copyPhysicalFile(File src, File dest) {
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            out.flush();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void renameFolder(PluginCall call) {
        String oldFolderName = call.getString("oldFolderName");
        String newFolderName = call.getString("newFolderName");
        String folderPath = call.getString("folderPath");
        JSArray videosArray = call.getArray("videos");

        if (oldFolderName == null || oldFolderName.trim().isEmpty() ||
            newFolderName == null || newFolderName.trim().isEmpty()) {
            call.reject("Must provide valid oldFolderName and newFolderName");
            return;
        }

        final String cleanOld = oldFolderName.trim();
        final String cleanNew = newFolderName.trim();

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                String resolvedOldPath = folderPath;

                if ((resolvedOldPath == null || resolvedOldPath.trim().isEmpty()) && videosArray != null && videosArray.length() > 0) {
                    for (int i = 0; i < videosArray.length(); i++) {
                        org.json.JSONObject obj = videosArray.optJSONObject(i);
                        if (obj != null) {
                            String p = obj.optString("path", null);
                            if (p != null && !p.trim().isEmpty()) {
                                File f = new File(p);
                                File parent = f.getParentFile();
                                if (parent != null && parent.exists()) {
                                    resolvedOldPath = parent.getAbsolutePath();
                                    break;
                                }
                            }
                        }
                    }
                }

                boolean physicalRenamed = false;
                String finalNewFolderPath = null;
                File oldDir = resolvedOldPath != null ? new File(resolvedOldPath) : null;

                if (oldDir != null && oldDir.exists() && oldDir.isDirectory()) {
                    File parent = oldDir.getParentFile();
                    if (parent != null && parent.exists()) {
                        File newDir = new File(parent, cleanNew);
                        if (!newDir.exists()) {
                            physicalRenamed = oldDir.renameTo(newDir);
                            if (physicalRenamed) {
                                finalNewFolderPath = newDir.getAbsolutePath();
                            }
                        } else if (oldDir.getAbsolutePath().equalsIgnoreCase(newDir.getAbsolutePath())) {
                            physicalRenamed = true;
                            finalNewFolderPath = newDir.getAbsolutePath();
                        }
                    }
                }

                int updatedCount = 0;
                ArrayList<String> filesToScan = new ArrayList<>();

                if (videosArray != null && videosArray.length() > 0) {
                    for (int i = 0; i < videosArray.length(); i++) {
                        org.json.JSONObject obj = videosArray.optJSONObject(i);
                        if (obj == null) continue;

                        String idStr = obj.optString("id", null);
                        String uriStr = obj.optString("uri", null);
                        String pathStr = obj.optString("path", null);

                        String newVideoPath = null;
                        if (finalNewFolderPath != null && pathStr != null) {
                            File f = new File(pathStr);
                            newVideoPath = new File(finalNewFolderPath, f.getName()).getAbsolutePath();
                            filesToScan.add(newVideoPath);
                        } else if (!physicalRenamed && pathStr != null) {
                            File src = new File(pathStr);
                            if (src.exists()) {
                                File parent = src.getParentFile();
                                if (parent != null) {
                                    File targetDir = new File(parent.getParentFile(), cleanNew);
                                    targetDir.mkdirs();
                                    File dest = new File(targetDir, src.getName());
                                    if (src.renameTo(dest)) {
                                        newVideoPath = dest.getAbsolutePath();
                                        filesToScan.add(newVideoPath);
                                    }
                                }
                            }
                        }

                        try {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.Video.Media.BUCKET_DISPLAY_NAME, cleanNew);
                            if (newVideoPath != null) {
                                cv.put(MediaStore.Video.Media.DATA, newVideoPath);
                            }

                            if (uriStr != null && uriStr.startsWith("content://")) {
                                if (resolver.update(Uri.parse(uriStr), cv, null, null) > 0) {
                                    updatedCount++;
                                }
                            } else if (idStr != null) {
                                String cleanId = idStr.replace("device-", "").trim();
                                long id = Long.parseLong(cleanId);
                                if (resolver.update(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cv, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(id)}) > 0) {
                                    updatedCount++;
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                }

                if (!filesToScan.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(
                            getContext(),
                            filesToScan.toArray(new String[0]),
                            null,
                            null
                        );
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("physicalRenamed", physicalRenamed);
                res.put("newFolderPath", finalNewFolderPath != null ? finalNewFolderPath : "");
                res.put("updatedCount", updatedCount);
                call.resolve(res);
            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    @PluginMethod
    public void moveVideoFiles(PluginCall call) {
        JSArray videosArray = call.getArray("videos");
        String targetFolderName = call.getString("targetFolderName");
        String targetFolderPath = call.getString("targetFolderPath");

        if (videosArray == null || videosArray.length() == 0 ||
            targetFolderName == null || targetFolderName.trim().isEmpty()) {
            call.reject("Must provide videos array and valid targetFolderName");
            return;
        }

        final String cleanTargetName = targetFolderName.trim();

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                int movedCount = 0;
                JSArray movedVideos = new JSArray();
                ArrayList<String> filesToScan = new ArrayList<>();

                File targetDir = null;
                if (targetFolderPath != null && !targetFolderPath.trim().isEmpty()) {
                    targetDir = new File(targetFolderPath.trim());
                }

                for (int i = 0; i < videosArray.length(); i++) {
                    org.json.JSONObject obj = videosArray.optJSONObject(i);
                    if (obj == null) continue;

                    String idStr = obj.optString("id", null);
                    String uriStr = obj.optString("uri", null);
                    String pathStr = obj.optString("path", null);

                    if (pathStr == null || pathStr.trim().isEmpty()) continue;

                    File srcFile = new File(pathStr);
                    if (!srcFile.exists()) continue;

                    if (targetDir == null) {
                        File parent = srcFile.getParentFile();
                        File grandParent = parent != null ? parent.getParentFile() : null;
                        if (grandParent != null && grandParent.exists()) {
                            targetDir = new File(grandParent, cleanTargetName);
                        } else {
                            targetDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), cleanTargetName);
                        }
                    }

                    if (!targetDir.exists()) {
                        targetDir.mkdirs();
                    }

                    File destFile = new File(targetDir, srcFile.getName());
                    if (destFile.exists() && !destFile.getAbsolutePath().equalsIgnoreCase(srcFile.getAbsolutePath())) {
                        String name = srcFile.getName();
                        String base = name;
                        String ext = "";
                        int dot = name.lastIndexOf('.');
                        if (dot >= 0) {
                            base = name.substring(0, dot);
                            ext = name.substring(dot);
                        }
                        destFile = new File(targetDir, base + "_" + System.currentTimeMillis() + ext);
                    }

                    boolean moved = false;
                    if (srcFile.getAbsolutePath().equalsIgnoreCase(destFile.getAbsolutePath())) {
                        moved = true;
                    } else {
                        moved = srcFile.renameTo(destFile);
                        if (!moved) {
                            if (copyPhysicalFile(srcFile, destFile)) {
                                srcFile.delete();
                                moved = true;
                            }
                        }
                    }

                    if (moved) {
                        movedCount++;
                        filesToScan.add(destFile.getAbsolutePath());

                        try {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.Video.Media.DATA, destFile.getAbsolutePath());
                            cv.put(MediaStore.Video.Media.BUCKET_DISPLAY_NAME, cleanTargetName);
                            if (uriStr != null && uriStr.startsWith("content://")) {
                                resolver.update(Uri.parse(uriStr), cv, null, null);
                            } else if (idStr != null) {
                                String cleanId = idStr.replace("device-", "").trim();
                                long id = Long.parseLong(cleanId);
                                resolver.update(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cv, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(id)});
                            }
                        } catch (Exception ignored) {}

                        JSObject movedObj = new JSObject();
                        movedObj.put("id", idStr != null ? idStr : "");
                        movedObj.put("oldPath", pathStr);
                        movedObj.put("newPath", destFile.getAbsolutePath());
                        movedObj.put("targetFolder", cleanTargetName);
                        movedVideos.put(movedObj);
                    }
                }

                if (!filesToScan.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(
                            getContext(),
                            filesToScan.toArray(new String[0]),
                            null,
                            null
                        );
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", movedCount);
                res.put("movedVideos", movedVideos);
                call.resolve(res);
            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    @PluginMethod
    public void copyVideoFiles(PluginCall call) {
        JSArray videosArray = call.getArray("videos");
        String targetFolderName = call.getString("targetFolderName");
        String targetFolderPath = call.getString("targetFolderPath");

        if (videosArray == null || videosArray.length() == 0 ||
            targetFolderName == null || targetFolderName.trim().isEmpty()) {
            call.reject("Must provide videos array and valid targetFolderName");
            return;
        }

        final String cleanTargetName = targetFolderName.trim();

        new Thread(() -> {
            try {
                int copiedCount = 0;
                JSArray copiedVideos = new JSArray();
                ArrayList<String> filesToScan = new ArrayList<>();

                File targetDir = null;
                if (targetFolderPath != null && !targetFolderPath.trim().isEmpty()) {
                    targetDir = new File(targetFolderPath.trim());
                }

                for (int i = 0; i < videosArray.length(); i++) {
                    org.json.JSONObject obj = videosArray.optJSONObject(i);
                    if (obj == null) continue;

                    String idStr = obj.optString("id", null);
                    String pathStr = obj.optString("path", null);
                    if (pathStr == null || pathStr.trim().isEmpty()) continue;

                    File srcFile = new File(pathStr);
                    if (!srcFile.exists()) continue;

                    if (targetDir == null) {
                        File parent = srcFile.getParentFile();
                        File grandParent = parent != null ? parent.getParentFile() : null;
                        if (grandParent != null && grandParent.exists()) {
                            targetDir = new File(grandParent, cleanTargetName);
                        } else {
                            targetDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), cleanTargetName);
                        }
                    }

                    if (!targetDir.exists()) {
                        targetDir.mkdirs();
                    }

                    String name = srcFile.getName();
                    String base = name;
                    String ext = "";
                    int dot = name.lastIndexOf('.');
                    if (dot >= 0) {
                        base = name.substring(0, dot);
                        ext = name.substring(dot);
                    }

                    File destFile = new File(targetDir, name);
                    if (destFile.exists()) {
                        destFile = new File(targetDir, base + "_copy_" + System.currentTimeMillis() + ext);
                    }

                    if (copyPhysicalFile(srcFile, destFile)) {
                        copiedCount++;
                        filesToScan.add(destFile.getAbsolutePath());

                        JSObject copyObj = new JSObject();
                        copyObj.put("originalId", idStr != null ? idStr : "");
                        copyObj.put("newPath", destFile.getAbsolutePath());
                        copyObj.put("newTitle", destFile.getName());
                        copyObj.put("targetFolder", cleanTargetName);
                        copyObj.put("size", destFile.length());
                        copiedVideos.put(copyObj);
                    }
                }

                if (!filesToScan.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(
                            getContext(),
                            filesToScan.toArray(new String[0]),
                            null,
                            null
                        );
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", copiedCount);
                res.put("copiedVideos", copiedVideos);
                call.resolve(res);
            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    @PluginMethod
    public void deleteFolder(PluginCall call) {
        String folderPath = call.getString("folderPath");
        String folderName = call.getString("folderName");
        JSArray videosArray = call.getArray("videos");

        new Thread(() -> {
            try {
                Context context = getContext();
                ContentResolver resolver = context.getContentResolver();
                int deletedCount = 0;

                if (videosArray != null && videosArray.length() > 0) {
                    for (int i = 0; i < videosArray.length(); i++) {
                        org.json.JSONObject obj = videosArray.optJSONObject(i);
                        if (obj == null) continue;

                        String idStr = obj.optString("id", null);
                        String uriStr = obj.optString("uri", null);
                        String pathStr = obj.optString("path", null);

                        boolean fileDeleted = false;
                        if (uriStr != null && !uriStr.trim().isEmpty()) {
                            try {
                                if (resolver.delete(Uri.parse(uriStr), null, null) > 0) fileDeleted = true;
                            } catch (Exception ignored) {}
                        }
                        if (!fileDeleted && idStr != null) {
                            try {
                                String cleanId = idStr.replace("device-", "").trim();
                                long id = Long.parseLong(cleanId);
                                if (resolver.delete(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(id)}) > 0) {
                                    fileDeleted = true;
                                }
                            } catch (Exception ignored) {}
                        }
                        if (pathStr != null) {
                            try {
                                File f = new File(pathStr);
                                if (f.exists() && f.delete()) fileDeleted = true;
                            } catch (Exception ignored) {}
                        }

                        if (fileDeleted) deletedCount++;
                    }
                }

                boolean folderDeleted = false;
                if (folderPath != null && !folderPath.trim().isEmpty()) {
                    try {
                        File dir = new File(folderPath.trim());
                        if (dir.exists() && dir.isDirectory()) {
                            File[] files = dir.listFiles();
                            if (files == null || files.length == 0) {
                                folderDeleted = dir.delete();
                            }
                        }
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("deletedVideosCount", deletedCount);
                res.put("folderDeleted", folderDeleted);
                call.resolve(res);
            } catch (Exception error) {
                JSObject res = new JSObject();
                res.put("success", false);
                res.put("error", error.getMessage());
                call.resolve(res);
            }
        }).start();
    }

    private String extractFolderName(String path, String fileName) {
        if (path == null || path.trim().isEmpty()) {
            return "Internal Storage";
        }

        String clean = path.replace('\\', '/').trim();

        if (fileName != null && !fileName.trim().isEmpty() && clean.endsWith(fileName.trim())) {
            clean = clean.substring(0, clean.length() - fileName.trim().length());
        }

        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }

        if (clean.isEmpty()) {
            return "Internal Storage";
        }

        int lastSlash = clean.lastIndexOf('/');
        if (lastSlash >= 0) {
            String dir = clean.substring(lastSlash + 1).trim();
            if (!dir.isEmpty() && !dir.equals("0") && !dir.equals("emulated") && !dir.equals("storage")) {
                return dir;
            }
        } else if (!clean.equals("0") && !clean.equals("emulated") && !clean.equals("storage")) {
            return clean;
        }

        return "Internal Storage";
    }
}