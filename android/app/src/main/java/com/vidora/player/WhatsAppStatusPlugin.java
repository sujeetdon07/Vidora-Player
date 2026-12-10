package com.vidora.player;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Log;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSArray;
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
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Play-Policy-Compliant WhatsApp & WhatsApp Business Status Saver Plugin.
 * Uses Android Storage Access Framework (ACTION_OPEN_DOCUMENT_TREE) with persisted
 * read permissions on Android 11+ (plus legacy path support on Android 10),
 * caches thumbnails/previews locally for fast WebView rendering, and saves
 * statuses cleanly to MediaStore (Movies/Pictures -> Chaupal Statuses).
 */
@CapacitorPlugin(name = "WhatsAppStatus")
public class WhatsAppStatusPlugin extends Plugin {

    private static final String TAG = "WhatsAppStatusPlugin";
    private static final String PREFS_NAME = "vidora_wa_status_prefs";
    private static final String DURATION_PREFS_NAME = "vidora_wa_status_durations";
    private static final String KEY_WA_TREE_URI = "tree_uri_whatsapp";
    private static final String KEY_WAB_TREE_URI = "tree_uri_business";
    private static final String SAVED_ALBUM_NAME = "Chaupal Statuses";

    private ActivityResultLauncher<Intent> folderPickerLauncher = null;
    private PluginCall pendingAccessCall = null;
    private String pendingSource = "whatsapp";
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final ExecutorService thumbExecutor = Executors.newFixedThreadPool(4);
    private final ConcurrentHashMap<String, String> resolvedDirDocIdCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Object> inFlightThumbLocks = new ConcurrentHashMap<>();

