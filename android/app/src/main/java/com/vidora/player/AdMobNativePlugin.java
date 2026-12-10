package com.vidora.player;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdLoader;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MediaAspectRatio;
import com.google.android.gms.ads.MediaContent;
import com.google.android.gms.ads.VideoOptions;
import com.google.android.gms.ads.nativead.MediaView;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdOptions;
import com.google.android.gms.ads.nativead.NativeAdView;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(name = "AdMobNative")
public class AdMobNativePlugin extends Plugin {

    private static final String TAG = "AdMobNative";
    private static final String DEFAULT_NATIVE_AD_UNIT = "ca-app-pub-9970667389451563/6954998531";
    private static final int MAX_UNSHOWN_POOL_SIZE = 3;
    private static final long UNSHOWN_POOL_TTL_MS = 30L * 60L * 1000L; // Well under AdMob 1-hour expiry

    private static final class PooledNativeAd {
        final NativeAd ad;
        final long loadedAtMs;

        PooledNativeAd(NativeAd ad, long loadedAtMs) {
            this.ad = ad;
            this.loadedAtMs = loadedAtMs;
        }
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final Map<String, NativeAd> activeNativeAds = new ConcurrentHashMap<>();
    private final Map<String, NativeAdView> activeNativeAdViews = new ConcurrentHashMap<>();
    private final Map<String, NativeAd> boundNativeAds = new ConcurrentHashMap<>();
    private final Map<String, Rect> cachedClipRects = new ConcurrentHashMap<>();
    private final Map<String, String> activeSlotTokens = new ConcurrentHashMap<>();
    private final Set<String> shownSlotIds = Collections.synchronizedSet(new HashSet<>());
    private final Deque<PooledNativeAd> unshownAdPool = new ArrayDeque<>();
    private final AtomicBoolean isPreloadingPool = new AtomicBoolean(false);
    private final Set<String> cancelledTokens = Collections.newSetFromMap(
        new LinkedHashMap<String, Boolean>(64, 0.75f, false) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                return size() > 64;
            }
        }
    );
    private final AtomicInteger generatedTokenSeq = new AtomicInteger(0);
    private FrameLayout nativeContainer;

    private int cachedOffsetX = 0;
    private int cachedOffsetY = 0;
    private boolean hasCalculatedOffset = false;
    private long lastOffsetUpdateTime = 0;

    public static class GeometryUpdate {
        public double x;
        public double y;
        public double width;
        public double height;
        public double headerBottom;
        public boolean isVisible;
    }

    private final Map<String, GeometryUpdate> pendingGeometries = new ConcurrentHashMap<>();
    private final AtomicBoolean isPositionUpdateScheduled = new AtomicBoolean(false);
    private volatile boolean isContainerExplicitlyHidden = false;
    private volatile double viewportTopDp = 0.0;
    private volatile double viewportBottomDp = 0.0;

    @Override
    public void load() {
        super.load();
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                    if (webView != null) {
                        webView.addJavascriptInterface(new Object() {
                            @JavascriptInterface
                            public void updatePosition(String slotId, double x, double y, double width, double height, double headerBottom, boolean isVisible) {
                                AdMobNativePlugin.this.updatePositionDirect(slotId, x, y, width, height, headerBottom, isVisible);
                            }

                            @JavascriptInterface
                            public void setContainerVisible(boolean visible) {
                                AdMobNativePlugin.this.setContainerVisibleDirect(visible);
                            }

                            @JavascriptInterface
                            public void syncFrame(double topDp, double bottomDp, String batchPayload) {
                                AdMobNativePlugin.this.syncFrameDirect(topDp, bottomDp, batchPayload);
                            }

                            @JavascriptInterface
                            public void setViewportBottom(double bottomDp) {
                                if (Math.abs(AdMobNativePlugin.this.viewportBottomDp - bottomDp) > 0.5) {
                                    AdMobNativePlugin.this.viewportBottomDp = bottomDp;
                                    scheduleImmediatePositionUpdate();
                                }
                            }
                        }, "VidoraNativeAdBridge");
                        Log.i(TAG, "VidoraNativeAdBridge successfully registered on WebView");
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Failed to register VidoraNativeAdBridge on WebView", e);
                }
            });
        }
    }

    public void setContainerVisibleDirect(boolean visible) {
        isContainerExplicitlyHidden = !visible;
        mainHandler.post(() -> {
            if (nativeContainer != null) {
                nativeContainer.setVisibility(isContainerExplicitlyHidden ? View.GONE : View.VISIBLE);
            }
            for (NativeAdView view : activeNativeAdViews.values()) {
                if (view != null) {
                    view.setVisibility(isContainerExplicitlyHidden ? View.GONE : View.VISIBLE);
                }
            }
            if (visible) {
                applyAllPositionUpdates();
            }
        });
    }

    private final Runnable positionUpdateRunnable = new Runnable() {
        @Override
        public void run() {
            isPositionUpdateScheduled.set(false);
            applyAllPositionUpdates();
        }
    };

    private void scheduleImmediatePositionUpdate() {
        if (isPositionUpdateScheduled.compareAndSet(false, true)) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                positionUpdateRunnable.run();
            } else {
                mainHandler.postAtFrontOfQueue(positionUpdateRunnable);
            }
        }
    }

    public void syncFrameDirect(double topDp, double bottomDp, String batchPayload) {
        if (topDp >= 0.0) {
            this.viewportTopDp = topDp;
        }
        if (bottomDp > 0.0) {
            this.viewportBottomDp = bottomDp;
        }
        if (batchPayload != null && !batchPayload.isEmpty()) {
            String[] rows = batchPayload.split(";");
            for (String row : rows) {
                if (row == null || row.isEmpty()) continue;
                String[] parts = row.split("\\|");
                if (parts.length < 6) continue;
                try {
                    String slotId = parts[0];
                    double x = Double.parseDouble(parts[1]);
                    double y = Double.parseDouble(parts[2]);
                    double width = Double.parseDouble(parts[3]);
                    double height = Double.parseDouble(parts[4]);
                    boolean isVisible = "1".equals(parts[5]) || "true".equals(parts[5]);

                    GeometryUpdate update = pendingGeometries.computeIfAbsent(slotId, k -> new GeometryUpdate());
                    synchronized (update) {
                        update.x = x;
                        update.y = y;
                        update.width = width;
                        update.height = height;
                        update.headerBottom = topDp;
                        update.isVisible = isVisible;
                    }
                } catch (NumberFormatException ignored) {
                }
            }
        }
        scheduleImmediatePositionUpdate();
    }

    public void updatePositionDirect(String slotId, double x, double y, double width, double height, double headerBottom, boolean isVisible) {
        GeometryUpdate update = pendingGeometries.computeIfAbsent(slotId, k -> new GeometryUpdate());
        synchronized (update) {
            update.x = x;
            update.y = y;
            update.width = width;
            update.height = height;
            update.headerBottom = headerBottom;
            update.isVisible = isVisible;
        }

        scheduleImmediatePositionUpdate();
    }

    private void applyAllPositionUpdates() {
        Activity activity = getActivity();
        FrameLayout container = nativeContainer;
        if (activity == null || container == null) return;

        if (isContainerExplicitlyHidden) {
            container.setVisibility(View.GONE);
            for (NativeAdView v : activeNativeAdViews.values()) {
                if (v != null) v.setVisibility(View.GONE);
            }
            return;
        }

        updateOffsets(container);
        float density = activity.getResources().getDisplayMetrics().density;

        for (Map.Entry<String, GeometryUpdate> entry : pendingGeometries.entrySet()) {
            String slotId = entry.getKey();
            GeometryUpdate geom = entry.getValue();
            NativeAdView view = activeNativeAdViews.get(slotId);
            if (view == null) continue;

            double x, y, width, height, headerBottom;
            boolean isVisible;
            synchronized (geom) {
                x = geom.x;
                y = geom.y;
                width = geom.width;
                height = geom.height;
                headerBottom = geom.headerBottom;
                isVisible = geom.isVisible;
            }

            if (!isVisible) {
                view.setVisibility(View.GONE);
                continue;
            }

            float xPx = (float) (x * density);
            float yPx = (float) (y * density);
            int widthPx = Math.round((float) (width * density));
            int heightPx = Math.round((float) (height * density));
            float headerBottomPx = (float) (Math.max(headerBottom, viewportTopDp) * density);

            if (widthPx <= 10 || heightPx <= 10) {
                view.setVisibility(View.GONE);
                continue;
            }

            float targetX = xPx + cachedOffsetX;
            float targetY = yPx + cachedOffsetY;

            float viewBottomOnScreen = yPx + heightPx;
            float maxBottomPx = viewportBottomDp > 0 ? (float) (viewportBottomDp * density) : 0f;
            if ((headerBottomPx > 0 && viewBottomOnScreen <= headerBottomPx)
                || (maxBottomPx > 0 && yPx >= maxBottomPx)) {
                view.setVisibility(View.GONE);
                continue;
            }

            int clipTop = (headerBottomPx > 0 && yPx < headerBottomPx)
                ? (int) Math.ceil(headerBottomPx - yPx)
                : 0;
            int clipBottom = (maxBottomPx > 0 && viewBottomOnScreen > maxBottomPx)
                ? Math.max(0, (int) Math.floor(maxBottomPx - yPx))
                : heightPx;
            if (clipBottom <= clipTop) {
                view.setVisibility(View.GONE);
                continue;
            }
            if (clipTop > 0 || clipBottom < heightPx) {
                Rect prevClip = cachedClipRects.get(slotId);
                if (prevClip == null || prevClip.left != 0 || prevClip.top != clipTop || prevClip.right != widthPx || prevClip.bottom != clipBottom) {
                    Rect nextClip = prevClip != null ? prevClip : new Rect();
                    nextClip.set(0, clipTop, widthPx, clipBottom);
                    cachedClipRects.put(slotId, nextClip);
                    view.setClipBounds(nextClip);
                }
            } else {
                if (cachedClipRects.remove(slotId) != null) {
                    view.setClipBounds(null);
                }
            }

            if (view.getParent() == null) {
                continue;
            }

            ViewGroup.LayoutParams lp = view.getLayoutParams();
            if (lp == null) {
                FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(widthPx, heightPx);
                flp.leftMargin = 0;
                flp.topMargin = 0;
                view.setLayoutParams(flp);
            } else if (lp.width != widthPx || lp.height != heightPx) {
                lp.width = widthPx;
                lp.height = heightPx;
                if (lp instanceof FrameLayout.LayoutParams) {
                    ((FrameLayout.LayoutParams) lp).leftMargin = 0;
                    ((FrameLayout.LayoutParams) lp).topMargin = 0;
                }
                view.setLayoutParams(lp);
            }

            view.setTranslationX(targetX);
            view.setTranslationY(targetY);
            view.setVisibility(View.VISIBLE);
        }
    }

    private void updateOffsets(FrameLayout container) {
        long now = System.currentTimeMillis();
        if (!hasCalculatedOffset || now - lastOffsetUpdateTime > 1000) {
            try {
                View webView = getBridge().getWebView();
                if (webView != null && container != null) {
                    int[] webViewLoc = new int[2];
                    webView.getLocationOnScreen(webViewLoc);
                    int[] containerLoc = new int[2];
                    container.getLocationOnScreen(containerLoc);
                    cachedOffsetY = webViewLoc[1] - containerLoc[1];
                    cachedOffsetX = webViewLoc[0] - containerLoc[0];
                    hasCalculatedOffset = true;
                    lastOffsetUpdateTime = now;
                }
            } catch (Exception ignored) {}
        }
    }

    private FrameLayout getOrCreateNativeContainer() {
        if (nativeContainer != null) {
            return nativeContainer;
        }
        Activity activity = getActivity();
        if (activity == null) return null;

        ViewGroup root = activity.findViewById(android.R.id.content);
        if (root == null) return null;

        nativeContainer = new FrameLayout(activity) {
            private float downX = 0f;
            private float downY = 0f;
            private long downTime = 0L;
            private boolean isDragging = false;
            private boolean forwardedDown = false;
            private int touchSlop = -1;

            private int getSlop() {
                if (touchSlop < 0) {
                    touchSlop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
                }
                return touchSlop;
            }

            private View findHitChild(MotionEvent ev) {
                int x = (int) ev.getX();
                int y = (int) ev.getY();
                for (int i = 0; i < getChildCount(); i++) {
                    View child = getChildAt(i);
                    if (child != null && child.getVisibility() == View.VISIBLE) {
                        Rect hit = new Rect();
                        child.getHitRect(hit);
                        Rect clip = child.getClipBounds();
                        if (clip != null) {
                            hit.top += clip.top;
                            hit.bottom = hit.top + clip.height();
                        }
                        if (hit.contains(x, y)) {
                            return child;
                        }
                    }
                }
                return null;
            }

            private boolean dispatchForwardedMove(View webView, MotionEvent ev) {
                if (webView == null) return false;
                if (cachedOffsetX == 0 && cachedOffsetY == 0) {
                    return webView.dispatchTouchEvent(ev);
                }
                MotionEvent copy = MotionEvent.obtain(ev);
                copy.offsetLocation(-cachedOffsetX, -cachedOffsetY);
                boolean handled = webView.dispatchTouchEvent(copy);
                copy.recycle();
                return handled;
            }

            @Override
            public boolean dispatchTouchEvent(MotionEvent ev) {
                View hitChild = findHitChild(ev);
                View webView = getBridge() != null ? getBridge().getWebView() : null;

                switch (ev.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = ev.getX();
                        downY = ev.getY();
                        downTime = ev.getEventTime();
                        isDragging = false;
                        forwardedDown = false;

                        if (hitChild != null) {
                            return super.dispatchTouchEvent(ev);
                        }
                        return false;

                    case MotionEvent.ACTION_MOVE:
                        if (isDragging) {
                            return dispatchForwardedMove(webView, ev);
                        }

                        float dx = Math.abs(ev.getX() - downX);
                        float dy = Math.abs(ev.getY() - downY);

                        if (dy > getSlop() || dx > getSlop()) {
                            isDragging = true;

                            // Cancel native ad click/press state cleanly
                            MotionEvent cancelEvent = MotionEvent.obtain(
                                downTime, ev.getEventTime(),
                                MotionEvent.ACTION_CANCEL,
                                ev.getX(), ev.getY(), ev.getMetaState()
                            );
                            super.dispatchTouchEvent(cancelEvent);
                            cancelEvent.recycle();

                            // Forward initial ACTION_DOWN + current ACTION_MOVE to webView with exact coordinates
                            if (webView != null) {
                                MotionEvent downEvent = MotionEvent.obtain(
                                    downTime, downTime,
                                    MotionEvent.ACTION_DOWN,
                                    downX - cachedOffsetX, downY - cachedOffsetY, ev.getMetaState()
                                );
                                webView.dispatchTouchEvent(downEvent);
                                downEvent.recycle();
                                forwardedDown = true;
                                return dispatchForwardedMove(webView, ev);
                            }
                        }

                        if (hitChild != null) {
                            return super.dispatchTouchEvent(ev);
                        }
                        return false;

                    case MotionEvent.ACTION_UP:
                        if (isDragging) {
                            isDragging = false;
                            if (webView != null && forwardedDown) {
                                forwardedDown = false;
                                return dispatchForwardedMove(webView, ev);
                            }
                            return false;
                        }

                        if (hitChild != null) {
                            return super.dispatchTouchEvent(ev);
                        }
                        return false;

                    case MotionEvent.ACTION_CANCEL:
                        if (isDragging && webView != null && forwardedDown) {
                            dispatchForwardedMove(webView, ev);
                        }
                        isDragging = false;
                        forwardedDown = false;
                        return super.dispatchTouchEvent(ev);
                }

                return super.dispatchTouchEvent(ev);
            }
        };
        nativeContainer.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        nativeContainer.setClipChildren(true);
        nativeContainer.setClipToPadding(true);

        root.addView(nativeContainer);
        return nativeContainer;
    }

    private NativeAdOptions buildNativeAdOptions() {
        VideoOptions videoOptions = new VideoOptions.Builder()
                .setStartMuted(true)
                .build();
        return new NativeAdOptions.Builder()
                .setVideoOptions(videoOptions)
                .setMediaAspectRatio(MediaAspectRatio.ANY)
                .setAdChoicesPlacement(NativeAdOptions.ADCHOICES_TOP_RIGHT)
                .build();
    }

    /**
     * Policy rule: ONLY unshown NativeAd instances (never bound to a NativeAdView via setNativeAd)
     * may be cached briefly in memory so route transitions don't waste valid AdMob fills.
     */
    private void offerUnshownPool(NativeAd nativeAd) {
        if (nativeAd == null) return;
        long now = System.currentTimeMillis();
        while (!unshownAdPool.isEmpty()) {
            PooledNativeAd head = unshownAdPool.peekFirst();
            if (head != null && (now - head.loadedAtMs > UNSHOWN_POOL_TTL_MS || unshownAdPool.size() >= MAX_UNSHOWN_POOL_SIZE)) {
                unshownAdPool.pollFirst();
                try {
                    head.ad.destroy();
                } catch (Exception ignored) {}
            } else {
                break;
            }
        }
        unshownAdPool.offerLast(new PooledNativeAd(nativeAd, now));
    }

    private NativeAd pollValidUnshownPool() {
        long now = System.currentTimeMillis();
        while (!unshownAdPool.isEmpty()) {
            PooledNativeAd head = unshownAdPool.pollFirst();
            if (head == null) continue;
            if (now - head.loadedAtMs <= UNSHOWN_POOL_TTL_MS) {
                return head.ad;
            }
            try {
                head.ad.destroy();
            } catch (Exception ignored) {}
        }
        return null;
    }

    private void drainUnshownPool() {
        while (!unshownAdPool.isEmpty()) {
            PooledNativeAd head = unshownAdPool.pollFirst();
            if (head != null && head.ad != null) {
                try {
                    head.ad.destroy();
                } catch (Exception ignored) {}
            }
        }
    }

    private JSObject bindAndBuildNativeResult(String slotId, NativeAd nativeAd, String requestToken) {
        boolean oldWasShown = shownSlotIds.remove(slotId);
        NativeAd oldAd = activeNativeAds.put(slotId, nativeAd);
        if (oldAd != null && oldAd != nativeAd) {
            if (!oldWasShown) {
                offerUnshownPool(oldAd);
            } else {
                try {
                    oldAd.destroy();
                } catch (Exception ignored) {}
            }
        }

        MediaContent mediaContent = nativeAd.getMediaContent();
        boolean hasVideo = mediaContent != null && mediaContent.hasVideoContent();
        float aspectRatio = mediaContent != null && mediaContent.getAspectRatio() > 0 ? mediaContent.getAspectRatio() : 1.777f;
        float duration = mediaContent != null ? mediaContent.getDuration() : 0f;

        JSObject result = new JSObject();
        result.put("slotId", slotId);
        result.put("requestToken", requestToken);
        result.put("headline", nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "");
        result.put("body", nativeAd.getBody() != null ? nativeAd.getBody() : "");
        result.put("callToAction", nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "INSTALL");
        result.put("advertiser", nativeAd.getAdvertiser() != null ? nativeAd.getAdvertiser() : "Sponsored");
        result.put("hasVideo", hasVideo);
        result.put("aspectRatio", aspectRatio);
        result.put("duration", duration);

        if (nativeAd.getIcon() != null && nativeAd.getIcon().getUri() != null) {
            result.put("iconUrl", nativeAd.getIcon().getUri().toString());
        }
        result.put("poolRemaining", unshownAdPool.size());
        return result;
    }

    /**
     * Proactively preloads unshown NativeAd instances into the pool so upcoming
     * screens and scrolled ad slots render immediately without waiting on network latency.
     */
    @PluginMethod
    public void preloadNativePool(PluginCall call) {
        int requestedCount = call.getInt("count", 2);
        final int targetCount = Math.max(1, Math.min(MAX_UNSHOWN_POOL_SIZE, requestedCount));
        final String adUnitId = call.getString("adUnitId", DEFAULT_NATIVE_AD_UNIT);
        Activity activity = getActivity();
        if (activity == null) {
            JSObject res = new JSObject();
            res.put("loaded", 0);
            res.put("poolSize", unshownAdPool.size());
            call.resolve(res);
            return;
        }

        mainHandler.post(() -> {
            if (unshownAdPool.size() >= targetCount || !isPreloadingPool.compareAndSet(false, true)) {
                JSObject res = new JSObject();
                res.put("loaded", 0);
                res.put("poolSize", unshownAdPool.size());
                call.resolve(res);
                return;
            }
            preloadNextPoolAd(activity, adUnitId, targetCount, 0, call);
        });
    }

    private void preloadNextPoolAd(Activity activity, String adUnitId, int targetCount, int loadedSoFar, PluginCall call) {
        if (activity.isFinishing() || activity.isDestroyed() || unshownAdPool.size() >= targetCount) {
            isPreloadingPool.set(false);
            JSObject res = new JSObject();
            res.put("loaded", loadedSoFar);
            res.put("poolSize", unshownAdPool.size());
            call.resolve(res);
            return;
        }

        final AtomicBoolean settled = new AtomicBoolean(false);
        try {
            AdLoader loader = new AdLoader.Builder(activity, adUnitId)
                .forNativeAd(nativeAd -> {
                    if (!settled.compareAndSet(false, true)) {
                        nativeAd.destroy();
                        return;
                    }
                    offerUnshownPool(nativeAd);
                    int nextLoaded = loadedSoFar + 1;
                    Log.i(TAG, "Preloaded native ad into pool (size=" + unshownAdPool.size() + "/" + targetCount + ")");
                    if (unshownAdPool.size() < targetCount) {
                        mainHandler.postDelayed(
                            () -> preloadNextPoolAd(activity, adUnitId, targetCount, nextLoaded, call),
                            150
                        );
                    } else {
                        isPreloadingPool.set(false);
                        JSObject res = new JSObject();
                        res.put("loaded", nextLoaded);
                        res.put("poolSize", unshownAdPool.size());
                        call.resolve(res);
                    }
                })
                .withAdListener(new AdListener() {
                    @Override
                    public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                        if (!settled.compareAndSet(false, true)) return;
                        isPreloadingPool.set(false);
                        Log.w(TAG, "Pool preload stopped (" + loadAdError.getCode() + "): " + loadAdError.getMessage());
                        JSObject res = new JSObject();
                        res.put("loaded", loadedSoFar);
                        res.put("poolSize", unshownAdPool.size());
                        res.put("lastErrorCode", loadAdError.getCode());
                        res.put("lastErrorMessage", loadAdError.getMessage());
                        call.resolve(res);
                    }
                })
                .withNativeAdOptions(buildNativeAdOptions())
                .build();
            loader.loadAd(new AdRequest.Builder().build());
        } catch (Exception e) {
            isPreloadingPool.set(false);
            JSObject res = new JSObject();
            res.put("loaded", loadedSoFar);
            res.put("poolSize", unshownAdPool.size());
            call.resolve(res);
        }
    }

    /**
     * Loads a Google AdMob Native Video Ad for the specified slot.
     */
    @PluginMethod
    public void loadNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        String adUnitId = call.getString("adUnitId", DEFAULT_NATIVE_AD_UNIT);
        String rawToken = call.getString("requestToken");
        final String requestToken = (rawToken != null && !rawToken.isEmpty())
                ? rawToken
                : (slotId + "_" + generatedTokenSeq.incrementAndGet());

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity not attached");
            return;
        }

        activeSlotTokens.put(slotId, requestToken);

        mainHandler.post(() -> {
            try {
                if (cancelledTokens.remove(requestToken) || !requestToken.equals(activeSlotTokens.get(slotId))) {
                    call.reject("Request superseded", "CANCELLED");
                    return;
                }

                // First check if a fresh, never-shown NativeAd is already preloaded in pool
                NativeAd pooledAd = pollValidUnshownPool();
                if (pooledAd != null) {
                    JSObject result = bindAndBuildNativeResult(slotId, pooledAd, requestToken);
                    Log.i(TAG, "[" + slotId + "] Reused preloaded unshown native ad.");
                    call.resolve(result);
                    return;
                }

                final AtomicBoolean callSettled = new AtomicBoolean(false);
                AdLoader adLoader = new AdLoader.Builder(activity, adUnitId)
                        .forNativeAd(nativeAd -> {
                            if (!callSettled.compareAndSet(false, true)) {
                                nativeAd.destroy();
                                return;
                            }
                            if (cancelledTokens.remove(requestToken) || !requestToken.equals(activeSlotTokens.get(slotId))) {
                                offerUnshownPool(nativeAd);
                                call.reject("Request cancelled before attach", "CANCELLED");
                                return;
                            }
                            JSObject result = bindAndBuildNativeResult(slotId, nativeAd, requestToken);
                            Log.i(TAG, "[" + slotId + "] Native ad loaded.");
                            call.resolve(result);
                        })
                        .withAdListener(new AdListener() {
                            @Override
                            public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                                if (!callSettled.compareAndSet(false, true)) return;
                                Log.w(TAG, "[" + slotId + "] Failed to load native ad (" + loadAdError.getCode() + "): " + loadAdError.getMessage());
                                call.reject("Failed to load native ad: " + loadAdError.getMessage(), String.valueOf(loadAdError.getCode()));
                            }
                        })
                        .withNativeAdOptions(buildNativeAdOptions())
                        .build();

                adLoader.loadAd(new AdRequest.Builder().build());

            } catch (Exception e) {
                Log.e(TAG, "[" + slotId + "] Error requesting native ad:", e);
                call.reject("Error loading native ad: " + e.getMessage());
            }
        });
    }

    /**
     * Attaches and positions the native NativeAdView matching the web DOM bounds.
     */
    @PluginMethod
    public void attachNativeView(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        Double x = call.getDouble("x", 0.0);
        Double y = call.getDouble("y", 0.0);
        Double width = call.getDouble("width", 0.0);
        Double height = call.getDouble("height", 0.0);
        Double headerBottom = call.getDouble("headerBottom", 0.0);
        final boolean isCompact = Boolean.TRUE.equals(call.getBoolean("compact", false));

        mainHandler.post(() -> {
            NativeAd nativeAd = activeNativeAds.get(slotId);
            Activity activity = getActivity();
            if (nativeAd == null || activity == null) {
                call.reject("NativeAd not found for slot: " + slotId);
                return;
            }

            try {
                FrameLayout container = getOrCreateNativeContainer();
                if (container == null) {
                    call.reject("Cannot access container");
                    return;
                }

                NativeAdView nativeAdView = activeNativeAdViews.get(slotId);
                if (nativeAdView != null && !Boolean.valueOf(isCompact).equals(nativeAdView.getTag())) {
                    if (nativeAdView.getParent() instanceof ViewGroup) {
                        ((ViewGroup) nativeAdView.getParent()).removeView(nativeAdView);
                    }
                    try {
                        nativeAdView.destroy();
                    } catch (Exception ignored) {}
                    activeNativeAdViews.remove(slotId);
                    boundNativeAds.remove(slotId);
                    cachedClipRects.remove(slotId);
                    nativeAdView = null;
                }

                if (nativeAdView == null) {
                    LayoutInflater inflater = LayoutInflater.from(activity);
                    int layoutRes = isCompact ? R.layout.admob_native_card_layout_compact : R.layout.admob_native_card_layout;
                    nativeAdView = (NativeAdView) inflater.inflate(layoutRes, container, false);
                    nativeAdView.setTag(isCompact);
                    nativeAdView.setClipChildren(true);
                    activeNativeAdViews.put(slotId, nativeAdView);
                }

                if (boundNativeAds.get(slotId) != nativeAd) {
                    // Bind NativeAd views only when binding a new NativeAd instance
                    TextView headlineView = nativeAdView.findViewById(R.id.ad_headline);
                    TextView bodyView = nativeAdView.findViewById(R.id.ad_body);
                    Button ctaView = nativeAdView.findViewById(R.id.ad_call_to_action);
                    ImageView iconView = nativeAdView.findViewById(R.id.ad_app_icon);
                    MediaView mediaView = nativeAdView.findViewById(R.id.ad_media);

                    if (headlineView != null) headlineView.setText(nativeAd.getHeadline());
                    if (bodyView != null) bodyView.setText(nativeAd.getBody());
                    if (ctaView != null) ctaView.setText(nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "VISIT");
                    if (iconView != null && nativeAd.getIcon() != null && nativeAd.getIcon().getDrawable() != null) {
                        iconView.setImageDrawable(nativeAd.getIcon().getDrawable());
                        iconView.setVisibility(View.VISIBLE);
                    } else if (iconView != null) {
                        iconView.setVisibility(View.GONE);
                    }

                    if (mediaView != null && nativeAd.getMediaContent() != null) {
                        mediaView.setMediaContent(nativeAd.getMediaContent());
                    }

                    nativeAdView.setHeadlineView(headlineView);
                    nativeAdView.setBodyView(bodyView);
                    nativeAdView.setCallToActionView(ctaView);
                    nativeAdView.setIconView(iconView);
                    nativeAdView.setMediaView(mediaView);
                    // Mark slot as shown once bound to NativeAdView so already-shown ads are never pooled
                    shownSlotIds.add(slotId);
                    boundNativeAds.put(slotId, nativeAd);
                    nativeAdView.setNativeAd(nativeAd);
                }

                // Calculate exact layout params with WebView location offset
                float density = activity.getResources().getDisplayMetrics().density;
                int xPx = (int) Math.round((x != null ? x : 0.0) * density);
                int yPx = (int) Math.round((y != null ? y : 0.0) * density);
                int widthPx = (int) Math.round((width != null && width > 0 ? width : 0.0) * density);
                int heightPx = (int) Math.round((height != null && height > 0 ? height : 0.0) * density);
                int headerBottomPx = (int) Math.round((headerBottom != null && headerBottom > 0 ? headerBottom : 0.0) * density);

                GeometryUpdate initialGeom = pendingGeometries.computeIfAbsent(slotId, k -> new GeometryUpdate());
                synchronized (initialGeom) {
                    initialGeom.x = x != null ? x : 0.0;
                    initialGeom.y = y != null ? y : 0.0;
                    initialGeom.width = width != null ? width : 0.0;
                    initialGeom.height = height != null ? height : 0.0;
                    initialGeom.headerBottom = headerBottom != null ? headerBottom : 0.0;
                    initialGeom.isVisible = true;
                }

                if (widthPx <= 10 || heightPx <= 10) {
                    Log.w(TAG, "[" + slotId + "] attachNativeView received invalid bounds: " + widthPx + "x" + heightPx + ". Skipping attach.");
                    call.resolve();
                    return;
                }

                updateOffsets(container);
                int targetX = xPx + cachedOffsetX;
                int targetY = yPx + cachedOffsetY;

                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                        widthPx,
                        heightPx
                );
                lp.leftMargin = 0;
                lp.topMargin = 0;
                nativeAdView.setLayoutParams(lp);

                nativeAdView.setTranslationX(targetX);
                nativeAdView.setTranslationY(targetY);

                // Apply clipping if partially under the header or bottom navigation bar
                float effectiveHeaderBottomPx = Math.max(headerBottomPx, (float) (viewportTopDp * density));
                int viewBottomOnScreen = yPx + heightPx;
                int maxBottomPx = viewportBottomDp > 0 ? (int) Math.round(viewportBottomDp * density) : 0;
                if ((effectiveHeaderBottomPx > 0 && viewBottomOnScreen <= effectiveHeaderBottomPx)
                    || (maxBottomPx > 0 && yPx >= maxBottomPx)) {
                    nativeAdView.setVisibility(View.GONE);
                } else {
                    int clipTop = (effectiveHeaderBottomPx > 0 && yPx < effectiveHeaderBottomPx)
                        ? (int) Math.ceil(effectiveHeaderBottomPx - yPx)
                        : 0;
                    int clipBottom = (maxBottomPx > 0 && viewBottomOnScreen > maxBottomPx)
                        ? Math.max(0, maxBottomPx - yPx)
                        : heightPx;
                    if (clipBottom <= clipTop) {
                        nativeAdView.setVisibility(View.GONE);
                    } else {
                        if (clipTop > 0 || clipBottom < heightPx) {
                            Rect clip = cachedClipRects.get(slotId);
                            if (clip == null) {
                                clip = new Rect();
                                cachedClipRects.put(slotId, clip);
                            }
                            clip.set(0, clipTop, widthPx, clipBottom);
                            nativeAdView.setClipBounds(clip);
                        } else {
                            if (cachedClipRects.remove(slotId) != null) {
                                nativeAdView.setClipBounds(null);
                            }
                        }
                        if (nativeAdView.getParent() == null) {
                            container.addView(nativeAdView);
                        }
                        if (isContainerExplicitlyHidden) {
                            container.setVisibility(View.GONE);
                            nativeAdView.setVisibility(View.GONE);
                        } else {
                            container.setVisibility(View.VISIBLE);
                            nativeAdView.setVisibility(View.VISIBLE);
                        }
                    }
                }

                call.resolve();
            } catch (Exception e) {
                Log.e(TAG, "[" + slotId + "] Error attaching native view:", e);
                call.reject("Error attaching native view: " + e.getMessage());
            }
        });
    }

    /**
     * Updates native ad position and bounds matching DOM element during scrolling.
     */
    @PluginMethod
    public void updateNativeViewPosition(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        Double x = call.getDouble("x", 0.0);
        Double y = call.getDouble("y", 0.0);
        Double width = call.getDouble("width", 0.0);
        Double height = call.getDouble("height", 0.0);
        Double headerBottom = call.getDouble("headerBottom", 0.0);
        Boolean isVisible = call.getBoolean("isVisible", true);

        updatePositionDirect(
            slotId,
            x != null ? x : 0.0,
            y != null ? y : 0.0,
            width != null ? width : 0.0,
            height != null ? height : 0.0,
            headerBottom != null ? headerBottom : 0.0,
            Boolean.TRUE.equals(isVisible)
        );
        call.resolve();
    }

    /**
     * Controls visibility of the entire native overlay container.
     */
    @PluginMethod
    public void setNativeContainerVisible(PluginCall call) {
        Boolean visible = call.getBoolean("visible", true);
        setContainerVisibleDirect(Boolean.TRUE.equals(visible));
        call.resolve();
    }

    /**
     * Detaches native view when scrolled off-screen or unmounted.
     */
    @PluginMethod
    public void detachNativeView(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        mainHandler.post(() -> {
            NativeAdView view = activeNativeAdViews.get(slotId);
            if (view != null) {
                view.setVisibility(View.GONE);
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
            }
            call.resolve();
        });
    }

    /**
     * Cleans up and destroys a specific native ad slot, respecting token ownership so stale unmounts
     * never destroy a newly mounted instance's ad. Unshown ads are safely returned to the pool.
     */
    @PluginMethod
    public void destroyNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        String expectedToken = call.getString("expectedToken");
        mainHandler.post(() -> {
            if (expectedToken != null && !expectedToken.isEmpty()) {
                cancelledTokens.add(expectedToken);
                String currentToken = activeSlotTokens.get(slotId);
                if (currentToken != null && !expectedToken.equals(currentToken)) {
                    // Newer component instance already claimed this slotId
                    call.resolve();
                    return;
                }
                activeSlotTokens.remove(slotId, expectedToken);
            } else {
                activeSlotTokens.remove(slotId);
            }
            cleanupSlot(slotId, true);
            call.resolve();
        });
    }

    /**
     * Detaches and hides all native ad views immediately.
     */
    @PluginMethod
    public void detachAllNativeViews(PluginCall call) {
        mainHandler.post(() -> {
            for (NativeAdView view : activeNativeAdViews.values()) {
                if (view != null) {
                    view.setVisibility(View.GONE);
                    if (view.getParent() instanceof ViewGroup) {
                        ((ViewGroup) view.getParent()).removeView(view);
                    }
                }
            }
            call.resolve();
        });
    }

    /**
     * Destroys all native ads and views.
     */
    @PluginMethod
    public void destroyAllNativeAds(PluginCall call) {
        mainHandler.post(() -> {
            for (String slotId : new ArrayList<>(activeNativeAds.keySet())) {
                cleanupSlot(slotId, false);
            }
            for (String slotId : new ArrayList<>(activeNativeAdViews.keySet())) {
                cleanupSlot(slotId, false);
            }
            pendingGeometries.clear();
            activeNativeAds.clear();
            activeNativeAdViews.clear();
            boundNativeAds.clear();
            cachedClipRects.clear();
            activeSlotTokens.clear();
            shownSlotIds.clear();
            cancelledTokens.clear();
            drainUnshownPool();
            call.resolve();
        });
    }

    private void cleanupSlot(String slotId, boolean recycleIfUnshown) {
        pendingGeometries.remove(slotId);
        boundNativeAds.remove(slotId);
        cachedClipRects.remove(slotId);
        boolean wasShown = shownSlotIds.remove(slotId);
        NativeAd ad = activeNativeAds.remove(slotId);
        if (ad != null) {
            if (recycleIfUnshown && !wasShown) {
                offerUnshownPool(ad);
            } else {
                try {
                    ad.destroy();
                } catch (Exception ignored) {}
            }
        }
        NativeAdView view = activeNativeAdViews.remove(slotId);
        if (view != null) {
            try {
                view.setVisibility(View.GONE);
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
                view.destroy();
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        for (String slotId : new ArrayList<>(activeNativeAds.keySet())) {
            cleanupSlot(slotId, false);
        }
        for (String slotId : new ArrayList<>(activeNativeAdViews.keySet())) {
            cleanupSlot(slotId, false);
        }
        pendingGeometries.clear();
        activeNativeAds.clear();
        activeNativeAdViews.clear();
        boundNativeAds.clear();
        cachedClipRects.clear();
        activeSlotTokens.clear();
        shownSlotIds.clear();
        cancelledTokens.clear();
        drainUnshownPool();
    }
}
