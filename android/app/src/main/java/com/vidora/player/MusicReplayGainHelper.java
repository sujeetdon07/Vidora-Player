package com.vidora.player;

import android.content.Context;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.LruCache;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight, read-only ReplayGain metadata extractor and LRU cache.
 * Safely reads Track/Album gain & peak tags (ID3v2 TXXX, Vorbis/FLAC comments, MP4 atoms)
 * from local header/trailer chunks without modifying files or decoding whole tracks.
 */
public final class MusicReplayGainHelper {

    public static final class ReplayGainInfo {
        public final float trackGainDb;
        public final float albumGainDb;
        public final float trackPeak;
        public final float albumPeak;
        public final boolean hasTrackGain;
        public final boolean hasAlbumGain;

        public ReplayGainInfo(
            float trackGainDb,
            float albumGainDb,
            float trackPeak,
            float albumPeak,
            boolean hasTrackGain,
            boolean hasAlbumGain
        ) {
            this.trackGainDb = trackGainDb;
            this.albumGainDb = albumGainDb;
            this.trackPeak = trackPeak;
            this.albumPeak = albumPeak;
            this.hasTrackGain = hasTrackGain;
            this.hasAlbumGain = hasAlbumGain;
        }
    }

    private static final int MAX_HEADER_READ_BYTES = 192 * 1024;
    private static final Pattern GAIN_NUM_PATTERN = Pattern.compile("([+-]?\\d+(?:\\.\\d+)?)\\s*dB?", Pattern.CASE_INSENSITIVE);
    private static final Pattern PEAK_NUM_PATTERN = Pattern.compile("(\\d+(?:\\.\\d+)?)");

    private final LruCache<String, ReplayGainInfo> cache = new LruCache<>(512);

    @NonNull
    public ReplayGainInfo getOrExtract(@NonNull Context context, @NonNull String trackId, @Nullable String uriStr, @Nullable String pathStr) {
        ReplayGainInfo cached = cache.get(trackId);
        if (cached != null) return cached;

        ReplayGainInfo extracted = extractInternal(context, uriStr, pathStr);
        cache.put(trackId, extracted);
        return extracted;
    }

    private ReplayGainInfo extractInternal(Context context, @Nullable String uriStr, @Nullable String pathStr) {
        byte[] head = readBoundedHeaderBytes(context, uriStr, pathStr);
        if (head == null || head.length < 32) {
            return new ReplayGainInfo(0f, 0f, 1f, 1f, false, false);
        }

        // Convert non-printable nulls cleanly into spaces so ASCII/UTF-8 tag name-value pairs are scannable
        String text = toCleanTagText(head);

        Float trackGain = extractTaggedFloat(text, "REPLAYGAIN_TRACK_GAIN", GAIN_NUM_PATTERN);
        Float albumGain = extractTaggedFloat(text, "REPLAYGAIN_ALBUM_GAIN", GAIN_NUM_PATTERN);
        Float trackPeak = extractTaggedFloat(text, "REPLAYGAIN_TRACK_PEAK", PEAK_NUM_PATTERN);
        Float albumPeak = extractTaggedFloat(text, "REPLAYGAIN_ALBUM_PEAK", PEAK_NUM_PATTERN);

        float tg = trackGain != null ? clampGain(trackGain) : 0f;
        float ag = albumGain != null ? clampGain(albumGain) : tg;
        float tp = (trackPeak != null && trackPeak > 0f && trackPeak <= 4.0f) ? trackPeak : 1.0f;
        float ap = (albumPeak != null && albumPeak > 0f && albumPeak <= 4.0f) ? albumPeak : tp;

        return new ReplayGainInfo(
            tg,
            ag,
            tp,
            ap,
            trackGain != null,
            albumGain != null
        );
    }

    @Nullable
    private byte[] readBoundedHeaderBytes(Context context, @Nullable String uriStr, @Nullable String pathStr) {
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            try (FileInputStream fis = new FileInputStream(pathStr.trim())) {
                byte[] buf = new byte[MAX_HEADER_READ_BYTES];
                int read = 0;
                while (read < buf.length) {
                    int n = fis.read(buf, read, buf.length - read);
                    if (n <= 0) break;
                    read += n;
                }
                if (read > 0) {
                    byte[] out = new byte[read];
                    System.arraycopy(buf, 0, out, 0, read);
                    return out;
                }
            } catch (Exception ignored) {}
        }

        if (uriStr != null && !uriStr.trim().isEmpty()) {
            try (ParcelFileDescriptor pfd = context.getContentResolver().openFileDescriptor(Uri.parse(uriStr.trim()), "r")) {
                if (pfd != null) {
                    try (FileInputStream fis = new FileInputStream(pfd.getFileDescriptor())) {
                        byte[] buf = new byte[MAX_HEADER_READ_BYTES];
                        int read = 0;
                        while (read < buf.length) {
                            int n = fis.read(buf, read, buf.length - read);
                            if (n <= 0) break;
                            read += n;
                        }
                        if (read > 0) {
                            byte[] out = new byte[read];
                            System.arraycopy(buf, 0, out, 0, read);
                            return out;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    private static String toCleanTagText(byte[] raw) {
        byte[] cleaned = new byte[raw.length];
        for (int i = 0; i < raw.length; i++) {
            int b = raw[i] & 0xFF;
            if (b == 0) {
                cleaned[i] = ' ';
            } else if (b == '\n' || b == '\r' || b == '\t' || (b >= 32 && b < 127)) {
                cleaned[i] = (byte) b;
            } else {
                cleaned[i] = ' ';
            }
        }
        return new String(cleaned, StandardCharsets.US_ASCII);
    }

    @Nullable
    private static Float extractTaggedFloat(String haystack, String key, Pattern valuePattern) {
        String upper = haystack.toUpperCase(Locale.ROOT);
        int idx = upper.indexOf(key);
        while (idx >= 0) {
            int start = idx + key.length();
            int end = Math.min(haystack.length(), start + 42);
            if (start < end) {
                String slice = haystack.substring(start, end);
                Matcher m = valuePattern.matcher(slice);
                if (m.find()) {
                    try {
                        return Float.parseFloat(m.group(1));
                    } catch (Exception ignored) {}
                }
            }
            idx = upper.indexOf(key, start);
        }
        return null;
    }

    private static float clampGain(float db) {
        if (Float.isNaN(db) || Float.isInfinite(db)) return 0f;
        return Math.max(-18f, Math.min(18f, db));
    }
}
