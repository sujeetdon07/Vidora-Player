package com.vidora.player.smartmux;

import android.net.Uri;
import com.getcapacitor.JSObject;

/**
 * Model representing an audio file candidate for Smart Audio Pairing.
 */
public class AudioCandidate {
    private final Uri uri;
    private final String filePath;
    private final String displayName;
    private final long durationMs;
    private final long sizeBytes;
    private final String mimeType;
    private final long lastModifiedMs;
    private int confidenceScore;
    private int sampleRate;
    private int channelCount;
    private String codec;
    private String matchReason;

    public AudioCandidate(
        Uri uri,
        String filePath,
        String displayName,
        long durationMs,
        long sizeBytes,
        String mimeType,
        long lastModifiedMs
    ) {
        this.uri = uri;
        this.filePath = filePath != null ? filePath : "";
        this.displayName = displayName != null ? displayName : "";
        this.durationMs = durationMs;
        this.sizeBytes = sizeBytes;
        this.mimeType = mimeType != null ? mimeType : "";
        this.lastModifiedMs = lastModifiedMs;
        this.confidenceScore = 0;
        this.sampleRate = 44100;
        this.channelCount = 2;
        this.codec = "Audio";
        this.matchReason = "";
    }

    public Uri getUri() {
        return uri;
    }

    public String getFilePath() {
        return filePath;
    }

    public String getDisplayName() {
        return displayName;
    }

    public long getDurationMs() {
        return durationMs;
    }

    public long getSizeBytes() {
        return sizeBytes;
    }

    public String getMimeType() {
        return mimeType;
    }

    public long getLastModifiedMs() {
        return lastModifiedMs;
    }

    public int getConfidenceScore() {
        return confidenceScore;
    }

    public void setConfidenceScore(int confidenceScore) {
        this.confidenceScore = Math.max(0, Math.min(100, confidenceScore));
    }

    public int getSampleRate() {
        return sampleRate;
    }

    public void setSampleRate(int sampleRate) {
        this.sampleRate = sampleRate;
    }

    public int getChannelCount() {
        return channelCount;
    }

    public void setChannelCount(int channelCount) {
        this.channelCount = channelCount;
    }

    public String getCodec() {
        return codec;
    }

    public void setCodec(String codec) {
        this.codec = codec != null ? codec : "Audio";
    }

    public String getMatchReason() {
        return matchReason;
    }

    public void setMatchReason(String matchReason) {
        this.matchReason = matchReason != null ? matchReason : "";
    }

    public JSObject toJSObject() {
        JSObject obj = new JSObject();
        obj.put("uri", uri != null ? uri.toString() : "");
        obj.put("filePath", filePath);
        obj.put("displayName", displayName);
        obj.put("duration", durationMs);
        obj.put("size", sizeBytes);
        obj.put("mimeType", mimeType);
        obj.put("confidence", confidenceScore);
        obj.put("sampleRate", sampleRate);
        obj.put("channels", channelCount);
        obj.put("codec", codec);
        obj.put("matchReason", matchReason);
        return obj;
    }

    @Override
    public String toString() {
        return "AudioCandidate{" +
                "displayName='" + displayName + '\'' +
                ", score=" + confidenceScore +
                ", durationMs=" + durationMs +
                ", codec='" + codec + '\'' +
                ", reason='" + matchReason + '\'' +
                '}';
    }
}
