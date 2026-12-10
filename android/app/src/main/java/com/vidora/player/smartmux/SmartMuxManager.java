package com.vidora.player.smartmux;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.MergingMediaSource;

import com.getcapacitor.JSObject;

import java.io.File;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Orchestrator for Vidora Smart Mux / Smart Audio Pairing.
 * Coordinates video track detection, audio discovery, scoring,
 * zero-reencoding playback composition, and fallback remuxing.
 */
public class SmartMuxManager {

    private static final String TAG = "VidoraSmartMux";
    private static final String TEMP_MUX_DIR = "smart_mux_cache";

    public interface SmartMuxListener {
        void onSmartMuxStatusChanged(SmartMuxState state, @Nullable AudioCandidate candidate, @Nullable String message);
        void onApplyMergingMediaSource(@NonNull MediaSource mergingMediaSource, @NonNull AudioCandidate candidate);
    }

    private final Context context;
    private final SmartAudioPairingCache cache;
    private final ExecutorService executor;
    private final Handler mainHandler;

    private SmartMuxState currentState = SmartMuxState.NOT_REQUIRED;
    private AudioCandidate currentPairedCandidate = null;
    private AudioCandidate pendingConfirmationCandidate = null;
    private SmartMuxListener listener = null;

    private Uri activeVideoUri = null;
    private String activeVideoPath = null;
    private String activeVideoName = null;
    private long activeVideoDuration = 0;
    private long activeVideoSize = 0;
    private long activeVideoLastModified = 0;
    private boolean isPairingInProgress = false;

    public SmartMuxManager(Context context) {
        this.context = context.getApplicationContext();
        this.cache = SmartAudioPairingCache.getInstance(this.context);
        this.executor = Executors.newSingleThreadExecutor();
        this.mainHandler = new Handler(Looper.getMainLooper());
        cleanOldTempMuxFiles(this.context);
    }

    public void setListener(SmartMuxListener listener) {
        this.listener = listener;
    }

    public SmartMuxState getCurrentState() {
        return currentState;
    }

    @Nullable
    public AudioCandidate getCurrentPairedCandidate() {
        return currentPairedCandidate;
    }

    @Nullable
    public AudioCandidate getPendingConfirmationCandidate() {
        return pendingConfirmationCandidate;
    }

    public void resetForNewMedia(
        Uri videoUri,
        @Nullable String videoPath,
        @Nullable String videoName,
        long durationMs,
        long sizeBytes
    ) {
        this.activeVideoUri = videoUri;
        this.activeVideoPath = videoPath;
        this.activeVideoName = videoName;
        this.activeVideoDuration = durationMs;
        this.activeVideoSize = sizeBytes;
        this.activeVideoLastModified = 0;

        if (videoPath != null && !videoPath.isEmpty()) {
            File f = new File(videoPath);
            if (f.exists()) {
                this.activeVideoLastModified = f.lastModified();
                if (this.activeVideoSize <= 0) {
                    this.activeVideoSize = f.length();
                }
                if (this.activeVideoName == null || this.activeVideoName.isEmpty()) {
                    this.activeVideoName = f.getName();
                }
            }
        }

        if (this.activeVideoName == null && videoUri != null) {
            this.activeVideoName = videoUri.getLastPathSegment();
        }

        this.currentPairedCandidate = null;
        this.pendingConfirmationCandidate = null;
        this.isPairingInProgress = false;
        updateState(SmartMuxState.CHECKING, null, "Checking media tracks");
    }

    /**
     * Checks if a pairing already exists in cache for this video.
     */
    @Nullable
    public AudioCandidate checkCachedPairing() {
        if (activeVideoUri == null) return null;
        String cacheKey = SmartAudioPairingCache.buildCacheKey(activeVideoUri, activeVideoSize, activeVideoLastModified);
        return cache.get(context, cacheKey);
    }

    /**
     * Called when media has both video and audio tracks. Smart Mux is not required.
     */
    public void onNormalMediaDetected() {
        if (currentState != SmartMuxState.PLAYING_PAIRED) {
            updateState(SmartMuxState.NOT_REQUIRED, null, "Normal media with embedded audio");
        }
    }

