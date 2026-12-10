package com.vidora.player;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaConstants;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Phase 6: MediaLibraryService browser, search & queue-resolution engine for Android Auto
 * and cold-start playback resumption.
 *
 * Uses one single MediaStore + SharedPreferences library view shared cleanly with MusicPlaybackService
 * without introducing any second playback engine or requiring broad storage permissions.
 */
@OptIn(markerClass = UnstableApi.class)
public final class MusicLibraryBrowserHelper {

    private static final String TAG = "MusicLibraryBrowser";

    public static final String ROOT_ID = "root";
    public static final String NODE_RECENT = "node_recent";
    public static final String NODE_SONGS = "node_songs";
    public static final String NODE_ALBUMS = "node_albums";
    public static final String NODE_ARTISTS = "node_artists";
    public static final String NODE_GENRES = "node_genres";
    public static final String NODE_PLAYLISTS = "node_playlists";
    public static final String NODE_FAVORITES = "node_favorites";

    public static final String PREFIX_ALBUM = "album:";
    public static final String PREFIX_ARTIST = "artist:";
    public static final String PREFIX_GENRE = "genre:";
    public static final String PREFIX_PLAYLIST = "playlist:";
    public static final String PREFIX_TRACK = "track|";

    public static final String KEY_AUTO_FAVORITES_JSON = "auto_favorites_json";
    public static final String KEY_AUTO_PLAYLISTS_JSON = "auto_playlists_json";
    public static final String KEY_AUTO_RECENT_IDS_JSON = "auto_recent_ids_json";

    public static final class LibraryTrack {
        public final String id;
        public final String title;
        public final String artist;
        public final String album;
        public final long albumId;
        public final String genre;
        public final long durationMs;
        public final long size;
        public final String mimeType;
        public final String uri;
        public final String path;
        public final String folderName;
        public final String folderPath;
        public final long dateAdded;
        public final String artworkPath;

        public LibraryTrack(
            String id,
            String title,
            String artist,
            String album,
            long albumId,
            String genre,
            long durationMs,
            long size,
            String mimeType,
            String uri,
            String path,
            String folderName,
            String folderPath,
            long dateAdded,
            String artworkPath
        ) {
            this.id = id != null ? id : "";
            this.title = title != null ? title : "Unknown Track";
            this.artist = artist != null ? artist : "Unknown Artist";
            this.album = album != null ? album : "Unknown Album";
            this.albumId = albumId;
            this.genre = genre != null ? genre : "";
            this.durationMs = Math.max(0L, durationMs);
            this.size = Math.max(0L, size);
            this.mimeType = mimeType != null ? mimeType : "audio/mpeg";
            this.uri = uri != null ? uri : "";
            this.path = path != null ? path : "";
            this.folderName = folderName != null ? folderName : "Music";
            this.folderPath = folderPath != null ? folderPath : "";
            this.dateAdded = Math.max(0L, dateAdded);
            this.artworkPath = artworkPath != null ? artworkPath : "";
        }

