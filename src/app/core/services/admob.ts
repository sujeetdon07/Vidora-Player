import { Injectable, inject, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  BannerAdPosition,
  BannerAdPluginEvents,
  AdOptions,
} from '@capacitor-community/admob';
import { PlayerService } from './player';

export interface NativeAdData {
  slotId: string;
  headline: string;
  body: string;
  callToAction: string;
  advertiser: string;
  iconUrl?: string;
  hasVideo: boolean;
  aspectRatio: number;
  duration: number;
}

export interface AdMobNativePluginInterface {
  loadNativeAd(options: { slotId: string; adUnitId: string }): Promise<NativeAdData>;
  attachNativeView(options: {
    slotId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    headerBottom?: number;
  }): Promise<void>;
  updateNativeViewPosition(options: {
    slotId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    headerBottom?: number;
    isVisible: boolean;
  }): Promise<void>;
  detachNativeView(options: { slotId: string }): Promise<void>;
  detachAllNativeViews(): Promise<void>;
  setNativeContainerVisible(options: { visible: boolean }): Promise<void>;
  destroyNativeAd(options: { slotId: string }): Promise<void>;
  destroyAllNativeAds(): Promise<void>;
}

export const AdMobNative = registerPlugin<AdMobNativePluginInterface>('AdMobNative');

export interface AdMobConfig {
  isProduction: boolean;
  appId: string;
  bannerAdUnitId: string;
  nativeAdUnitId: string;
  interstitialAdUnitId: string;
}

export const ADMOB_CONFIG: AdMobConfig = {
  isProduction: true,
  appId: 'ca-app-pub-9970667389451563~3651329722',
  bannerAdUnitId: 'ca-app-pub-9970667389451563/3600570289',
  nativeAdUnitId: 'ca-app-pub-9970667389451563/6954998531',
  interstitialAdUnitId: 'ca-app-pub-9970667389451563/5101354210',
};

@Injectable({
  providedIn: 'root',
})
export class AdMobService {
  private readonly playerService = inject(PlayerService);

  readonly isInitialized = signal(false);
  readonly canRequestAds = signal(true);

  // Banner State
  readonly isBannerVisible = signal(false);
  readonly isBannerLoaded = signal(false);
  readonly bannerHeight = signal(0);

  // Native Ads Map: slotId -> NativeAdData
  readonly nativeAds = signal<Map<string, NativeAdData>>(new Map());

