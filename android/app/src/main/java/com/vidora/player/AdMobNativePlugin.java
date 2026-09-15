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
import android.view.ViewGroup;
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

@CapacitorPlugin(name = "AdMobNative")
public class AdMobNativePlugin extends Plugin {

    private static final String TAG = "AdMobNative";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final Map<String, NativeAd> activeNativeAds = new ConcurrentHashMap<>();
    private final Map<String, NativeAdView> activeNativeAdViews = new ConcurrentHashMap<>();
    private FrameLayout nativeContainer;

    private FrameLayout getOrCreateNativeContainer() {
        if (nativeContainer != null) {
            return nativeContainer;
        }
        Activity activity = getActivity();
        if (activity == null) return null;

        ViewGroup root = activity.findViewById(android.R.id.content);
        if (root == null) return null;

        nativeContainer = new FrameLayout(activity) {
            @Override
            public boolean dispatchTouchEvent(MotionEvent ev) {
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
                        if (hit.contains((int) ev.getX(), (int) ev.getY())) {
                            return child.dispatchTouchEvent(ev);
                        }
                    }
                }
                return false;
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

                int[] webViewLoc = new int[2];
                getBridge().getWebView().getLocationOnScreen(webViewLoc);
                int[] containerLoc = new int[2];
                container.getLocationOnScreen(containerLoc);
                int offsetY = webViewLoc[1] - containerLoc[1];
                int offsetX = webViewLoc[0] - containerLoc[0];

                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                        widthPx > 0 ? widthPx : ViewGroup.LayoutParams.MATCH_PARENT,
                        heightPx > 0 ? heightPx : ViewGroup.LayoutParams.WRAP_CONTENT
                );
                lp.leftMargin = xPx + offsetX;
                lp.topMargin = yPx + offsetY;
                nativeAdView.setLayoutParams(lp);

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

        mainHandler.post(() -> {
            NativeAdView view = activeNativeAdViews.get(slotId);
            Activity activity = getActivity();
            FrameLayout container = nativeContainer;
            if (view != null && activity != null && container != null) {
                if (!Boolean.TRUE.equals(isVisible)) {
                    view.setVisibility(View.GONE);
                    call.resolve();
                    return;
                }

                float density = activity.getResources().getDisplayMetrics().density;
                int xPx = (int) Math.round((x != null ? x : 0.0) * density);
                int yPx = (int) Math.round((y != null ? y : 0.0) * density);
                int widthPx = (int) Math.round((width != null && width > 0 ? width : 0.0) * density);
                int heightPx = (int) Math.round((height != null && height > 0 ? height : 0.0) * density);
                int headerBottomPx = (int) Math.round((headerBottom != null && headerBottom > 0 ? headerBottom : 0.0) * density);

                int[] webViewLoc = new int[2];
                getBridge().getWebView().getLocationOnScreen(webViewLoc);
                int[] containerLoc = new int[2];
                container.getLocationOnScreen(containerLoc);
                int offsetY = webViewLoc[1] - containerLoc[1];
                int offsetX = webViewLoc[0] - containerLoc[0];

                // If completely scrolled above/under the header, hide it
                int viewBottomOnScreen = yPx + heightPx;
                if (headerBottomPx > 0 && viewBottomOnScreen <= headerBottomPx) {
                    view.setVisibility(View.GONE);
                    call.resolve();
                    return;
                }

                // If partially under the header, clip the top portion so it never overlaps navbar
                if (headerBottomPx > 0 && yPx < headerBottomPx) {
                    int clipTop = headerBottomPx - yPx;
                    view.setClipBounds(new Rect(0, clipTop, widthPx, heightPx));
                } else {
                    view.setClipBounds(null);
                }

                if (view.getParent() == null) {
                    container.addView(view);
                }
                ViewGroup.LayoutParams lp = view.getLayoutParams();
                if (lp instanceof FrameLayout.LayoutParams) {
                    FrameLayout.LayoutParams flp = (FrameLayout.LayoutParams) lp;
                    flp.leftMargin = xPx + offsetX;
                    flp.topMargin = yPx + offsetY;
                    if (widthPx > 0) flp.width = widthPx;
                    if (heightPx > 0) flp.height = heightPx;
                    view.setLayoutParams(flp);
                }
                view.setVisibility(View.VISIBLE);
            }
            call.resolve();
        });
    }

    /**
     * Controls visibility of the entire native overlay container.
     */
    @PluginMethod
    public void setNativeContainerVisible(PluginCall call) {
        Boolean visible = call.getBoolean("visible", true);
        mainHandler.post(() -> {
            if (nativeContainer != null) {
                nativeContainer.setVisibility(Boolean.TRUE.equals(visible) ? View.VISIBLE : View.GONE);
            }
            call.resolve();
        });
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
            activeNativeAds.clear();
            activeNativeAdViews.clear();
            call.resolve();
        });
    }

    private void cleanupSlot(String slotId) {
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
        activeNativeAds.clear();
        activeNativeAdViews.clear();
    }
}
