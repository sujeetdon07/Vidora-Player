package com.chaupal.player;

import android.Manifest;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.content.pm.PackageManager;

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

    @PluginMethod
    public void scanVideos(PluginCall call) {

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {

            if (!hasFullVideoPermission()) {

                requestPermissionForAlias(
                    "videos",
                    call,
                    "videoPermissionCallback"
                );

                return;
            }

        } else {

            if (!hasPermission("legacyVideos")) {

                requestPermissionForAlias(
                    "legacyVideos",
                    call,
                    "videoPermissionCallback"
                );

                return;
            }
        }

        performVideoScan(call);
    }

    @PermissionCallback
    private void videoPermissionCallback(PluginCall call) {

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {

            if (!hasFullVideoPermission()) {

                call.reject(
                    "Full video library permission was not granted."
                );

                return;
            }

        } else {

            if (!hasPermission("legacyVideos")) {

                call.reject(
                    "Video library permission was not granted."
                );

                return;
            }
        }

        performVideoScan(call);
    }

    private void performVideoScan(PluginCall call) {

        try {

            ContentResolver resolver =
                getContext().getContentResolver();

            Uri collection;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {

                collection =
                    MediaStore.Video.Media.getContentUri(
                        MediaStore.VOLUME_EXTERNAL
                    );

            } else {

                collection =
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            }

            String pathColumnName =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        ? MediaStore.Video.Media.RELATIVE_PATH
        : MediaStore.Video.Media.DATA;

String bucketColumnName =
    MediaStore.Video.Media.BUCKET_DISPLAY_NAME;
            String[] projection = {

                MediaStore.Video.Media._ID,

                MediaStore.Video.Media.DISPLAY_NAME,

                MediaStore.Video.Media.DURATION,

                MediaStore.Video.Media.SIZE,

                MediaStore.Video.Media.WIDTH,

                MediaStore.Video.Media.HEIGHT,

                MediaStore.Video.Media.MIME_TYPE,

                pathColumnName,

bucketColumnName
            };

            String sortOrder =
                MediaStore.Video.Media.DATE_ADDED + " DESC";

            Cursor cursor =
                resolver.query(
                    collection,
                    projection,
                    null,
                    null,
                    sortOrder
                );

            JSArray videos =
                new JSArray();

            if (cursor == null) {

                JSObject result =
                    new JSObject();

                result.put(
                    "videos",
                    videos
                );

                result.put(
                    "count",
                    0
                );

                call.resolve(result);

                return;
            }

            try {

                int idColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media._ID
                    );

                int nameColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.DISPLAY_NAME
                    );

                int durationColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.DURATION
                    );

                int sizeColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.SIZE
                    );

                int widthColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.WIDTH
                    );

                int heightColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.HEIGHT
                    );

                int mimeColumn =
                    cursor.getColumnIndexOrThrow(
                        MediaStore.Video.Media.MIME_TYPE
                    );

                int pathColumn =
                    cursor.getColumnIndexOrThrow(
                        pathColumnName
                    );

                int bucketColumn =
    cursor.getColumnIndex(
        bucketColumnName
    );    

                while (cursor.moveToNext()) {

                    long id =
                        cursor.getLong(idColumn);

                    String name =
                        cursor.getString(nameColumn);

                    long duration =
                        cursor.getLong(durationColumn);

                    long size =
                        cursor.getLong(sizeColumn);

                    int width =
                        cursor.getInt(widthColumn);

                    int height =
                        cursor.getInt(heightColumn);

                    String mimeType =
                        cursor.getString(mimeColumn);

                    String folderPath =
                        cursor.getString(pathColumn);

                    if (folderPath == null) {
                        folderPath = "";
                    }

                    String bucketName = "";

if (bucketColumn >= 0) {
    bucketName =
        cursor.getString(bucketColumn);

    if (bucketName == null) {
        bucketName = "";
    }
}

                    Uri videoUri =
                        Uri.withAppendedPath(
                            collection,
                            String.valueOf(id)
                        );

                    String folderName = "";
                    if (bucketName != null && !bucketName.trim().isEmpty()) {
                        folderName = bucketName.trim();
                    } else {
                        folderName = extractFolderName(folderPath, name);
                    }
                    if (folderName.isEmpty()) {
                        folderName = "Other";
                    }
                    String category = folderName;

                    JSObject video =
                        new JSObject();

                    video.put(
                        "id",
                        String.valueOf(id)
                    );

                    video.put(
                        "name",
                        name
                    );

                    video.put(
                        "uri",
                        videoUri.toString()
                    );

                    video.put(
                        "duration",
                        duration
                    );

                    video.put(
                        "size",
                        size
                    );

                    video.put(
                        "width",
                        width
                    );

                    video.put(
                        "height",
                        height
                    );

                    video.put(
                        "mimeType",
                        mimeType
                    );

                    video.put(
                        "path",
                        folderPath
                    );

                    video.put(
                        "category",
                        category
                    );

                    video.put(
                        "folderName",
                        folderName
                    );

                    video.put(
                        "folderPath",
                        folderPath
                    );

                    videos.put(video);
                }

            } finally {

                cursor.close();
            }

            JSObject result =
                new JSObject();

            result.put(
                "videos",
                videos
            );

            result.put(
                "count",
                videos.length()
            );

            call.resolve(result);

        } catch (Exception error) {

            call.reject(
                "Failed to scan device videos.",
                error
            );
        }
    }

    private boolean hasFullVideoPermission() {

        if (
            Build.VERSION.SDK_INT >=
            Build.VERSION_CODES.TIRAMISU
        ) {

            return getContext().checkSelfPermission(
                Manifest.permission.READ_MEDIA_VIDEO
            ) == PackageManager.PERMISSION_GRANTED;
        }

        if (
            Build.VERSION.SDK_INT >=
            Build.VERSION_CODES.M
        ) {

            return getContext().checkSelfPermission(
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED;
        }

        return true;
    }

    private String extractFolderName(
        String path,
        String fileName
    ) {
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