        public JSONObject toQueueDescriptor() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("id", id);
                obj.put("title", title);
                obj.put("artist", artist);
                obj.put("album", album);
                obj.put("albumId", albumId);
                obj.put("duration", durationMs / 1000.0);
                obj.put("size", size);
                obj.put("mimeType", mimeType);
                obj.put("uri", uri);
                obj.put("path", path);
                obj.put("folderName", folderName);
                obj.put("folderPath", folderPath);
                obj.put("dateAdded", dateAdded);
                if (!genre.isEmpty()) obj.put("genre", genre);
                if (!artworkPath.isEmpty()) obj.put("artworkPath", artworkPath);
            } catch (Exception ignored) {}
            return obj;
        }
    }

    public static final class SyncedPlaylist {
        public final String id;
        public final String name;
        public final List<String> trackIds;

        public SyncedPlaylist(String id, String name, List<String> trackIds) {
            this.id = id;
            this.name = name;
            this.trackIds = trackIds;
        }
    }

    public static final class ResolvedPlaybackRequest {
        public final List<JSONObject> queueDescriptors;
        public final int startIndex;

        public ResolvedPlaybackRequest(List<JSONObject> queueDescriptors, int startIndex) {
            this.queueDescriptors = queueDescriptors;
            this.startIndex = startIndex;
        }
    }

    private MusicLibraryBrowserHelper() {}

    public static void persistAutoLibrarySync(
        @NonNull Context context,
        @Nullable JSONArray favoriteIds,
        @Nullable JSONArray playlists,
        @Nullable JSONArray recentTrackIds
    ) {
        SharedPreferences sp = context.getSharedPreferences(MusicPlaybackService.PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit();
        if (favoriteIds != null) ed.putString(KEY_AUTO_FAVORITES_JSON, favoriteIds.toString());
        if (playlists != null) ed.putString(KEY_AUTO_PLAYLISTS_JSON, playlists.toString());
        if (recentTrackIds != null) ed.putString(KEY_AUTO_RECENT_IDS_JSON, recentTrackIds.toString());
        ed.apply();
    }

    public static boolean hasAudioReadPermission(@NonNull Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    @NonNull
    public static MediaItem buildRootMediaItem() {
        Bundle extras = new Bundle();
        extras.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        extras.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        MediaMetadata meta = new MediaMetadata.Builder()
            .setTitle("VidoVista Music")
            .setIsBrowsable(true)
            .setIsPlayable(false)
            .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
            .setExtras(extras)
            .build();
        return new MediaItem.Builder()
            .setMediaId(ROOT_ID)
            .setMediaMetadata(meta)
            .build();
    }

    @NonNull
    public static List<MediaItem> getChildrenForParent(
        @NonNull Context context,
        @NonNull String parentId
    ) {
        if (ROOT_ID.equals(parentId)) {
            List<MediaItem> categories = new ArrayList<>();
            categories.add(buildFolderItem(NODE_RECENT, "Recently Played", "Latest tracks you listened to", MediaMetadata.MEDIA_TYPE_FOLDER_MIXED, false));
            categories.add(buildFolderItem(NODE_SONGS, "Songs", "All audio tracks on device", MediaMetadata.MEDIA_TYPE_FOLDER_MIXED, false));
            categories.add(buildFolderItem(NODE_ALBUMS, "Albums", "Browse by album", MediaMetadata.MEDIA_TYPE_FOLDER_ALBUMS, true));
            categories.add(buildFolderItem(NODE_ARTISTS, "Artists", "Browse by artist", MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS, false));
            categories.add(buildFolderItem(NODE_GENRES, "Genres", "Browse by genre", MediaMetadata.MEDIA_TYPE_FOLDER_GENRES, false));
            categories.add(buildFolderItem(NODE_PLAYLISTS, "Playlists", "Your custom music playlists", MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS, false));
            categories.add(buildFolderItem(NODE_FAVORITES, "Favorites", "Hearted songs", MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS, false));
            return categories;
        }

        List<LibraryTrack> allTracks = queryAllTracks(context);

        if (NODE_SONGS.equals(parentId)) {
            return tracksToBrowseMediaItems(context, allTracks, NODE_SONGS);
        }

        if (NODE_RECENT.equals(parentId)) {
            List<LibraryTrack> recent = resolveRecentTracks(context, allTracks);
            return tracksToBrowseMediaItems(context, recent, NODE_RECENT);
        }

        if (NODE_FAVORITES.equals(parentId)) {
            List<LibraryTrack> favs = resolveFavoriteTracks(context, allTracks);
            return tracksToBrowseMediaItems(context, favs, NODE_FAVORITES);
        }

        if (NODE_ALBUMS.equals(parentId)) {
            return buildAlbumCategoryItems(context, allTracks);
        }

        if (NODE_ARTISTS.equals(parentId)) {
            return buildArtistCategoryItems(context, allTracks);
        }

        if (NODE_GENRES.equals(parentId)) {
            return buildGenreCategoryItems(context, allTracks);
        }

        if (NODE_PLAYLISTS.equals(parentId)) {
            return buildPlaylistCategoryItems(context, allTracks);
        }

        if (parentId.startsWith(PREFIX_ALBUM)) {
            String key = parentId.substring(PREFIX_ALBUM.length());
            List<LibraryTrack> matching = filterTracksByAlbumKey(allTracks, key);
            return tracksToBrowseMediaItems(context, matching, parentId);
        }

        if (parentId.startsWith(PREFIX_ARTIST)) {
            String key = parentId.substring(PREFIX_ARTIST.length());
            List<LibraryTrack> matching = filterTracksByArtistKey(allTracks, key);
            return tracksToBrowseMediaItems(context, matching, parentId);
        }

        if (parentId.startsWith(PREFIX_GENRE)) {
            String key = parentId.substring(PREFIX_GENRE.length());
            List<LibraryTrack> matching = filterTracksByGenreKey(allTracks, key);
            return tracksToBrowseMediaItems(context, matching, parentId);
        }

        if (parentId.startsWith(PREFIX_PLAYLIST)) {
            String plId = parentId.substring(PREFIX_PLAYLIST.length());
            List<LibraryTrack> matching = resolvePlaylistTracks(context, allTracks, plId);
            return tracksToBrowseMediaItems(context, matching, parentId);
        }

        return Collections.emptyList();
    }

    @Nullable
    public static MediaItem getItemById(@NonNull Context context, @NonNull String mediaId) {
        if (ROOT_ID.equals(mediaId)) {
            return buildRootMediaItem();
        }
        for (MediaItem rootChild : getChildrenForParent(context, ROOT_ID)) {
            if (mediaId.equals(rootChild.mediaId)) return rootChild;
        }
        String rawTrackId = extractRawTrackId(mediaId);
        List<LibraryTrack> all = queryAllTracks(context);
        for (LibraryTrack t : all) {
            if (rawTrackId.equals(t.id)) {
                return trackToBrowseMediaItem(context, t, mediaId);
            }
        }
        return null;
    }

    @NonNull
    public static List<MediaItem> searchLibrary(@NonNull Context context, @Nullable String query) {
        if (query == null || query.trim().isEmpty()) {
            return Collections.emptyList();
        }
        List<LibraryTrack> matched = searchTracks(queryAllTracks(context), query);
        return tracksToBrowseMediaItems(context, matched, "search:" + query.trim());
    }

    /**
     * Pure Java search scorer reusable in JVM unit tests without MediaStore mocks.
     */
    @NonNull
    public static List<LibraryTrack> searchTracks(
        @NonNull List<LibraryTrack> library,
        @Nullable String rawQuery
    ) {
        if (rawQuery == null || rawQuery.trim().isEmpty() || library.isEmpty()) {
            return Collections.emptyList();
        }
        String q = rawQuery.trim().toLowerCase(Locale.ROOT);
        List<LibraryTrack> exactTitle = new ArrayList<>();
        List<LibraryTrack> exactArtistOrAlbum = new ArrayList<>();
        List<LibraryTrack> partialMatches = new ArrayList<>();

        for (LibraryTrack t : library) {
            String title = t.title.toLowerCase(Locale.ROOT);
            String artist = t.artist.toLowerCase(Locale.ROOT);
            String album = t.album.toLowerCase(Locale.ROOT);
            String genre = t.genre.toLowerCase(Locale.ROOT);

            if (title.equals(q)) {
                exactTitle.add(t);
            } else if (artist.equals(q) || album.equals(q)) {
                exactArtistOrAlbum.add(t);
            } else if (title.contains(q) || artist.contains(q) || album.contains(q) || genre.contains(q)) {
                partialMatches.add(t);
            }
        }

        List<LibraryTrack> combined = new ArrayList<>();
        combined.addAll(exactTitle);
        combined.addAll(exactArtistOrAlbum);
        combined.addAll(partialMatches);
        return combined;
    }

    @NonNull
    public static List<MediaItem> paginate(
        @NonNull List<MediaItem> source,
        int page,
        int pageSize
    ) {
        if (source.isEmpty()) return Collections.emptyList();
        int safePage = Math.max(0, page);
        int safeSize = pageSize <= 0 ? source.size() : Math.min(pageSize, 200);
        int from = safePage * safeSize;
        if (from >= source.size()) return Collections.emptyList();
        int to = Math.min(source.size(), from + safeSize);
        return new ArrayList<>(source.subList(from, to));
    }

    /**
     * Resolves an incoming Auto / voice / controller play request into a unified ExoPlayer queue
     * + starting index so Next/Previous in the car works seamlessly across the chosen context.
     */
    @NonNull
    public static ResolvedPlaybackRequest resolvePlaybackRequest(
        @NonNull Context context,
        @NonNull List<MediaItem> requestedItems
    ) {
        List<LibraryTrack> allTracks = queryAllTracks(context);
        if (allTracks.isEmpty() || requestedItems.isEmpty()) {
            return new ResolvedPlaybackRequest(Collections.emptyList(), 0);
        }

        MediaItem first = requestedItems.get(0);
        String voiceQuery = first.requestMetadata != null ? first.requestMetadata.searchQuery : null;
        if (voiceQuery != null && !voiceQuery.trim().isEmpty()) {
            List<LibraryTrack> hits = searchTracks(allTracks, voiceQuery);
            if (hits.isEmpty()) {
                return new ResolvedPlaybackRequest(Collections.emptyList(), 0);
            }
            return toQueueRequest(hits, 0);
        }

        // If user requested multiple playable mediaIds directly
        if (requestedItems.size() > 1) {
            List<LibraryTrack> list = new ArrayList<>();
            Map<String, LibraryTrack> byId = mapTracksById(allTracks);
            for (MediaItem mi : requestedItems) {
                LibraryTrack found = byId.get(extractRawTrackId(mi.mediaId));
                if (found != null) list.add(found);
            }
            return toQueueRequest(list, 0);
        }

        String mediaId = first.mediaId != null ? first.mediaId : "";

        // Check if mediaId encodes its browsing context: "track|<contextId>|<trackId>"
        String contextId = extractContextId(mediaId);
        String targetTrackId = extractRawTrackId(mediaId);

        List<LibraryTrack> contextTracks = resolveTracksForNode(context, allTracks, contextId);
        if (contextTracks.isEmpty()) {
            contextTracks = allTracks;
        }

        int startIdx = -1;
        for (int i = 0; i < contextTracks.size(); i++) {
            if (targetTrackId.equals(contextTracks.get(i).id)) {
                startIdx = i;
                break;
            }
        }

        if (startIdx < 0) {
            // Fallback search across full library for exact trackId
            for (int i = 0; i < allTracks.size(); i++) {
                if (targetTrackId.equals(allTracks.get(i).id)) {
                    return toQueueRequest(allTracks, i);
                }
            }
            return new ResolvedPlaybackRequest(Collections.emptyList(), 0);
        }

        return toQueueRequest(contextTracks, startIdx);
    }

    @NonNull
    public static List<LibraryTrack> resolveTracksForNode(
        @NonNull Context context,
        @NonNull List<LibraryTrack> allTracks,
        @Nullable String nodeId
    ) {
        if (nodeId == null || nodeId.isEmpty() || NODE_SONGS.equals(nodeId)) {
            return allTracks;
        }
        if (NODE_RECENT.equals(nodeId)) return resolveRecentTracks(context, allTracks);
        if (NODE_FAVORITES.equals(nodeId)) return resolveFavoriteTracks(context, allTracks);
        if (nodeId.startsWith(PREFIX_ALBUM)) return filterTracksByAlbumKey(allTracks, nodeId.substring(PREFIX_ALBUM.length()));
        if (nodeId.startsWith(PREFIX_ARTIST)) return filterTracksByArtistKey(allTracks, nodeId.substring(PREFIX_ARTIST.length()));
        if (nodeId.startsWith(PREFIX_GENRE)) return filterTracksByGenreKey(allTracks, nodeId.substring(PREFIX_GENRE.length()));
        if (nodeId.startsWith(PREFIX_PLAYLIST)) return resolvePlaylistTracks(context, allTracks, nodeId.substring(PREFIX_PLAYLIST.length()));
        return allTracks;
    }

    @NonNull
    public static String encodeTrackMediaId(@NonNull String contextNodeId, @NonNull String rawTrackId) {
        return PREFIX_TRACK + contextNodeId + "|" + rawTrackId;
    }

    @NonNull
    public static String extractRawTrackId(@Nullable String mediaId) {
        if (mediaId == null) return "";
        if (mediaId.startsWith(PREFIX_TRACK)) {
            int lastPipe = mediaId.lastIndexOf('|');
            if (lastPipe >= 0 && lastPipe + 1 < mediaId.length()) {
                return mediaId.substring(lastPipe + 1);
            }
        }
        return mediaId;
    }

    @NonNull
    public static String extractContextId(@Nullable String mediaId) {
        if (mediaId == null || !mediaId.startsWith(PREFIX_TRACK)) return NODE_SONGS;
        int firstPipe = mediaId.indexOf('|');
        int lastPipe = mediaId.lastIndexOf('|');
        if (firstPipe >= 0 && lastPipe > firstPipe) {
            return mediaId.substring(firstPipe + 1, lastPipe);
        }
        return NODE_SONGS;
    }

    @NonNull
    public static List<LibraryTrack> queryAllTracks(@NonNull Context context) {
        List<LibraryTrack> out = new ArrayList<>();
        if (!hasAudioReadPermission(context)) {
            return out;
        }

        ContentResolver resolver = context.getContentResolver();
        List<String> proj = new ArrayList<>();
        proj.add(MediaStore.Audio.Media._ID);
        proj.add(MediaStore.Audio.Media.TITLE);
        proj.add(MediaStore.Audio.Media.DISPLAY_NAME);
        proj.add(MediaStore.Audio.Media.ARTIST);
        proj.add(MediaStore.Audio.Media.ALBUM);
        proj.add(MediaStore.Audio.Media.ALBUM_ID);
        proj.add(MediaStore.Audio.Media.DURATION);
        proj.add(MediaStore.Audio.Media.SIZE);
        proj.add(MediaStore.Audio.Media.MIME_TYPE);
        proj.add(MediaStore.Audio.Media.DATE_ADDED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            proj.add(MediaStore.Audio.Media.RELATIVE_PATH);
        }
        proj.add(MediaStore.Audio.Media.DATA);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            proj.add(MediaStore.Audio.AudioColumns.GENRE);
        }

        String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0";
        String sortOrder = MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC";

        try (Cursor cursor = resolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            proj.toArray(new String[0]),
            selection,
            null,
            sortOrder
        )) {
            if (cursor == null) return out;
            int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
            int titleCol = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE);
            int dispCol = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME);
            int artistCol = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST);
            int albumCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM);
            int albumIdCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID);
            int durCol = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION);
            int sizeCol = cursor.getColumnIndex(MediaStore.Audio.Media.SIZE);
            int mimeCol = cursor.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE);
            int dateCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED);
            int dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA);
            int relCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH) : -1;
            int genreCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? cursor.getColumnIndex(MediaStore.Audio.AudioColumns.GENRE) : -1;

            File artDir = new File(context.getCacheDir(), "music_artwork");
            while (cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                String idStr = String.valueOf(id);
                long durMs = durCol >= 0 ? cursor.getLong(durCol) : 0L;
                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                if (durMs <= 0 || size <= 0) continue;

                String title = titleCol >= 0 ? cursor.getString(titleCol) : "";
                String disp = dispCol >= 0 ? cursor.getString(dispCol) : "";
                if (title == null || title.trim().isEmpty() || "<unknown>".equalsIgnoreCase(title.trim())) {
                    title = disp != null ? disp.replaceFirst("\\.[^.]+$", "") : "Track " + idStr;
                }
                String artist = artistCol >= 0 ? cursor.getString(artistCol) : "";
                if (artist == null || artist.trim().isEmpty() || "<unknown>".equalsIgnoreCase(artist.trim())) {
                    artist = "Unknown Artist";
                }
                String album = albumCol >= 0 ? cursor.getString(albumCol) : "";
                if (album == null || album.trim().isEmpty() || "<unknown>".equalsIgnoreCase(album.trim())) {
                    album = "Unknown Album";
                }
                long albumId = albumIdCol >= 0 ? cursor.getLong(albumIdCol) : 0L;
                String genre = genreCol >= 0 ? safeTrim(cursor.getString(genreCol)) : "";
                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "audio/mpeg";
                long dateAdded = dateCol >= 0 ? cursor.getLong(dateCol) * 1000L : 0L;
                String path = dataCol >= 0 ? safeTrim(cursor.getString(dataCol)) : "";
                String rel = relCol >= 0 ? safeTrim(cursor.getString(relCol)) : "";

                if (!path.isEmpty()) {
                    File f = new File(path);
                    if (f.exists() && f.length() == 0) continue;
                    String lower = path.toLowerCase(Locale.ROOT);
                    if (lower.contains(".vidora_trash") || lower.contains("/.statuses")) continue;
                }

                String folderPath = !path.isEmpty() && new File(path).getParent() != null ? new File(path).getParent() : rel;
                String folderName = folderPath != null && !folderPath.isEmpty() ? new File(folderPath).getName() : "Music";
                if (folderName == null || folderName.isEmpty()) folderName = "Music";

                Uri contentUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                File cachedArt = new File(artDir, "art_" + sanitizeId(idStr) + ".jpg");
                String artPath = cachedArt.exists() && cachedArt.length() > 0 ? cachedArt.getAbsolutePath() : "";

                out.add(new LibraryTrack(
                    idStr,
                    title.trim(),
                    artist.trim(),
                    album.trim(),
                    albumId,
                    genre,
                    durMs,
                    size,
                    mime,
                    contentUri.toString(),
                    path,
                    folderName,
                    folderPath,
                    dateAdded,
                    artPath
                ));
            }
        } catch (Exception e) {
            Log.w(TAG, "queryAllTracks failed cleanly: " + e.getMessage());
        }
        return out;
    }

    @Nullable
    public static Uri resolveShareableArtworkUri(
        @NonNull Context context,
        @Nullable String trackId,
        @Nullable String artPath,
        long albumId
    ) {
        if (artPath != null && !artPath.trim().isEmpty()) {
            File f = new File(artPath.trim());
            if (f.exists() && f.length() > 0) {
                try {
                    return FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", f);
                } catch (Exception e) {
                    return Uri.fromFile(f);
                }
            }
        }
        if (albumId > 0) {
            return ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId);
        }
        return null;
    }

    // =========================================================
    // CATEGORY & LIST BUILDERS
    // =========================================================

    private static List<MediaItem> buildAlbumCategoryItems(Context context, List<LibraryTrack> allTracks) {
        Map<String, List<LibraryTrack>> byAlbum = new LinkedHashMap<>();
        for (LibraryTrack t : allTracks) {
            String key = t.album.toLowerCase(Locale.ROOT);
            byAlbum.computeIfAbsent(key, k -> new ArrayList<>()).add(t);
        }
        List<MediaItem> out = new ArrayList<>();
        for (Map.Entry<String, List<LibraryTrack>> entry : byAlbum.entrySet()) {
            List<LibraryTrack> group = entry.getValue();
            LibraryTrack sample = group.get(0);
            String sub = sample.artist + " · " + group.size() + (group.size() == 1 ? " song" : " songs");
            Uri artUri = resolveShareableArtworkUri(context, sample.id, sample.artworkPath, sample.albumId);
            out.add(buildFolderWithArt(PREFIX_ALBUM + entry.getKey(), sample.album, sub, MediaMetadata.MEDIA_TYPE_ALBUM, false, artUri));
        }
        out.sort(Comparator.comparing(m -> String.valueOf(m.mediaMetadata.title), String.CASE_INSENSITIVE_ORDER));
        return out;
    }

    private static List<MediaItem> buildArtistCategoryItems(Context context, List<LibraryTrack> allTracks) {
        Map<String, List<LibraryTrack>> byArtist = new LinkedHashMap<>();
        for (LibraryTrack t : allTracks) {
            String key = t.artist.toLowerCase(Locale.ROOT);
            byArtist.computeIfAbsent(key, k -> new ArrayList<>()).add(t);
        }
        List<MediaItem> out = new ArrayList<>();
        for (Map.Entry<String, List<LibraryTrack>> entry : byArtist.entrySet()) {
            List<LibraryTrack> group = entry.getValue();
            LibraryTrack sample = group.get(0);
            String sub = group.size() + (group.size() == 1 ? " song" : " songs");
            Uri artUri = resolveShareableArtworkUri(context, sample.id, sample.artworkPath, sample.albumId);
            out.add(buildFolderWithArt(PREFIX_ARTIST + entry.getKey(), sample.artist, sub, MediaMetadata.MEDIA_TYPE_ARTIST, false, artUri));
        }
        out.sort(Comparator.comparing(m -> String.valueOf(m.mediaMetadata.title), String.CASE_INSENSITIVE_ORDER));
        return out;
    }

    private static List<MediaItem> buildGenreCategoryItems(Context context, List<LibraryTrack> allTracks) {
        Map<String, List<LibraryTrack>> byGenre = new LinkedHashMap<>();
        for (LibraryTrack t : allTracks) {
            if (t.genre.isEmpty()) continue;
            String key = t.genre.toLowerCase(Locale.ROOT);
            byGenre.computeIfAbsent(key, k -> new ArrayList<>()).add(t);
        }
        List<MediaItem> out = new ArrayList<>();
        for (Map.Entry<String, List<LibraryTrack>> entry : byGenre.entrySet()) {
            List<LibraryTrack> group = entry.getValue();
            LibraryTrack sample = group.get(0);
            String sub = group.size() + (group.size() == 1 ? " song" : " songs");
            out.add(buildFolderItem(PREFIX_GENRE + entry.getKey(), sample.genre, sub, MediaMetadata.MEDIA_TYPE_GENRE, false));
        }
        out.sort(Comparator.comparing(m -> String.valueOf(m.mediaMetadata.title), String.CASE_INSENSITIVE_ORDER));
        return out;
    }

    private static List<MediaItem> buildPlaylistCategoryItems(Context context, List<LibraryTrack> allTracks) {
        List<SyncedPlaylist> synced = loadSyncedPlaylists(context);
        Map<String, LibraryTrack> byId = mapTracksById(allTracks);
        List<MediaItem> out = new ArrayList<>();
        for (SyncedPlaylist pl : synced) {
            int validCount = 0;
            LibraryTrack sample = null;
            for (String tid : pl.trackIds) {
                LibraryTrack t = byId.get(tid);
                if (t != null) {
                    if (sample == null) sample = t;
                    validCount++;
                }
            }
            Uri artUri = sample != null ? resolveShareableArtworkUri(context, sample.id, sample.artworkPath, sample.albumId) : null;
            String sub = validCount + (validCount == 1 ? " song" : " songs");
            out.add(buildFolderWithArt(PREFIX_PLAYLIST + pl.id, pl.name, sub, MediaMetadata.MEDIA_TYPE_PLAYLIST, false, artUri));
        }
        return out;
    }

    private static List<LibraryTrack> resolveRecentTracks(Context context, List<LibraryTrack> allTracks) {
        SharedPreferences sp = context.getSharedPreferences(MusicPlaybackService.PREFS_NAME, Context.MODE_PRIVATE);
        Map<String, LibraryTrack> byId = mapTracksById(allTracks);
        List<LibraryTrack> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        String curId = sp.getString("current_track_id", "");
        if (!curId.isEmpty() && byId.containsKey(curId)) {
            seen.add(curId);
            out.add(byId.get(curId));
        }
        try {
            String raw = sp.getString(KEY_AUTO_RECENT_IDS_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String id = arr.optString(i, "");
                if (!id.isEmpty() && !seen.contains(id) && byId.containsKey(id)) {
                    seen.add(id);
                    out.add(byId.get(id));
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<LibraryTrack> resolveFavoriteTracks(Context context, List<LibraryTrack> allTracks) {
        SharedPreferences sp = context.getSharedPreferences(MusicPlaybackService.PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> favSet = new LinkedHashSet<>();
        try {
            JSONArray arr = new JSONArray(sp.getString(KEY_AUTO_FAVORITES_JSON, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                String id = arr.optString(i, "");
                if (!id.isEmpty()) favSet.add(id);
            }
        } catch (Exception ignored) {}
        List<LibraryTrack> out = new ArrayList<>();
        for (LibraryTrack t : allTracks) {
            if (favSet.contains(t.id)) out.add(t);
        }
        return out;
    }

    private static List<SyncedPlaylist> loadSyncedPlaylists(Context context) {
        SharedPreferences sp = context.getSharedPreferences(MusicPlaybackService.PREFS_NAME, Context.MODE_PRIVATE);
        List<SyncedPlaylist> list = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(sp.getString(KEY_AUTO_PLAYLISTS_JSON, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String id = obj.optString("id", "");
                String name = obj.optString("name", "Playlist");
                JSONArray trackIdsArr = obj.optJSONArray("trackIds");
                List<String> trackIds = new ArrayList<>();
                if (trackIdsArr != null) {
                    for (int j = 0; j < trackIdsArr.length(); j++) {
                        String tid = trackIdsArr.optString(j, "");
                        if (!tid.isEmpty()) trackIds.add(tid);
                    }
                }
                if (!id.isEmpty()) list.add(new SyncedPlaylist(id, name, trackIds));
            }
        } catch (Exception ignored) {}
        return list;
    }

    private static List<LibraryTrack> resolvePlaylistTracks(Context context, List<LibraryTrack> allTracks, String plId) {
        Map<String, LibraryTrack> byId = mapTracksById(allTracks);
        for (SyncedPlaylist pl : loadSyncedPlaylists(context)) {
            if (plId.equals(pl.id)) {
                List<LibraryTrack> out = new ArrayList<>();
                for (String tid : pl.trackIds) {
                    LibraryTrack t = byId.get(tid);
                    if (t != null) out.add(t);
                }
                return out;
            }
        }
        return Collections.emptyList();
    }

    private static List<LibraryTrack> filterTracksByAlbumKey(List<LibraryTrack> allTracks, String albumKeyLower) {
        List<LibraryTrack> out = new ArrayList<>();
        for (LibraryTrack t : allTracks) {
            if (t.album.toLowerCase(Locale.ROOT).equals(albumKeyLower)) out.add(t);
        }
        return out;
    }

    private static List<LibraryTrack> filterTracksByArtistKey(List<LibraryTrack> allTracks, String artistKeyLower) {
        List<LibraryTrack> out = new ArrayList<>();
        for (LibraryTrack t : allTracks) {
            if (t.artist.toLowerCase(Locale.ROOT).equals(artistKeyLower)) out.add(t);
        }
        return out;
    }

    private static List<LibraryTrack> filterTracksByGenreKey(List<LibraryTrack> allTracks, String genreKeyLower) {
        List<LibraryTrack> out = new ArrayList<>();
        for (LibraryTrack t : allTracks) {
            if (t.genre.toLowerCase(Locale.ROOT).equals(genreKeyLower)) out.add(t);
        }
        return out;
    }

    private static List<MediaItem> tracksToBrowseMediaItems(
        Context context,
        List<LibraryTrack> tracks,
        String contextNodeId
    ) {
        List<MediaItem> items = new ArrayList<>(tracks.size());
        for (LibraryTrack t : tracks) {
            items.add(trackToBrowseMediaItem(context, t, encodeTrackMediaId(contextNodeId, t.id)));
        }
        return items;
    }

    private static MediaItem trackToBrowseMediaItem(Context context, LibraryTrack t, String encodedMediaId) {
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .setTitle(t.title)
            .setArtist(t.artist)
            .setAlbumTitle(t.album)
            .setDisplayTitle(t.title)
            .setSubtitle(t.artist + (t.album.isEmpty() ? "" : " · " + t.album))
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC);
        if (!t.genre.isEmpty()) {
            meta.setGenre(t.genre);
        }
        Uri artUri = resolveShareableArtworkUri(context, t.id, t.artworkPath, t.albumId);
        if (artUri != null) {
            meta.setArtworkUri(artUri);
        }
        return new MediaItem.Builder()
            .setMediaId(encodedMediaId)
            .setMediaMetadata(meta.build())
            .build();
    }

    private static MediaItem buildFolderItem(
        String id,
        String title,
        String subtitle,
        int mediaType,
        boolean gridStyle
    ) {
        return buildFolderWithArt(id, title, subtitle, mediaType, gridStyle, null);
    }

    private static MediaItem buildFolderWithArt(
        String id,
        String title,
        String subtitle,
        int mediaType,
        boolean gridStyle,
        @Nullable Uri artUri
    ) {
        Bundle extras = new Bundle();
        extras.putInt(
            MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
            MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
        );
        extras.putInt(
            MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
            gridStyle
                ? MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM
                : MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM
        );
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setIsBrowsable(true)
            .setIsPlayable(false)
            .setMediaType(mediaType)
            .setExtras(extras);
        if (artUri != null) {
            meta.setArtworkUri(artUri);
        }
        return new MediaItem.Builder()
            .setMediaId(id)
            .setMediaMetadata(meta.build())
            .build();
    }

    private static ResolvedPlaybackRequest toQueueRequest(List<LibraryTrack> tracks, int startIndex) {
        List<JSONObject> descriptors = new ArrayList<>(tracks.size());
        for (LibraryTrack t : tracks) {
            descriptors.add(t.toQueueDescriptor());
        }
        return new ResolvedPlaybackRequest(descriptors, Math.max(0, Math.min(startIndex, Math.max(0, descriptors.size() - 1))));
    }

    private static Map<String, LibraryTrack> mapTracksById(List<LibraryTrack> tracks) {
        Map<String, LibraryTrack> map = new LinkedHashMap<>();
        for (LibraryTrack t : tracks) {
            map.put(t.id, t);
        }
        return map;
    }

    private static String safeTrim(@Nullable String s) {
        return s == null ? "" : s.trim();
    }

    private static String sanitizeId(@Nullable String id) {
        return id == null ? "0" : id.replaceAll("[^a-zA-Z0-9_-]", "_");
    }
}
