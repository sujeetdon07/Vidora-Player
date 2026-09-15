package com.vidora.player.smartmux;

import android.net.Uri;
import org.junit.Test;
import static org.junit.Assert.*;

public class SmartAudioMatcherTest {

    @Test
    public void testNormalizeName() {
        assertEquals("movie", SmartAudioMatcher.normalizeName("Movie 1080p.mp4"));
        assertEquals("movie", SmartAudioMatcher.normalizeName("Movie_1080p_video.mp4"));
        assertEquals("movie", SmartAudioMatcher.normalizeName("Movie [1080p].mp4"));
        assertEquals("movie", SmartAudioMatcher.normalizeName("Movie [audio].m4a"));
        assertEquals("abc123", SmartAudioMatcher.normalizeName("abc123.video.mp4"));
        assertEquals("abc123", SmartAudioMatcher.normalizeName("abc123.audio.m4a"));
    }

    @Test
    public void testExactBasenameMatch() {
        AudioCandidate audio = new AudioCandidate(
            Uri.parse("file:///storage/emulated/0/Download/Movie%201080p.m4a"),
            "/storage/emulated/0/Download/Movie 1080p.m4a",
            "Movie 1080p.m4a",
            120000,
            5000000,
            "audio/mp4",
            System.currentTimeMillis()
        );

        int score = SmartAudioMatcher.calculateScore(
            "Movie 1080p.mp4",
            "/storage/emulated/0/Download/Movie 1080p.mp4",
            120500, // 500ms diff
            System.currentTimeMillis(),
            audio
        );

        // Exact basename (95) + same folder (10) + duration match (10) + timestamp (5) = clamped 100
        assertTrue("Expected score >= 90 for exact basename match, got " + score, score >= 90);
        assertTrue("Should meet automatic pairing threshold", score >= SmartAudioMatcher.AUTOMATIC_PAIRING_THRESHOLD);
    }

    @Test
    public void testQualityAndRoleSuffixMatching() {
        AudioCandidate audio = new AudioCandidate(
            Uri.parse("file:///storage/emulated/0/Download/Movie_1080p_audio.m4a"),
            "/storage/emulated/0/Download/Movie_1080p_audio.m4a",
            "Movie_1080p_audio.m4a",
            3600000,
            50000000,
            "audio/mp4",
            System.currentTimeMillis()
        );

        int score = SmartAudioMatcher.calculateScore(
            "Movie_1080p_video.mp4",
            "/storage/emulated/0/Download/Movie_1080p_video.mp4",
            3600200, // 200ms diff
            System.currentTimeMillis(),
            audio
        );

        assertTrue("Expected score >= 85 for normalized match, got " + score, score >= 85);
        assertTrue("Should meet automatic pairing threshold", score >= SmartAudioMatcher.AUTOMATIC_PAIRING_THRESHOLD);
    }

    @Test
    public void testDottedTokensMatching() {
        AudioCandidate audio = new AudioCandidate(
            Uri.parse("file:///storage/emulated/0/Download/abc123.audio.m4a"),
            "/storage/emulated/0/Download/abc123.audio.m4a",
            "abc123.audio.m4a",
            60000,
            2000000,
            "audio/mp4",
            System.currentTimeMillis()
        );

        int score = SmartAudioMatcher.calculateScore(
            "abc123.video.mp4",
            "/storage/emulated/0/Download/abc123.video.mp4",
            60100,
            System.currentTimeMillis(),
            audio
        );

        assertTrue("Expected score >= 85 for abc123 token match, got " + score, score >= 85);
    }

    @Test
    public void testUnrelatedAudioRejection() {
        AudioCandidate audio = new AudioCandidate(
            Uri.parse("file:///storage/emulated/0/Download/Lofi_Chill_Beat_2026.mp3"),
            "/storage/emulated/0/Download/Lofi_Chill_Beat_2026.mp3",
            "Lofi_Chill_Beat_2026.mp3",
            180000, // 3 minutes
            4000000,
            "audio/mpeg",
            System.currentTimeMillis() - 86400000L
        );

        int score = SmartAudioMatcher.calculateScore(
            "Avengers_Endgame_Trailer_1080p.mp4",
            "/storage/emulated/0/Download/Avengers_Endgame_Trailer_1080p.mp4",
            140000, // 2 min 20 sec (40s difference!)
            System.currentTimeMillis(),
            audio
        );

        assertTrue("Expected score < 70 for unrelated audio, got " + score, score < SmartAudioMatcher.CONFIRMATION_THRESHOLD);
    }

    @Test
    public void testDurationMismatchRejection() {
        AudioCandidate audio = new AudioCandidate(
            Uri.parse("file:///storage/emulated/0/Download/Movie.m4a"),
            "/storage/emulated/0/Download/Movie.m4a",
            "Movie.m4a",
            60000, // 1 minute
            2000000,
            "audio/mp4",
            System.currentTimeMillis()
        );

        int score = SmartAudioMatcher.calculateScore(
            "Movie.mp4",
            "/storage/emulated/0/Download/Movie.mp4",
            7200000, // 2 hours (vastly different duration!)
            System.currentTimeMillis(),
            audio
        );

        assertTrue("Duration mismatch must penalize candidate heavily, got " + score, score < 70);
    }
}
