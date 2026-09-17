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

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AdMobNative")
public class AdMobNativePlugin extends Plugin {

    private static final String TAG = "AdMobNative";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final Map<String, NativeAd> activeNativeAds = new ConcurrentHashMap<>();
    private final Map<String, NativeAdView> activeNativeAdViews = new ConcurrentHashMap<>();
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

        if (isPositionUpdateScheduled.compareAndSet(false, true)) {
            mainHandler.post(positionUpdateRunnable);
        }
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
            float headerBottomPx = (float) (headerBottom * density);

            if (widthPx <= 10 || heightPx <= 10) {
                view.setVisibility(View.GONE);
                continue;
            }

            float targetX = xPx + cachedOffsetX;
            float targetY = yPx + cachedOffsetY;

            float viewBottomOnScreen = yPx + heightPx;
            if (headerBottomPx > 0 && viewBottomOnScreen <= headerBottomPx) {
                view.setVisibility(View.GONE);
                continue;
            }

            if (headerBottomPx > 0 && yPx < headerBottomPx) {
                int clipTop = (int) Math.ceil(headerBottomPx - yPx);
                view.setClipBounds(new Rect(0, clipTop, widthPx, heightPx));
            } else {
                view.setClipBounds(null);
            }

            if (view.getParent() == null) {
                container.addView(view);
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
                            if (webView != null) {
                                return webView.dispatchTouchEvent(ev);
                            }
                            return false;
                        }

                        float dx = Math.abs(ev.getX() - downX);
                        float dy = Math.abs(ev.getY() - downY);

                        if (dy > getSlop() || dx > getSlop()) {
                            isDragging = true;

                            // Cancel native ad click/press state
                            MotionEvent cancelEvent = MotionEvent.obtain(
                                downTime, ev.getEventTime(),
                                MotionEvent.ACTION_CANCEL,
                                ev.getX(), ev.getY(), ev.getMetaState()
                            );
                            super.dispatchTouchEvent(cancelEvent);
                            cancelEvent.recycle();

                            // Forward ACTION_DOWN and then ACTION_MOVE to webView so list scrolls smoothly
                            if (webView != null) {
                                MotionEvent downEvent = MotionEvent.obtain(
                                    downTime, downTime,
                                    MotionEvent.ACTION_DOWN,
                                    downX, downY, 0
                                );
                                webView.dispatchTouchEvent(downEvent);
                                downEvent.recycle();
                                forwardedDown = true;
                                return webView.dispatchTouchEvent(ev);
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
                                return webView.dispatchTouchEvent(ev);
                            }
                            return false;
                        }

                        if (hitChild != null) {
                            return super.dispatchTouchEvent(ev);
                        }
                        return false;

                    case MotionEvent.ACTION_CANCEL:
                        if (isDragging && webView != null && forwardedDown) {
                            webView.dispatchTouchEvent(ev);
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

    /**
     * Loads a Google AdMob Native Video Ad for the specified slot.
     */
    @PluginMethod
    public void loadNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        String adUnitId = call.getString("adUnitId", "ca-app-pub-9970667389451563/6954998531");

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity not attached");
            return;
        }

        mainHandler.post(() -> {
            try {
                VideoOptions videoOptions = new VideoOptions.Builder()
                        .setStartMuted(true)
                        .build();

                NativeAdOptions nativeAdOptions = new NativeAdOptions.Builder()
                        .setVideoOptions(videoOptions)
                        .setMediaAspectRatio(MediaAspectRatio.LANDSCAPE)
                        .build();

                AdLoader adLoader = new AdLoader.Builder(activity, adUnitId)
                        .forNativeAd(nativeAd -> {
                            // Destroy old ad for slot if exists
                            NativeAd oldAd = activeNativeAds.put(slotId, nativeAd);
                            if (oldAd != null) {
                                oldAd.destroy();
                            }

                            MediaContent mediaContent = nativeAd.getMediaContent();
                            boolean hasVideo = mediaContent != null && mediaContent.hasVideoContent();
                            float aspectRatio = mediaContent != null && mediaContent.getAspectRatio() > 0 ? mediaContent.getAspectRatio() : 1.777f;
                            float duration = mediaContent != null ? mediaContent.getDuration() : 0f;

                            JSObject result = new JSObject();
                            result.put("slotId", slotId);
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

                            Log.i(TAG, "[" + slotId + "] Native ad loaded. HasVideo: " + hasVideo);
                            call.resolve(result);
                        })
                        .withAdListener(new AdListener() {
                            @Override
                            public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                                Log.w(TAG, "[" + slotId + "] Failed to load native ad: " + loadAdError.getMessage());
                                call.reject("Failed to load native ad: " + loadAdError.getMessage(), String.valueOf(loadAdError.getCode()));
                            }
                        })
                        .withNativeAdOptions(nativeAdOptions)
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
                if (nativeAdView == null) {
                    LayoutInflater inflater = LayoutInflater.from(activity);
                    nativeAdView = (NativeAdView) inflater.inflate(R.layout.admob_native_card_layout, container, false);
                    nativeAdView.setClipChildren(true);
                    activeNativeAdViews.put(slotId, nativeAdView);
                }

                // Bind NativeAd views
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
                nativeAdView.setNativeAd(nativeAd);

                // Calculate exact layout params with WebView location offset
                float density = activity.getResources().getDisplayMetrics().density;
                int xPx = (int) Math.round((x != null ? x : 0.0) * density);
                int yPx = (int) Math.round((y != null ? y : 0.0) * density);
                int widthPx = (int) Math.round((width != null && width > 0 ? width : 0.0) * density);
                int heightPx = (int) Math.round((height != null && height > 0 ? height : 0.0) * density);
                int headerBottomPx = (int) Math.round((headerBottom != null && headerBottom > 0 ? headerBottom : 0.0) * density);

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

                // Apply clipping if partially under the header
                int viewBottomOnScreen = yPx + heightPx;
                if (headerBottomPx > 0 && viewBottomOnScreen <= headerBottomPx) {
                    nativeAdView.setVisibility(View.GONE);
                } else {
                    if (headerBottomPx > 0 && yPx < headerBottomPx) {
                        int clipTop = headerBottomPx - yPx;
                        nativeAdView.setClipBounds(new Rect(0, clipTop, widthPx, heightPx));
                    } else {
                        nativeAdView.setClipBounds(null);
                    }
                    if (nativeAdView.getParent() == null) {
                        container.addView(nativeAdView);
                    }
                    nativeAdView.setVisibility(View.VISIBLE);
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
     * Cleans up and destroys a specific native ad slot.
     */
    @PluginMethod
    public void destroyNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        mainHandler.post(() -> {
            cleanupSlot(slotId);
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
            for (String slotId : activeNativeAds.keySet()) {
                cleanupSlot(slotId);
            }
            pendingGeometries.clear();
            activeNativeAds.clear();
            activeNativeAdViews.clear();
            call.resolve();
        });
    }

    private void cleanupSlot(String slotId) {
        pendingGeometries.remove(slotId);
        NativeAd ad = activeNativeAds.remove(slotId);
        if (ad != null) {
            try {
                ad.destroy();
            } catch (Exception ignored) {}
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
        for (String slotId : activeNativeAds.keySet()) {
            cleanupSlot(slotId);
        }
        pendingGeometries.clear();
        activeNativeAds.clear();
        activeNativeAdViews.clear();
    }
}