  // Interstitial State
  readonly isInterstitialLoaded = signal(false);
  private isPreloadingInterstitial = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.setupListeners();
  }

  async initAdMobAndUmp(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      this.canRequestAds.set(true);
      this.isInitialized.set(true);
      return;
    }

    if (this.isInitialized()) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        let consentGranted = true;
        try {
          const consentInfo = await AdMob.requestConsentInfo();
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
          console.warn('AdMobService: Consent check skipped/failed:', consentErr);
          consentGranted = true;
        }

        this.canRequestAds.set(consentGranted);

        await AdMob.initialize({
          initializeForTesting: false,
          testingDevices: [],
        });

        this.isInitialized.set(true);
        console.log('AdMobService: AdMob initialized successfully.');

        if (this.canRequestAds()) {
          void this.preloadExitInterstitial();
        }
      } catch (error) {
        console.warn('AdMobService: AdMob initialization error:', error);
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  // =========================================================
  // 1 & 2. NATIVE VIDEO ADS (HOME & LIBRARY FOLDERS)
  // =========================================================

  async loadNativeAd(slotId: string): Promise<NativeAdData | null> {
    if (!this.isInitialized()) {
      await this.initAdMobAndUmp();
    }

    if (!this.canRequestAds()) {
      return null;
    }

    // Do not load ads if video player is currently active
    if (this.playerService.isPlaying() && slotId !== 'player_paused') {
      return null;
    }

    try {
      if (Capacitor.isNativePlatform()) {
        const adData = await AdMobNative.loadNativeAd({
          slotId,
          adUnitId: ADMOB_CONFIG.nativeAdUnitId,
        });

        if (adData) {
          const currentMap = new Map(this.nativeAds());
          currentMap.set(slotId, adData);
          this.nativeAds.set(currentMap);
          return adData;
        }
      } else {
        // Web preview fallback
        const mock: NativeAdData = {
          slotId,
          headline: 'Vidora Media Player Pro',
          body: 'Enjoy seamless 4K video playback, custom themes, and smart library management.',
          callToAction: 'INSTALL',
          advertiser: 'Vidora Systems',
          iconUrl: 'assets/icon/favicon.png',
          hasVideo: true,
          aspectRatio: 1.777,
          duration: 15,
        };
        const currentMap = new Map(this.nativeAds());
        currentMap.set(slotId, mock);
        this.nativeAds.set(currentMap);
        return mock;
      }
    } catch (err) {
      console.warn(`[AdMobService] [${slotId}] Native ad load failed:`, err);
    }
    return null;
  }

  async attachNativeView(
    slotId: string,
    bounds: { x: number; y: number; width: number; height: number; headerBottom?: number }
  ): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.attachNativeView({
        slotId,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        headerBottom: bounds.headerBottom || 0,
      });
    } catch (err) {
      console.warn(`[AdMobService] [${slotId}] Error attaching native view:`, err);
    }
  }

  async updateNativeViewPosition(
    slotId: string,
    bounds: { x: number; y: number; width: number; height: number; headerBottom?: number },
    isVisible: boolean
  ): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.updateNativeViewPosition({
        slotId,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        headerBottom: bounds.headerBottom || 0,
        isVisible,
      });
    } catch (err) {
      // Suppress scroll bridge errors
    }
  }

  async detachNativeView(slotId: string): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.detachNativeView({ slotId });
    } catch (err) {}
  }

  async detachAllNativeViews(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.detachAllNativeViews();
    } catch (err) {}
  }

  async setContainerVisible(visible: boolean): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMobNative.setNativeContainerVisible({ visible });
    } catch (err) {}
  }

  async destroyNativeAd(slotId: string): Promise<void> {
    const currentMap = new Map(this.nativeAds());
    currentMap.delete(slotId);
    this.nativeAds.set(currentMap);

    if (Capacitor.isNativePlatform()) {
      try {
        await AdMobNative.destroyNativeAd({ slotId });
      } catch (err) {}
    }
  }

  async destroyAllNativeAds(): Promise<void> {
    this.nativeAds.set(new Map());
    if (Capacitor.isNativePlatform()) {
      try {
        await AdMobNative.destroyAllNativeAds();
      } catch (err) {}
    }
  }

  getNativeAd(slotId: string): NativeAdData | null {
    return this.nativeAds().get(slotId) || null;
  }

  // =========================================================
  // 3. BOTTOM BANNER ADS (EVERYWHERE EXCEPT HOME, LIBRARY, PLAYER)
  // =========================================================

  isRouteEligibleForBanner(url: string): boolean {
    if (!url) return false;
    const cleanUrl = url.split('?')[0].toLowerCase();
    // Rule: NOT Home, NOT Library, NOT Player
    if (cleanUrl === '/' || cleanUrl === '' || cleanUrl === '/home') return false;
    if (cleanUrl === '/library' || cleanUrl.startsWith('/library/')) return false;
    if (cleanUrl === '/player' || cleanUrl.startsWith('/player/')) return false;
    return true;
  }

  async showBottomBanner(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.canRequestAds()) return;
    if (this.isBannerVisible()) return;

    this.isBannerVisible.set(true);
    const h = typeof window !== 'undefined' && window.innerHeight < 500 ? 32 : 56;
    this.bannerHeight.set(h);
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--banner-height', `${h}px`);
    }

    try {
      await AdMob.showBanner({
        adId: ADMOB_CONFIG.bannerAdUnitId,
        position: BannerAdPosition.BOTTOM_CENTER,
        isTesting: false,
        margin: 0,
      });
    } catch (err) {
      console.warn('AdMobService: Banner failed to show:', err);
    }
  }

  async hideBottomBanner(): Promise<void> {
    this.isBannerVisible.set(false);
    this.isBannerLoaded.set(false);
    this.bannerHeight.set(0);
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--banner-height', '0px');
    }

    if (!Capacitor.isNativePlatform()) return;
    try {
      await AdMob.hideBanner();
    } catch (err) {}
  }

  // =========================================================
  // 5. APP EXIT INTERSTITIAL AD
  // =========================================================

  async preloadExitInterstitial(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.canRequestAds() || this.isPreloadingInterstitial) return;
    this.isPreloadingInterstitial = true;

    try {
      const options: AdOptions = {
        adId: ADMOB_CONFIG.interstitialAdUnitId,
        isTesting: false,
      };
      await AdMob.prepareInterstitial(options);
      this.isInterstitialLoaded.set(true);
      console.log('AdMobService: Exit Interstitial preloaded successfully.');
    } catch (err) {
      console.warn('AdMobService: Interstitial preload failed:', err);
      this.isInterstitialLoaded.set(false);
    } finally {
      this.isPreloadingInterstitial = false;
    }
  }

  async showExitInterstitial(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.isInterstitialLoaded()) {
      return;
    }

    try {
      // Promise that resolves on ad dismissal or after 3 seconds safety timeout
      await new Promise<void>((resolve) => {
        let finished = false;
        const complete = () => {
          if (!finished) {
            finished = true;
            resolve();
          }
        };

        // Safety timeout so app exit is never stuck
        const timeout = setTimeout(complete, 3500);

        try {
          const listener = AdMob.addListener('onInterstitialAdDismissed' as any, () => {
            clearTimeout(timeout);
            listener.then(handle => handle.remove()).catch(() => {});
            complete();
          });
        } catch {
          clearTimeout(timeout);
          complete();
        }

        AdMob.showInterstitial().catch(() => {
          clearTimeout(timeout);
          complete();
        });
      });
    } catch (err) {
      console.warn('AdMobService: Error showing exit interstitial:', err);
    }
  }

  private setupListeners(): void {
    if (!Capacitor.isNativePlatform()) return;

    try {
      AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
        this.isBannerLoaded.set(true);
      });

      AdMob.addListener(BannerAdPluginEvents.FailedToLoad, (err: any) => {
        console.warn('AdMobService: Banner ad failed to load:', err);
        this.isBannerLoaded.set(false);
      });
    } catch (e) {}
  }
}