    @Override
    public void load() {
        super.load();
        try {
            folderPickerLauncher = getBridge().registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    PluginCall call = pendingAccessCall;
                    String source = pendingSource;
                    pendingAccessCall = null;
                    if (call == null) return;

                    if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                        Uri treeUri = result.getData().getData();
                        if (treeUri != null) {
                            try {
                                int flags = result.getData().getFlags()
                                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                                if ((flags & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) {
                                    flags = Intent.FLAG_GRANT_READ_URI_PERMISSION;
                                }
                                getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
                                saveTreeUri(source, treeUri.toString());

                                JSObject res = new JSObject();
                                res.put("granted", true);
                                res.put("source", source);
                                res.put("uri", treeUri.toString());
                                call.resolve(res);
                                return;
                            } catch (Exception e) {
                                Log.w(TAG, "Failed to persist tree URI: " + e.getMessage());
                                call.reject("Could not persist folder permission: " + e.getMessage());
                                return;
                            }
                        }
                    }

                    JSObject res = new JSObject();
                    res.put("granted", false);
                    res.put("cancelled", true);
                    call.resolve(res);
                }
            );
        } catch (Exception e) {
            Log.e(TAG, "Failed to register SAF launcher: " + e.getMessage());
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
        thumbExecutor.shutdownNow();
    }

    @PluginMethod
    public void checkAccess(PluginCall call) {
        String source = normalizeSource(call.getString("source", "whatsapp"));
        boolean granted = isSourceAccessible(source);
        JSObject res = new JSObject();
        res.put("granted", granted);
        res.put("source", source);
        res.put("folderLabel", resolveFolderLabel(source));
        res.put("apiLevel", Build.VERSION.SDK_INT);
        call.resolve(res);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        boolean opened = AndroidCompatibility.openAppSettings(getActivity());
        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }

    private String resolveFolderLabel(String source) {
        Uri treeUri = getValidPersistedTreeUri(source);
        if (treeUri != null) {
            try {
                DocumentFile picked = DocumentFile.fromTreeUri(getContext(), treeUri);
                DocumentFile resolved = resolveStatusesDirectory(picked);
                if (resolved != null && resolved.getName() != null) {
                    return resolved.getName();
                }
                if (picked != null && picked.getName() != null) {
                    return picked.getName();
                }
            } catch (Exception ignored) {}
            return ".Statuses";
        }
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q && findLegacyStatusesDir(source) != null) {
            return ".Statuses";
        }
        return "";
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        String source = normalizeSource(call.getString("source", "whatsapp"));
        if (folderPickerLauncher == null) {
            call.reject("Folder picker is unavailable");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        pendingAccessCall = call;
        pendingSource = source;

        activity.runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                intent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                );
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Uri initialUri = buildInitialStatusUri(source);
                    if (initialUri != null) {
                        intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, initialUri);
                    }
                }
                folderPickerLauncher.launch(intent);
            } catch (Exception e) {
                pendingAccessCall = null;
                call.reject("Failed to open Android folder picker: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void revokeAccess(PluginCall call) {
        String source = normalizeSource(call.getString("source", "whatsapp"));
        String stored = getPrefs().getString(getPrefKey(source), null);
        if (stored != null) {
            try {
                getContext().getContentResolver().releasePersistableUriPermission(
                    Uri.parse(stored),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
            } catch (Exception ignored) {
            }
            getPrefs().edit().remove(getPrefKey(source)).apply();
        }
        JSObject res = new JSObject();
        res.put("success", true);
        call.resolve(res);
    }

    @PluginMethod
    public void listStatuses(PluginCall call) {
        String source = normalizeSource(call.getString("source", "whatsapp"));
        executor.execute(() -> {
            try {
                List<StatusEntry> entries = loadStatusEntries(source);
                Map<String, String> savedNames = querySavedStatusNames();

                Collections.sort(entries, (a, b) -> Long.compare(b.lastModified, a.lastModified));

                File cacheDir = new File(getContext().getCacheDir(), "wa_status_cache");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }
                SharedPreferences durPrefs = getDurationPrefs();

                JSArray items = new JSArray();
                for (StatusEntry entry : entries) {
                    boolean isVideo = entry.mimeType.startsWith("video/");
                    String thumbPath = "";
                    long durationMs = 0L;

                    // Metadata-first O(1) cache lookup: never block listing on MediaMetadataRetriever or bitmap decode
                    File expectedThumb = new File(cacheDir, entry.id + (isVideo ? "_thumb.jpg" : "_img.jpg"));
                    if (expectedThumb.exists() && expectedThumb.length() > 0) {
                        thumbPath = expectedThumb.getAbsolutePath();
                    }
                    if (isVideo) {
                        durationMs = durPrefs.getLong(entry.id, 0L);
                    }

                    JSObject obj = new JSObject();
                    obj.put("id", entry.id);
                    obj.put("name", entry.name);
                    obj.put("uri", entry.uri.toString());
                    obj.put("type", isVideo ? "video" : "image");
                    obj.put("mimeType", entry.mimeType);
                    obj.put("size", entry.size);
                    obj.put("lastModified", entry.lastModified);
                    obj.put("duration", durationMs / 1000.0);
                    obj.put("thumbnailPath", thumbPath);
                    obj.put("previewPath", thumbPath);
                    obj.put("source", source);
                    obj.put("isSaved", savedNames.containsKey(buildSavedLookupKey(entry.name)));
                    items.put(obj);
                }

                JSObject res = new JSObject();
                res.put("granted", isSourceAccessible(source));
                res.put("folderLabel", resolveFolderLabel(source));
                res.put("items", items);
                call.resolve(res);
                pruneStatusCache(cacheDir, 300);
            } catch (Exception e) {
                Log.e(TAG, "listStatuses failed: " + e.getMessage(), e);
                call.reject("Failed to load statuses: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getStatusThumbnail(PluginCall call) {
        String id = call.getString("id");
        String uriStr = call.getString("uri");
        String mimeType = call.getString("mimeType", "");
        String name = call.getString("name", "");
        if (id == null || uriStr == null || id.isEmpty() || uriStr.isEmpty()) {
            call.reject("Missing id or uri");
            return;
        }

        thumbExecutor.execute(() -> {
            Object lock = inFlightThumbLocks.computeIfAbsent(id, k -> new Object());
            try {
                File cacheDir = new File(getContext().getCacheDir(), "wa_status_cache");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }

                StatusEntry entry = new StatusEntry();
                entry.id = id;
                entry.name = name;
                entry.uri = Uri.parse(uriStr);
                entry.mimeType = mimeType != null ? mimeType : "";

                boolean isVideo = entry.mimeType.startsWith("video/");
                String thumbPath = "";
                long durationMs = 0L;

                synchronized (lock) {
                    if (isVideo) {
                        VideoMeta meta = getOrCreateVideoMeta(entry, cacheDir);
                        thumbPath = meta.thumbPath != null ? meta.thumbPath : "";
                        durationMs = meta.durationMs;
                    } else {
                        String imgCachePath = getOrCreateImageCache(entry, cacheDir);
                        thumbPath = imgCachePath != null ? imgCachePath : "";
                    }
                }

                JSObject res = new JSObject();
                res.put("id", id);
                res.put("thumbnailPath", thumbPath);
                res.put("previewPath", thumbPath);
                res.put("duration", durationMs / 1000.0);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to generate status thumbnail: " + e.getMessage());
            } finally {
                inFlightThumbLocks.remove(id, lock);
            }
        });
    }

    @PluginMethod
    public void listSavedStatuses(PluginCall call) {
        executor.execute(() -> {
            try {
                JSArray items = querySavedMediaStoreItems();
                JSObject res = new JSObject();
                res.put("items", items);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "listSavedStatuses failed: " + e.getMessage(), e);
                call.reject("Failed to list saved statuses: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveStatus(PluginCall call) {
        String uriStr = call.getString("uri");
        String fileName = call.getString("name");
        String mimeType = call.getString("mimeType", "");

        if (uriStr == null || uriStr.trim().isEmpty()) {
            call.reject("Missing source URI");
            return;
        }

        executor.execute(() -> {
            try {
                Uri sourceUri = Uri.parse(uriStr.trim());
                String resolvedMime = (mimeType != null && !mimeType.isEmpty())
                    ? mimeType
                    : guessMimeType(fileName, sourceUri);
                boolean isVideo = resolvedMime.startsWith("video/");
                String safeName = sanitizeDisplayName(fileName, isVideo);

                // Avoid duplicate copies if already saved under Chaupal Statuses
                Map<String, String> existing = querySavedStatusNames();
                String existingUri = existing.get(buildSavedLookupKey(safeName));
                if (existingUri != null) {
                    JSObject res = new JSObject();
                    res.put("success", true);
                    res.put("alreadySaved", true);
                    res.put("savedUri", existingUri);
                    res.put("name", safeName);
                    call.resolve(res);
                    return;
                }

                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    String relativeDir = (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                        + "/" + SAVED_ALBUM_NAME;
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir);
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                }

                Uri collection = isVideo
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);

                Uri destUri = resolver.insert(collection, values);
                if (destUri == null) {
                    call.reject("Unable to create MediaStore destination");
                    return;
                }

                try (InputStream in = openAnyInputStream(sourceUri);
                     OutputStream out = resolver.openOutputStream(destUri)) {
                    if (in == null || out == null) {
                        resolver.delete(destUri, null, null);
                        call.reject("Unable to stream status file");
                        return;
                    }
                    byte[] buf = new byte[16384];
                    int len;
                    while ((len = in.read(buf)) > 0) {
                        out.write(buf, 0, len);
                    }
                    out.flush();
                } catch (Exception ioEx) {
                    try {
                        resolver.delete(destUri, null, null);
                    } catch (Exception ignored) {
                    }
                    throw ioEx;
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues publish = new ContentValues();
                    publish.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(destUri, publish, null, null);
                }

                String savedId = "saved_" + (isVideo ? "v_" : "i_") + destUri.getLastPathSegment();
                JSObject res = new JSObject();
                res.put("success", true);
                res.put("alreadySaved", false);
                res.put("savedUri", destUri.toString());
                res.put("savedId", savedId);
                res.put("name", safeName);
                res.put("mimeType", resolvedMime);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "saveStatus failed: " + e.getMessage(), e);
                call.reject("Failed to save status: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteSavedStatus(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.trim().isEmpty()) {
            call.reject("Missing URI");
            return;
        }
        executor.execute(() -> {
            try {
                int deleted = getContext().getContentResolver().delete(Uri.parse(uriStr.trim()), null, null);
                JSObject res = new JSObject();
                res.put("success", deleted > 0);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to delete saved status: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void shareStatus(PluginCall call) {
        String uriStr = call.getString("uri");
        String previewPath = call.getString("previewPath");
        String mimeType = call.getString("mimeType", "*/*");
        String title = call.getString("title", "Share Status");

        if ((uriStr == null || uriStr.isEmpty()) && (previewPath == null || previewPath.isEmpty())) {
            call.reject("Missing URI to share");
            return;
        }

        try {
            Uri shareUri = null;
            if (uriStr != null && uriStr.startsWith("content://")) {
                shareUri = Uri.parse(uriStr);
            } else if (uriStr != null && uriStr.startsWith("file://")) {
                File f = new File(Uri.parse(uriStr).getPath());
                shareUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    f
                );
            } else if (previewPath != null && !previewPath.isEmpty()) {
                File f = new File(previewPath);
                if (f.exists()) {
                    shareUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        f
                    );
                }
            }

            if (shareUri == null) {
                call.reject("Unable to prepare shareable URI");
                return;
            }

            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "*/*");
            shareIntent.putExtra(Intent.EXTRA_STREAM, shareUri);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);

            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to share status: " + e.getMessage());
        }
    }

    // =========================================================
    // INTERNAL HELPERS
    // =========================================================

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private String normalizeSource(String raw) {
        return "business".equalsIgnoreCase(raw) ? "business" : "whatsapp";
    }

    private String getPrefKey(String source) {
        return "business".equals(source) ? KEY_WAB_TREE_URI : KEY_WA_TREE_URI;
    }

    private void saveTreeUri(String source, String uri) {
        getPrefs().edit().putString(getPrefKey(source), uri).apply();
    }

    private boolean isSourceAccessible(String source) {
        Uri persisted = getValidPersistedTreeUri(source);
        if (persisted != null) {
            return true;
        }
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            File legacyDir = findLegacyStatusesDir(source);
            return legacyDir != null && legacyDir.exists() && legacyDir.canRead();
        }
        return false;
    }

    private Uri getValidPersistedTreeUri(String source) {
        String stored = getPrefs().getString(getPrefKey(source), null);
        if (stored == null || stored.isEmpty()) return null;
        try {
            List<UriPermission> perms = getContext().getContentResolver().getPersistedUriPermissions();
            for (UriPermission perm : perms) {
                if (perm.getUri().toString().equals(stored) && perm.isReadPermission()) {
                    return perm.getUri();
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private Uri buildInitialStatusUri(String source) {
        String[] candidates = "business".equals(source)
            ? new String[]{
                "primary:Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses",
                "primary:Android/media/com.whatsapp.w4b/WhatsApp Business/Media",
                "primary:Android/media/com.whatsapp.w4b",
                "primary:Android/media"
            }
            : new String[]{
                "primary:Android/media/com.whatsapp/WhatsApp/Media/.Statuses",
                "primary:Android/media/com.whatsapp/WhatsApp/Media",
                "primary:Android/media/com.whatsapp",
                "primary:Android/media"
            };

        File extRoot = Environment.getExternalStorageDirectory();
        String[] fsCheck = "business".equals(source)
            ? new String[]{
                "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses",
                "Android/media/com.whatsapp.w4b/WhatsApp Business/Media",
                "Android/media/com.whatsapp.w4b",
                "Android/media"
            }
            : new String[]{
                "Android/media/com.whatsapp/WhatsApp/Media/.Statuses",
                "Android/media/com.whatsapp/WhatsApp/Media",
                "Android/media/com.whatsapp",
                "Android/media"
            };

        for (int i = 0; i < fsCheck.length; i++) {
            File f = new File(extRoot, fsCheck[i]);
            if (f.exists() || i == fsCheck.length - 1) {
                return DocumentsContract.buildDocumentUri(
                    "com.android.externalstorage.documents",
                    candidates[i]
                );
            }
        }
        return DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents",
            candidates[candidates.length - 1]
        );
    }

    private File findLegacyStatusesDir(String source) {
        File ext = Environment.getExternalStorageDirectory();
        String[] paths = "business".equals(source)
            ? new String[]{
                "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses",
                "WhatsApp Business/Media/.Statuses"
            }
            : new String[]{
                "Android/media/com.whatsapp/WhatsApp/Media/.Statuses",
                "WhatsApp/Media/.Statuses"
            };
        for (String rel : paths) {
            File dir = new File(ext, rel);
            if (dir.exists() && dir.isDirectory()) {
                return dir;
            }
        }
        return null;
    }

    private List<StatusEntry> loadStatusEntries(String source) {
        List<StatusEntry> result = new ArrayList<>();
        Uri treeUri = getValidPersistedTreeUri(source);
        if (treeUri != null) {
            String treeKey = treeUri.toString();
            String statusesDocId = resolvedDirDocIdCache.get(treeKey);
            if (statusesDocId == null) {
                DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
                DocumentFile statusesDir = resolveStatusesDirectory(root);
                if (statusesDir != null && statusesDir.isDirectory()) {
                    try {
                        statusesDocId = DocumentsContract.getDocumentId(statusesDir.getUri());
                        if (statusesDocId != null) {
                            resolvedDirDocIdCache.put(treeKey, statusesDocId);
                        }
                    } catch (Exception ignored) {}
                }
            }

            if (statusesDocId != null) {
                Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, statusesDocId);
                String[] projection = new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                };
                try (Cursor cursor = getContext().getContentResolver().query(childrenUri, projection, null, null, null)) {
                    if (cursor != null) {
                        int docIdCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                        int nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                        int mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                        int sizeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
                        int modCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);

                        while (cursor.moveToNext()) {
                            String docId = docIdCol >= 0 ? cursor.getString(docIdCol) : null;
                            String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                            String rawMime = mimeCol >= 0 ? cursor.getString(mimeCol) : null;
                            if (docId == null || name == null || name.startsWith(".")) continue;
                            if (DocumentsContract.Document.MIME_TYPE_DIR.equals(rawMime)) continue;
                            String mime = resolveSupportedMime(name, rawMime);
                            if (mime == null) continue;

                            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                            StatusEntry entry = new StatusEntry();
                            entry.id = hashString(docUri.toString());
                            entry.name = name;
                            entry.uri = docUri;
                            entry.mimeType = mime;
                            entry.size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                            entry.lastModified = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                            result.add(entry);
                        }
                        return result;
                    }
                } catch (Exception e) {
                    resolvedDirDocIdCache.remove(treeKey);
                    Log.w(TAG, "Fast child query fallback to DocumentFile: " + e.getMessage());
                }
            }

            // Fallback path if direct child cursor was unavailable
            DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
            DocumentFile statusesDir = resolveStatusesDirectory(root);
            if (statusesDir != null && statusesDir.isDirectory()) {
                for (DocumentFile file : statusesDir.listFiles()) {
                    if (file == null || !file.isFile()) continue;
                    String name = file.getName();
                    if (name == null || name.startsWith(".")) continue;
                    String mime = resolveSupportedMime(name, file.getType());
                    if (mime == null) continue;
                    StatusEntry entry = new StatusEntry();
                    entry.id = hashString(file.getUri().toString());
                    entry.name = name;
                    entry.uri = file.getUri();
                    entry.mimeType = mime;
                    entry.size = file.length();
                    entry.lastModified = file.lastModified();
                    result.add(entry);
                }
            }
            return result;
        }

        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            File legacyDir = findLegacyStatusesDir(source);
            if (legacyDir != null && legacyDir.exists() && legacyDir.isDirectory()) {
                File[] files = legacyDir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        if (f == null || !f.isFile()) continue;
                        String name = f.getName();
                        if (name.startsWith(".")) continue;
                        String mime = resolveSupportedMime(name, null);
                        if (mime == null) continue;
                        StatusEntry entry = new StatusEntry();
                        entry.id = hashString(f.getAbsolutePath());
                        entry.name = name;
                        entry.uri = Uri.fromFile(f);
                        entry.mimeType = mime;
                        entry.size = f.length();
                        entry.lastModified = f.lastModified();
                        result.add(entry);
                    }
                }
            }
        }
        return result;
    }

    /**
     * If user selected a parent directory such as Media/ or WhatsApp/, walk down to .Statuses automatically.
     */
    private DocumentFile resolveStatusesDirectory(DocumentFile picked) {
        if (picked == null) return null;
        String name = picked.getName();
        if (".Statuses".equals(name)) {
            return picked;
        }
        DocumentFile directStatuses = picked.findFile(".Statuses");
        if (directStatuses != null && directStatuses.isDirectory()) {
            return directStatuses;
        }
        DocumentFile media = picked.findFile("Media");
        if (media != null && media.isDirectory()) {
            DocumentFile nested = media.findFile(".Statuses");
            if (nested != null && nested.isDirectory()) {
                return nested;
            }
        }
        for (String sub : new String[]{"WhatsApp", "WhatsApp Business"}) {
            DocumentFile appDir = picked.findFile(sub);
            if (appDir != null && appDir.isDirectory()) {
                DocumentFile appMedia = appDir.findFile("Media");
                if (appMedia != null && appMedia.isDirectory()) {
                    DocumentFile nested = appMedia.findFile(".Statuses");
                    if (nested != null && nested.isDirectory()) {
                        return nested;
                    }
                }
            }
        }
        return picked;
    }

    private String resolveSupportedMime(String fileName, String rawMime) {
        String lower = fileName != null ? fileName.toLowerCase(Locale.US) : "";
        if (lower.endsWith(".mp4") || lower.endsWith(".mkv") || lower.endsWith(".3gp") || lower.endsWith(".webm")) {
            return (rawMime != null && rawMime.startsWith("video/")) ? rawMime : "video/mp4";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".webp")) {
            return "image/webp";
        }
        if (rawMime != null && (rawMime.startsWith("video/") || rawMime.startsWith("image/"))) {
            return rawMime;
        }
        return null;
    }

    private String guessMimeType(String fileName, Uri uri) {
        String mime = getContext().getContentResolver().getType(uri);
        String resolved = resolveSupportedMime(fileName != null ? fileName : uri.getLastPathSegment(), mime);
        return resolved != null ? resolved : "video/mp4";
    }

    private String sanitizeDisplayName(String fileName, boolean isVideo) {
        String base = (fileName != null && !fileName.trim().isEmpty())
            ? fileName.trim()
            : ("WA_Status_" + System.currentTimeMillis() + (isVideo ? ".mp4" : ".jpg"));
        return base.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    private String buildSavedLookupKey(String name) {
        return name == null ? "" : name.trim().toLowerCase(Locale.US);
    }

    private InputStream openAnyInputStream(Uri uri) throws Exception {
        if ("file".equalsIgnoreCase(uri.getScheme()) && uri.getPath() != null) {
            return new FileInputStream(new File(uri.getPath()));
        }
        return getContext().getContentResolver().openInputStream(uri);
    }

    private Map<String, String> querySavedStatusNames() {
        Map<String, String> map = new HashMap<>();
        querySavedCollection(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, map, null);
        querySavedCollection(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, map, null);
        return map;
    }

    private JSArray querySavedMediaStoreItems() {
        List<JSObject> combined = new ArrayList<>();
        Map<String, String> ignored = new HashMap<>();
        querySavedCollection(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, ignored, combined);
        querySavedCollection(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ignored, combined);

        Collections.sort(combined, (a, b) -> {
            long ta = a.optLong("lastModified", 0L);
            long tb = b.optLong("lastModified", 0L);
            return Long.compare(tb, ta);
        });

        JSArray out = new JSArray();
        for (JSObject o : combined) {
            out.put(o);
        }
        return out;
    }

    private void querySavedCollection(Uri collection, Map<String, String> nameMap, List<JSObject> outList) {
        ContentResolver resolver = getContext().getContentResolver();
        boolean isVideo = collection.equals(MediaStore.Video.Media.EXTERNAL_CONTENT_URI);
        List<String> projList = new ArrayList<>();
        projList.add(MediaStore.MediaColumns._ID);
        projList.add(MediaStore.MediaColumns.DISPLAY_NAME);
        projList.add(MediaStore.MediaColumns.MIME_TYPE);
        projList.add(MediaStore.MediaColumns.SIZE);
        projList.add(MediaStore.MediaColumns.DATE_MODIFIED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projList.add(MediaStore.MediaColumns.RELATIVE_PATH);
        } else {
            projList.add(MediaStore.MediaColumns.DATA);
        }
        if (isVideo) {
            projList.add(MediaStore.Video.VideoColumns.DURATION);
        }

        String selection = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?"
            : MediaStore.MediaColumns.DATA + " LIKE ?";
        String[] selectionArgs = new String[]{"%" + SAVED_ALBUM_NAME + "%"};

        File cacheDir = outList != null ? new File(getContext().getCacheDir(), "wa_status_cache") : null;
        if (cacheDir != null && !cacheDir.exists()) {
            cacheDir.mkdirs();
        }

        try (Cursor cursor = resolver.query(
            collection,
            projList.toArray(new String[0]),
            selection,
            selectionArgs,
            MediaStore.MediaColumns.DATE_MODIFIED + " DESC"
        )) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID);
            int nameCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME);
            int mimeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE);
            int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE);
            int modCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED);
            int durCol = isVideo ? cursor.getColumnIndex(MediaStore.Video.VideoColumns.DURATION) : -1;

            while (cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                String name = cursor.getString(nameCol);
                Uri contentUri = ContentUris.withAppendedId(collection, id);
                nameMap.put(buildSavedLookupKey(name), contentUri.toString());

                if (outList != null) {
                    String mime = cursor.getString(mimeCol);
                    long size = cursor.getLong(sizeCol);
                    long modifiedMs = cursor.getLong(modCol) * 1000L;
                    long durationMs = (durCol >= 0) ? cursor.getLong(durCol) : 0L;

                    StatusEntry entry = new StatusEntry();
                    entry.id = "saved_" + (isVideo ? "v_" : "i_") + id;
                    entry.name = name != null ? name : ("status_" + id);
                    entry.uri = contentUri;
                    entry.mimeType = mime != null ? mime : (isVideo ? "video/mp4" : "image/jpeg");
                    entry.size = size;
                    entry.lastModified = modifiedMs;

                    // Fast cache check for saved items: never block cursor scan on MediaMetadataRetriever or bitmap decode
                    File expectedThumb = new File(cacheDir, entry.id + (isVideo ? "_thumb.jpg" : "_img.jpg"));
                    String previewPath = (expectedThumb.exists() && expectedThumb.length() > 0)
                        ? expectedThumb.getAbsolutePath()
                        : "";
                    if (isVideo && durationMs <= 0) {
                        durationMs = getDurationPrefs().getLong(entry.id, 0L);
                    }

                    JSObject obj = new JSObject();
                    obj.put("id", entry.id);
                    obj.put("name", entry.name);
                    obj.put("uri", contentUri.toString());
                    obj.put("type", isVideo ? "video" : "image");
                    obj.put("mimeType", entry.mimeType);
                    obj.put("size", size);
                    obj.put("lastModified", modifiedMs);
                    obj.put("duration", durationMs / 1000.0);
                    obj.put("thumbnailPath", previewPath);
                    obj.put("previewPath", previewPath);
                    obj.put("isSaved", true);
                    outList.add(obj);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "querySavedCollection error: " + e.getMessage());
        }
    }

    private SharedPreferences getDurationPrefs() {
        return getContext().getSharedPreferences(DURATION_PREFS_NAME, Context.MODE_PRIVATE);
    }

    private VideoMeta getOrCreateVideoMeta(StatusEntry entry, File cacheDir) {
        VideoMeta meta = new VideoMeta();
        File thumbFile = new File(cacheDir, entry.id + "_thumb.jpg");
        if (thumbFile.exists() && thumbFile.length() > 0) {
            meta.thumbPath = thumbFile.getAbsolutePath();
        }
        SharedPreferences durPrefs = getDurationPrefs();
        meta.durationMs = durPrefs.getLong(entry.id, 0L);
        if (meta.thumbPath != null && meta.durationMs > 0) {
            return meta;
        }

        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            if ("file".equalsIgnoreCase(entry.uri.getScheme()) && entry.uri.getPath() != null) {
                retriever.setDataSource(entry.uri.getPath());
            } else {
                retriever.setDataSource(getContext(), entry.uri);
            }
            if (meta.durationMs <= 0) {
                String durStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                if (durStr != null) {
                    meta.durationMs = Long.parseLong(durStr);
                    if (meta.durationMs > 0) {
                        durPrefs.edit().putLong(entry.id, meta.durationMs).apply();
                    }
                }
            }
            if (meta.thumbPath == null) {
                Bitmap bmp = retriever.getFrameAtTime(200_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if (bmp == null) {
                    bmp = retriever.getFrameAtTime(0L);
                }
                if (bmp != null) {
                    Bitmap scaled = scaleBitmap(bmp, 480);
                    File tempFile = new File(cacheDir, entry.id + "_thumb.tmp");
                    try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                        scaled.compress(Bitmap.CompressFormat.JPEG, 80, fos);
                    }
                    if (!tempFile.renameTo(thumbFile)) {
                        try (FileOutputStream fos = new FileOutputStream(thumbFile)) {
                            scaled.compress(Bitmap.CompressFormat.JPEG, 80, fos);
                        }
                        tempFile.delete();
                    }
                    if (scaled != bmp) scaled.recycle();
                    bmp.recycle();
                    meta.thumbPath = thumbFile.getAbsolutePath();
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Video thumb failed for " + entry.name + ": " + e.getMessage());
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
            }
        }
        return meta;
    }

    private String getOrCreateImageCache(StatusEntry entry, File cacheDir) {
        File outFile = new File(cacheDir, entry.id + "_img.jpg");
        if (outFile.exists() && outFile.length() > 0) {
            return outFile.getAbsolutePath();
        }
        try {
            BitmapFactory.Options boundsOpts = new BitmapFactory.Options();
            boundsOpts.inJustDecodeBounds = true;
            try (InputStream boundsStream = openAnyInputStream(entry.uri)) {
                if (boundsStream == null) return null;
                BitmapFactory.decodeStream(boundsStream, null, boundsOpts);
            }

            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = calculateInSampleSize(boundsOpts.outWidth, boundsOpts.outHeight, 720, 720);
            decodeOpts.inPreferredConfig = Bitmap.Config.RGB_565;

            Bitmap decoded;
            try (InputStream decodeStream = openAnyInputStream(entry.uri)) {
                if (decodeStream == null) return null;
                decoded = BitmapFactory.decodeStream(decodeStream, null, decodeOpts);
            }
            if (decoded == null) return null;
            Bitmap scaled = scaleBitmap(decoded, 720);
            File tempFile = new File(cacheDir, entry.id + "_img.tmp");
            try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                scaled.compress(Bitmap.CompressFormat.JPEG, 82, fos);
            }
            if (!tempFile.renameTo(outFile)) {
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    scaled.compress(Bitmap.CompressFormat.JPEG, 82, fos);
                }
                tempFile.delete();
            }
            if (scaled != decoded) scaled.recycle();
            decoded.recycle();
            return outFile.getAbsolutePath();
        } catch (Exception e) {
            Log.w(TAG, "Image cache failed for " + entry.name + ": " + e.getMessage());
            return null;
        }
    }

    private static int calculateInSampleSize(int rawWidth, int rawHeight, int reqWidth, int reqHeight) {
        int inSampleSize = 1;
        if (rawHeight > reqHeight || rawWidth > reqWidth) {
            int halfHeight = rawHeight / 2;
            int halfWidth = rawWidth / 2;
            while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
                inSampleSize *= 2;
            }
        }
        return Math.max(1, inSampleSize);
    }

    private void pruneStatusCache(File cacheDir, int maxFiles) {
        try {
            if (cacheDir == null || !cacheDir.isDirectory()) return;
            File[] files = cacheDir.listFiles();
            if (files == null || files.length <= maxFiles) return;
            java.util.Arrays.sort(files, java.util.Comparator.comparingLong(File::lastModified));
            int toDelete = files.length - maxFiles;
            for (int i = 0; i < toDelete; i++) {
                try {
                    files[i].delete();
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
    }

    private Bitmap scaleBitmap(Bitmap src, int maxDim) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= maxDim && h <= maxDim) return src;
        float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
        int nw = Math.max(1, Math.round(w * ratio));
        int nh = Math.max(1, Math.round(h * ratio));
        return Bitmap.createScaledBitmap(src, nw, nh, true);
    }

    private String hashString(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] digest = md.digest(input.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(input.hashCode());
        }
    }

    private static class StatusEntry {
        String id;
        String name;
        Uri uri;
        String mimeType;
        long size;
        long lastModified;
    }

    private static class VideoMeta {
        String thumbPath;
        long durationMs;
    }
}
