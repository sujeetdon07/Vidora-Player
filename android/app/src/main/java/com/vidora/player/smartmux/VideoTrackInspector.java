package com.vidora.player.smartmux;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.util.Log;

import java.io.FileDescriptor;

/**
 * Synchronous pre-inspection utility that checks whether a media URI is a
 * video-only file (no embedded audio track) BEFORE ExoPlayer attempts to load it.
 *
 * <p>This is the first gate in the Smart Mux pipeline. By pre-inspecting, we avoid
 * the scenario where ExoPlayer throws a PlaybackException on a video-only DASH file
 * before onTracksChanged can fire, which would prevent Smart Mux from ever activating.
 *
 * <p>All inspection is done synchronously on the calling thread (player thread).
 * Keep calls to a minimum — only call for local files where I/O cost is bounded.
 */
public class VideoTrackInspector {

    private static final String TAG = "VidoraSmartMux";

    public enum InspectionResult {
        /** File has both video and audio — normal playback, Smart Mux not needed. */
        NORMAL_AV,
        /** File has video track(s) but NO audio track — Smart Mux should activate. */
        VIDEO_ONLY,
        /** File has only audio (no video) — not a video file, Smart Mux not applicable. */
        AUDIO_ONLY,
        /** Inspection could not determine track layout (content:// URI not locally readable,
         *  DRM, or retriever error). Fall through to ExoPlayer for track detection. */
        UNKNOWN
    }

    /**
     * Inspects the given URI for track layout.
     *
     * @param context Application context (for ContentResolver access).
     * @param uri     The media URI — file://, content://, or path-derived.
     * @param filePath Optional absolute file path if already resolved (faster path for file://).
     * @return {@link InspectionResult} indicating the track layout.
     */
    public static InspectionResult inspect(Context context, Uri uri, String filePath) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            boolean set = false;

            // Prefer direct file path — fastest and most reliable
            if (filePath != null && !filePath.isEmpty()) {
                try {
                    retriever.setDataSource(filePath);
                    set = true;
                } catch (Exception e) {
                    Log.d(TAG, "VideoTrackInspector: direct path failed, trying URI: " + e.getMessage());
                }
            }

            // Fall back to URI-based access (works for content:// and file://)
            if (!set && uri != null) {
                try {
                    retriever.setDataSource(context, uri);
                    set = true;
                } catch (Exception e) {
                    Log.d(TAG, "VideoTrackInspector: URI setDataSource failed: " + e.getMessage());
                }
            }

            if (!set) {
                return InspectionResult.UNKNOWN;
            }

            String hasVideo = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO);
            String hasAudio = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO);

            boolean videoPresent = "yes".equalsIgnoreCase(hasVideo);
            boolean audioPresent = "yes".equalsIgnoreCase(hasAudio);

            Log.d(TAG, "VideoTrackInspector: hasVideo=" + hasVideo + " hasAudio=" + hasAudio
                + " for " + (filePath != null ? filePath : uri));

            if (videoPresent && audioPresent) {
                return InspectionResult.NORMAL_AV;
            } else if (videoPresent) {
                // MediaMetadataRetriever on Android is unreliable for Matroska (MKV) and WebM
                // containers with HE-AAC (A_AAC-5), multichannel 5.1, or high-efficiency audio codecs.
                // If it reports video-only on an MKV or WebM, treat as UNKNOWN so ExoPlayer's
                // native MatroskaExtractor can inspect the real tracks without blocking playback.
                String checkPath = filePath != null ? filePath : (uri != null ? uri.toString() : "");
                String lower = checkPath.toLowerCase();
                if (lower.endsWith(".mkv") || lower.endsWith(".webm")) {
                    Log.d(TAG, "VideoTrackInspector: MKV/WebM detected with unconfirmed audio by retriever, deferring to ExoPlayer");
                    return InspectionResult.UNKNOWN;
                }
                return InspectionResult.VIDEO_ONLY;
            } else if (audioPresent) {
                return InspectionResult.AUDIO_ONLY;
            } else {
                // Neither reported — retriever may have failed silently; let ExoPlayer decide
                return InspectionResult.UNKNOWN;
            }

        } catch (Exception e) {
            Log.w(TAG, "VideoTrackInspector: inspection error: " + e.getMessage());
            return InspectionResult.UNKNOWN;
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {}
        }
    }
}
