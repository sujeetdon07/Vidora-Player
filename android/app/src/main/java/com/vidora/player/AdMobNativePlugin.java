package com.vidora.player;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.LayoutInflater;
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
import com.google.android.gms.ads.MediaContent;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.VideoOptions;
import com.google.android.gms.ads.nativead.MediaView;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdOptions;
import com.google.android.gms.ads.nativead.NativeAdView;

import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(name = "AdMobNative")
public class AdMobNativePlugin extends Plugin {

    private static final String TAG = "VidoraAdMobNative";
    private static final String DEFAULT_TEST_NATIVE_AD_UNIT = "ca-app-pub-3940256099942544/2247696110";

    // Storage for active NativeAd instances and views per slot ID
    private final ConcurrentHashMap<String, NativeAd> activeNativeAds = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, NativeAdView> activeNativeAdViews = new ConcurrentHashMap<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private FrameLayout nativeAdContainerLayout = null;

    @Override
    public void load() {
        super.load();
        Log.d(TAG, "AdMobNativePlugin initialized on Capacitor bridge.");
    }

    private ViewGroup getOrCreateNativeContainer() {
        if (nativeAdContainerLayout != null) {
            return nativeAdContainerLayout;
        }
        Activity activity = getActivity();
        if (activity == null) return null;

        ViewGroup root = null;
        if (bridge != null && bridge.getWebView() != null && bridge.getWebView().getParent() instanceof ViewGroup) {
            root = (ViewGroup) bridge.getWebView().getParent();
        }
        if (root == null) {
            root = activity.findViewById(android.R.id.content);
        }

        if (root != null) {
            nativeAdContainerLayout = new FrameLayout(activity);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            );
            nativeAdContainerLayout.setLayoutParams(lp);
            nativeAdContainerLayout.setClipChildren(false);
            nativeAdContainerLayout.setClipToPadding(false);
            root.addView(nativeAdContainerLayout);
            Log.d(TAG, "Created and attached nativeAdContainerLayout to root view.");
        }
        return nativeAdContainerLayout;
    }

    /**
     * Loads a Google AdMob Native Ad for a given UI slot.
     */
    @PluginMethod
    public void loadNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        String adUnitId = call.getString("adUnitId", DEFAULT_TEST_NATIVE_AD_UNIT);
        Double x = call.getDouble("x", 0.0);
        Double y = call.getDouble("y", 0.0);
        Double width = call.getDouble("width", 0.0);
        Double height = call.getDouble("height", 0.0);

        Log.i(TAG, "LOAD_REQUEST [" + slotId + "] Loading Native Ad with Unit ID: " + adUnitId);

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            Log.e(TAG, "FAILED [" + slotId + "] Activity is null or finishing.");
            call.reject("Activity is unavailable.");
            return;
        }

        mainHandler.post(() -> {
            try {
                // Ensure MobileAds SDK is initialized
                MobileAds.initialize(activity, initializationStatus -> {
                    Log.d(TAG, "[" + slotId + "] MobileAds SDK status verified.");
                });

                // Clean up any previously stored ad for this specific slot
                cleanupSlot(slotId);

                VideoOptions videoOptions = new VideoOptions.Builder()
                        .setStartMuted(true)
                        .build();

                NativeAdOptions adOptions = new NativeAdOptions.Builder()
                        .setVideoOptions(videoOptions)
                        .setMediaAspectRatio(NativeAdOptions.NATIVE_MEDIA_ASPECT_RATIO_LANDSCAPE)
                        .setAdChoicesPlacement(NativeAdOptions.ADCHOICES_TOP_RIGHT)
                        .build();

                Log.d(TAG, "AD_LOADER_CREATED [" + slotId + "] Creating AdLoader for NativeAd...");

                AdLoader adLoader = new AdLoader.Builder(activity, adUnitId)
                        .forNativeAd(nativeAd -> {
                            Log.i(TAG, "NATIVE_AD_LOADED [" + slotId + "] onNativeAdLoaded() callback received!");
                            handleNativeAdLoaded(slotId, nativeAd, x, y, width, height, call);
                        })
                        .withAdListener(new AdListener() {
                            @Override
                            public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                                String errorMsg = loadAdError.getMessage();
                                int errorCode = loadAdError.getCode();
                                String responseInfo = loadAdError.getResponseInfo() != null ? loadAdError.getResponseInfo().toString() : "N/A";

                                Log.e(TAG, "FAILED [" + slotId + "] onAdFailedToLoad() - Code: " + errorCode + ", Msg: " + errorMsg);
                                Log.e(TAG, "FAILED [" + slotId + "] ResponseInfo: " + responseInfo);

                                JSObject errorObj = new JSObject();
                                errorObj.put("slotId", slotId);
                                errorObj.put("errorCode", errorCode);
                                errorObj.put("errorMessage", errorMsg);
                                notifyListeners("onNativeAdFailedToLoad", errorObj);

                                call.reject("Native Ad load failed (code " + errorCode + "): " + errorMsg);
                            }

                            @Override
                            public void onAdClicked() {
                                Log.i(TAG, "[" + slotId + "] onAdClicked() recorded by Google SDK.");
                                JSObject eventObj = new JSObject();
                                eventObj.put("slotId", slotId);
                                notifyListeners("onNativeAdClicked", eventObj);
                            }

                            @Override
                            public void onAdImpression() {
                                Log.i(TAG, "[" + slotId + "] onAdImpression() recorded by Google SDK.");
                                JSObject eventObj = new JSObject();
                                eventObj.put("slotId", slotId);
                                notifyListeners("onNativeAdImpression", eventObj);
                            }
                        })
                        .withNativeAdOptions(adOptions)
                        .build();

                Log.d(TAG, "LOAD_AD_CALLED [" + slotId + "] Calling adLoader.loadAd(new AdRequest.Builder().build())...");
                adLoader.loadAd(new AdRequest.Builder().build());

            } catch (Exception e) {
                Log.e(TAG, "FAILED [" + slotId + "] Exception in loadNativeAd:", e);
                call.reject("Exception loading native ad: " + e.getMessage());
            }
        });
    }

    /**
     * Binds the loaded NativeAd to a real NativeAdView and attaches it to the native container.
     */
    private void handleNativeAdLoaded(String slotId, NativeAd nativeAd, Double x, Double y, Double width, Double height, PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            nativeAd.destroy();
            call.reject("Activity destroyed before binding native ad.");
            return;
        }

        try {
            // 1. Store the active NativeAd
            activeNativeAds.put(slotId, nativeAd);
            Log.d(TAG, "NATIVE_AD_STORED [" + slotId + "] NativeAd instance stored.");

            // 2. Inflate and populate official NativeAdView
            LayoutInflater inflater = LayoutInflater.from(activity);
            NativeAdView nativeAdView = (NativeAdView) inflater.inflate(R.layout.admob_native_card_layout, null);
            Log.d(TAG, "NATIVE_AD_VIEW_CREATED [" + slotId + "] NativeAdView inflated from XML layout.");

            // Headline
            TextView headlineView = nativeAdView.findViewById(R.id.ad_headline);
            if (headlineView != null) {
                headlineView.setText(nativeAd.getHeadline());
                nativeAdView.setHeadlineView(headlineView);
            }

            // Body
            TextView bodyView = nativeAdView.findViewById(R.id.ad_body);
            if (bodyView != null) {
                if (nativeAd.getBody() != null && !nativeAd.getBody().isEmpty()) {
                    bodyView.setText(nativeAd.getBody());
                    bodyView.setVisibility(View.VISIBLE);
                } else {
                    bodyView.setVisibility(View.GONE);
                }
                nativeAdView.setBodyView(bodyView);
            }

            // Advertiser / Store (optional)
            nativeAdView.setAdvertiserView(null);

            // Call to Action
            Button ctaButton = nativeAdView.findViewById(R.id.ad_call_to_action);
            if (ctaButton != null) {
                if (nativeAd.getCallToAction() != null && !nativeAd.getCallToAction().isEmpty()) {
                    ctaButton.setText(nativeAd.getCallToAction());
                } else {
                    ctaButton.setText("INSTALL");
                }
                nativeAdView.setCallToActionView(ctaButton);
            }

            // Icon
            ImageView iconView = nativeAdView.findViewById(R.id.ad_app_icon);
            if (iconView != null) {
                if (nativeAd.getIcon() != null && nativeAd.getIcon().getDrawable() != null) {
                    iconView.setImageDrawable(nativeAd.getIcon().getDrawable());
                    iconView.setVisibility(View.VISIBLE);
                } else {
                    iconView.setVisibility(View.GONE);
                }
                nativeAdView.setIconView(iconView);
            }

            // MediaView (Native Video or Image Creative)
            MediaView mediaView = nativeAdView.findViewById(R.id.ad_media);
            if (mediaView != null) {
                nativeAdView.setMediaView(mediaView);
            }

            // 3. Register NativeAd object with NativeAdView AFTER registering all views
            nativeAdView.setNativeAd(nativeAd);
            activeNativeAdViews.put(slotId, nativeAdView);
            Log.i(TAG, "NATIVE_AD_BOUND [" + slotId + "] NativeAd successfully bound to NativeAdView with all asset views.");

            // 4. Attach NativeAdView to the native Android container layout
            ViewGroup container = getOrCreateNativeContainer();
            if (container != null) {
                float density = activity.getResources().getDisplayMetrics().density;
                int xPx = (int) Math.round((x != null ? x : 0.0) * density);
                int yPx = (int) Math.round((y != null ? y : 0.0) * density);
                int widthPx = (int) Math.round((width != null && width > 0 ? width : 0.0) * density);
                int heightPx = (int) Math.round((height != null && height > 0 ? height : 0.0) * density);

                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                        widthPx > 0 ? widthPx : ViewGroup.LayoutParams.MATCH_PARENT,
                        heightPx > 0 ? heightPx : ViewGroup.LayoutParams.WRAP_CONTENT
                );
                lp.leftMargin = xPx;
                lp.topMargin = yPx;
                nativeAdView.setLayoutParams(lp);

                if (nativeAdView.getParent() != null) {
                    ((ViewGroup) nativeAdView.getParent()).removeView(nativeAdView);
                }
                container.addView(nativeAdView);
                nativeAdView.setVisibility(View.VISIBLE);

                Log.i(TAG, "NATIVE_AD_ATTACHED [" + slotId + "] Attached to native container. Position: (" + xPx + "px, " + yPx + "px), Size: " + lp.width + "x" + lp.height);
                Log.i(TAG, "NATIVE_AD_VISIBLE [" + slotId + "] View visibility = " + nativeAdView.getVisibility());
            }

            // 5. Check video playback capabilities
            MediaContent mediaContent = nativeAd.getMediaContent();
            boolean hasVideo = mediaContent != null && mediaContent.hasVideoContent();
            float aspectRatio = mediaContent != null && mediaContent.getAspectRatio() > 0 ? mediaContent.getAspectRatio() : 1.777f;
            float duration = mediaContent != null ? mediaContent.getDuration() : 0f;

            // 6. Build response object for Angular/Capacitor bridge
            JSObject result = new JSObject();
            result.put("slotId", slotId);
            result.put("headline", nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "");
            result.put("body", nativeAd.getBody() != null ? nativeAd.getBody() : "");
            result.put("callToAction", nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "INSTALL");
            result.put("advertiser", nativeAd.getAdvertiser() != null ? nativeAd.getAdvertiser() : "Sponsored");
            result.put("store", nativeAd.getStore() != null ? nativeAd.getStore() : "");
            result.put("price", nativeAd.getPrice() != null ? nativeAd.getPrice() : "");
            result.put("starRating", nativeAd.getStarRating() != null ? nativeAd.getStarRating() : 0);
            result.put("hasVideo", hasVideo);
            result.put("aspectRatio", aspectRatio);
            result.put("duration", duration);

            if (nativeAd.getIcon() != null && nativeAd.getIcon().getUri() != null) {
                result.put("iconUrl", nativeAd.getIcon().getUri().toString());
            }

            // Notify listeners
            JSObject eventObj = new JSObject();
            eventObj.put("slotId", slotId);
            eventObj.put("adData", result);
            notifyListeners("onNativeAdLoaded", eventObj);

            call.resolve(result);

        } catch (Exception e) {
            Log.e(TAG, "FAILED [" + slotId + "] Error binding NativeAd to view:", e);
            call.reject("Error binding native ad: " + e.getMessage());
        }
    }

    /**
     * Updates native ad position and bounds matching the DOM element.
     */
    @PluginMethod
    public void updateNativeAdPosition(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        Double x = call.getDouble("x", 0.0);
        Double y = call.getDouble("y", 0.0);
        Double width = call.getDouble("width", 0.0);
        Double height = call.getDouble("height", 0.0);
        Boolean isVisible = call.getBoolean("isVisible", true);

        mainHandler.post(() -> {
            NativeAdView view = activeNativeAdViews.get(slotId);
            Activity activity = getActivity();
            if (view != null && activity != null) {
                float density = activity.getResources().getDisplayMetrics().density;
                int xPx = (int) Math.round((x != null ? x : 0.0) * density);
                int yPx = (int) Math.round((y != null ? y : 0.0) * density);
                int widthPx = (int) Math.round((width != null && width > 0 ? width : 0.0) * density);
                int heightPx = (int) Math.round((height != null && height > 0 ? height : 0.0) * density);

                ViewGroup.LayoutParams lp = view.getLayoutParams();
                if (lp instanceof FrameLayout.LayoutParams) {
                    FrameLayout.LayoutParams flp = (FrameLayout.LayoutParams) lp;
                    flp.leftMargin = xPx;
                    flp.topMargin = yPx;
                    if (widthPx > 0) flp.width = widthPx;
                    if (heightPx > 0) flp.height = heightPx;
                    view.setLayoutParams(flp);
                }
                view.setVisibility(Boolean.TRUE.equals(isVisible) ? View.VISIBLE : View.GONE);
            }
            call.resolve();
        });
    }

    /**
     * Programmatically performs click on the registered CTA view if needed.
     */
    @PluginMethod
    public void performNativeAdClick(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        mainHandler.post(() -> {
            NativeAdView nativeAdView = activeNativeAdViews.get(slotId);
            if (nativeAdView != null && nativeAdView.getCallToActionView() != null) {
                nativeAdView.getCallToActionView().performClick();
                Log.d(TAG, "[" + slotId + "] CTA view clicked programmatically.");
            }
            call.resolve();
        });
    }

    /**
     * Destroys and cleans up a specific NativeAd slot.
     */
    @PluginMethod
    public void destroyNativeAd(PluginCall call) {
        String slotId = call.getString("slotId", "default_slot");
        cleanupSlot(slotId);
        call.resolve();
    }

    /**
     * Destroys all active NativeAd slots.
     */
    @PluginMethod
    public void destroyAllNativeAds(PluginCall call) {
        Log.i(TAG, "destroyAllNativeAds() called.");
        for (String slotId : activeNativeAds.keySet()) {
            cleanupSlot(slotId);
        }
        activeNativeAds.clear();
        activeNativeAdViews.clear();
        call.resolve();
    }

    private void cleanupSlot(String slotId) {
        NativeAd ad = activeNativeAds.remove(slotId);
        if (ad != null) {
            try {
                ad.destroy();
                Log.d(TAG, "[" + slotId + "] NativeAd destroyed cleanly.");
            } catch (Exception e) {
                Log.w(TAG, "[" + slotId + "] Error destroying NativeAd:", e);
            }
        }

        NativeAdView view = activeNativeAdViews.remove(slotId);
        if (view != null) {
            try {
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
                view.destroy();
                Log.d(TAG, "[" + slotId + "] NativeAdView removed and destroyed.");
            } catch (Exception e) {
                Log.w(TAG, "[" + slotId + "] Error destroying NativeAdView:", e);
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        Log.d(TAG, "Activity destroying: releasing all NativeAd resources.");
        for (String slotId : activeNativeAds.keySet()) {
            cleanupSlot(slotId);
        }
        activeNativeAds.clear();
        activeNativeAdViews.clear();
    }
}
