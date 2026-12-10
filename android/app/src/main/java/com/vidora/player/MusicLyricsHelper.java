package com.vidora.player;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;

import androidx.annotation.Nullable;

import com.getcapacitor.JSObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Native Lyrics Resolver & Embedded Metadata Reader for VidoVista Music Player.
 * Priority:
 *   1. User-imported lyrics stored in app-private filesDir/music_lyrics/
 *   2. Embedded lyrics (ID3v2 SYLT/USLT, FLAC/Ogg Vorbis comments, M4A ©lyr atom)
 *   3. Exact-stem + same-folder local .lrc sidecar file
 *   4. None
 */
public final class MusicLyricsHelper {

    private static final String TAG = "MusicLyricsHelper";
    private static final String LYRICS_DIR_NAME = "music_lyrics";
    private static final int MAX_TEXT_FILE_BYTES = 512 * 1024;
    private static final int MAX_SCAN_STREAM_BYTES = 4 * 1024 * 1024;

    private MusicLyricsHelper() {}

    public static File getLyricsStorageDir(Context context) {
        File dir = new File(context.getFilesDir(), LYRICS_DIR_NAME);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static File getImportedLyricsFile(Context context, String trackId) {
        String safe = (trackId == null ? "0" : trackId).replaceAll("[^a-zA-Z0-9_-]", "_");
        return new File(getLyricsStorageDir(context), "lyrics_" + safe + ".lrc");
    }

    public static boolean saveImportedLyrics(Context context, String trackId, String rawText) {
        if (context == null || trackId == null || trackId.trim().isEmpty() || rawText == null) {
            return false;
        }
        String trimmed = rawText.trim();
        if (trimmed.isEmpty()) return false;
        File out = getImportedLyricsFile(context, trackId);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(rawText.getBytes(StandardCharsets.UTF_8));
            fos.flush();
            return true;
        } catch (Exception e) {
            Log.w(TAG, "saveImportedLyrics failed: " + e.getMessage());
            return false;
        }
    }

    public static boolean removeImportedLyrics(Context context, String trackId) {
        if (context == null || trackId == null || trackId.trim().isEmpty()) {
            return false;
        }
        File file = getImportedLyricsFile(context, trackId);
        return !file.exists() || file.delete();
    }

    /**
     * Phase 5: Exports all user-imported lyrics stored in app-private filesDir/music_lyrics/
     * for inclusion in a Music Library Backup without touching external audio storage.
     */
    public static List<JSObject> exportAllImportedLyrics(Context context) {
        List<JSObject> entries = new ArrayList<>();
        if (context == null) return entries;
        File dir = getLyricsStorageDir(context);
        File[] files = dir.listFiles();
        if (files == null) return entries;
        for (File f : files) {
            if (f == null || !f.isFile()) continue;
            String name = f.getName();
            if (!name.startsWith("lyrics_") || !name.endsWith(".lrc")) continue;
            String trackId = name.substring("lyrics_".length(), name.length() - ".lrc".length());
            String content = readTextFromFile(f);
            if (content == null || content.trim().isEmpty()) continue;
            JSObject item = new JSObject();
            item.put("trackId", trackId);
            item.put("fileName", name);
            item.put("content", content);
            entries.add(item);
        }
        return entries;
    }

    /**
     * Phase 5: Safely restores user-imported lyrics entries into app-private storage.
     */
    public static int restoreImportedLyricsBundle(
        Context context,
        List<JSObject> entries,
        boolean replaceExisting
    ) {
        if (context == null) return 0;
        if (replaceExisting) {
            File dir = getLyricsStorageDir(context);
            File[] existing = dir.listFiles();
            if (existing != null) {
                for (File f : existing) {
                    if (f != null && f.isFile() && f.getName().startsWith("lyrics_")) {
                        f.delete();
                    }
                }
            }
        }
        if (entries == null || entries.isEmpty()) return 0;
        int restored = 0;
        for (JSObject item : entries) {
            if (item == null) continue;
            String trackId = item.getString("trackId");
            String content = item.getString("content");
            if (trackId == null || trackId.trim().isEmpty() || content == null || content.trim().isEmpty()) {
                continue;
            }
            // Enforce strict sanitized filename inside app-private music_lyrics dir
            if (saveImportedLyrics(context, trackId, content)) {
                restored++;
            }
        }
        return restored;
    }

