package com.vidora.player;

import android.Manifest;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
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
import android.util.Size;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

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

    @Override
    public void load() {
        super.load();
        registerMediaStoreObserver();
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
        super.handleOnDestroy();
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        AndroidCompatibility.PermissionState state = AndroidCompatibility.getVideoPermissionState(getContext());
        JSObject res = new JSObject();
        res.put("state", state.name());
        res.put("granted", state == AndroidCompatibility.PermissionState.GRANTED_FULL || state == AndroidCompatibility.PermissionState.GRANTED_PARTIAL);
        res.put("isPartial", state == AndroidCompatibility.PermissionState.GRANTED_PARTIAL);
        call.resolve(res);
    }

    @PluginMethod
    public void scanVideos(PluginCall call) {
        if (!hasVideoPermission()) {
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
        // Execute scanning on background thread so the UI thread remains completely responsive
        new Thread(() -> {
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

            } catch (Exception error) {
                call.reject("Failed to scan device videos: " + error.getMessage(), error);
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Exception ignored) {}
                }
            }
        }).start();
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

        new Thread(() -> {
            try {
                long id = Long.parseLong(idStr);
                Uri videoUri = Uri.parse(uriStr);
                File cacheDir = new File(getContext().getCacheDir(), "video_thumbnails");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }
                String thumbPath = getOrCreateThumbnail(getContext().getContentResolver(), videoUri, id, duration, cacheDir);
                JSObject res = new JSObject();
                res.put("thumbnail", thumbPath != null ? thumbPath : "");
                call.resolve(res);
            } catch (Exception error) {
                call.reject("Failed to get thumbnail: " + error.getMessage(), error);
            }
        }).start();
    }

    // =========================================================
    // STORAGE ACCESS PERMISSION (ALL FILES ACCESS FOR DELETION)
    // =========================================================

    public static boolean hasAllFilesAccess(Context context) {
        if (AndroidCompatibility.isAtLeastAndroid11()) {
            return Environment.isExternalStorageManager();
        }
        return true;
    }

    @PluginMethod
    public void checkStorageAccess(PluginCall call) {
        boolean granted = hasAllFilesAccess(getContext());
        JSObject res = new JSObject();
        res.put("granted", granted);
        res.put("apiLevel", Build.VERSION.SDK_INT);
        call.resolve(res);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        if (AndroidCompatibility.isAtLeastAndroid11()) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                JSObject res = new JSObject();
                res.put("opened", true);
                call.resolve(res);
            } catch (Exception e) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(intent);
                    JSObject res = new JSObject();
                    res.put("opened", true);
                    call.resolve(res);
                } catch (Exception e2) {
                    call.reject("Failed to open storage settings: " + e2.getMessage(), e2);
                }
            }
        } else {
            JSObject res = new JSObject();
            res.put("opened", false);
            res.put("granted", true);
            call.resolve(res);
        }
    }

    // =========================================================
    // PHYSICAL SOURCE FILE RESOLUTION & RECYCLE BIN DIRECTORY
    // =========================================================

    private File getTrashDir() {
        File primaryDir = new File(Environment.getExternalStorageDirectory(), ".vidora_trash");
        if (!primaryDir.exists()) {
            try {
                primaryDir.mkdirs();
            } catch (Exception ignored) {}
        }
        if (primaryDir.exists() && primaryDir.canWrite()) {
            ensureNoMedia(primaryDir);
            return primaryDir;
        }

        File fallbackDir = new File(getContext().getExternalFilesDir(null), ".vidora_trash");
        if (!fallbackDir.exists()) {
            fallbackDir.mkdirs();
        }
        ensureNoMedia(fallbackDir);
        return fallbackDir;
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to move files to Recycle Bin. Please grant permission in Settings.");
                    return;
                }

                File srcFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                if (srcFile == null || !srcFile.exists()) {
                    call.reject("Source video file could not be found on device storage.");
                    return;
                }

                File trashDir = getTrashDir();
                String srcName = srcFile.getName();

                String trashId = "trash_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                String safeTrashFileName = trashId + "_" + srcName;
                File destFile = new File(trashDir, safeTrashFileName);

                boolean moved = moveFilePhysically(srcFile, destFile);
                if (!moved || !destFile.exists()) {
                    call.reject("Failed to move video to device Recycle Bin directory.");
                    return;
                }

                // Clean up original MediaStore entry so public apps/scanners no longer see it
                ContentResolver resolver = context.getContentResolver();
                if (uriStr != null && uriStr.startsWith("content://")) {
                    try {
                        resolver.delete(Uri.parse(uriStr), null, null);
                    } catch (Exception ignored) {}
                }
                if (idStr != null && !idStr.isEmpty()) {
                    try {
                        String cleanId = idStr.replace("device-", "").trim();
                        long mediaId = Long.parseLong(cleanId);
                        Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                            : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                        resolver.delete(baseUri, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(mediaId)});
                    } catch (Exception ignored) {}
                }

                // Broadcast scan to purge the old physical path from MediaStore
                try {
                    MediaScannerConnection.scanFile(context, new String[]{srcFile.getAbsolutePath()}, null, null);
                } catch (Exception ignored) {}

                // Clean up thumbnail cache
                try {
                    if (idStr != null) {
                        String cleanId = idStr.replace("device-", "").trim();
                        File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + cleanId + ".jpg");
                        if (cachedThumb.exists()) cachedThumb.delete();
                    }
                } catch (Exception ignored) {}

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("trashId", trashId);
                res.put("trashPath", destFile.getAbsolutePath());
                res.put("trashUri", Uri.fromFile(destFile).toString());
                res.put("originalPath", srcFile.getAbsolutePath());
                res.put("originalUri", uriStr != null ? uriStr : "");
                res.put("originalFolderName", folderName);
                res.put("originalFolderPath", srcFile.getParentFile() != null ? srcFile.getParentFile().getAbsolutePath() : folderPath);
                res.put("size", destFile.length());
                call.resolve(res);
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to move files to Recycle Bin. Please grant permission in Settings.");
                    return;
                }

                ContentResolver resolver = context.getContentResolver();
                File trashDir = getTrashDir();
                int count = 0;
                JSArray trashedVideos = new JSArray();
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
                        if (srcFile == null || !srcFile.exists()) continue;

                        String trashId = "trash_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                        File destFile = new File(trashDir, trashId + "_" + srcFile.getName());

                        if (moveFilePhysically(srcFile, destFile)) {
                            count++;
                            purgedPaths.add(srcFile.getAbsolutePath());

                            if (uriStr != null && uriStr.startsWith("content://")) {
                                try { resolver.delete(Uri.parse(uriStr), null, null); } catch (Exception ignored) {}
                            }
                            if (idStr != null && !idStr.isEmpty()) {
                                try {
                                    String cleanId = idStr.replace("device-", "").trim();
                                    long mediaId = Long.parseLong(cleanId);
                                    Uri baseUri = AndroidCompatibility.isAtLeastAndroid10()
                                        ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                                        : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                                    resolver.delete(baseUri, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(mediaId)});
                                } catch (Exception ignored) {}
                            }

                            JSObject trashedItem = new JSObject();
                            trashedItem.put("id", idStr != null ? idStr : trashId);
                            trashedItem.put("trashId", trashId);
                            trashedItem.put("trashPath", destFile.getAbsolutePath());
                            trashedItem.put("trashUri", Uri.fromFile(destFile).toString());
                            trashedItem.put("originalPath", srcFile.getAbsolutePath());
                            trashedItem.put("originalUri", uriStr != null ? uriStr : "");
                            trashedItem.put("originalFolderName", folderName);
                            trashedItem.put("originalFolderPath", srcFile.getParentFile() != null ? srcFile.getParentFile().getAbsolutePath() : folderPath);
                            trashedItem.put("size", destFile.length());
                            trashedVideos.put(trashedItem);
                        }
                    } catch (Exception ignored) {}
                }

                if (!purgedPaths.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(context, purgedPaths.toArray(new String[0]), null, null);
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", count);
                res.put("trashedVideos", trashedVideos);
                call.resolve(res);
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to restore files. Please grant permission in Settings.");
                    return;
                }

                if (trashPath == null || trashPath.trim().isEmpty()) {
                    call.reject("Missing trashPath");
                    return;
                }

                File trashFile = new File(trashPath.trim());
                if (!trashFile.exists()) {
                    call.reject("Trashed file not found on device storage: " + trashPath);
                    return;
                }

                File destDir = null;
                if (originalFolderPath != null && !originalFolderPath.trim().isEmpty()) {
                    destDir = new File(originalFolderPath.trim());
                } else if (originalPath != null && !originalPath.trim().isEmpty()) {
                    destDir = new File(originalPath.trim()).getParentFile();
                }

                if (destDir == null || (!destDir.exists() && !destDir.mkdirs())) {
                    destDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
                    if (originalFolderName != null && !originalFolderName.trim().isEmpty()) {
                        destDir = new File(destDir, originalFolderName.trim());
                    }
                    if (!destDir.exists()) {
                        destDir.mkdirs();
                    }
                }

                // Clean original filename (strip trash_<uuid>_ prefix if present)
                String originalName = trashFile.getName();
                if (originalName.startsWith("trash_") && originalName.length() > 19 && originalName.charAt(18) == '_') {
                    originalName = originalName.substring(19);
                }

                // Handle file collision in destination directory
                File destFile = new File(destDir, originalName);
                if (destFile.exists()) {
                    String baseName = originalName;
                    String ext = "";
                    int dot = originalName.lastIndexOf('.');
                    if (dot > 0) {
                        baseName = originalName.substring(0, dot);
                        ext = originalName.substring(dot);
                    }
                    int counter = 1;
                    while (destFile.exists()) {
                        destFile = new File(destDir, baseName + " (" + counter + ")" + ext);
                        counter++;
                    }
                }

                boolean moved = moveFilePhysically(trashFile, destFile);
                if (!moved || !destFile.exists()) {
                    call.reject("Failed to restore file back to: " + destFile.getAbsolutePath());
                    return;
                }

                final File finalDestFile = destFile;
                MediaScannerConnection.scanFile(
                    context,
                    new String[]{finalDestFile.getAbsolutePath()},
                    null,
                    (path, uri) -> {
                        JSObject res = new JSObject();
                        res.put("success", true);
                        res.put("restoredPath", path != null ? path : finalDestFile.getAbsolutePath());
                        res.put("restoredUri", uri != null ? uri.toString() : Uri.fromFile(finalDestFile).toString());
                        call.resolve(res);
                    }
                );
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to restore files. Please grant permission in Settings.");
                    return;
                }

                int count = 0;
                JSArray restoredVideos = new JSArray();
                ArrayList<String> scanPaths = new ArrayList<>();

                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        String trashPath = item.getString("trashPath");
                        String originalPath = item.getString("originalPath");
                        String originalFolderName = item.getString("originalFolderName");
                        String originalFolderPath = item.getString("originalFolderPath");

                        if (trashPath == null) continue;
                        File trashFile = new File(trashPath);
                        if (!trashFile.exists()) continue;

                        File destDir = null;
                        if (originalFolderPath != null && !originalFolderPath.trim().isEmpty()) {
                            destDir = new File(originalFolderPath.trim());
                        } else if (originalPath != null && !originalPath.trim().isEmpty()) {
                            destDir = new File(originalPath.trim()).getParentFile();
                        }

                        if (destDir == null || (!destDir.exists() && !destDir.mkdirs())) {
                            destDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
                            if (originalFolderName != null && !originalFolderName.trim().isEmpty()) {
                                destDir = new File(destDir, originalFolderName.trim());
                            }
                            if (!destDir.exists()) destDir.mkdirs();
                        }

                        String originalName = trashFile.getName();
                        if (originalName.startsWith("trash_") && originalName.length() > 19 && originalName.charAt(18) == '_') {
                            originalName = originalName.substring(19);
                        }

                        File destFile = new File(destDir, originalName);
                        if (destFile.exists()) {
                            String baseName = originalName;
                            String ext = "";
                            int dot = originalName.lastIndexOf('.');
                            if (dot > 0) {
                                baseName = originalName.substring(0, dot);
                                ext = originalName.substring(dot);
                            }
                            int counter = 1;
                            while (destFile.exists()) {
                                destFile = new File(destDir, baseName + " (" + counter + ")" + ext);
                                counter++;
                            }
                        }

                        if (moveFilePhysically(trashFile, destFile)) {
                            count++;
                            scanPaths.add(destFile.getAbsolutePath());

                            JSObject rItem = new JSObject();
                            rItem.put("id", item.getString("id"));
                            rItem.put("restoredPath", destFile.getAbsolutePath());
                            rItem.put("restoredUri", Uri.fromFile(destFile).toString());
                            restoredVideos.put(rItem);
                        }
                    } catch (Exception ignored) {}
                }

                if (!scanPaths.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(context, scanPaths.toArray(new String[0]), null, null);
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to delete videos from device storage. Please grant permission in Settings.");
                    return;
                }

                ContentResolver resolver = context.getContentResolver();

                // 1. Resolve target physical file on device (checks path, trash, or queries MediaStore)
                File targetFile = null;
                if (pathStr != null && !pathStr.trim().isEmpty()) {
                    File direct = new File(pathStr.trim());
                    if (direct.exists()) {
                        targetFile = direct;
                    }
                }
                if (targetFile == null) {
                    targetFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                }

                String deletedPath = targetFile != null ? targetFile.getAbsolutePath() : (pathStr != null ? pathStr : "");

                boolean physicalDeleted = false;
                // 2. Delete physical file directly from filesystem
                if (targetFile != null && targetFile.exists()) {
                    try {
                        physicalDeleted = targetFile.delete();
                    } catch (Exception ignored) {}
                }

                int mediaStoreDeleteRows = 0;
                // 3. Delete MediaStore row by URI
                if (uriStr != null && !uriStr.trim().isEmpty()) {
                    try {
                        Uri uri = Uri.parse(uriStr);
                        mediaStoreDeleteRows += resolver.delete(uri, null, null);
                    } catch (Exception ignored) {}
                }

                // 4. Delete MediaStore row by ID
                if (idStr != null && !idStr.trim().isEmpty()) {
                    try {
                        String cleanId = idStr.replace("device-", "").trim();
                        long id = Long.parseLong(cleanId);
                        Uri contentUri = AndroidCompatibility.isAtLeastAndroid10()
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                            : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                        mediaStoreDeleteRows += resolver.delete(contentUri, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(id)});
                    } catch (Exception ignored) {}
                }

                if (targetFile != null && targetFile.exists() && !physicalDeleted) {
                    try {
                        physicalDeleted = targetFile.delete();
                    } catch (Exception ignored) {}
                }

                boolean sourceExistsAfterDelete = (targetFile != null && targetFile.exists());
                if (sourceExistsAfterDelete) {
                    call.reject("Failed to delete physical video file (" + deletedPath + "). Ensure All Files Access permission is granted.");
                    return;
                }

                // 5. Broadcast to MediaScannerConnection so Android MediaStore drops the deleted path
                if (deletedPath != null && !deletedPath.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(context, new String[]{deletedPath}, null, null);
                    } catch (Exception ignored) {}
                }

                // 6. Delete cached thumbnail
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to delete videos from device storage. Please grant permission in Settings.");
                    return;
                }

                int deletedCount = 0;
                ContentResolver resolver = context.getContentResolver();
                ArrayList<String> deletedPaths = new ArrayList<>();

                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        String idStr = item.getString("id");
                        String uriStr = item.getString("uri");
                        String pathStr = item.getString("path");

                        File targetFile = null;
                        if (pathStr != null && !pathStr.trim().isEmpty()) {
                            File direct = new File(pathStr.trim());
                            if (direct.exists()) {
                                targetFile = direct;
                            }
                        }
                        if (targetFile == null) {
                            targetFile = resolvePhysicalSourceFile(context, pathStr, uriStr, idStr);
                        }

                        boolean fileDeleted = false;
                        if (targetFile != null && targetFile.exists()) {
                            try {
                                fileDeleted = targetFile.delete();
                            } catch (Exception ignored) {}
                        }

                        if (uriStr != null && !uriStr.trim().isEmpty()) {
                            try {
                                if (resolver.delete(Uri.parse(uriStr), null, null) > 0) {
                                    fileDeleted = true;
                                }
                            } catch (Exception ignored) {}
                        }

                        if (idStr != null && !idStr.trim().isEmpty()) {
                            try {
                                String cleanId = idStr.replace("device-", "").trim();
                                long id = Long.parseLong(cleanId);
                                Uri contentUri = AndroidCompatibility.isAtLeastAndroid10()
                                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                                if (resolver.delete(contentUri, MediaStore.Video.Media._ID + "=?", new String[]{String.valueOf(id)}) > 0) {
                                    fileDeleted = true;
                                }
                            } catch (Exception ignored) {}
                        }

                        if (targetFile != null && targetFile.exists()) {
                            fileDeleted = false;
                        }

                        if (fileDeleted) {
                            deletedCount++;
                            if (targetFile != null) {
                                deletedPaths.add(targetFile.getAbsolutePath());
                            } else if (pathStr != null && !pathStr.isEmpty()) {
                                deletedPaths.add(pathStr);
                            }
                            if (idStr != null) {
                                try {
                                    String cleanId = idStr.replace("device-", "").trim();
                                    File cachedThumb = new File(context.getCacheDir(), "video_thumbnails/thumb_" + cleanId + ".jpg");
                                    if (cachedThumb.exists()) cachedThumb.delete();
                                } catch (Exception ignored) {}
                            }
                        }
                    } catch (Exception ignored) {}
                }

                if (!deletedPaths.isEmpty()) {
                    try {
                        MediaScannerConnection.scanFile(context, deletedPaths.toArray(new String[0]), null, null);
                    } catch (Exception ignored) {}
                }

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("count", deletedCount);
                call.resolve(res);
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
                Context context = getContext();
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to empty Recycle Bin from device storage. Please grant permission in Settings.");
                    return;
                }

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

                // Also clean up any legacy .chaupal_trash directory if it exists
                try {
                    File legacyTrashDir = new File(Environment.getExternalStorageDirectory(), ".chaupal_trash");
                    if (legacyTrashDir.exists()) {
                        File[] legacyFiles = legacyTrashDir.listFiles();
                        if (legacyFiles != null) {
                            for (File f : legacyFiles) {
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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to rename videos on device storage. Please grant permission in Settings.");
                    return;
                }

                ContentResolver resolver = context.getContentResolver();
                Uri targetContentUri = null;
                long mediaStoreId = -1;
                String existingDataPath = pathStr;
                String existingDisplayName = null;

                // 1. Resolve content URI & ID
                if (uriStr != null && uriStr.startsWith("content://")) {
                    try {
                        targetContentUri = Uri.parse(uriStr);
                        mediaStoreId = ContentUris.parseId(targetContentUri);
                    } catch (Exception ignored) {}
                }

                if (mediaStoreId <= 0 && idStr != null && !idStr.trim().isEmpty()) {
                    try {
                        String cleanId = idStr.replace("device-", "").trim();
                        mediaStoreId = Long.parseLong(cleanId);
                        if (targetContentUri == null) {
                            targetContentUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, mediaStoreId);
                        }
                    } catch (Exception ignored) {}
                }

                // 2. Query MediaStore to inspect current file path & display name
                if (targetContentUri != null) {
                    try (Cursor cursor = resolver.query(
                            targetContentUri,
                            new String[]{
                                MediaStore.Video.Media._ID,
                                MediaStore.Video.Media.DISPLAY_NAME,
                                MediaStore.Video.Media.DATA
                            },
                            null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            int dataCol = cursor.getColumnIndex(MediaStore.Video.Media.DATA);
                            if (dataCol >= 0) {
                                String d = cursor.getString(dataCol);
                                if (d != null && !d.trim().isEmpty()) existingDataPath = d;
                            }
                            int nameCol = cursor.getColumnIndex(MediaStore.Video.Media.DISPLAY_NAME);
                            if (nameCol >= 0) {
                                existingDisplayName = cursor.getString(nameCol);
                            }
                        }
                    } catch (Exception ignored) {}
                }

                // If path provided but no targetContentUri, query by DATA
                if (targetContentUri == null && existingDataPath != null && !existingDataPath.trim().isEmpty()) {
                    try (Cursor cursor = resolver.query(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            new String[]{
                                MediaStore.Video.Media._ID,
                                MediaStore.Video.Media.DISPLAY_NAME
                            },
                            MediaStore.Video.Media.DATA + "=?",
                            new String[]{existingDataPath},
                            null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            int idCol = cursor.getColumnIndex(MediaStore.Video.Media._ID);
                            if (idCol >= 0) {
                                mediaStoreId = cursor.getLong(idCol);
                                targetContentUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, mediaStoreId);
                            }
                            int nameCol = cursor.getColumnIndex(MediaStore.Video.Media.DISPLAY_NAME);
                            if (nameCol >= 0) {
                                existingDisplayName = cursor.getString(nameCol);
                            }
                        }
                    } catch (Exception ignored) {}
                }

                // 3. Extract file extension
                String extension = ".mp4";
                if (existingDisplayName != null && existingDisplayName.contains(".")) {
                    extension = existingDisplayName.substring(existingDisplayName.lastIndexOf("."));
                } else if (existingDataPath != null && existingDataPath.contains(".")) {
                    extension = existingDataPath.substring(existingDataPath.lastIndexOf("."));
                }

                // Prepare clean title and filename with extension
                String finalDisplayName;
                String finalCleanTitle;
                if (newTitle.toLowerCase().endsWith(extension.toLowerCase())) {
                    finalDisplayName = newTitle;
                    finalCleanTitle = newTitle.substring(0, newTitle.length() - extension.length());
                } else {
                    finalCleanTitle = newTitle;
                    finalDisplayName = newTitle + extension;
                }

                boolean fileRenamed = false;
                File oldFile = existingDataPath != null ? new File(existingDataPath) : null;
                File newFile = null;

                // 4. Physical file rename on storage
                if (oldFile != null && oldFile.exists()) {
                    File parentDir = oldFile.getParentFile();
                    if (parentDir != null && parentDir.exists()) {
                        newFile = new File(parentDir, finalDisplayName);
                        if (!newFile.exists()) {
                            fileRenamed = oldFile.renameTo(newFile);
                        } else if (oldFile.getAbsolutePath().equalsIgnoreCase(newFile.getAbsolutePath())) {
                            fileRenamed = true;
                        }
                    }
                }

                // 5. Update MediaStore database entry
                boolean mediaStoreUpdated = false;
                ContentValues values = new ContentValues();
                values.put(MediaStore.Video.Media.DISPLAY_NAME, finalDisplayName);
                values.put(MediaStore.Video.Media.TITLE, finalCleanTitle);
                if (fileRenamed && newFile != null) {
                    values.put(MediaStore.Video.Media.DATA, newFile.getAbsolutePath());
                }

                if (targetContentUri != null) {
                    try {
                        int rows = resolver.update(targetContentUri, values, null, null);
                        if (rows > 0) {
                            mediaStoreUpdated = true;
                        }
                    } catch (Exception ignored) {}
                }

                if (!mediaStoreUpdated && mediaStoreId > 0) {
                    try {
                        int rows = resolver.update(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            values,
                            MediaStore.Video.Media._ID + "=?",
                            new String[]{String.valueOf(mediaStoreId)}
                        );
                        if (rows > 0) mediaStoreUpdated = true;
                    } catch (Exception ignored) {}
                }

                if (!mediaStoreUpdated && existingDataPath != null) {
                    try {
                        int rows = resolver.update(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            values,
                            MediaStore.Video.Media.DATA + "=?",
                            new String[]{existingDataPath}
                        );
                        if (rows > 0) mediaStoreUpdated = true;
                    } catch (Exception ignored) {}
                }

                // 6. Broadcast to MediaScannerConnection so Android indexes the new file
                try {
                    ArrayList<String> scanList = new ArrayList<>();
                    if (fileRenamed && newFile != null) scanList.add(newFile.getAbsolutePath());
                    if (oldFile != null) scanList.add(oldFile.getAbsolutePath());
                    if (existingDataPath != null && !scanList.contains(existingDataPath)) scanList.add(existingDataPath);

                    if (!scanList.isEmpty()) {
                        MediaScannerConnection.scanFile(
                            getContext(),
                            scanList.toArray(new String[0]),
                            null,
                            null
                        );
                    }
                } catch (Exception ignored) {}

                JSObject res = new JSObject();
                boolean overallSuccess = fileRenamed || mediaStoreUpdated;
                res.put("success", overallSuccess);
                res.put("renamed", overallSuccess);
                res.put("newTitle", finalCleanTitle);
                res.put("newDisplayName", finalDisplayName);
                if (newFile != null && fileRenamed) {
                    res.put("newPath", newFile.getAbsolutePath());
                }
                if (targetContentUri != null) {
                    res.put("newUri", targetContentUri.toString());
                }
                call.resolve(res);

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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to rename folders on device storage. Please grant permission in Settings.");
                    return;
                }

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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to move video files on device storage. Please grant permission in Settings.");
                    return;
                }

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
                if (AndroidCompatibility.isAtLeastAndroid11() && !Environment.isExternalStorageManager()) {
                    call.reject("All Files Access (Manage Storage) permission is required to delete folders from device storage. Please grant permission in Settings.");
                    return;
                }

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