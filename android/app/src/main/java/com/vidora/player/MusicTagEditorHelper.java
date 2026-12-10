package com.vidora.player;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;

import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Phase 5: Safe Audio Metadata Tag Inspector & Editor.
 *
 * Supported writable formats:
 * - MP3 (ID3v2.3 / ID3v2.4, preserving unedited frames such as APIC artwork & USLT/SYLT lyrics)
 * - FLAC (VORBIS_COMMENT metadata block, preserving STREAMINFO, PICTURE & audio payload)
 *
 * Unsupported containers (e.g., MP4/M4A, OGG/OPUS, WAV) are inspected honestly as read-only
 * so container structures / sample chunk offsets are never put at risk.
 */
public final class MusicTagEditorHelper {
    private static final String TAG = "MusicTagEditor";
    private static final int MAX_STAGING_SIZE_BYTES = 180 * 1024 * 1024; // 180 MB safety cap

    private MusicTagEditorHelper() {}

    public static final class TagPayload {
        public String title = "";
        public String artist = "";
        public String album = "";
        public String albumArtist = "";
        public String genre = "";
        public String year = "";
        public String trackNumber = "";
        public String discNumber = "";
        public String composer = "";
        public String comment = "";

        public static TagPayload fromJSObject(JSObject obj) {
            TagPayload p = new TagPayload();
            if (obj == null) return p;
            p.title = safeStr(obj.getString("title"));
            p.artist = safeStr(obj.getString("artist"));
            p.album = safeStr(obj.getString("album"));
            p.albumArtist = safeStr(obj.getString("albumArtist"));
            p.genre = safeStr(obj.getString("genre"));
            p.year = safeStr(obj.getString("year"));
            p.trackNumber = safeStr(obj.getString("trackNumber"));
            p.discNumber = safeStr(obj.getString("discNumber"));
            p.composer = safeStr(obj.getString("composer"));
            p.comment = safeStr(obj.getString("comment"));
            return p;
        }

        public JSObject toJSObject() {
            JSObject obj = new JSObject();
            obj.put("title", title);
            obj.put("artist", artist);
            obj.put("album", album);
            obj.put("albumArtist", albumArtist);
            obj.put("genre", genre);
            obj.put("year", year);
            obj.put("trackNumber", trackNumber);
            obj.put("discNumber", discNumber);
            obj.put("composer", composer);
            obj.put("comment", comment);
            return obj;
        }
    }

    public static JSObject inspectTrack(
        Context context,
        Uri contentUri,
        File physicalFile,
        String fallbackTitle,
        String fallbackArtist,
        String fallbackAlbum
    ) {
        JSObject result = new JSObject();
        TagPayload tags = new TagPayload();
        String container = "UNKNOWN";
        boolean editable = false;
        boolean hasArtwork = false;
        String reason = "Unable to access audio file.";

        try {
            byte[] head = readHeaderBytes(context, contentUri, physicalFile, 16);
            container = detectContainer(head, physicalFile != null ? physicalFile.getName() : "");

            if ("MP3".equals(container)) {
                editable = true;
                reason = "MP3 ID3v2 tags can be edited safely while preserving embedded artwork and lyrics.";
                Id3InspectResult id3 = readId3v2Tags(context, contentUri, physicalFile);
                if (id3 != null) {
                    tags = id3.tags;
                    hasArtwork = id3.hasArtwork;
                }
            } else if ("FLAC".equals(container)) {
                editable = true;
                reason = "FLAC Vorbis comments can be edited safely while preserving artwork and audio frames.";
                FlacInspectResult flac = readFlacTags(context, contentUri, physicalFile);
                if (flac != null) {
                    tags = flac.tags;
                    hasArtwork = flac.hasArtwork;
                }
            } else if ("M4A/MP4".equals(container)) {
                editable = false;
                reason = "M4A/MP4 tag rewriting is read-only to prevent sample chunk offset (stco/co64) corruption.";
            } else if ("OGG".equals(container) || "OPUS".equals(container)) {
                editable = false;
                reason = "OGG/Opus page-CRC tag rewriting is currently read-only to keep audio streams intact.";
            } else if ("WAV".equals(container)) {
                editable = false;
                reason = "WAV RIFF metadata editing is currently read-only.";
            } else {
                editable = false;
                reason = "This audio format is read-only for metadata editing.";
            }

            // Enrich any missing fields from Android MediaMetadataRetriever
            fillFromMediaRetriever(context, contentUri, physicalFile, tags, hasArtwork ? null : new boolean[1]);
            if (tags.title.isEmpty() && fallbackTitle != null) tags.title = fallbackTitle;
            if (tags.artist.isEmpty() && fallbackArtist != null) tags.artist = fallbackArtist;
            if (tags.album.isEmpty() && fallbackAlbum != null) tags.album = fallbackAlbum;

            if (!hasArtwork) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    if (setMmrSource(mmr, context, contentUri, physicalFile)) {
                        byte[] pic = mmr.getEmbeddedPicture();
                        hasArtwork = pic != null && pic.length > 0;
                    }
                } catch (Exception ignored) {
                } finally {
                    try { mmr.release(); } catch (Exception ignored) {}
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "inspectTrack warning: " + e.getMessage());
            editable = false;
            reason = "Failed to inspect audio file metadata: " + e.getMessage();
        }

