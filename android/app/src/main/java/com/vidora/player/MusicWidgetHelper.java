package com.vidora.player;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.Player;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;

/**
 * Phase 6: Shared state builder & RemoteViews renderer for Small, Medium, and Large Music Widgets.
 * Reads single source of truth from live MusicPlaybackService or persisted playback snapshot,
 * avoiding any second playback engine or background polling.
 */
public final class MusicWidgetHelper {

    public static final String ACTION_WIDGET_PLAY_PAUSE = "com.vidora.player.action.WIDGET_PLAY_PAUSE";
    public static final String ACTION_WIDGET_PREV = "com.vidora.player.action.WIDGET_PREV";
    public static final String ACTION_WIDGET_NEXT = "com.vidora.player.action.WIDGET_NEXT";
    public static final String ACTION_WIDGET_SHUFFLE = "com.vidora.player.action.WIDGET_SHUFFLE";
    public static final String ACTION_WIDGET_REPEAT = "com.vidora.player.action.WIDGET_REPEAT";

    public enum WidgetSize {
        SMALL,
        MEDIUM,
        LARGE
    }

    public static final class WidgetSnapshot {
        public final boolean hasTrack;
        public final boolean isPlaying;
        public final String trackId;
        public final String title;
        public final String artist;
        public final String album;
        public final String artworkPath;
        public final int queueIndex;
        public final int queueSize;
        public final boolean shuffleEnabled;
        public final int repeatMode;

        public WidgetSnapshot(
            boolean hasTrack,
            boolean isPlaying,
            String trackId,
            String title,
            String artist,
            String album,
            String artworkPath,
            int queueIndex,
            int queueSize,
            boolean shuffleEnabled,
            int repeatMode
        ) {
            this.hasTrack = hasTrack;
            this.isPlaying = isPlaying;
            this.trackId = trackId != null ? trackId : "";
            this.title = title != null ? title : "";
            this.artist = artist != null ? artist : "";
            this.album = album != null ? album : "";
            this.artworkPath = artworkPath != null ? artworkPath : "";
            this.queueIndex = queueIndex;
            this.queueSize = queueSize;
            this.shuffleEnabled = shuffleEnabled;
            this.repeatMode = repeatMode;
        }

        public static WidgetSnapshot idle() {
            return new WidgetSnapshot(
                false,
                false,
                "",
                "VidoVista Music",
                "Tap Play to start listening",
                "",
                "",
                -1,
                0,
                false,
                Player.REPEAT_MODE_OFF
            );
        }
    }

    private MusicWidgetHelper() {}

    @NonNull
    public static WidgetSnapshot resolveCurrentSnapshot(@NonNull Context context) {
        MusicPlaybackService service = MusicPlaybackService.getActiveInstance();
        if (service != null) {
            WidgetSnapshot live = service.getWidgetSnapshot();
            if (live != null) {
                return live;
            }
        }
        return loadPersistedSnapshot(context);
    }