    public static JSObject resolveTrackLyrics(
        Context context,
        String trackId,
        String uriStr,
        String pathStr,
        String fileNameStr
    ) {
        JSObject res = new JSObject();
        res.put("trackId", trackId != null ? trackId : "");

        // 1. User-imported lyrics (highest priority)
        if (trackId != null && !trackId.isEmpty()) {
            File importedFile = getImportedLyricsFile(context, trackId);
            if (importedFile.exists() && importedFile.isFile() && importedFile.length() > 0) {
                String importedText = readTextFromFile(importedFile);
                if (importedText != null && !importedText.trim().isEmpty()) {
                    res.put("source", "imported");
                    res.put("rawText", importedText);
                    return res;
                }
            }
        }

        // 2. Embedded lyrics (ID3v2 USLT/SYLT, FLAC/Ogg Vorbis comments, M4A ©lyr)
        String embedded = extractEmbeddedLyrics(context, uriStr, pathStr);
        if (embedded != null && !embedded.trim().isEmpty()) {
            res.put("source", "embedded");
            res.put("rawText", embedded);
            return res;
        }

        // 3. Exact matching local .lrc sidecar file in same folder
        SidecarResult sidecar = findMatchingSidecarLrc(context, uriStr, pathStr, fileNameStr);
        if (sidecar != null && sidecar.text != null && !sidecar.text.trim().isEmpty()) {
            res.put("source", "lrc_sidecar");
            res.put("rawText", sidecar.text);
            if (sidecar.fileName != null) {
                res.put("sidecarName", sidecar.fileName);
            }
            return res;
        }

        // 4. No lyrics available
        res.put("source", "none");
        res.put("rawText", "");
        return res;
    }

    @Nullable
    public static String readTextFromUri(Context context, Uri uri) {
        if (context == null || uri == null) return null;
        try (InputStream in = context.getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            return readTextStream(in);
        } catch (Exception e) {
            Log.w(TAG, "readTextFromUri failed: " + e.getMessage());
            return null;
        }
    }

    @Nullable
    private static String readTextFromFile(File file) {
        if (file == null || !file.exists() || !file.isFile() || file.length() > MAX_TEXT_FILE_BYTES) {
            return null;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            return readTextStream(fis);
        } catch (Exception e) {
            return null;
        }
    }

