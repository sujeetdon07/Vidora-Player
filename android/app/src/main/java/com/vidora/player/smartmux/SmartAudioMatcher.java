package com.vidora.player.smartmux;

import java.io.File;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Intelligent multi-signal matching algorithm for pairing video-only files
 * with corresponding audio tracks.
 */
public class SmartAudioMatcher {

    public static final int AUTOMATIC_PAIRING_THRESHOLD = 85;
    public static final int CONFIRMATION_THRESHOLD = 70;

    private static final Pattern EXTENSION_PATTERN = Pattern.compile("\\.[a-zA-Z0-9]{2,5}$");
    private static final Pattern QUALITY_TAGS_PATTERN = Pattern.compile("(?i)\\b(2160p|1440p|1080p|720p|480p|360p|240p|144p|4k|2k|uhd|fhd|hd|sd|hevc|x264|x265|avc|10bit|8bit|hdr|sdr)\\b");
    private static final Pattern ROLE_TAGS_PATTERN = Pattern.compile("(?i)\\b(video|audio|track|stream|sound|track1|track2)\\b");
    private static final Pattern DELIMITER_PATTERN = Pattern.compile("[_\\-.\\[\\]()\\s]+");

    /**
     * Calculates a matching confidence score (0 - 100) between a video file and an audio candidate.
     */
    public static int calculateScore(
        String videoName,
        String videoPath,
        long videoDurationMs,
        long videoLastModifiedMs,
        AudioCandidate audio
    ) {
        if (videoName == null || audio == null) {
            return 0;
        }

        String rawVideoBase = removeExtension(videoName);
        String rawAudioBase = removeExtension(audio.getDisplayName());

        if (rawVideoBase.isEmpty() || rawAudioBase.isEmpty()) {
            return 0;
        }

        int score = 0;
        StringBuilder reason = new StringBuilder();

        // Signal 1: Exact basename match (without extension)
        if (rawVideoBase.equalsIgnoreCase(rawAudioBase)) {
            score = 95;
            reason.append("Exact basename match; ");
        } else {
            // Signal 2: Normalized basename match
            String normVideo = normalizeName(rawVideoBase);
            String normAudio = normalizeName(rawAudioBase);

            if (!normVideo.isEmpty() && normVideo.equalsIgnoreCase(normAudio)) {
                score = 90;
                reason.append("Normalized basename match; ");
            } else {
                // Signal 3: Token similarity / Jaccard overlap
                float tokenSim = calculateTokenSimilarity(normVideo, normAudio);
                if (tokenSim >= 0.85f) {
                    score = 80;
                    reason.append(String.format(Locale.US, "High token similarity (%.0f%%); ", tokenSim * 100));
                } else if (tokenSim >= 0.65f) {
                    score = 70;
                    reason.append(String.format(Locale.US, "Moderate token similarity (%.0f%%); ", tokenSim * 100));
                } else if (tokenSim >= 0.40f) {
                    score = 50;
                    reason.append(String.format(Locale.US, "Low token similarity (%.0f%%); ", tokenSim * 100));
                } else {
                    // Tokens are completely divergent
                    score = 15;
                }
            }
        }

        // Signal 4: Same parent directory
        if (videoPath != null && !videoPath.isEmpty() && !audio.getFilePath().isEmpty()) {
            File vFile = new File(videoPath);
            File aFile = new File(audio.getFilePath());
            File vParent = vFile.getParentFile();
            File aParent = aFile.getParentFile();

            if (vParent != null && aParent != null && vParent.equals(aParent)) {
                score += 10;
                reason.append("Same folder (+10); ");
            }
        }

        // Signal 5: Duration compatibility
        if (videoDurationMs > 0 && audio.getDurationMs() > 0) {
            long diffMs = Math.abs(videoDurationMs - audio.getDurationMs());
            if (diffMs <= 1500) {
                score += 10;
                reason.append("Precise duration match (+10); ");
            } else if (diffMs <= 3500 || diffMs <= (videoDurationMs * 0.025f)) {
                score += 5;
                reason.append("Compatible duration (+5); ");
            } else if (videoDurationMs > 30000 && diffMs > 15000) {
                // Major duration divergence for normal-length videos -> severe penalty
                score -= 45;
                reason.append("Duration mismatch (-45); ");
            } else if (diffMs > 6000) {
                score -= 15;
                reason.append("Moderate duration discrepancy (-15); ");
            }
        }

        // Signal 6: Creation / Modification Timestamp proximity
        if (videoLastModifiedMs > 0 && audio.getLastModifiedMs() > 0) {
            long timeDiffMs = Math.abs(videoLastModifiedMs - audio.getLastModifiedMs());
            // Within 15 minutes (likely downloaded at the same time by the same app)
            if (timeDiffMs <= 15 * 60 * 1000L) {
                score += 5;
                reason.append("Close timestamp proximity (+5); ");
            }
        }

        // Signal 7: Format viability check
        if (audio.getChannelCount() <= 0 && audio.getSampleRate() <= 0) {
            // Unreadable audio candidate
            score = 0;
            reason.append("Unusable/unreadable audio format (rejected); ");
        }

        int finalScore = Math.max(0, Math.min(100, score));
        audio.setConfidenceScore(finalScore);
        audio.setMatchReason(reason.toString().trim());
        return finalScore;
    }

    /**
     * Normalizes a filename by removing quality tags, role tags, and punctuation.
     */
    public static String normalizeName(String name) {
        if (name == null) return "";
        String s = name.toLowerCase(Locale.ROOT);
        s = EXTENSION_PATTERN.matcher(s).replaceAll("");
        s = DELIMITER_PATTERN.matcher(s).replaceAll(" ");
        s = QUALITY_TAGS_PATTERN.matcher(s).replaceAll("");
        s = ROLE_TAGS_PATTERN.matcher(s).replaceAll("");
        s = s.replaceAll("\\s+", " ");
        return s.trim();
    }

    public static String removeExtension(String filename) {
        if (filename == null) return "";
        int dot = filename.lastIndexOf('.');
        if (dot > 0) {
            return filename.substring(0, dot);
        }
        return filename;
    }

    private static float calculateTokenSimilarity(String strA, String strB) {
        if (strA == null || strB == null || strA.isEmpty() || strB.isEmpty()) return 0f;

        Set<String> tokensA = new HashSet<>(Arrays.asList(strA.split("\\s+")));
        Set<String> tokensB = new HashSet<>(Arrays.asList(strB.split("\\s+")));

        tokensA.remove("");
        tokensB.remove("");

        if (tokensA.isEmpty() || tokensB.isEmpty()) return 0f;

        Set<String> intersection = new HashSet<>(tokensA);
        intersection.retainAll(tokensB);

        Set<String> union = new HashSet<>(tokensA);
        union.addAll(tokensB);

        if (union.isEmpty()) return 0f;
        return (float) intersection.size() / (float) union.size();
    }
}