    @NonNull
    public static WidgetSnapshot loadPersistedSnapshot(@NonNull Context context) {
        try {
            SharedPreferences sp = context.getSharedPreferences(MusicPlaybackService.PREFS_NAME, Context.MODE_PRIVATE);
            String rawQueue = sp.getString("queue_json", null);
            if (rawQueue == null || rawQueue.trim().isEmpty()) {
                return WidgetSnapshot.idle();
            }
            JSONArray arr = new JSONArray(rawQueue);
            if (arr.length() == 0) {
                return WidgetSnapshot.idle();
            }
            String savedTrackId = sp.getString("current_track_id", "");
            int savedIdx = Math.max(0, Math.min(sp.getInt("current_index", 0), arr.length() - 1));
            JSONObject matched = null;
            int resolvedIdx = savedIdx;
            if (!savedTrackId.isEmpty()) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item != null && savedTrackId.equals(item.optString("id", ""))) {
                        matched = item;
                        resolvedIdx = i;
                        break;
                    }
                }
            }
            if (matched == null) {
                matched = arr.optJSONObject(savedIdx);
            }
            if (matched == null) {
                return WidgetSnapshot.idle();
            }
            String id = matched.optString("id", "");
            String title = matched.optString("title", "Unknown Track");
            String artist = matched.optString("artist", "Unknown Artist");
            String album = matched.optString("album", "");
            String artPath = matched.optString("artworkPath", "");
            if (artPath.isEmpty()) {
                File cached = new File(new File(context.getCacheDir(), "music_artwork"), "art_" + sanitizeId(id) + ".jpg");
                if (cached.exists() && cached.length() > 0) {
                    artPath = cached.getAbsolutePath();
                }
            }
            boolean shuffle = sp.getBoolean("shuffle_enabled", false);
            int repeat = sp.getInt("repeat_mode", Player.REPEAT_MODE_OFF);
            return new WidgetSnapshot(
                true,
                false, // Never falsely report playing when service is not running
                id,
                title,
                artist,
                album,
                artPath,
                resolvedIdx,
                arr.length(),
                shuffle,
                repeat
            );
        } catch (Exception e) {
            return WidgetSnapshot.idle();
        }
    }

    public static void updateAllWidgets(@NonNull Context context) {
        WidgetSnapshot snapshot = resolveCurrentSnapshot(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;

        updateProviderWidgets(context, manager, MusicWidgetSmallProvider.class, WidgetSize.SMALL, snapshot);
        updateProviderWidgets(context, manager, MusicWidgetMediumProvider.class, WidgetSize.MEDIUM, snapshot);
        updateProviderWidgets(context, manager, MusicWidgetLargeProvider.class, WidgetSize.LARGE, snapshot);
    }

    public static void updateWidgetsForProvider(
        @NonNull Context context,
        @NonNull AppWidgetManager manager,
        @NonNull int[] appWidgetIds,
        @NonNull WidgetSize size
    ) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        WidgetSnapshot snapshot = resolveCurrentSnapshot(context);
        for (int id : appWidgetIds) {
            RemoteViews views = buildRemoteViews(context, size, snapshot);
            manager.updateAppWidget(id, views);
        }
    }

    private static void updateProviderWidgets(
        @NonNull Context context,
        @NonNull AppWidgetManager manager,
        @NonNull Class<?> providerClass,
        @NonNull WidgetSize size,
        @NonNull WidgetSnapshot snapshot
    ) {
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, providerClass));
        if (ids == null || ids.length == 0) return;
        for (int id : ids) {
            RemoteViews views = buildRemoteViews(context, size, snapshot);
            manager.updateAppWidget(id, views);
        }
    }

    @NonNull
    public static RemoteViews buildRemoteViews(
        @NonNull Context context,
        @NonNull WidgetSize size,
        @NonNull WidgetSnapshot state
    ) {
        int layoutId = R.layout.widget_music_medium;
        if (size == WidgetSize.SMALL) {
            layoutId = R.layout.widget_music_small;
        } else if (size == WidgetSize.LARGE) {
            layoutId = R.layout.widget_music_large;
        }

        RemoteViews views = new RemoteViews(context.getPackageName(), layoutId);

        String displayTitle = state.hasTrack && !state.title.trim().isEmpty()
            ? state.title
            : "VidoVista Music";
        String displaySubtitle = state.hasTrack
            ? buildSubtitle(state, size)
            : (size == WidgetSize.SMALL ? "Tap to play" : "Tap Play to resume music");

        views.setTextViewText(R.id.widget_title, displayTitle);
        views.setTextViewText(R.id.widget_subtitle, displaySubtitle);
        views.setImageViewResource(
            R.id.widget_btn_play_pause,
            state.isPlaying ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play
        );

        if (size == WidgetSize.LARGE) {
            String extra = state.hasTrack
                ? formatLargeEyebrow(state)
                : "VIDOVISTA MUSIC";
            views.setTextViewText(R.id.widget_extra_info, extra);
            views.setViewVisibility(R.id.widget_extra_info, View.VISIBLE);
            views.setFloat(R.id.widget_btn_shuffle, "setAlpha", state.shuffleEnabled ? 1.0f : 0.55f);
            views.setFloat(
                R.id.widget_btn_repeat,
                "setAlpha",
                state.repeatMode != Player.REPEAT_MODE_OFF ? 1.0f : 0.55f
            );
        }

        if (size == WidgetSize.MEDIUM || size == WidgetSize.LARGE) {
            Bitmap artBmp = decodeScaledArtwork(state.artworkPath, size == WidgetSize.LARGE ? 224 : 160);
            if (artBmp != null) {
                views.setImageViewBitmap(R.id.widget_art, artBmp);
            } else {
                views.setImageViewResource(R.id.widget_art, R.drawable.ic_widget_music_note);
            }
        }

        // Bind control PendingIntents pointing safely to MusicPlaybackService
        views.setOnClickPendingIntent(
            R.id.widget_btn_play_pause,
            buildServiceActionPendingIntent(context, ACTION_WIDGET_PLAY_PAUSE, 6101)
        );
        views.setOnClickPendingIntent(
            R.id.widget_btn_prev,
            buildServiceActionPendingIntent(context, ACTION_WIDGET_PREV, 6102)
        );
        views.setOnClickPendingIntent(
            R.id.widget_btn_next,
            buildServiceActionPendingIntent(context, ACTION_WIDGET_NEXT, 6103)
        );
        if (size == WidgetSize.LARGE) {
            views.setOnClickPendingIntent(
                R.id.widget_btn_shuffle,
                buildServiceActionPendingIntent(context, ACTION_WIDGET_SHUFFLE, 6104)
            );
            views.setOnClickPendingIntent(
                R.id.widget_btn_repeat,
                buildServiceActionPendingIntent(context, ACTION_WIDGET_REPEAT, 6105)
            );
        }

        // Launch app directly into Music Player / Now Playing when tapping info or artwork
        PendingIntent openAppPi = buildOpenMusicAppPendingIntent(context, state.hasTrack);
        views.setOnClickPendingIntent(R.id.widget_info_tap, openAppPi);
        if (size == WidgetSize.MEDIUM || size == WidgetSize.LARGE) {
            views.setOnClickPendingIntent(R.id.widget_art, openAppPi);
        }

        return views;
    }

    @NonNull
    public static String buildSubtitle(@NonNull WidgetSnapshot state, @NonNull WidgetSize size) {
        String artist = state.artist != null && !state.artist.trim().isEmpty()
            ? state.artist.trim()
            : "Unknown Artist";
        if (size == WidgetSize.LARGE && state.album != null && !state.album.trim().isEmpty()) {
            return artist + " · " + state.album.trim();
        }
        return artist;
    }

    @NonNull
    private static String formatLargeEyebrow(@NonNull WidgetSnapshot state) {
        String status = state.isPlaying ? "NOW PLAYING" : "PAUSED";
        if (state.queueSize > 0 && state.queueIndex >= 0) {
            return status + " · " + (state.queueIndex + 1) + " / " + state.queueSize;
        }
        return status;
    }

    private static PendingIntent buildServiceActionPendingIntent(
        @NonNull Context context,
        @NonNull String action,
        int requestCode
    ) {
        Intent intent = new Intent(context, MusicPlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(context, requestCode, intent, flags);
        }
        return PendingIntent.getService(context, requestCode, intent, flags);
    }

    private static PendingIntent buildOpenMusicAppPendingIntent(@NonNull Context context, boolean openNowPlaying) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("openRoute", openNowPlaying ? "/music?nowPlaying=1" : "/music");
        return PendingIntent.getActivity(
            context,
            openNowPlaying ? 6201 : 6202,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    @Nullable
    private static Bitmap decodeScaledArtwork(@Nullable String artPath, int maxDimPx) {
        if (artPath == null || artPath.trim().isEmpty()) return null;
        try {
            File f = new File(artPath.trim());
            if (!f.exists() || f.length() == 0) return null;

            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            int inSampleSize = 1;
            int maxSrc = Math.max(bounds.outWidth, bounds.outHeight);
            while (maxSrc / inSampleSize > maxDimPx * 2) {
                inSampleSize *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = Math.max(1, inSampleSize);
            Bitmap decoded = BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
            if (decoded == null) return null;
            if (decoded.getWidth() > maxDimPx || decoded.getHeight() > maxDimPx) {
                float scale = Math.min((float) maxDimPx / decoded.getWidth(), (float) maxDimPx / decoded.getHeight());
                Bitmap scaled = Bitmap.createScaledBitmap(
                    decoded,
                    Math.max(1, Math.round(decoded.getWidth() * scale)),
                    Math.max(1, Math.round(decoded.getHeight() * scale)),
                    true
                );
                if (scaled != decoded) decoded.recycle();
                return scaled;
            }
            return decoded;
        } catch (Exception e) {
            return null;
        }
    }

    private static String sanitizeId(@Nullable String id) {
        return id == null ? "0" : id.replaceAll("[^a-zA-Z0-9_-]", "_");
    }
}