    @Nullable
    private static String readTextStream(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > MAX_TEXT_FILE_BYTES) {
                return null;
            }
            bos.write(buf, 0, n);
        }
        byte[] bytes = bos.toByteArray();
        if (bytes.length == 0) return "";
        String decoded = decodeTextBytes(bytes);
        // Reject obvious binary files (multiple stray NUL bytes)
        int nulCount = 0;
        for (int i = 0; i < Math.min(decoded.length(), 512); i++) {
            if (decoded.charAt(i) == '\0') {
                nulCount++;
                if (nulCount > 3) return null;
            }
        }
        return decoded.replace("\0", "");
    }

    private static String decodeTextBytes(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) {
            return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        }
        if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xFE) {
            return new String(bytes, 2, bytes.length - 2, StandardCharsets.UTF_16LE);
        }
        if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0xFE && (bytes[1] & 0xFF) == 0xFF) {
            return new String(bytes, 2, bytes.length - 2, StandardCharsets.UTF_16BE);
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    // =========================================================
    // EMBEDDED LYRICS EXTRACTION (ID3v2, FLAC, OGG/OPUS, M4A)
    // =========================================================

    @Nullable
    public static String extractEmbeddedLyrics(Context context, String uriStr, String pathStr) {
        try (InputStream raw = openAudioStream(context, uriStr, pathStr)) {
            if (raw == null) return null;
            BufferedInputStream in = new BufferedInputStream(raw, 16384);
            in.mark(16);
            byte[] head = new byte[12];
            int read = readUpTo(in, head, 0, 12);
            if (read < 4) return null;
            in.reset();

            if (head[0] == 'I' && head[1] == 'D' && head[2] == '3') {
                return extractId3v2Lyrics(in);
            }
            if (head[0] == 'f' && head[1] == 'L' && head[2] == 'a' && head[3] == 'C') {
                return extractFlacLyrics(in);
            }
            if (head[0] == 'O' && head[1] == 'g' && head[2] == 'g' && head[3] == 'S') {
                return extractOggVorbisLyrics(in);
            }
            if (read >= 8 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p') {
                return extractMp4Lyrics(in);
            }
        } catch (Exception e) {
            Log.w(TAG, "extractEmbeddedLyrics ignored: " + e.getMessage());
        }
        return null;
    }

    @Nullable
    private static InputStream openAudioStream(Context context, String uriStr, String pathStr) {
        if (context != null && uriStr != null && !uriStr.trim().isEmpty()) {
            try {
                Uri uri = Uri.parse(uriStr.trim());
                if ("file".equalsIgnoreCase(uri.getScheme()) && uri.getPath() != null) {
                    File f = new File(uri.getPath());
                    if (f.exists() && f.isFile()) return new FileInputStream(f);
                } else {
                    InputStream is = context.getContentResolver().openInputStream(uri);
                    if (is != null) return is;
                }
            } catch (Exception ignored) {}
        }
        if (pathStr != null && !pathStr.trim().isEmpty()) {
            try {
                File f = new File(pathStr.trim());
                if (f.exists() && f.isFile()) return new FileInputStream(f);
            } catch (Exception ignored) {}
        }
        return null;
    }

    // --- ID3v2.3 & ID3v2.4 (USLT / SYLT) ---

    @Nullable
    private static String extractId3v2Lyrics(InputStream in) throws IOException {
        byte[] header = new byte[10];
        if (!readExact(in, header, 10)) return null;
        if (header[0] != 'I' || header[1] != 'D' || header[2] != '3') return null;

        int major = header[3] & 0xFF;
        if (major < 3 || major > 4) return null;
        int flags = header[5] & 0xFF;
        int tagSize = readSynchsafeInt(header, 6);
        if (tagSize <= 0 || tagSize > MAX_SCAN_STREAM_BYTES) return null;

        int remaining = tagSize;
        // Skip extended header if present
        if ((flags & 0x40) != 0 && remaining >= 4) {
            byte[] ext = new byte[4];
            if (!readExact(in, ext, 4)) return null;
            int extSize = major == 4 ? readSynchsafeInt(ext, 0) - 4 : readBigEndianInt(ext, 0);
            remaining -= 4;
            if (extSize > 0 && extSize <= remaining) {
                skipFully(in, extSize);
                remaining -= extSize;
            }
        }

        String bestUslt = null;
        String bestSylt = null;

        byte[] frameHdr = new byte[10];
        while (remaining >= 10) {
            if (!readExact(in, frameHdr, 10)) break;
            remaining -= 10;

            if (frameHdr[0] == 0) {
                break; // Padding reached
            }

            String frameId = new String(frameHdr, 0, 4, StandardCharsets.US_ASCII);
            int frameSize = major == 4
                ? readSynchsafeInt(frameHdr, 4)
                : readBigEndianInt(frameHdr, 4);

            if (frameSize <= 0 || frameSize > remaining) {
                break;
            }

            if (("USLT".equals(frameId) || "SYLT".equals(frameId)) && frameSize <= MAX_TEXT_FILE_BYTES) {
                byte[] data = new byte[frameSize];
                if (!readExact(in, data, frameSize)) break;
                remaining -= frameSize;

                if ("SYLT".equals(frameId) && bestSylt == null) {
                    String parsed = parseSyltFrame(data);
                    if (parsed != null && !parsed.trim().isEmpty()) {
                        bestSylt = parsed;
                    }
                } else if ("USLT".equals(frameId) && bestUslt == null) {
                    String parsed = parseUsltFrame(data);
                    if (parsed != null && !parsed.trim().isEmpty()) {
                        bestUslt = parsed;
                    }
                }
                if (bestSylt != null) {
                    return bestSylt;
                }
            } else {
                skipFully(in, frameSize);
                remaining -= frameSize;
            }
        }

        return bestSylt != null ? bestSylt : bestUslt;
    }

    @Nullable
    private static String parseUsltFrame(byte[] data) {
        if (data.length < 5) return null;
        int encoding = data[0] & 0xFF;
        // Skip 3-byte language
        int offset = 4;
        // Skip null-terminated content descriptor
        offset = skipNullTerminatedString(data, offset, encoding);
        if (offset < 0 || offset >= data.length) return null;
        return decodeId3String(data, offset, data.length - offset, encoding).trim();
    }

    @Nullable
    private static String parseSyltFrame(byte[] data) {
        if (data.length < 7) return null;
        int encoding = data[0] & 0xFF;
        // Bytes 1..3: language, Byte 4: timestamp format (2 = ms), Byte 5: content type
        int tsFormat = data[4] & 0xFF;
        int offset = skipNullTerminatedString(data, 6, encoding);
        if (offset < 0 || offset >= data.length) return null;

        StringBuilder lrc = new StringBuilder();
        StringBuilder plain = new StringBuilder();
        while (offset < data.length) {
            int strEnd = findNullTerminator(data, offset, encoding);
            if (strEnd < 0) break;
            String text = decodeId3String(data, offset, strEnd - offset, encoding)
                .replace("\r", "")
                .replace("\n", " ")
                .trim();
            offset = strEnd + terminatorWidth(encoding);
            if (offset + 4 > data.length) break;
            long ts = ((long) (data[offset] & 0xFF) << 24)
                | ((long) (data[offset + 1] & 0xFF) << 16)
                | ((long) (data[offset + 2] & 0xFF) << 8)
                | (data[offset + 3] & 0xFF);
            offset += 4;

            if (tsFormat == 2) {
                lrc.append(formatLrcTimestamp(ts)).append(' ').append(text).append('\n');
            } else if (!text.isEmpty()) {
                plain.append(text).append('\n');
            }
        }
        String res = tsFormat == 2 ? lrc.toString().trim() : plain.toString().trim();
        return res.isEmpty() ? null : res;
    }

    private static String formatLrcTimestamp(long ms) {
        long safe = Math.max(0L, ms);
        long mins = safe / 60000L;
        long secs = (safe % 60000L) / 1000L;
        long centis = (safe % 1000L) / 10L;
        return String.format(Locale.US, "[%02d:%02d.%02d]", mins, secs, centis);
    }

    private static int terminatorWidth(int encoding) {
        return (encoding == 1 || encoding == 2) ? 2 : 1;
    }

    private static int findNullTerminator(byte[] data, int start, int encoding) {
        if (encoding == 1 || encoding == 2) {
            for (int i = start; i + 1 < data.length; i += 2) {
                if (data[i] == 0 && data[i + 1] == 0) return i;
            }
            return -1;
        }
        for (int i = start; i < data.length; i++) {
            if (data[i] == 0) return i;
        }
        return -1;
    }

    private static int skipNullTerminatedString(byte[] data, int start, int encoding) {
        int end = findNullTerminator(data, start, encoding);
        return end < 0 ? -1 : end + terminatorWidth(encoding);
    }

    private static String decodeId3String(byte[] data, int offset, int length, int encoding) {
        if (length <= 0) return "";
        Charset charset;
        int start = offset;
        int len = length;
        switch (encoding) {
            case 1: // UTF-16 with BOM
                if (len >= 2 && (data[start] & 0xFF) == 0xFF && (data[start + 1] & 0xFF) == 0xFE) {
                    charset = StandardCharsets.UTF_16LE;
                    start += 2;
                    len -= 2;
                } else if (len >= 2 && (data[start] & 0xFF) == 0xFE && (data[start + 1] & 0xFF) == 0xFF) {
                    charset = StandardCharsets.UTF_16BE;
                    start += 2;
                    len -= 2;
                } else {
                    charset = StandardCharsets.UTF_16LE;
                }
                break;
            case 2:
                charset = StandardCharsets.UTF_16BE;
                break;
            case 3:
                charset = StandardCharsets.UTF_8;
                break;
            default:
                charset = StandardCharsets.ISO_8859_1;
                break;
        }
        return new String(data, start, Math.max(0, len), charset).replace("\0", "");
    }

    // --- FLAC VORBIS COMMENTS ---

    @Nullable
    private static String extractFlacLyrics(InputStream in) throws IOException {
        byte[] magic = new byte[4];
        if (!readExact(in, magic, 4)) return null;
        if (magic[0] != 'f' || magic[1] != 'L' || magic[2] != 'a' || magic[3] != 'C') return null;

        byte[] blockHdr = new byte[4];
        boolean isLast = false;
        while (!isLast) {
            if (!readExact(in, blockHdr, 4)) break;
            isLast = (blockHdr[0] & 0x80) != 0;
            int blockType = blockHdr[0] & 0x7F;
            int blockSize = ((blockHdr[1] & 0xFF) << 16)
                | ((blockHdr[2] & 0xFF) << 8)
                | (blockHdr[3] & 0xFF);
            if (blockSize < 0 || blockSize > MAX_SCAN_STREAM_BYTES) break;

            if (blockType == 4 && blockSize <= MAX_TEXT_FILE_BYTES) {
                byte[] data = new byte[blockSize];
                if (!readExact(in, data, blockSize)) break;
                return parseVorbisCommentBlock(data, 0);
            }
            skipFully(in, blockSize);
        }
        return null;
    }

    // --- OGG / OPUS VORBIS COMMENTS ---

    @Nullable
    private static String extractOggVorbisLyrics(InputStream in) throws IOException {
        ByteArrayOutputStream bufOut = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int total = 0;
        int n;
        int cap = 256 * 1024;
        while (total < cap && (n = in.read(chunk)) != -1) {
            bufOut.write(chunk, 0, Math.min(n, cap - total));
            total += n;
        }
        byte[] data = bufOut.toByteArray();
        int idx = indexOfBytes(data, new byte[]{0x03, 'v', 'o', 'r', 'b', 'i', 's'});
        if (idx >= 0) {
            return parseVorbisCommentBlock(data, idx + 7);
        }
        int opusIdx = indexOfBytes(data, "OpusTags".getBytes(StandardCharsets.US_ASCII));
        if (opusIdx >= 0) {
            return parseVorbisCommentBlock(data, opusIdx + 8);
        }
        return null;
    }

    @Nullable
    private static String parseVorbisCommentBlock(byte[] data, int startOffset) {
        if (startOffset + 4 > data.length) return null;
        int offset = startOffset;
        int vendorLen = readLittleEndianInt(data, offset);
        offset += 4;
        if (vendorLen < 0 || offset + vendorLen + 4 > data.length) return null;
        offset += vendorLen;

        int listLen = readLittleEndianInt(data, offset);
        offset += 4;
        if (listLen <= 0 || listLen > 1024) return null;

        String unsynced = null;
        for (int i = 0; i < listLen && offset + 4 <= data.length; i++) {
            int entryLen = readLittleEndianInt(data, offset);
            offset += 4;
            if (entryLen < 0 || offset + entryLen > data.length) break;
            String comment = new String(data, offset, entryLen, StandardCharsets.UTF_8);
            offset += entryLen;

            int eq = comment.indexOf('=');
            if (eq > 0) {
                String key = comment.substring(0, eq).trim().toUpperCase(Locale.US);
                String val = comment.substring(eq + 1).trim();
                if (!val.isEmpty()) {
                    if ("SYNCEDLYRICS".equals(key) || "LYRICS".equals(key)) {
                        return val;
                    }
                    if ("UNSYNCEDLYRICS".equals(key) || "UNSYNCED LYRICS".equals(key)) {
                        unsynced = val;
                    }
                }
            }
        }
        return unsynced;
    }

    // --- MP4 / M4A (©lyr atom inside moov -> udta -> meta -> ilst) ---

    @Nullable
    private static String extractMp4Lyrics(InputStream in) throws IOException {
        return walkMp4Boxes(in, Long.MAX_VALUE, new String[]{"moov", "udta", "meta", "ilst"}, 0);
    }

    @Nullable
    private static String walkMp4Boxes(InputStream in, long containerRemaining, String[] path, int depth) throws IOException {
        long remaining = containerRemaining;
        byte[] hdr = new byte[8];
        while (remaining >= 8 && readExact(in, hdr, 8)) {
            long size = readUnsignedBigEndianInt(hdr, 0);
            String type = new String(hdr, 4, 4, StandardCharsets.ISO_8859_1);
            long headerSize = 8;
            if (size == 1) {
                byte[] ext = new byte[8];
                if (!readExact(in, ext, 8)) return null;
                size = readBigEndianLong(ext, 0);
                headerSize = 16;
            } else if (size == 0) {
                size = remaining;
            }
            if (size < headerSize || size > remaining) break;

            long payloadSize = size - headerSize;
            remaining -= size;

            if (depth < path.length && path[depth].equals(type)) {
                if ("meta".equals(type)) {
                    if (payloadSize < 4) {
                        skipFully(in, payloadSize);
                        continue;
                    }
                    skipFully(in, 4); // FullBox version/flags
                    payloadSize -= 4;
                }
                if (depth == path.length - 1) {
                    return scanIlstForLyrics(in, payloadSize);
                }
                return walkMp4Boxes(in, payloadSize, path, depth + 1);
            } else {
                skipFully(in, payloadSize);
            }
        }
        return null;
    }

    @Nullable
    private static String scanIlstForLyrics(InputStream in, long ilstRemaining) throws IOException {
        long remaining = ilstRemaining;
        byte[] hdr = new byte[8];
        byte[] lyrTag = new byte[]{(byte) 0xA9, 'l', 'y', 'r'};
        while (remaining >= 8 && readExact(in, hdr, 8)) {
            long size = readUnsignedBigEndianInt(hdr, 0);
            if (size < 8 || size > remaining) break;
            long payload = size - 8;
            remaining -= size;

            if (hdr[4] == lyrTag[0] && hdr[5] == lyrTag[1] && hdr[6] == lyrTag[2] && hdr[7] == lyrTag[3]) {
                if (payload <= MAX_TEXT_FILE_BYTES) {
                    byte[] box = new byte[(int) payload];
                    if (!readExact(in, box, box.length)) return null;
                    int pos = 0;
                    while (pos + 8 <= box.length) {
                        int subSize = readBigEndianInt(box, pos);
                        if (subSize < 8 || pos + subSize > box.length) break;
                        if (box[pos + 4] == 'd' && box[pos + 5] == 'a' && box[pos + 6] == 't' && box[pos + 7] == 'a') {
                            int textStart = pos + 16; // 8 hdr + 4 type + 4 locale
                            if (textStart < pos + subSize) {
                                String text = new String(box, textStart, (pos + subSize) - textStart, StandardCharsets.UTF_8).trim();
                                if (!text.isEmpty()) return text;
                            }
                        }
                        pos += subSize;
                    }
                } else {
                    skipFully(in, payload);
                }
            } else {
                skipFully(in, payload);
            }
        }
        return null;
    }

    // =========================================================
    // LOCAL .LRC SIDECAR MATCHING (EXACT STEM + SAME FOLDER)
    // =========================================================

    private static final class SidecarResult {
        final String text;
        final String fileName;

        SidecarResult(String text, String fileName) {
            this.text = text;
            this.fileName = fileName;
        }
    }

    @Nullable
    private static SidecarResult findMatchingSidecarLrc(
        Context context,
        String uriStr,
        String pathStr,
        String fileNameStr
    ) {
        String parentPath = null;
        String baseStem = null;

        if (pathStr != null && !pathStr.trim().isEmpty()) {
            File audioFile = new File(pathStr.trim());
            File parent = audioFile.getParentFile();
            if (parent != null) {
                parentPath = parent.getAbsolutePath();
            }
            baseStem = stripExtension(audioFile.getName());
        }
        if ((baseStem == null || baseStem.isEmpty()) && fileNameStr != null && !fileNameStr.trim().isEmpty()) {
            baseStem = stripExtension(fileNameStr.trim());
        }
        if (baseStem == null || baseStem.isEmpty()) {
            return null;
        }

        // 1. Direct filesystem check strictly inside the exact parent folder
        if (parentPath != null) {
            File parentDir = new File(parentPath);
            if (parentDir.exists() && parentDir.isDirectory()) {
                String[] candidates = new String[]{ baseStem + ".lrc", baseStem + ".LRC" };
                for (String cand : candidates) {
                    File f = new File(parentDir, cand);
                    if (f.exists() && f.isFile() && f.canRead()) {
                        String text = readTextFromFile(f);
                        if (text != null && !text.trim().isEmpty()) {
                            return new SidecarResult(text, f.getName());
                        }
                    }
                }
                // Case-insensitive exact stem match inside that exact folder
                File[] children = parentDir.listFiles();
                if (children != null) {
                    String targetLower = (baseStem + ".lrc").toLowerCase(Locale.US);
                    for (File child : children) {
                        if (child.isFile() && child.getName().toLowerCase(Locale.US).equals(targetLower) && child.canRead()) {
                            String text = readTextFromFile(child);
                            if (text != null && !text.trim().isEmpty()) {
                                return new SidecarResult(text, child.getName());
                            }
                        }
                    }
                }
            }
        }

        // 2. Scoped Storage MediaStore.Files lookup (requires exact same folder match!)
        if (context != null) {
            ContentResolver resolver = context.getContentResolver();
            Uri filesUri = MediaStore.Files.getContentUri("external");
            String expectedDisplay = baseStem + ".lrc";
            String[] projection = new String[]{
                MediaStore.Files.FileColumns._ID,
                MediaStore.Files.FileColumns.DISPLAY_NAME,
                MediaStore.Files.FileColumns.DATA
            };
            String selection = MediaStore.Files.FileColumns.DISPLAY_NAME + " = ? COLLATE NOCASE";
            try (Cursor c = resolver.query(filesUri, projection, selection, new String[]{expectedDisplay}, null)) {
                if (c != null) {
                    int idCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID);
                    int nameCol = c.getColumnIndex(MediaStore.Files.FileColumns.DISPLAY_NAME);
                    int dataCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATA);
                    while (c.moveToNext()) {
                        String rowData = dataCol >= 0 ? c.getString(dataCol) : null;
                        if (parentPath != null && rowData != null && !rowData.isEmpty()) {
                            File rowParent = new File(rowData).getParentFile();
                            if (rowParent == null || !parentPath.equalsIgnoreCase(rowParent.getAbsolutePath())) {
                                // Unrelated LRC file in a different folder — reject!
                                continue;
                            }
                        } else if (parentPath != null) {
                            // Cannot verify same folder safely
                            continue;
                        }
                        long id = c.getLong(idCol);
                        Uri lrcUri = ContentUris.withAppendedId(filesUri, id);
                        String text = readTextFromUri(context, lrcUri);
                        if (text != null && !text.trim().isEmpty()) {
                            String name = nameCol >= 0 ? c.getString(nameCol) : expectedDisplay;
                            return new SidecarResult(text, name);
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "MediaStore sidecar lookup skipped: " + e.getMessage());
            }
        }

        return null;
    }

    private static String stripExtension(String name) {
        if (name == null) return "";
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    // =========================================================
    // BINARY STREAM HELPERS
    // =========================================================

    private static int readUpTo(InputStream in, byte[] buf, int offset, int len) throws IOException {
        int total = 0;
        while (total < len) {
            int n = in.read(buf, offset + total, len - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }

    private static boolean readExact(InputStream in, byte[] buf, int len) throws IOException {
        return readUpTo(in, buf, 0, len) == len;
    }

    private static void skipFully(InputStream in, long bytesToSkip) throws IOException {
        long rem = bytesToSkip;
        while (rem > 0) {
            long skipped = in.skip(rem);
            if (skipped <= 0) {
                int b = in.read();
                if (b < 0) throw new EOFException();
                rem--;
            } else {
                rem -= skipped;
            }
        }
    }

    private static int readSynchsafeInt(byte[] b, int off) {
        return ((b[off] & 0x7F) << 21)
            | ((b[off + 1] & 0x7F) << 14)
            | ((b[off + 2] & 0x7F) << 7)
            | (b[off + 3] & 0x7F);
    }

    private static int readBigEndianInt(byte[] b, int off) {
        return ((b[off] & 0xFF) << 24)
            | ((b[off + 1] & 0xFF) << 16)
            | ((b[off + 2] & 0xFF) << 8)
            | (b[off + 3] & 0xFF);
    }

    private static long readUnsignedBigEndianInt(byte[] b, int off) {
        return ((long) (b[off] & 0xFF) << 24)
            | ((long) (b[off + 1] & 0xFF) << 16)
            | ((long) (b[off + 2] & 0xFF) << 8)
            | (b[off + 3] & 0xFF);
    }

    private static long readBigEndianLong(byte[] b, int off) {
        return ((long) (b[off] & 0xFF) << 56)
            | ((long) (b[off + 1] & 0xFF) << 48)
            | ((long) (b[off + 2] & 0xFF) << 40)
            | ((long) (b[off + 3] & 0xFF) << 32)
            | ((long) (b[off + 4] & 0xFF) << 24)
            | ((long) (b[off + 5] & 0xFF) << 16)
            | ((long) (b[off + 6] & 0xFF) << 8)
            | (b[off + 7] & 0xFF);
    }

    private static int readLittleEndianInt(byte[] b, int off) {
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    private static int indexOfBytes(byte[] haystack, byte[] needle) {
        if (needle.length == 0 || haystack.length < needle.length) return -1;
        outer:
        for (int i = 0; i <= haystack.length - needle.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) continue outer;
            }
            return i;
        }
        return -1;
    }
}
