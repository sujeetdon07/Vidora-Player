package com.vidora.player.smartmux;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Discovers candidate audio files in device storage and MediaStore
 * for pairing with video-only files.
 */
public class AudioCandidateScanner {

    private static final String TAG = "VidoraSmartMux";

    private static final Set<String> AUDIO_EXTENSIONS = new HashSet<>();
    static {
        AUDIO_EXTENSIONS.add(".m4a");
        AUDIO_EXTENSIONS.add(".mp3");
        AUDIO_EXTENSIONS.add(".aac");
        AUDIO_EXTENSIONS.add(".opus");
        AUDIO_EXTENSIONS.add(".ogg");
        AUDIO_EXTENSIONS.add(".weba");
        AUDIO_EXTENSIONS.add(".wav");
        AUDIO_EXTENSIONS.add(".flac");
        AUDIO_EXTENSIONS.add(".m4b");
        AUDIO_EXTENSIONS.add(".mp4"); // Some downloaders save DASH audio in mp4 container
    }

    /**
     * Scans for matching audio candidates for the given video.
     */
    public static List<AudioCandidate> scanCandidates(
        Context context,
        Uri videoUri,
        String videoPath,
        String videoName,
        long videoDurationMs,
        long videoLastModifiedMs
    ) {
        List<AudioCandidate> candidates = new ArrayList<>();
        Set<String> seenPaths = new HashSet<>();

        // 1. Filesystem scan if physical path is available
        if (videoPath != null && !videoPath.trim().isEmpty()) {
            try {
                File videoFile = new File(videoPath);
                File parentDir = videoFile.getParentFile();
                if (parentDir != null && parentDir.isDirectory() && parentDir.canRead()) {
                    File[] files = parentDir.listFiles();
                    if (files != null) {
                        for (File f : files) {
                            if (f.isFile() && !f.getAbsolutePath().equalsIgnoreCase(videoPath)) {
                                String ext = getFileExtension(f.getName()).toLowerCase(Locale.ROOT);
                                if (AUDIO_EXTENSIONS.contains(ext)) {
                                    AudioCandidate candidate = inspectFileCandidate(context, f);
                                    if (candidate != null) {
                                        candidates.add(candidate);
                                        seenPaths.add(f.getAbsolutePath());
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Error during filesystem audio candidate scan: " + e.getMessage());
            }
        }

        // 2. MediaStore audio query as fallback / complement
        try {
            scanMediaStoreCandidates(context, videoPath, videoName, seenPaths, candidates);
        } catch (Exception e) {
            Log.w(TAG, "Error during MediaStore audio candidate scan: " + e.getMessage());
        }

        // 3. Score candidates and rank
        List<AudioCandidate> ranked = new ArrayList<>();
        for (AudioCandidate candidate : candidates) {
            int score = SmartAudioMatcher.calculateScore(
                videoName,
                videoPath,
                videoDurationMs,
                videoLastModifiedMs,
                candidate
            );
            if (score >= 40) { // Keep reasonable candidates
                ranked.add(candidate);
            }
        }

        Collections.sort(ranked, (a, b) -> Integer.compare(b.getConfidenceScore(), a.getConfidenceScore()));
        return ranked;
    }

    private static AudioCandidate inspectFileCandidate(Context context, File file) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(file.getAbsolutePath());

            String hasAudio = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO);
            String hasVideo = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO);
            String mimeType = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);

            // If it has video and audio, it's a full video file, not an audio asset.
            // Exception: some DASH audio tracks in MP4 containers incorrectly report hasVideo=yes.
            // Accept them if the MIME type is an audio/* type.
            boolean isFullAV = "yes".equalsIgnoreCase(hasVideo) && "yes".equalsIgnoreCase(hasAudio);
            if (isFullAV) {
                // If MIME explicitly says audio, it is a DASH audio container — keep it.
                if (mimeType == null || !mimeType.toLowerCase(Locale.ROOT).startsWith("audio/")) {
                    return null;
                }
            }

            // Must have audio
            boolean reportedHasAudio = "yes".equalsIgnoreCase(hasAudio);
            if (!reportedHasAudio) {
                // Fallback: accept if MIME is audio/* and has a positive duration
                boolean mimeIsAudio = (mimeType != null && mimeType.toLowerCase(Locale.ROOT).startsWith("audio/"));
                String durationFallbackStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                long durationFallback = 0;
                try { if (durationFallbackStr != null) durationFallback = Long.parseLong(durationFallbackStr); } catch (NumberFormatException ignored) {}
                if (!mimeIsAudio || durationFallback <= 0) {
                    return null;
                }
            }

            long durationMs = 0;
            String durationStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (durationStr != null) {
                try {
                    durationMs = Long.parseLong(durationStr);
                } catch (NumberFormatException ignored) {}
            }

            if (mimeType == null) {
                mimeType = guessAudioMimeType(file.getName());
            }

            // Extract actual audio format metadata for reliable Signal 7 scoring
            int sampleRate = 0;
            int channelCount = 0;
            try {
                String srStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE);
                if (srStr != null) sampleRate = Integer.parseInt(srStr);
            } catch (NumberFormatException ignored) {}
            try {
                String chStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE);
                // Channel count is not exposed via a dedicated key in all API levels;
                // we leave channelCount as 0 to indicate "readable but count unknown".
                // A positive sampleRate alone is sufficient to confirm the file is readable.
            } catch (Exception ignored) {}

            AudioCandidate candidate = new AudioCandidate(
                Uri.fromFile(file),
                file.getAbsolutePath(),
                file.getName(),
                durationMs,
                file.length(),
                mimeType,
                file.lastModified()
            );

            candidate.setCodec(cleanMimeToCodec(mimeType));
            // Use actual extracted sampleRate; keep channelCount default (2) unless we can determine it
            if (sampleRate > 0) {
                candidate.setSampleRate(sampleRate);
                candidate.setChannelCount(2); // Assume stereo when readable; avoids Signal 7 false rejection
            } else {
                // sampleRate == 0 means retriever could not read audio — mark as unreadable
                candidate.setSampleRate(-1);
                candidate.setChannelCount(-1);
            }
            return candidate;
        } catch (Exception e) {
            Log.d(TAG, "Cannot inspect candidate file: " + file.getName() + " - " + e.getMessage());
            return null;
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {}
        }
    }

    private static void scanMediaStoreCandidates(
        Context context,
        String videoPath,
        String videoName,
        Set<String> seenPaths,
        List<AudioCandidate> outList
    ) {
        ContentResolver resolver = context.getContentResolver();
        String bucketName = null;
        if (videoPath != null && !videoPath.isEmpty()) {
            File vf = new File(videoPath);
            File parent = vf.getParentFile();
            if (parent != null) {
                bucketName = parent.getName();
            }
        }

        List<String> projectionList = new ArrayList<>();
        projectionList.add(MediaStore.Audio.Media._ID);
        projectionList.add(MediaStore.Audio.Media.DISPLAY_NAME);
        projectionList.add(MediaStore.Audio.Media.DURATION);
        projectionList.add(MediaStore.Audio.Media.SIZE);
        projectionList.add(MediaStore.Audio.Media.MIME_TYPE);
        projectionList.add(MediaStore.Audio.Media.DATE_MODIFIED);
        projectionList.add(MediaStore.Audio.Media.DATA);

        String selection = null;
        String[] selectionArgs = null;

        if (bucketName != null && !bucketName.isEmpty()) {
            selection = MediaStore.Audio.Media.BUCKET_DISPLAY_NAME + " = ?";
            selectionArgs = new String[]{ bucketName };
        }

        // NOTE: Do NOT put LIMIT in the ORDER BY string — it is not supported on all Android/OEM
        // versions and crashes on some devices. We cap results in the Java loop instead.
        Uri queryUri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        try (Cursor cursor = resolver.query(
            queryUri,
            projectionList.toArray(new String[0]),
            selection,
            selectionArgs,
            MediaStore.Audio.Media.DATE_ADDED + " DESC"
        )) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndex(MediaStore.Audio.Media._ID);
                int nameCol = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME);
                int durCol = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION);
                int sizeCol = cursor.getColumnIndex(MediaStore.Audio.Media.SIZE);
                int mimeCol = cursor.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE);
                int modCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATE_MODIFIED);
                // DATA column is deprecated on Android Q+ (API 29+) but we still read it as a
                // best-effort fallback for deduplication. Primary URI is always built from _ID.
                int dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA);

                int count = 0;
                while (cursor.moveToNext() && count < 50) {
                    long id = idCol != -1 ? cursor.getLong(idCol) : 0;
                    if (id <= 0) continue;

                    String name = nameCol != -1 ? cursor.getString(nameCol) : "";
                    // Use DATA only for path-based deduplication; prefer content:// URI for playback
                    String path = (dataCol != -1) ? cursor.getString(dataCol) : null;
                    if (path == null) path = "";
                    long dur = durCol != -1 ? cursor.getLong(durCol) : 0;
                    long size = sizeCol != -1 ? cursor.getLong(sizeCol) : 0;
                    String mime = mimeCol != -1 ? cursor.getString(mimeCol) : "";
                    // DATE_MODIFIED from MediaStore is in seconds — convert to milliseconds
                    long mod = modCol != -1 ? cursor.getLong(modCol) * 1000L : 0;

                    if (!path.isEmpty() && seenPaths.contains(path)) {
                        continue;
                    }

                    // Always use the stable content:// URI built from _ID for playback compatibility
                    Uri contentUri = Uri.withAppendedPath(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, String.valueOf(id));
                    AudioCandidate candidate = new AudioCandidate(
                        contentUri,
                        path,
                        name != null ? name : "",
                        dur,
                        size,
                        mime != null ? mime : "audio/*",
                        mod
                    );
                    // For MediaStore entries, assume they are readable (MediaStore validates them)
                    candidate.setSampleRate(44100);
                    candidate.setChannelCount(2);
                    candidate.setCodec(cleanMimeToCodec(mime));
                    outList.add(candidate);
                    if (!path.isEmpty()) {
                        seenPaths.add(path);
                    }
                    count++;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "MediaStore audio query failed: " + e.getMessage());
        }
    }

    private static String getFileExtension(String filename) {
        if (filename == null) return "";
        int dot = filename.lastIndexOf('.');
        if (dot >= 0) {
            return filename.substring(dot);
        }
        return "";
    }

    private static String guessAudioMimeType(String filename) {
        String ext = getFileExtension(filename).toLowerCase(Locale.ROOT);
        switch (ext) {
            case ".m4a": return "audio/mp4";
            case ".mp3": return "audio/mpeg";
            case ".aac": return "audio/aac";
            case ".opus": return "audio/opus";
            case ".ogg": return "audio/ogg";
            case ".weba": return "audio/webm";
            case ".wav": return "audio/wav";
            case ".flac": return "audio/flac";
            default: return "audio/*";
        }
    }

    private static String cleanMimeToCodec(String mime) {
        if (mime == null) return "Audio";
        String m = mime.toLowerCase(Locale.ROOT);
        if (m.contains("mp4") || m.contains("m4a") || m.contains("aac")) return "AAC";
        if (m.contains("mpeg") || m.contains("mp3")) return "MP3";
        if (m.contains("opus")) return "Opus";
        if (m.contains("vorbis") || m.contains("ogg")) return "Vorbis";
        if (m.contains("flac")) return "FLAC";
        if (m.contains("wav")) return "PCM WAV";
        return "Audio";
    }
}
