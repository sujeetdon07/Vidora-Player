import { Injectable, signal, isDevMode, inject } from '@angular/core';
import {
  AdMob,
  AdmobConsentStatus,
  AdOptions,
  BannerAdPluginEvents,
  BannerAdPosition,
  BannerAdSize,
} from '@capacitor-community/admob';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { PlayerService } from './player';

export interface NativeAdData {
  slotId: string;
  headline: string;
  body?: string;
  callToAction?: string;
  advertiser?: string;
  iconUrl?: string;
  mediaImageUrl?: string;
  hasVideo?: boolean;
}

export interface AdMobNativePluginInterface {
  loadNativeAd(options: {
    slotId: string;
    adUnitId: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): Promise<NativeAdData>;
  updateNativeAdPosition(options: {
    slotId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    isVisible?: boolean;
  }): Promise<void>;
  performNativeAdAction(options: { slotId: string }): Promise<void>;
  destroyNativeAd(options: { slotId: string }): Promise<void>;
  destroyAllNativeAds(): Promise<void>;
  addListener(eventName: string, listenerFunc: (data: any) => void): Promise<any>;
}

export const AdMobNative = registerPlugin<AdMobNativePluginInterface>('AdMobNative');

export interface AdMobConfig {
  isProduction: boolean;
  appId: string;
  bannerAdUnitId: string;
  nativeAdUnitId: string;
  interstitialAdUnitId: string;
  minTransitionsBetweenInterstitials: number;
  minIntervalBetweenInterstitialsMs: number;
}

export const TEST_ADMOB_CONFIG: AdMobConfig = {
  isProduction: false,
  appId: 'ca-app-pub-3940256099942544~3347511713',
  bannerAdUnitId: 'ca-app-pub-3940256099942544/6300978111',
  nativeAdUnitId: 'ca-app-pub-3940256099942544/2247696110',
  interstitialAdUnitId: 'ca-app-pub-3940256099942544/1033173712',
  minTransitionsBetweenInterstitials: 2,
  minIntervalBetweenInterstitialsMs: 60_000,
};

export const PROD_ADMOB_CONFIG: AdMobConfig = {
  isProduction: true,
  appId: 'ca-app-pub-9970667389451563~3651329722',
  bannerAdUnitId: 'ca-app-pub-9970667389451563/3600570289',
  nativeAdUnitId: 'ca-app-pub-3940256099942544/2247696110',
  interstitialAdUnitId: 'ca-app-pub-3940256099942544/1033173712',
  minTransitionsBetweenInterstitials: 2,
  minIntervalBetweenInterstitialsMs: 60_000,
};

export const ADMOB_CONFIG: AdMobConfig = isDevMode() ? TEST_ADMOB_CONFIG : PROD_ADMOB_CONFIG;

@Injectable({
  providedIn: 'root',
})
export class AdMobService {
  private readonly playerService = inject(PlayerService);

  readonly isInitialized = signal(false);
  readonly canRequestAds = signal(false);
  readonly isBannerLoaded = signal(false);
  readonly isBannerVisible = signal(false);
  readonly isBannerLoading = signal(false);
  readonly isInterstitialLoaded = signal(false);
  readonly bannerHeight = signal(0);

  readonly nativeAds = signal<Map<string, NativeAdData>>(new Map());
  readonly isNativeAdLoaded = signal(false);

  private initPromise: Promise<void> | null = null;
  private isPreloadingInterstitial = false;
  private isShowingInterstitial = false;
  private eligibleTransitionCount = 0;
  private lastInterstitialShownTime = 0;

  constructor() {
    this.setupListeners();
  }

  async initAdMobAndUmp(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      this.canRequestAds.set(true);
      this.isInitialized.set(true);
      return;
    }

    if (this.isInitialized()) {
      return;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      try {
        let consentGranted = true;
        try {
          const consentInfo = await AdMob.requestConsentInfo({
            debugGeography: undefined,
            testDeviceIdentifiers: [],
          });

          if (
            consentInfo.isConsentFormAvailable &&
            consentInfo.status === AdmobConsentStatus.REQUIRED
          ) {
            const formResult = await AdMob.showConsentForm();
            consentGranted = formResult.canRequestAds;
          } else {
            consentGranted = consentInfo.canRequestAds;
          }
        } catch (consentErr) {
          console.warn('AdMobService: UMP consent check skipped:', consentErr);
          consentGranted = true;
        }

        this.canRequestAds.set(consentGranted);

        await AdMob.initialize({
          initializeForTesting: !ADMOB_CONFIG.isProduction,
          testingDevices: ['EMULATOR'],
        });

        this.isInitialized.set(true);

        if (this.canRequestAds()) {
          void this.preloadInterstitial();
        }
      } catch (error) {
        console.warn('AdMobService: AdMob initialization failed:', error);
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  async loadNativeAd(
    slotId: string,
    bounds?: { x: number; y: number; width: number; height: number }
  ): Promise<NativeAdData | null> {
    if (!this.isInitialized()) {
      console.log(`[VidoraAdMobNative] [${slotId}] Initializing AdMob before loading native ad...`);
      await this.initAdMobAndUmp();
    }

    if (!this.canRequestAds()) {
      console.warn(`[VidoraAdMobNative] [${slotId}] Cannot request ads: consent not ready.`);
      return null;
    }

    if (this.playerService.isPlaying() && slotId !== 'player_paused') {
      return null;
    }

    console.log(`[VidoraAdMobNative] [${slotId}] REQUESTED: Calling AdMobNative.loadNativeAd with bounds:`, bounds);

    try {
      if (Capacitor.isNativePlatform()) {
        const adData = await AdMobNative.loadNativeAd({
          slotId,
          adUnitId: ADMOB_CONFIG.nativeAdUnitId,
          x: bounds?.x,
          y: bounds?.y,
          width: bounds?.width,
          height: bounds?.height,
        });

        if (adData) {
          console.log(`[VidoraAdMobNative] [${slotId}] LOADED: Native ad received for slot.`);
          const currentMap = new Map(this.nativeAds());
          currentMap.set(slotId, adData);
          this.nativeAds.set(currentMap);
          this.isNativeAdLoaded.set(true);
          return adData;
        }
      } else {
        const mockAdData: NativeAdData = {
          slotId,
          headline: 'Vidora Media Player Pro',
          body: 'Enjoy seamless 4K video playback, custom themes, gesture controls and offline library management.',
          callToAction: 'INSTALL',
          advertiser: 'Vidora Systems',
          iconUrl: 'assets/icon/favicon.png',
          hasVideo: false,
        };
        const currentMap = new Map(this.nativeAds());
        currentMap.set(slotId, mockAdData);
        this.nativeAds.set(currentMap);
        this.isNativeAdLoaded.set(true);
        return mockAdData;
      }
    } catch (err) {
      console.warn(`[VidoraAdMobNative] [${slotId}] FAILED: Native ad load error:`, err);
    }

    return null;
  }

  async updateNativeAdPosition(
    slotId: string,
    bounds: { x: number; y: number; width: number; height: number },
    isVisible: boolean = true
  ): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.updateNativeAdPosition({
        slotId,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isVisible,
      });
    } catch (e) {
      // Ignore scroll position errors
    }
  }

