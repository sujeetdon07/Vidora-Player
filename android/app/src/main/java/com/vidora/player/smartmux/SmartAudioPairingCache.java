package com.vidora.player.smartmux;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.util.Log;
import android.util.LruCache;

import org.json.JSONObject;

import java.io.File;

/**
 * High-speed in-memory and persistent pairing cache for matched video-audio assets.
 * Automatically verifies that cached audio assets still exist before returning them.
 */
public class SmartAudioPairingCache {

    private static final String TAG = "VidoraSmartMux";
    private static final String PREF_NAME = "vidora_smart_mux_cache";
    private static final int MEMORY_CACHE_SIZE = 100;

    private static SmartAudioPairingCache instance;

    private final LruCache<String, AudioCandidate> memoryCache;
    private final SharedPreferences prefs;

    private SmartAudioPairingCache(Context context) {
        memoryCache = new LruCache<>(MEMORY_CACHE_SIZE);
        prefs = context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized SmartAudioPairingCache getInstance(Context context) {
        if (instance == null) {
            instance = new SmartAudioPairingCache(context);
        }
        return instance;
    }

    public static String buildCacheKey(Uri videoUri, long sizeBytes, long lastModifiedMs) {
        String uriPart = videoUri != null ? videoUri.toString() : "unknown";
        return uriPart + "_" + sizeBytes + "_" + lastModifiedMs;
    }

    public synchronized AudioCandidate get(Context context, String key) {
        if (key == null || key.isEmpty()) return null;

        // 1. Check in-memory cache
        AudioCandidate candidate = memoryCache.get(key);

        // 2. Check persistent preferences if not in RAM
        if (candidate == null && prefs.contains(key)) {
            String jsonStr = prefs.getString(key, null);
            if (jsonStr != null) {
                try {
                    JSONObject obj = new JSONObject(jsonStr);
                    String uriStr = obj.optString("uri", "");
                    String path = obj.optString("filePath", "");
                    String name = obj.optString("displayName", "");
                    long dur = obj.optLong("durationMs", 0);
                    long size = obj.optLong("sizeBytes", 0);
                    String mime = obj.optString("mimeType", "");
                    long mod = obj.optLong("lastModifiedMs", 0);
                    int score = obj.optInt("confidenceScore", 0);
                    String codec = obj.optString("codec", "Audio");

                    candidate = new AudioCandidate(
                        Uri.parse(uriStr),
                        path,
                        name,
                        dur,
                        size,
                        mime,
                        mod
                    );
                    candidate.setConfidenceScore(score);
                    candidate.setCodec(codec);
                    memoryCache.put(key, candidate);
                } catch (Exception e) {
                    prefs.edit().remove(key).apply();
                }
            }
        }

        // 3. Verify candidate validity (file might have been deleted or renamed)
        if (candidate != null) {
            if (!isCandidateAccessible(context, candidate)) {
                Log.d(TAG, "Evicting invalid cached candidate: " + candidate.getDisplayName());
                evict(key);
                return null;
            }
        }

        return candidate;
    }

    public synchronized void put(String key, AudioCandidate candidate) {
        if (key == null || candidate == null) return;

        memoryCache.put(key, candidate);

        try {
            JSONObject obj = new JSONObject();
            obj.put("uri", candidate.getUri() != null ? candidate.getUri().toString() : "");
            obj.put("filePath", candidate.getFilePath());
            obj.put("displayName", candidate.getDisplayName());
            obj.put("durationMs", candidate.getDurationMs());
            obj.put("sizeBytes", candidate.getSizeBytes());
            obj.put("mimeType", candidate.getMimeType());
            obj.put("lastModifiedMs", candidate.getLastModifiedMs());
            obj.put("confidenceScore", candidate.getConfidenceScore());
            obj.put("codec", candidate.getCodec());

            prefs.edit().putString(key, obj.toString()).apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed to persist pairing cache entry: " + e.getMessage());
        }
    }

    public synchronized void evict(String key) {
        if (key == null) return;
        memoryCache.remove(key);
        prefs.edit().remove(key).apply();
    }

    public synchronized void clear() {
        memoryCache.evictAll();
        prefs.edit().clear().apply();
    }

    private boolean isCandidateAccessible(Context context, AudioCandidate candidate) {
        if (!candidate.getFilePath().isEmpty()) {
            File f = new File(candidate.getFilePath());
            if (f.exists() && f.canRead()) {
                return true;
            }
        }

        if (candidate.getUri() != null) {
            try (AssetFileDescriptor afd = context.getContentResolver().openAssetFileDescriptor(candidate.getUri(), "r")) {
                return afd != null;
            } catch (Exception e) {
                return false;
            }
        }

        return false;
    }
}