    /**
     * Called when Media3 reports tracks containing video but NO audio.
     */
    public void handleVideoOnlyDetected(DefaultMediaSourceFactory mediaSourceFactory) {
        if (currentState == SmartMuxState.PLAYING_PAIRED || isPairingInProgress) {
            return;
        }

        isPairingInProgress = true;
        updateState(SmartMuxState.VIDEO_ONLY_DETECTED, null, "Video-only file detected");

        // First check fast pairing cache
        AudioCandidate cached = checkCachedPairing();
        if (cached != null) {
            Log.i(TAG, "Instant smart pairing from cache: " + cached.getDisplayName());
            applyPairedAudio(mediaSourceFactory, cached);
            isPairingInProgress = false;
            return;
        }

        // Perform background candidate scanning
        updateState(SmartMuxState.SEARCHING_AUDIO, null, "Searching for matching audio");
        executor.execute(() -> {
            try {
                List<AudioCandidate> candidates = AudioCandidateScanner.scanCandidates(
                    context,
                    activeVideoUri,
                    activeVideoPath,
                    activeVideoName,
                    activeVideoDuration,
                    activeVideoLastModified
                );

                mainHandler.post(() -> {
                    isPairingInProgress = false;
                    if (candidates.isEmpty()) {
                        updateState(SmartMuxState.NO_AUDIO_FOUND, null, "No matching audio asset found");
                        return;
                    }

                    AudioCandidate best = candidates.get(0);
                    Log.i(TAG, "Best audio candidate: " + best.getDisplayName() + " with confidence " + best.getConfidenceScore());

                    if (best.getConfidenceScore() >= SmartAudioMatcher.AUTOMATIC_PAIRING_THRESHOLD) {
                        applyPairedAudio(mediaSourceFactory, best);
                    } else if (best.getConfidenceScore() >= SmartAudioMatcher.CONFIRMATION_THRESHOLD) {
                        pendingConfirmationCandidate = best;
                        updateState(SmartMuxState.AUDIO_FOUND, best, "Matching audio found (confirmation required)");
                    } else {
                        updateState(SmartMuxState.LOW_CONFIDENCE, best, "Low confidence audio match");
                    }
                });
            } catch (Exception e) {
                Log.e(TAG, "Audio pairing scan failed: " + e.getMessage(), e);
                mainHandler.post(() -> {
                    isPairingInProgress = false;
                    updateState(SmartMuxState.FAILED, null, "Error scanning audio: " + e.getMessage());
                });
            }
        });
    }

    public void confirmPendingPairing(DefaultMediaSourceFactory mediaSourceFactory) {
        if (pendingConfirmationCandidate != null) {
            applyPairedAudio(mediaSourceFactory, pendingConfirmationCandidate);
            pendingConfirmationCandidate = null;
        }
    }

    public void playSilently() {
        pendingConfirmationCandidate = null;
        updateState(SmartMuxState.NOT_REQUIRED, null, "User chose to play silently");
    }