  getNativeAd(slotId: string): NativeAdData | null {
    return this.nativeAds().get(slotId) || null;
  }

  async performNativeAdClick(slotId: string): Promise<void> {
    return this.performNativeAdAction(slotId);
  }

  async performNativeAdAction(slotId: string): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.performNativeAdAction({ slotId });
    } catch (e) {
      console.warn(`[VidoraAdMobNative] [${slotId}] Error triggering CTA:`, e);
    }
  }

  async destroyNativeAd(slotId: string): Promise<void> {
    const currentMap = new Map(this.nativeAds());
    currentMap.delete(slotId);
    this.nativeAds.set(currentMap);

    if (Capacitor.isNativePlatform()) {
      try {
        await AdMobNative.destroyNativeAd({ slotId });
      } catch (e) {
        console.warn(`[VidoraAdMobNative] [${slotId}] Error destroying native ad:`, e);
      }
    }
  }

  async destroyAllNativeAds(): Promise<void> {
    this.nativeAds.set(new Map());
    this.isNativeAdLoaded.set(false);

    if (Capacitor.isNativePlatform()) {
      try {
        await AdMobNative.destroyAllNativeAds();
      } catch (e) {
        console.warn('AdMobService: Error destroying all native ads:', e);
      }
    }
  }

  async showAdaptiveBanner(position: BannerAdPosition = BannerAdPosition.BOTTOM_CENTER): Promise<void> {
    this.bannerHeight.set(0);
  }

  async hideBanner(): Promise<void> {
    this.isBannerVisible.set(false);
  }

  async resumeBanner(): Promise<void> {
    // No-op
  }

  async removeBanner(): Promise<void> {
    this.isBannerLoaded.set(false);
    this.isBannerVisible.set(false);
    this.bannerHeight.set(0);
  }

  async preloadInterstitial(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.canRequestAds() || this.isPreloadingInterstitial) return;
    this.isPreloadingInterstitial = true;
    try {
      const options: AdOptions = {
        adId: ADMOB_CONFIG.interstitialAdUnitId,
        isTesting: !ADMOB_CONFIG.isProduction,
      };
      await AdMob.prepareInterstitial(options);
      this.isInterstitialLoaded.set(true);
    } catch (e) {
      this.isInterstitialLoaded.set(false);
    } finally {
      this.isPreloadingInterstitial = false;
    }
  }

  async showInterstitialAd(source: string = 'general'): Promise<boolean> {
    if (!Capacitor.isNativePlatform() || !this.canRequestAds() || this.playerService.isPlaying()) return false;
    if (this.isShowingInterstitial || !this.isInterstitialLoaded()) {
      void this.preloadInterstitial();
      return false;
    }

    const now = Date.now();
    const timeSinceLast = now - this.lastInterstitialShownTime;
    this.eligibleTransitionCount++;

    if (
      this.eligibleTransitionCount < ADMOB_CONFIG.minTransitionsBetweenInterstitials ||
      timeSinceLast < ADMOB_CONFIG.minIntervalBetweenInterstitialsMs
    ) {
      return false;
    }

    this.isShowingInterstitial = true;
    try {
      await AdMob.showInterstitial();
      this.lastInterstitialShownTime = Date.now();
      this.eligibleTransitionCount = 0;
      this.isInterstitialLoaded.set(false);
      void this.preloadInterstitial();
      return true;
    } catch (e) {
      this.isInterstitialLoaded.set(false);
      void this.preloadInterstitial();
      return false;
    } finally {
      this.isShowingInterstitial = false;
    }
  }

  private setupListeners(): void {
    if (!Capacitor.isNativePlatform()) return;

    try {
      AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
        this.isBannerLoaded.set(true);
        this.isBannerLoading.set(false);
      });

      AdMob.addListener(BannerAdPluginEvents.FailedToLoad, () => {
        this.isBannerLoading.set(false);
      });
    } catch (e) {
      console.warn('AdMobService: Event listeners initialization error:', e);
    }
  }
}
