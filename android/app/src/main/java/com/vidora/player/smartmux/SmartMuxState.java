package com.vidora.player.smartmux;

/**
 * Lifecycle states for Vidora Smart Mux / Smart Audio Pairing.
 * Kept completely separate from the underlying ExoPlayer playback state.
 */
public enum SmartMuxState {
    /** Media already has native/embedded audio tracks. Smart Mux not needed. */
    NOT_REQUIRED,

    /** Inspecting video tracks to check for video/audio availability. */
    CHECKING,

    /** Media has video track, but lacks any usable audio track. */
    VIDEO_ONLY_DETECTED,

    /** Actively searching parent directory and MediaStore for corresponding audio. */
    SEARCHING_AUDIO,

    /** Compatible audio asset located with confidence score. */
    AUDIO_FOUND,

    /** Audio candidate confirmed (automatically or via user action). */
    MATCH_CONFIRMED,

    /** Active playback of merged video and audio streams via MergingMediaSource. */
    PLAYING_PAIRED,

    /** Video-only media, but no compatible audio candidate was found. Playing silently. */
    NO_AUDIO_FOUND,

    /** Audio candidate found, but confidence score is below acceptable threshold. */
    LOW_CONFIDENCE,

    /** Smart pairing encountered an unrecoverable technical error. */
    FAILED
}