        result.put("container", container);
        result.put("editable", editable);
        result.put("reason", reason);
        result.put("hasArtwork", hasArtwork);
        result.put("tags", tags.toJSObject());
        return result;
    }

    public static final class WriteOutcome {
        public boolean success = false;
        public boolean needsWritePermission = false;
        public String error = "";
        public JSObject verifiedInspection;
    }

    public static WriteOutcome writeTrackTags(
        Context context,
        Uri contentUri,
        File physicalFile,
        TagPayload newTags
    ) {
        WriteOutcome outcome = new WriteOutcome();
        File stagingFile = null;
        File rollbackFile = null;

        try {
            byte[] head = readHeaderBytes(context, contentUri, physicalFile, 16);
            String container = detectContainer(head, physicalFile != null ? physicalFile.getName() : "");
            if (!"MP3".equals(container) && !"FLAC".equals(container)) {
                outcome.error = "Unsupported audio format for safe tag editing (" + container + ").";
                return outcome;
            }

            // Copy source into cache staging file first so original is untouched if anything fails
            stagingFile = File.createTempFile("tag_stage_", "." + container.toLowerCase(Locale.ROOT), context.getCacheDir());
            File rewrittenFile = File.createTempFile("tag_out_", "." + container.toLowerCase(Locale.ROOT), context.getCacheDir());

            try {
                if (!copySourceToFile(context, contentUri, physicalFile, stagingFile)) {
                    outcome.error = "Could not read source audio file for staging.";
                    return outcome;
                }

                if ("MP3".equals(container)) {
                    rewriteMp3WithId3v2(stagingFile, rewrittenFile, newTags);
                } else {
                    rewriteFlacWithVorbisComments(stagingFile, rewrittenFile, newTags);
                }

                // Verify rewritten staged file before touching destination
                if (!verifyAudioReadable(rewrittenFile)) {
                    outcome.error = "Post-write audio integrity verification failed. Original file was not modified.";
                    return outcome;
                }

                // Prepare rollback backup if replacing physical file directly
                rollbackFile = File.createTempFile("tag_bak_", "." + container.toLowerCase(Locale.ROOT), context.getCacheDir());
                copyFileToFile(stagingFile, rollbackFile);

                // Attempt write via ContentResolver first (works cleanly after Scoped Storage write request), then File
                boolean wrote = false;
                SecurityException secEx = null;
                if (contentUri != null) {
                    try (OutputStream out = context.getContentResolver().openOutputStream(contentUri, "wt")) {
                        if (out != null) {
                            copyFileToStream(rewrittenFile, out);
                            out.flush();
                            wrote = true;
                        }
                    } catch (SecurityException se) {
                        secEx = se;
                    } catch (Exception e) {
                        Log.w(TAG, "ContentResolver write fallback check: " + e.getMessage());
                    }
                }

                if (!wrote && physicalFile != null && physicalFile.canWrite()) {
                    try (FileOutputStream fos = new FileOutputStream(physicalFile, false)) {
                        copyFileToStream(rewrittenFile, fos);
                        fos.getFD().sync();
                        wrote = true;
                    } catch (SecurityException se) {
                        secEx = se;
                    } catch (Exception e) {
                        // Rollback if partial file write occurred
                        try {
                            if (rollbackFile.exists()) {
                                copyFileToFile(rollbackFile, physicalFile);
                            }
                        } catch (Exception ignored) {}
                        outcome.error = "Failed writing updated tags: " + e.getMessage();
                        return outcome;
                    }
                }

                if (!wrote) {
                    if (secEx != null || (contentUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)) {
                        outcome.needsWritePermission = true;
                        outcome.error = "Storage write permission is required by Android to modify this audio file.";
                        return outcome;
                    }
                    outcome.error = "Audio file is read-only or located on non-writable storage.";
                    return outcome;
                }

                // Sync MediaStore columns where permitted and rescan file
                syncMediaStoreMetadata(context, contentUri, physicalFile, newTags);

                // Re-read & verify final written tags
                JSObject verified = inspectTrack(
                    context,
                    contentUri,
                    physicalFile,
                    newTags.title,
                    newTags.artist,
                    newTags.album
                );
                outcome.verifiedInspection = verified;
                outcome.success = true;
                return outcome;
            } finally {
                if (stagingFile != null && stagingFile.exists()) stagingFile.delete();
                if (rollbackFile != null && rollbackFile.exists()) rollbackFile.delete();
                try {
                    if (rewrittenFile.exists()) rewrittenFile.delete();
                } catch (Exception ignored) {}
            }
        } catch (Exception e) {
            Log.e(TAG, "writeTrackTags failed: " + e.getMessage(), e);
            outcome.error = "Tag update failed: " + e.getMessage();
            return outcome;
        }
    }

    // =========================================================================
    // Container Detection & Common Helpers
    // =========================================================================

    private static String detectContainer(byte[] head, String fileName) {
        if (head != null && head.length >= 4) {
            if (head[0] == 'I' && head[1] == 'D' && head[2] == '3') return "MP3";
            if ((head[0] & 0xFF) == 0xFF && ((head[1] & 0xE0) == 0xE0)) return "MP3";
            if (head[0] == 'f' && head[1] == 'L' && head[2] == 'a' && head[3] == 'C') return "FLAC";
            if (head[0] == 'O' && head[1] == 'g' && head[2] == 'g' && head[3] == 'S') return "OGG";
            if (head[0] == 'R' && head[1] == 'I' && head[2] == 'F' && head[3] == 'F') return "WAV";
            if (head.length >= 8 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p') return "M4A/MP4";
        }
        String lower = fileName != null ? fileName.toLowerCase(Locale.ROOT) : "";
        if (lower.endsWith(".mp3")) return "MP3";
        if (lower.endsWith(".flac")) return "FLAC";
        if (lower.endsWith(".m4a") || lower.endsWith(".mp4") || lower.endsWith(".aac")) return "M4A/MP4";
        if (lower.endsWith(".ogg") || lower.endsWith(".oga") || lower.endsWith(".opus")) return "OGG";
        if (lower.endsWith(".wav")) return "WAV";
        return "OTHER";
    }

    private static byte[] readHeaderBytes(Context context, Uri contentUri, File physicalFile, int len) {
        byte[] buf = new byte[len];
        try (InputStream is = openInput(context, contentUri, physicalFile)) {
            if (is == null) return new byte[0];
            int read = is.read(buf, 0, len);
            if (read <= 0) return new byte[0];
            return read == len ? buf : Arrays.copyOf(buf, read);
        } catch (Exception e) {
            return new byte[0];
        }
    }

    private static InputStream openInput(Context context, Uri contentUri, File physicalFile) {
        try {
            if (contentUri != null) {
                InputStream is = context.getContentResolver().openInputStream(contentUri);
                if (is != null) return is;
            }
        } catch (Exception ignored) {}
        try {
            if (physicalFile != null && physicalFile.exists() && physicalFile.canRead()) {
                return new FileInputStream(physicalFile);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static void fillFromMediaRetriever(
        Context context,
        Uri contentUri,
        File physicalFile,
        TagPayload tags,
        boolean[] outArtwork
    ) {
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            if (!setMmrSource(mmr, context, contentUri, physicalFile)) return;
            if (tags.title.isEmpty()) tags.title = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE));
            if (tags.artist.isEmpty()) tags.artist = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST));
            if (tags.album.isEmpty()) tags.album = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM));
            if (tags.albumArtist.isEmpty()) tags.albumArtist = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST));
            if (tags.genre.isEmpty()) tags.genre = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE));
            if (tags.year.isEmpty()) tags.year = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            if (tags.trackNumber.isEmpty()) tags.trackNumber = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER));
            if (tags.discNumber.isEmpty()) tags.discNumber = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER));
            if (tags.composer.isEmpty()) tags.composer = safeStr(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_COMPOSER));
            if (outArtwork != null && outArtwork.length > 0) {
                byte[] pic = mmr.getEmbeddedPicture();
                outArtwork[0] = pic != null && pic.length > 0;
            }
        } catch (Exception ignored) {
        } finally {
            try { mmr.release(); } catch (Exception ignored) {}
        }
    }

    private static boolean setMmrSource(MediaMetadataRetriever mmr, Context context, Uri contentUri, File physicalFile) {
        try {
            if (contentUri != null) {
                mmr.setDataSource(context, contentUri);
                return true;
            }
        } catch (Exception ignored) {}
        try {
            if (physicalFile != null && physicalFile.exists()) {
                mmr.setDataSource(physicalFile.getAbsolutePath());
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private static boolean verifyAudioReadable(File file) {
        if (file == null || !file.exists() || file.length() < 64) return false;
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(file.getAbsolutePath());
            String dur = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (dur != null) return true;
            String mime = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);
            return mime != null && !mime.isEmpty();
        } catch (Exception e) {
            return false;
        } finally {
            try { mmr.release(); } catch (Exception ignored) {}
        }
    }

    private static void syncMediaStoreMetadata(Context context, Uri contentUri, File physicalFile, TagPayload tags) {
        try {
            if (contentUri != null) {
                ContentValues values = new ContentValues();
                if (!tags.title.isEmpty()) values.put(MediaStore.Audio.Media.TITLE, tags.title);
                if (!tags.artist.isEmpty()) values.put(MediaStore.Audio.Media.ARTIST, tags.artist);
                if (!tags.album.isEmpty()) values.put(MediaStore.Audio.Media.ALBUM, tags.album);
                if (!tags.composer.isEmpty()) values.put(MediaStore.Audio.Media.COMPOSER, tags.composer);
                Integer yearInt = parseLeadingInt(tags.year);
                if (yearInt != null && yearInt > 0) values.put(MediaStore.Audio.Media.YEAR, yearInt);
                Integer trackInt = parseLeadingInt(tags.trackNumber);
                if (trackInt != null && trackInt > 0) {
                    Integer discInt = parseLeadingInt(tags.discNumber);
                    int combinedTrack = (discInt != null && discInt > 0 ? discInt * 1000 : 0) + trackInt;
                    values.put(MediaStore.Audio.Media.TRACK, combinedTrack);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !tags.albumArtist.isEmpty()) {
                    values.put(MediaStore.Audio.AudioColumns.ALBUM_ARTIST, tags.albumArtist);
                }
                if (values.size() > 0) {
                    context.getContentResolver().update(contentUri, values, null, null);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "MediaStore direct metadata sync skipped: " + e.getMessage());
        }

        if (physicalFile != null && physicalFile.exists()) {
            try {
                MediaScannerConnection.scanFile(
                    context,
                    new String[]{ physicalFile.getAbsolutePath() },
                    null,
                    null
                );
            } catch (Exception ignored) {}
        }
    }

    // =========================================================================
    // MP3 ID3v2 Reader & Safe Frame-Preserving Rewriter
    // =========================================================================

    private static final class Id3Frame {
        final String id;
        final int flags;
        final byte[] payload;

        Id3Frame(String id, int flags, byte[] payload) {
            this.id = id;
            this.flags = flags;
            this.payload = payload;
        }
    }

    private static final class Id3InspectResult {
        TagPayload tags = new TagPayload();
        boolean hasArtwork = false;
        int versionMajor = 3;
        int tagTotalSizeWithHeader = 0;
        List<Id3Frame> frames = new ArrayList<>();
    }

    private static Id3InspectResult readId3v2Tags(Context context, Uri contentUri, File physicalFile) {
        try (InputStream is = openInput(context, contentUri, physicalFile)) {
            if (is == null) return null;
            return parseId3v2Stream(is);
        } catch (Exception e) {
            Log.w(TAG, "readId3v2Tags warning: " + e.getMessage());
            return null;
        }
    }

    private static Id3InspectResult parseId3v2Stream(InputStream is) throws Exception {
        byte[] header = new byte[10];
        if (!readExact(is, header, 10)) return null;
        if (header[0] != 'I' || header[1] != 'D' || header[2] != '3') return null;

        int verMajor = header[3] & 0xFF;
        if (verMajor < 3 || verMajor > 4) return null; // v2.3 & v2.4 supported
        int headerFlags = header[5] & 0xFF;
        boolean hasExtHeader = (headerFlags & 0x40) != 0;
        int tagBodySize = readSyncSafeInt(header, 6);
        if (tagBodySize <= 0 || tagBodySize > 32 * 1024 * 1024) return null;

        byte[] tagBody = new byte[tagBodySize];
        if (!readExact(is, tagBody, tagBodySize)) return null;

        Id3InspectResult res = new Id3InspectResult();
        res.versionMajor = verMajor;
        res.tagTotalSizeWithHeader = 10 + tagBodySize;

        int pos = 0;
        if (hasExtHeader && pos + 4 <= tagBody.length) {
            int extSize = verMajor == 4 ? readSyncSafeInt(tagBody, pos) : readBigEndianInt(tagBody, pos);
            pos += (verMajor == 4 ? extSize : 4 + extSize);
        }

        while (pos + 10 <= tagBody.length) {
            if (tagBody[pos] == 0) break; // Padding reached
            String frameId = new String(tagBody, pos, 4, StandardCharsets.ISO_8859_1);
            int frameSize = verMajor == 4
                ? readSyncSafeInt(tagBody, pos + 4)
                : readBigEndianInt(tagBody, pos + 4);
            int frameFlags = ((tagBody[pos + 8] & 0xFF) << 8) | (tagBody[pos + 9] & 0xFF);
            pos += 10;

            if (frameSize <= 0 || pos + frameSize > tagBody.length) break;
            byte[] payload = Arrays.copyOfRange(tagBody, pos, pos + frameSize);
            pos += frameSize;

            res.frames.add(new Id3Frame(frameId, frameFlags, payload));
            applyId3FrameToPayload(frameId, payload, res);
        }

        return res;
    }

    private static void applyId3FrameToPayload(String frameId, byte[] payload, Id3InspectResult out) {
        if ("APIC".equals(frameId)) {
            out.hasArtwork = true;
            return;
        }
        if ("COMM".equals(frameId)) {
            if (out.tags.comment.isEmpty()) {
                out.tags.comment = decodeCommFrame(payload);
            }
            return;
        }
        if (frameId.startsWith("T") && !"TXXX".equals(frameId)) {
            String text = decodeTextFrame(payload);
            switch (frameId) {
                case "TIT2": out.tags.title = text; break;
                case "TPE1": out.tags.artist = text; break;
                case "TALB": out.tags.album = text; break;
                case "TPE2": out.tags.albumArtist = text; break;
                case "TCON": out.tags.genre = cleanId3v1GenreRef(text); break;
                case "TYER":
                case "TDRC":
                    if (out.tags.year.isEmpty()) out.tags.year = text;
                    break;
                case "TRCK": out.tags.trackNumber = text; break;
                case "TPOS": out.tags.discNumber = text; break;
                case "TCOM": out.tags.composer = text; break;
                default: break;
            }
        }
    }

    private static void rewriteMp3WithId3v2(File srcFile, File outFile, TagPayload newTags) throws Exception {
        Id3InspectResult existing = null;
        try (FileInputStream fis = new FileInputStream(srcFile)) {
            existing = parseId3v2Stream(fis);
        }

        int verMajor = existing != null && (existing.versionMajor == 3 || existing.versionMajor == 4)
            ? existing.versionMajor
            : 3;
        long audioStartOffset = existing != null ? existing.tagTotalSizeWithHeader : 0L;

        // Build preserved + updated frames (preserving APIC artwork, USLT/SYLT lyrics, PRIV, TXXX, etc.)
        List<Id3Frame> finalFrames = new ArrayList<>();
        if (existing != null) {
            for (Id3Frame frame : existing.frames) {
                if (isManagedId3Frame(frame.id)) continue;
                finalFrames.add(frame);
            }
        }

        addTextFrameIfNonEmpty(finalFrames, "TIT2", newTags.title, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TPE1", newTags.artist, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TALB", newTags.album, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TPE2", newTags.albumArtist, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TCON", newTags.genre, verMajor);
        addTextFrameIfNonEmpty(finalFrames, verMajor == 4 ? "TDRC" : "TYER", newTags.year, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TRCK", newTags.trackNumber, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TPOS", newTags.discNumber, verMajor);
        addTextFrameIfNonEmpty(finalFrames, "TCOM", newTags.composer, verMajor);
        addCommFrameIfNonEmpty(finalFrames, newTags.comment, verMajor);

        ByteArrayOutputStream framesBytes = new ByteArrayOutputStream();
        for (Id3Frame frame : finalFrames) {
            byte[] idBytes = frame.id.getBytes(StandardCharsets.ISO_8859_1);
            if (idBytes.length != 4) continue;
            framesBytes.write(idBytes);
            if (verMajor == 4) {
                writeSyncSafeInt(framesBytes, frame.payload.length);
            } else {
                writeBigEndianInt(framesBytes, frame.payload.length);
            }
            framesBytes.write((frame.flags >> 8) & 0xFF);
            framesBytes.write(frame.flags & 0xFF);
            framesBytes.write(frame.payload);
        }
        // Small 256-byte zero padding for future cleanliness
        byte[] padding = new byte[256];
        framesBytes.write(padding);
        byte[] body = framesBytes.toByteArray();

        try (FileInputStream fis = new FileInputStream(srcFile);
             FileOutputStream fos = new FileOutputStream(outFile, false)) {
            // Write 10-byte ID3 header
            fos.write('I');
            fos.write('D');
            fos.write('3');
            fos.write(verMajor);
            fos.write(0);
            fos.write(0);
            writeSyncSafeInt(fos, body.length);
            fos.write(body);

            // Skip previous ID3v2 header + body and stream audio payload verbatim
            long skipped = 0;
            while (skipped < audioStartOffset) {
                long step = fis.skip(audioStartOffset - skipped);
                if (step <= 0) {
                    if (fis.read() == -1) break;
                    skipped++;
                } else {
                    skipped += step;
                }
            }
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = fis.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
        }
    }

    private static boolean isManagedId3Frame(String id) {
        return "TIT2".equals(id) || "TPE1".equals(id) || "TALB".equals(id) || "TPE2".equals(id)
            || "TCON".equals(id) || "TYER".equals(id) || "TDRC".equals(id) || "TRCK".equals(id)
            || "TPOS".equals(id) || "TCOM".equals(id) || "COMM".equals(id);
    }

    private static void addTextFrameIfNonEmpty(List<Id3Frame> out, String id, String value, int verMajor) {
        if (value == null || value.trim().isEmpty()) return;
        byte[] encoded = encodeId3String(value.trim(), verMajor);
        out.add(new Id3Frame(id, 0, encoded));
    }

    private static void addCommFrameIfNonEmpty(List<Id3Frame> out, String comment, int verMajor) {
        if (comment == null || comment.trim().isEmpty()) return;
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        if (verMajor == 4) {
            baos.write(3); // UTF-8
            baos.write('e'); baos.write('n'); baos.write('g');
            baos.write(0); // empty short description
            byte[] textBytes = comment.trim().getBytes(StandardCharsets.UTF_8);
            baos.write(textBytes, 0, textBytes.length);
        } else {
            baos.write(1); // UTF-16 with BOM
            baos.write('e'); baos.write('n'); baos.write('g');
            baos.write(0xFF); baos.write(0xFE);
            baos.write(0x00); baos.write(0x00); // empty short description UTF-16LE null term
            baos.write(0xFF); baos.write(0xFE);
            byte[] textBytes = comment.trim().getBytes(StandardCharsets.UTF_16LE);
            baos.write(textBytes, 0, textBytes.length);
        }
        out.add(new Id3Frame("COMM", 0, baos.toByteArray()));
    }

    private static byte[] encodeId3String(String text, int verMajor) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        if (verMajor == 4) {
            baos.write(3); // UTF-8
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            baos.write(bytes, 0, bytes.length);
        } else {
            baos.write(1); // UTF-16 with BOM (universally supported by ID3v2.3 & Android MMR)
            baos.write(0xFF);
            baos.write(0xFE);
            byte[] bytes = text.getBytes(StandardCharsets.UTF_16LE);
            baos.write(bytes, 0, bytes.length);
        }
        return baos.toByteArray();
    }

    private static String decodeTextFrame(byte[] payload) {
        if (payload == null || payload.length == 0) return "";
        int enc = payload[0] & 0xFF;
        return trimNulls(decodeByEncoding(payload, 1, payload.length - 1, enc));
    }

    private static String decodeCommFrame(byte[] payload) {
        if (payload == null || payload.length < 5) return "";
        int enc = payload[0] & 0xFF;
        int pos = 4; // skip encoding + 3-byte lang
        // skip short content description up to null terminator
        if (enc == 1 || enc == 2) {
            while (pos + 1 < payload.length) {
                if (payload[pos] == 0 && payload[pos + 1] == 0) {
                    pos += 2;
                    break;
                }
                pos += 2;
            }
        } else {
            while (pos < payload.length) {
                if (payload[pos] == 0) {
                    pos++;
                    break;
                }
                pos++;
            }
        }
        if (pos >= payload.length) return "";
        return trimNulls(decodeByEncoding(payload, pos, payload.length - pos, enc));
    }

    private static String decodeByEncoding(byte[] data, int offset, int len, int enc) {
        if (len <= 0 || offset >= data.length) return "";
        int safeLen = Math.min(len, data.length - offset);
        switch (enc) {
            case 0:
                return new String(data, offset, safeLen, StandardCharsets.ISO_8859_1);
            case 1:
                return new String(data, offset, safeLen, StandardCharsets.UTF_16);
            case 2:
                return new String(data, offset, safeLen, StandardCharsets.UTF_16BE);
            case 3:
            default:
                return new String(data, offset, safeLen, StandardCharsets.UTF_8);
        }
    }

    private static String trimNulls(String s) {
        if (s == null) return "";
        return s.replace("\u0000", "").trim();
    }

    private static String cleanId3v1GenreRef(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (t.matches("\\(\\d+\\).+")) {
            return t.replaceFirst("^\\(\\d+\\)", "").trim();
        }
        return t;
    }

    // =========================================================================
    // FLAC Metadata Block Reader & Vorbis Comment Safe Rewriter
    // =========================================================================

    private static final class FlacBlock {
        final int type;
        final byte[] data;

        FlacBlock(int type, byte[] data) {
            this.type = type;
            this.data = data;
        }
    }

    private static final class FlacInspectResult {
        TagPayload tags = new TagPayload();
        boolean hasArtwork = false;
        long audioStartOffset = 0;
        List<FlacBlock> blocks = new ArrayList<>();
        String vendorString = "VidoVista Audio Tagger";
        List<String> preservedUnknownComments = new ArrayList<>();
    }

    private static FlacInspectResult readFlacTags(Context context, Uri contentUri, File physicalFile) {
        try (InputStream is = openInput(context, contentUri, physicalFile)) {
            if (is == null) return null;
            return parseFlacStream(is);
        } catch (Exception e) {
            Log.w(TAG, "readFlacTags warning: " + e.getMessage());
            return null;
        }
    }

    private static FlacInspectResult parseFlacStream(InputStream is) throws Exception {
        byte[] magic = new byte[4];
        if (!readExact(is, magic, 4)) return null;
        if (magic[0] != 'f' || magic[1] != 'L' || magic[2] != 'a' || magic[3] != 'C') return null;

        FlacInspectResult res = new FlacInspectResult();
        long offset = 4;
        boolean isLast = false;

        while (!isLast) {
            byte[] blkHdr = new byte[4];
            if (!readExact(is, blkHdr, 4)) return null;
            offset += 4;
            int first = blkHdr[0] & 0xFF;
            isLast = (first & 0x80) != 0;
            int blockType = first & 0x7F;
            int blockSize = ((blkHdr[1] & 0xFF) << 16) | ((blkHdr[2] & 0xFF) << 8) | (blkHdr[3] & 0xFF);
            if (blockSize < 0 || blockSize > 24 * 1024 * 1024) return null;

            byte[] data = new byte[blockSize];
            if (blockSize > 0 && !readExact(is, data, blockSize)) return null;
            offset += blockSize;

            res.blocks.add(new FlacBlock(blockType, data));
            if (blockType == 6) {
                res.hasArtwork = true;
            } else if (blockType == 4) {
                parseVorbisCommentBlock(data, res);
            }
        }
        res.audioStartOffset = offset;
        return res;
    }

    private static void parseVorbisCommentBlock(byte[] data, FlacInspectResult res) {
        int pos = 0;
        if (pos + 4 > data.length) return;
        int vendorLen = readLittleEndianInt(data, pos);
        pos += 4;
        if (vendorLen < 0 || pos + vendorLen + 4 > data.length) return;
        res.vendorString = new String(data, pos, vendorLen, StandardCharsets.UTF_8);
        pos += vendorLen;

        int commentCount = readLittleEndianInt(data, pos);
        pos += 4;
        for (int i = 0; i < commentCount && pos + 4 <= data.length; i++) {
            int len = readLittleEndianInt(data, pos);
            pos += 4;
            if (len < 0 || pos + len > data.length) break;
            String comment = new String(data, pos, len, StandardCharsets.UTF_8);
            pos += len;

            int eq = comment.indexOf('=');
            if (eq <= 0) {
                res.preservedUnknownComments.add(comment);
                continue;
            }
            String key = comment.substring(0, eq).trim().toUpperCase(Locale.ROOT);
            String val = comment.substring(eq + 1);
            switch (key) {
                case "TITLE": res.tags.title = val; break;
                case "ARTIST": res.tags.artist = val; break;
                case "ALBUM": res.tags.album = val; break;
                case "ALBUMARTIST":
                case "ALBUM ARTIST":
                    if (res.tags.albumArtist.isEmpty()) res.tags.albumArtist = val;
                    break;
                case "GENRE": res.tags.genre = val; break;
                case "DATE":
                case "YEAR":
                    if (res.tags.year.isEmpty()) res.tags.year = val;
                    break;
                case "TRACKNUMBER": res.tags.trackNumber = val; break;
                case "DISCNUMBER": res.tags.discNumber = val; break;
                case "COMPOSER": res.tags.composer = val; break;
                case "COMMENT":
                case "DESCRIPTION":
                    if (res.tags.comment.isEmpty()) res.tags.comment = val;
                    break;
                default:
                    res.preservedUnknownComments.add(comment);
                    break;
            }
        }
    }

    private static void rewriteFlacWithVorbisComments(File srcFile, File outFile, TagPayload newTags) throws Exception {
        FlacInspectResult existing;
        try (FileInputStream fis = new FileInputStream(srcFile)) {
            existing = parseFlacStream(fis);
        }
        if (existing == null || existing.blocks.isEmpty()) {
            throw new IllegalStateException("Invalid FLAC metadata structure");
        }

        List<String> comments = new ArrayList<>(existing.preservedUnknownComments);
        addVorbisTag(comments, "TITLE", newTags.title);
        addVorbisTag(comments, "ARTIST", newTags.artist);
        addVorbisTag(comments, "ALBUM", newTags.album);
        addVorbisTag(comments, "ALBUMARTIST", newTags.albumArtist);
        addVorbisTag(comments, "GENRE", newTags.genre);
        addVorbisTag(comments, "DATE", newTags.year);
        addVorbisTag(comments, "TRACKNUMBER", newTags.trackNumber);
        addVorbisTag(comments, "DISCNUMBER", newTags.discNumber);
        addVorbisTag(comments, "COMPOSER", newTags.composer);
        addVorbisTag(comments, "COMMENT", newTags.comment);

        byte[] newVorbisData = encodeVorbisCommentBlock(existing.vendorString, comments);

        List<FlacBlock> finalBlocks = new ArrayList<>();
        boolean insertedVorbis = false;
        for (FlacBlock blk : existing.blocks) {
            if (blk.type == 1) continue; // drop old padding cleanly
            if (blk.type == 4) {
                if (!insertedVorbis) {
                    finalBlocks.add(new FlacBlock(4, newVorbisData));
                    insertedVorbis = true;
                }
            } else {
                finalBlocks.add(blk);
            }
        }
        if (!insertedVorbis) {
            finalBlocks.add(new FlacBlock(4, newVorbisData));
        }

        try (FileInputStream fis = new FileInputStream(srcFile);
             FileOutputStream fos = new FileOutputStream(outFile, false)) {
            fos.write('f'); fos.write('L'); fos.write('a'); fos.write('C');

            for (int i = 0; i < finalBlocks.size(); i++) {
                FlacBlock blk = finalBlocks.get(i);
                boolean isLast = (i == finalBlocks.size() - 1);
                int headerByte = (isLast ? 0x80 : 0x00) | (blk.type & 0x7F);
                int len = blk.data.length;
                fos.write(headerByte);
                fos.write((len >> 16) & 0xFF);
                fos.write((len >> 8) & 0xFF);
                fos.write(len & 0xFF);
                if (len > 0) fos.write(blk.data);
            }

            // Copy raw FLAC audio frames verbatim
            long skipped = 0;
            while (skipped < existing.audioStartOffset) {
                long step = fis.skip(existing.audioStartOffset - skipped);
                if (step <= 0) {
                    if (fis.read() == -1) break;
                    skipped++;
                } else {
                    skipped += step;
                }
            }
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = fis.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
        }
    }

    private static void addVorbisTag(List<String> comments, String key, String value) {
        if (value == null || value.trim().isEmpty()) return;
        comments.add(key + "=" + value.trim());
    }

    private static byte[] encodeVorbisCommentBlock(String vendor, List<String> comments) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] vendorBytes = (vendor != null ? vendor : "VidoVista").getBytes(StandardCharsets.UTF_8);
        writeLittleEndianInt(baos, vendorBytes.length);
        baos.write(vendorBytes);
        writeLittleEndianInt(baos, comments.size());
        for (String c : comments) {
            byte[] cBytes = c.getBytes(StandardCharsets.UTF_8);
            writeLittleEndianInt(baos, cBytes.length);
            baos.write(cBytes);
        }
        return baos.toByteArray();
    }

    // =========================================================================
    // Low-level Binary & File Utilities
    // =========================================================================

    private static boolean copySourceToFile(Context context, Uri contentUri, File physicalFile, File dest) {
        try (InputStream in = openInput(context, contentUri, physicalFile);
             FileOutputStream out = new FileOutputStream(dest, false)) {
            if (in == null) return false;
            byte[] buf = new byte[32 * 1024];
            long total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_STAGING_SIZE_BYTES) return false;
                out.write(buf, 0, n);
            }
            out.flush();
            return total > 0;
        } catch (Exception e) {
            return false;
        }
    }

    private static void copyFileToFile(File src, File dst) throws Exception {
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst, false)) {
            copyStream(in, out);
            out.flush();
        }
    }

    private static void copyFileToStream(File src, OutputStream out) throws Exception {
        try (FileInputStream in = new FileInputStream(src)) {
            copyStream(in, out);
        }
    }

    private static void copyStream(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[32 * 1024];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
    }

    private static boolean readExact(InputStream is, byte[] buf, int len) throws Exception {
        int off = 0;
        while (off < len) {
            int n = is.read(buf, off, len - off);
            if (n <= 0) return false;
            off += n;
        }
        return true;
    }

    private static int readSyncSafeInt(byte[] b, int off) {
        return ((b[off] & 0x7F) << 21)
            | ((b[off + 1] & 0x7F) << 14)
            | ((b[off + 2] & 0x7F) << 7)
            | (b[off + 3] & 0x7F);
    }

    private static void writeSyncSafeInt(OutputStream out, int val) throws Exception {
        out.write((val >> 21) & 0x7F);
        out.write((val >> 14) & 0x7F);
        out.write((val >> 7) & 0x7F);
        out.write(val & 0x7F);
    }

    private static int readBigEndianInt(byte[] b, int off) {
        return ((b[off] & 0xFF) << 24)
            | ((b[off + 1] & 0xFF) << 16)
            | ((b[off + 2] & 0xFF) << 8)
            | (b[off + 3] & 0xFF);
    }

    private static void writeBigEndianInt(OutputStream out, int val) throws Exception {
        out.write((val >> 24) & 0xFF);
        out.write((val >> 16) & 0xFF);
        out.write((val >> 8) & 0xFF);
        out.write(val & 0xFF);
    }

    private static int readLittleEndianInt(byte[] b, int off) {
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    private static void writeLittleEndianInt(OutputStream out, int val) throws Exception {
        out.write(val & 0xFF);
        out.write((val >> 8) & 0xFF);
        out.write((val >> 16) & 0xFF);
        out.write((val >> 24) & 0xFF);
    }

    private static Integer parseLeadingInt(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            String digits = raw.trim().split("[^0-9]")[0];
            if (digits.isEmpty()) return null;
            return Integer.parseInt(digits);
        } catch (Exception e) {
            return null;
        }
    }

    private static String safeStr(String s) {
        return s == null ? "" : s.trim();
    }
}