    private void applyPairedAudio(DefaultMediaSourceFactory mediaSourceFactory, AudioCandidate candidate) {
        this.currentPairedCandidate = candidate;

        // Persist to cache
        if (activeVideoUri != null) {
            String cacheKey = SmartAudioPairingCache.buildCacheKey(activeVideoUri, activeVideoSize, activeVideoLastModified);
            cache.put(cacheKey, candidate);
        }

        try {
            MediaSource mergedSource = createMergingMediaSource(mediaSourceFactory, activeVideoUri, candidate.getUri());

            // Update state to PLAYING_PAIRED BEFORE calling the listener so the UI reflects
            // the pairing immediately. The listener then applies it on the player thread.
            // If player setup fails, the listener's onPlayerError will surface the problem.
            updateState(SmartMuxState.PLAYING_PAIRED, candidate, "Playing with synchronized external audio");

            if (listener != null) {
                listener.onApplyMergingMediaSource(mergedSource, candidate);
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to apply MergingMediaSource: " + e.getMessage(), e);
            // Evict the bad cache entry so next open re-attempts matching
            if (activeVideoUri != null) {
                String cacheKey = SmartAudioPairingCache.buildCacheKey(activeVideoUri, activeVideoSize, activeVideoLastModified);
                cache.evict(cacheKey);
            }
            this.currentPairedCandidate = null;
            updateState(SmartMuxState.FAILED, candidate, "Failed to create merged media source: " + e.getMessage());
        }
    }

    /**
     * Creates a synchronized MergingMediaSource merging video and audio streams at decoder level.
     * Zero re-encoding, zero storage, original HDR/HEVC/4K preserved.
     */
    @OptIn(markerClass = UnstableApi.class)
    public static MediaSource createMergingMediaSource(
        DefaultMediaSourceFactory mediaSourceFactory,
        Uri videoUri,
        Uri audioUri
    ) {
        MediaSource videoSource = mediaSourceFactory.createMediaSource(MediaItem.fromUri(videoUri));
        MediaSource audioSource = mediaSourceFactory.createMediaSource(MediaItem.fromUri(audioUri));
        return new MergingMediaSource(true, true, videoSource, audioSource);
    }

    /**
     * Fallback stream-copy remuxer using MediaExtractor + MediaMuxer.
     * Only copies compressed packets into an app-cache MP4 file without decoding/re-encoding.
     */
    public static File createStreamCopyMux(Context context, Uri videoUri, Uri audioUri) throws Exception {
        File cacheDir = new File(context.getCacheDir(), TEMP_MUX_DIR);
        if (!cacheDir.exists()) {
            cacheDir.mkdirs();
        }

        String fileName = "mux_" + Math.abs((videoUri.toString() + audioUri.toString()).hashCode()) + ".mp4";
        File outputFile = new File(cacheDir, fileName);

        if (outputFile.exists() && outputFile.length() > 0) {
            return outputFile;
        }

        MediaExtractor videoExtractor = new MediaExtractor();
        MediaExtractor audioExtractor = new MediaExtractor();
        MediaMuxer muxer = null;
        boolean muxerStarted = false;

        try {
            videoExtractor.setDataSource(context, videoUri, null);
            audioExtractor.setDataSource(context, audioUri, null);

            muxer = new MediaMuxer(outputFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

            int videoTrackIndex = -1;
            int inVideoTrack = -1;
            for (int i = 0; i < videoExtractor.getTrackCount(); i++) {
                MediaFormat format = videoExtractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("video/")) {
                    inVideoTrack = i;
                    videoTrackIndex = muxer.addTrack(format);
                    break;
                }
            }

            int audioTrackIndex = -1;
            int inAudioTrack = -1;
            for (int i = 0; i < audioExtractor.getTrackCount(); i++) {
                MediaFormat format = audioExtractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    inAudioTrack = i;
                    audioTrackIndex = muxer.addTrack(format);
                    break;
                }
            }

            if (videoTrackIndex == -1 || audioTrackIndex == -1) {
                throw new IllegalStateException("Could not find both video and audio tracks for stream copying.");
            }

            muxer.start();
            muxerStarted = true;

            // Stream copy video packets
            videoExtractor.selectTrack(inVideoTrack);
            ByteBuffer buffer = ByteBuffer.allocate(1024 * 1024);
            MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();

            while (true) {
                bufferInfo.size = videoExtractor.readSampleData(buffer, 0);
                if (bufferInfo.size < 0) {
                    break;
                }
                bufferInfo.presentationTimeUs = videoExtractor.getSampleTime();
                bufferInfo.flags = mapExtractorFlagsToBufferFlags(videoExtractor.getSampleFlags());
                muxer.writeSampleData(videoTrackIndex, buffer, bufferInfo);
                videoExtractor.advance();
            }

            // Stream copy audio packets
            audioExtractor.selectTrack(inAudioTrack);
            while (true) {
                bufferInfo.size = audioExtractor.readSampleData(buffer, 0);
                if (bufferInfo.size < 0) {
                    break;
                }
                bufferInfo.presentationTimeUs = audioExtractor.getSampleTime();
                bufferInfo.flags = mapExtractorFlagsToBufferFlags(audioExtractor.getSampleFlags());
                muxer.writeSampleData(audioTrackIndex, buffer, bufferInfo);
                audioExtractor.advance();
            }

            return outputFile;
        } finally {
            try {
                videoExtractor.release();
            } catch (Exception ignored) {}
            try {
                audioExtractor.release();
            } catch (Exception ignored) {}
            if (muxer != null) {
                try {
                    // Only call stop() if start() was successfully called; otherwise we get
                    // IllegalStateException from the MediaMuxer state machine.
                    if (muxerStarted) {
                        muxer.stop();
                    }
                    muxer.release();
                } catch (Exception ignored) {}
            }
        }
    }

    private static int mapExtractorFlagsToBufferFlags(int sampleFlags) {
        int flags = 0;
        if ((sampleFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
            flags |= MediaCodec.BUFFER_FLAG_KEY_FRAME;
        }
        if ((sampleFlags & MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME) != 0) {
            flags |= MediaCodec.BUFFER_FLAG_PARTIAL_FRAME;
        }
        return flags;
    }

    private static void cleanOldTempMuxFiles(Context context) {
        new Thread(() -> {
            try {
                File cacheDir = new File(context.getCacheDir(), TEMP_MUX_DIR);
                if (cacheDir.exists() && cacheDir.isDirectory()) {
                    File[] files = cacheDir.listFiles();
                    if (files != null) {
                        long now = System.currentTimeMillis();
                        for (File f : files) {
                            if (now - f.lastModified() > 24 * 60 * 60 * 1000L) {
                                f.delete();
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }).start();
    }

    private void updateState(SmartMuxState newState, @Nullable AudioCandidate candidate, @Nullable String message) {
        this.currentState = newState;
        Log.d(TAG, "SmartMux State -> " + newState + (message != null ? ": " + message : ""));
        if (listener != null) {
            listener.onSmartMuxStatusChanged(newState, candidate, message);
        }
    }

    public JSObject getStatusAsJSObject() {
        JSObject obj = new JSObject();
        obj.put("state", currentState.name());
        obj.put("isPaired", currentState == SmartMuxState.PLAYING_PAIRED);
        if (currentPairedCandidate != null) {
            obj.put("pairedAudio", currentPairedCandidate.toJSObject());
        } else if (pendingConfirmationCandidate != null) {
            obj.put("pendingAudio", pendingConfirmationCandidate.toJSObject());
        }
        return obj;
    }
}
