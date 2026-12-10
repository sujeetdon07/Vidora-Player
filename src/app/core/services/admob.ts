import { Injectable, OnDestroy, inject, signal, untracked } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  BannerAdPosition,
  BannerAdSize,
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
  requestToken?: string;
  poolRemaining?: number;
}

export interface AdMobNativePluginInterface {
  loadNativeAd(options: { slotId: string; adUnitId: string; requestToken?: string }): Promise<NativeAdData>;
  preloadNativePool(options: { count?: number; adUnitId?: string }): Promise<{
    loaded: number;
    poolSize: number;
    lastErrorCode?: number;
    lastErrorMessage?: string;
  }>;
  attachNativeView(options: {
    slotId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    headerBottom?: number;
    compact?: boolean;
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
  destroyNativeAd(options: { slotId: string; expectedToken?: string }): Promise<void>;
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
export class AdMobService implements OnDestroy {
  private readonly playerService = inject(PlayerService);

  readonly isInitialized = signal(false);
  readonly canRequestAds = signal(true);

  // Banner State
  readonly isBannerVisible = signal(false);
  readonly isBannerLoaded = signal(false);
  readonly bannerHeight = signal(0);
  readonly isPlayerPauseBannerVisible = signal(false);

  // Native Ads Map: slotId -> NativeAdData
  readonly nativeAds = signal<Map<string, NativeAdData>>(new Map());
  private activeNativeLoadCount = 0;
  private readonly maxConcurrentNativeLoads = 2;
  private lastNativeLoadStartMs = 0;
  private nativeCooldownUntilMs = 0;
  private routeEpoch = 0;
  private nativeTokenSeq = 0;
  private readonly nativeLoadWaiters: Array<{
    priority: boolean;
    epoch: number;
    resolve: (proceed: boolean) => void;
  }> = [];
  private bannerRetryTimer: ReturnType<typeof setTimeout> | null = null;

  // Interstitial State
  readonly isInterstitialLoaded = signal(false);
  private isPreloadingInterstitial = false;
  private initPromise: Promise<void> | null = null;

  // Active overlay locks to prevent native ads from overlapping modals / sheets / dialogs
  private readonly overlayLocks = signal<Set<string>>(new Set());
  private domModalObserver?: MutationObserver;
  private domModalCheckRafId: number | null = null;
  private listenersRegistered = false;

  // Centralized Native Ad Pool Preloading & Zero-Reflow Batch Scroll Sync
  private isPreloadingNativePool = false;
  private nativePoolReplenishTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly trackedNativeSlots = new Map<string, () => HTMLElement | null>();
  private readonly lastSyncedSlotState = new Map<string, string>();
  private syncScrollCleanup: (() => void) | null = null;
  private syncLayoutObserver: MutationObserver | null = null;
  private syncRafId: number | null = null;
  private isSyncRafActive = false;
  private syncStationaryFrames = 0;
  private clipBoundsDirty = true;
  private cachedTopClip = 0;
  private cachedBottomClip = typeof window !== 'undefined' ? window.innerHeight : 0;
  private lastClipMeasureMs = 0;
  private cachedHeaderEl: HTMLElement | null = null;
  private cachedScrollContainerEl: HTMLElement | null = null;

  constructor() {
    this.setupListeners();
    this.setupDomModalObserver();
  }

  setOverlayActive(lockKey: string, active: boolean): void {
    untracked(() => {
      const current = new Set(this.overlayLocks());
      if (active) {
        current.add(lockKey);
      } else {
        current.delete(lockKey);
      }
      this.overlayLocks.set(current);
      const shouldBeVisible = current.size === 0;
      void this.setContainerVisible(shouldBeVisible);
      this.invalidateNativeClipBounds();
      this.syncAttachedSlotsNow(true);
    });
  }

  isAnyOverlayActive(): boolean {
    return this.overlayLocks().size > 0;
  }

  private setupDomModalObserver(): void {
    if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }

    const modalSelector =
      '.search-overlay, .search-modal, .playlists-backdrop, .playlists-sheet, .drawer-overlay, ' +
      '.drawer-container, .sheet-backdrop, .sheet-modal, .modal-backdrop, .app-dialog-backdrop, ' +
      '.m3-dialog-scrim, .m3-bottom-sheet-scrim, .context-menu-backdrop, ' +
      '.photo-lightbox-backdrop, .sleep-timer-popover, ' +
      '[role="dialog"], .folder-options-sheet, .video-options-sheet';

    const checkModals = () => {
      const hasModal = !!document.querySelector(modalSelector);
      const currentLocks = this.overlayLocks();
      const hadDomLock = currentLocks.has('dom-modal-watcher');
      if (hasModal !== hadDomLock) {
        this.setOverlayActive('dom-modal-watcher', hasModal);
      }
    };

    const attachObserver = () => {
      if (!document.body) {
        setTimeout(attachObserver, 50);
        return;
      }
      this.domModalObserver = new MutationObserver(() => {
        if (this.domModalCheckRafId !== null) return;
        this.domModalCheckRafId = requestAnimationFrame(() => {
          this.domModalCheckRafId = null;
          checkModals();
        });
      });
      this.domModalObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
      checkModals();
    };

    attachObserver();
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
          const consentInfo = await Promise.race([
            AdMob.requestConsentInfo(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
          ]);
          if (consentInfo) {
            if (
              consentInfo.isConsentFormAvailable &&
              consentInfo.status === AdmobConsentStatus.REQUIRED
            ) {
              const formResult = await AdMob.showConsentForm();
              consentGranted = formResult.canRequestAds;
            } else {
              consentGranted = consentInfo.canRequestAds;
            }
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
          void this.preloadNativePool(2);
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

  onRouteChange(): void {
    this.routeEpoch++;
    this.clipBoundsDirty = true;
    this.cachedHeaderEl = null;
    this.cachedScrollContainerEl = null;
    this.lastSyncedSlotState.clear();
    // Cancel stale queued ad loads from previous routes so new route slots go first
    for (let i = this.nativeLoadWaiters.length - 1; i >= 0; i--) {
      if (this.nativeLoadWaiters[i].epoch !== this.routeEpoch) {
        const [stale] = this.nativeLoadWaiters.splice(i, 1);
        stale.resolve(false);
      }
    }
    void this.detachAllNativeViews();
  }

  private isHighPrioritySlot(slotId: string): boolean {
    return (
      slotId.includes('top_native') ||
      slotId === 'music_player_native' ||
      slotId.endsWith('_ad_0')
    );
  }

  private async acquireNativeLoadSlot(slotId: string, epoch: number, priorityHint = false): Promise<boolean> {
    if (epoch !== this.routeEpoch) {
      return false;
    }

    const highPriority = priorityHint || this.isHighPrioritySlot(slotId);
    if (this.activeNativeLoadCount < this.maxConcurrentNativeLoads) {
      this.activeNativeLoadCount++;
    } else {
      const granted = await new Promise<boolean>((resolve) => {
        const entry = { priority: highPriority, epoch, resolve };
        if (highPriority) {
          this.nativeLoadWaiters.unshift(entry);
        } else {
          this.nativeLoadWaiters.push(entry);
        }
      });
      if (!granted || epoch !== this.routeEpoch) {
        if (granted) {
          this.releaseNativeLoadSlot();
        }
        return false;
      }
    }

    // Respect AdMob SDK request cooldown after code 1 errors while spacing concurrent starts gently
    const now = Date.now();
    const earliestAllowed = Math.max(this.lastNativeLoadStartMs + 100, this.nativeCooldownUntilMs);
    const waitMs = Math.max(0, earliestAllowed - now);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (epoch !== this.routeEpoch) {
        this.releaseNativeLoadSlot();
        return false;
      }
    }
    this.lastNativeLoadStartMs = Date.now();
    return true;
  }

  private releaseNativeLoadSlot(): void {
    while (this.nativeLoadWaiters.length > 0) {
      const next = this.nativeLoadWaiters.shift()!;
      if (next.epoch === this.routeEpoch) {
        next.resolve(true);
        return;
      }
      next.resolve(false);
    }
    this.activeNativeLoadCount = Math.max(0, this.activeNativeLoadCount - 1);
  }

  async preloadNativePool(count = 2): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.canRequestAds() || this.isPreloadingNativePool) {
      return;
    }
    if (Date.now() < this.nativeCooldownUntilMs) {
      return;
    }
    const onPlayerRoute =
      typeof window !== 'undefined' &&
      (window.location.pathname || '').toLowerCase().startsWith('/player');
    if (onPlayerRoute && this.playerService.isPlaying()) {
      return;
    }

    this.isPreloadingNativePool = true;
    try {
      if (!this.isInitialized()) {
        await this.initAdMobAndUmp();
      }
      if (!this.canRequestAds()) return;
      const res = await AdMobNative.preloadNativePool({
        count,
        adUnitId: ADMOB_CONFIG.nativeAdUnitId,
      });
      if (res?.lastErrorCode === 1) {
        this.nativeCooldownUntilMs = Date.now() + 3000;
      }
    } catch {
      // Pool preloading is best-effort
    } finally {
      this.isPreloadingNativePool = false;
    }
  }

  private schedulePoolReplenish(): void {
    if (!Capacitor.isNativePlatform() || this.nativePoolReplenishTimer) return;
    this.nativePoolReplenishTimer = setTimeout(() => {
      this.nativePoolReplenishTimer = null;
      if (this.activeNativeLoadCount === 0 && Date.now() >= this.nativeCooldownUntilMs) {
        void this.preloadNativePool(2);
      }
    }, 550);
  }

  async loadNativeAd(slotId: string, requestToken?: string, priorityHint = false): Promise<NativeAdData | null> {
    const callEpoch = this.routeEpoch;
    const token = requestToken || `${slotId}_${++this.nativeTokenSeq}`;

    if (!this.isInitialized()) {
      await this.initAdMobAndUmp();
    }

    if (!this.canRequestAds() || callEpoch !== this.routeEpoch) {
      return null;
    }

    const onPlayerRoute =
      typeof window !== 'undefined' &&
      (window.location.pathname || '').toLowerCase().startsWith('/player');
    if (onPlayerRoute && this.playerService.isPlaying()) {
      return null;
    }

    const cached = this.nativeAds().get(slotId);
    if (cached && cached.requestToken === token) {
      return cached;
    }

    const acquired = await this.acquireNativeLoadSlot(slotId, callEpoch, priorityHint);
    if (!acquired) {
      return null;
    }

    try {
      const stillCached = this.nativeAds().get(slotId);
      if (stillCached && stillCached.requestToken === token) {
        return stillCached;
      }

      if (Capacitor.isNativePlatform()) {
        const adData = await AdMobNative.loadNativeAd({
          slotId,
          adUnitId: ADMOB_CONFIG.nativeAdUnitId,
          requestToken: token,
        });

        if (adData) {
          adData.requestToken = adData.requestToken || token;
          this.nativeCooldownUntilMs = 0;
          const currentMap = new Map(this.nativeAds());
          currentMap.set(slotId, adData);
          this.nativeAds.set(currentMap);
          if ((adData.poolRemaining ?? 0) === 0) {
            this.schedulePoolReplenish();
          }
          return adData;
        }
      } else {
        // Web preview fallback
        const mock: NativeAdData = {
          slotId,
          headline: 'VidoVista Media Player Pro',
          body: 'Enjoy seamless 4K video playback, custom themes, and smart library management.',
          callToAction: 'INSTALL',
          advertiser: 'VidoVista Systems',
          iconUrl: 'assets/icon.png',
          hasVideo: true,
          aspectRatio: 1.777,
          duration: 15,
          requestToken: token,
        };
        const currentMap = new Map(this.nativeAds());
        currentMap.set(slotId, mock);
        this.nativeAds.set(currentMap);
        return mock;
      }
    } catch (err: any) {
      const code = String(err?.code ?? '');
      const msg = String(err?.message ?? err ?? '');
      if (code === 'CANCELLED') {
        return null;
      }
      if (code === '1' && msg.includes('Too many recently failed requests')) {
        // Brief pause to let Google AdMob SDK's anti-spam window reset cleanly
        this.nativeCooldownUntilMs = Date.now() + 3000;
      } else {
        this.nativeCooldownUntilMs = Date.now() + 300;
      }
      console.warn(`[AdMobService] [${slotId}] Native ad load failed:`, err);
    } finally {
      this.releaseNativeLoadSlot();
    }
    return null;
  }

  async attachNativeView(
    slotId: string,
    bounds: { x: number; y: number; width: number; height: number; headerBottom?: number },
    compact = false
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
        compact,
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
    // Safety check: do not unhide container if any modal lock is still active
    const effectiveVisible = visible && this.overlayLocks().size === 0;

    // 1. Direct synchronous call to Android JavascriptInterface for ZERO latency
    try {
      const bridge = (
        window as unknown as {
          VidoraNativeAdBridge?: {
            setContainerVisible?: (v: boolean) => void;
          };
        }
      ).VidoraNativeAdBridge;
      if (bridge && typeof bridge.setContainerVisible === 'function') {
        bridge.setContainerVisible(effectiveVisible);
      }
    } catch (e) {}

    // 2. Standard Capacitor plugin bridge call
    try {
      await AdMobNative.setNativeContainerVisible({ visible: effectiveVisible });
    } catch (err) {}
  }

  async destroyNativeAd(slotId: string, expectedToken?: string): Promise<void> {
    const currentMap = new Map(this.nativeAds());
    const existing = currentMap.get(slotId);
    if (!expectedToken || existing?.requestToken === expectedToken) {
      currentMap.delete(slotId);
      this.nativeAds.set(currentMap);
    }

    if (Capacitor.isNativePlatform()) {
      try {
        await AdMobNative.destroyNativeAd({ slotId, expectedToken });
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

  registerAttachedNativeSlot(slotId: string, getEl: () => HTMLElement | null): void {
    this.trackedNativeSlots.set(slotId, getEl);
    this.clipBoundsDirty = true;
    this.ensureGlobalScrollSyncStarted();
    this.syncAttachedSlotsNow(true);
  }

  unregisterAttachedNativeSlot(slotId: string): void {
    this.trackedNativeSlots.delete(slotId);
    this.lastSyncedSlotState.delete(slotId);
    if (this.trackedNativeSlots.size === 0) {
      this.stopGlobalScrollSync();
    }
  }

  invalidateNativeClipBounds(): void {
    this.clipBoundsDirty = true;
    this.cachedHeaderEl = null;
    this.cachedScrollContainerEl = null;
  }

  requestNativeLayoutSync(): void {
    this.invalidateNativeClipBounds();
    this.syncAttachedSlotsNow(true);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        this.invalidateNativeClipBounds();
        this.syncAttachedSlotsNow(true);
      });
    }
  }

  getCachedViewportClipBounds(): { top: number; bottom: number } {
    this.refreshClipBoundsIfNeeded();
    return { top: this.cachedTopClip, bottom: this.cachedBottomClip };
  }

  private ensureGlobalScrollSyncStarted(): void {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform() || this.syncScrollCleanup) {
      return;
    }

    const onScrollOrMove = () => {
      // Push synchronously inside the scroll event for minimum frame lag, plus track inertia in rAF
      this.syncAttachedSlotsNow(false);
      this.triggerSharedRafSync();
    };

    const onResizeOrLayout = () => {
      this.requestNativeLayoutSync();
      this.triggerSharedRafSync();
    };

    window.addEventListener('scroll', onScrollOrMove, { passive: true, capture: true });
    document.addEventListener('scroll', onScrollOrMove, { passive: true, capture: true });
    window.addEventListener('touchmove', onScrollOrMove, { passive: true, capture: true });
    window.addEventListener('touchend', onScrollOrMove, { passive: true, capture: true });
    window.addEventListener('touchcancel', onScrollOrMove, { passive: true, capture: true });
    window.addEventListener('resize', onResizeOrLayout, { passive: true });

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.syncLayoutObserver = new MutationObserver(() => {
        this.invalidateNativeClipBounds();
        this.syncAttachedSlotsNow(false);
      });
      this.syncLayoutObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
    }

    this.syncScrollCleanup = () => {
      window.removeEventListener('scroll', onScrollOrMove, { capture: true });
      document.removeEventListener('scroll', onScrollOrMove, { capture: true });
      window.removeEventListener('touchmove', onScrollOrMove, { capture: true });
      window.removeEventListener('touchend', onScrollOrMove, { capture: true });
      window.removeEventListener('touchcancel', onScrollOrMove, { capture: true });
      window.removeEventListener('resize', onResizeOrLayout);
      if (this.syncLayoutObserver) {
        this.syncLayoutObserver.disconnect();
        this.syncLayoutObserver = null;
      }
    };
  }

  private stopGlobalScrollSync(): void {
    this.isSyncRafActive = false;
    if (this.syncRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.syncRafId);
      this.syncRafId = null;
    }
    if (this.syncScrollCleanup) {
      this.syncScrollCleanup();
      this.syncScrollCleanup = null;
    }
  }

  private triggerSharedRafSync(): void {
    this.syncStationaryFrames = 0;
    if (!this.isSyncRafActive && typeof window !== 'undefined') {
      this.isSyncRafActive = true;
      this.runSharedRafLoop();
    }
  }

  private runSharedRafLoop(): void {
    if (this.trackedNativeSlots.size === 0 || typeof window === 'undefined') {
      this.isSyncRafActive = false;
      this.syncRafId = null;
      return;
    }

    this.syncRafId = window.requestAnimationFrame(() => {
      const changed = this.syncAttachedSlotsNow(false);
      if (changed) {
        this.syncStationaryFrames = 0;
      } else {
        this.syncStationaryFrames++;
      }

      if (this.syncStationaryFrames < 18) {
        this.runSharedRafLoop();
      } else {
        this.isSyncRafActive = false;
        this.syncRafId = null;
      }
    });
  }

  private refreshClipBoundsIfNeeded(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const now = performance?.now ? performance.now() : Date.now();
    if (!this.clipBoundsDirty && now - this.lastClipMeasureMs < 350) {
      return;
    }
    this.clipBoundsDirty = false;
    this.lastClipMeasureMs = now;

    if (!this.cachedHeaderEl || !document.contains(this.cachedHeaderEl)) {
      this.cachedHeaderEl = document.querySelector(
        'header.home-header, header.library-header, header.music-header, header.status-header, header'
      ) as HTMLElement | null;
    }
    let topClip = this.cachedHeaderEl ? Math.round(this.cachedHeaderEl.getBoundingClientRect().bottom) : 0;

    if (!this.cachedScrollContainerEl || !document.contains(this.cachedScrollContainerEl)) {
      this.cachedScrollContainerEl = document.querySelector(
        'main.content-panel, main.content-area, .music-content, .status-content'
      ) as HTMLElement | null;
    }
    let containerBottom = window.innerHeight;
    if (this.cachedScrollContainerEl) {
      const scRect = this.cachedScrollContainerEl.getBoundingClientRect();
      if (scRect.height > 20) {
        topClip = Math.max(topClip, Math.round(scRect.top));
        containerBottom = Math.min(containerBottom, Math.round(scRect.bottom));
      }
    }

    const bannerPx = this.isBannerVisible() ? (this.bannerHeight() || 0) : 0;
    let bottomClip = Math.max(0, Math.min(containerBottom, window.innerHeight - bannerPx));

    const bottomEls = document.querySelectorAll(
      'nav.app-bottom-nav, .global-mini-player, .selection-action-bar, footer.selection-footer-bar, footer.folder-selection-footer-bar, .music-mini-player, .home-music-mini-bar'
    );
    bottomEls.forEach((node) => {
      const rect = (node as HTMLElement).getBoundingClientRect();
      if (rect.height > 10 && rect.top > 0) {
        const safeClipTop = Math.max(0, Math.floor(rect.top) - 2);
        if (safeClipTop < bottomClip) {
          bottomClip = safeClipTop;
        }
      }
    });

    this.cachedTopClip = topClip;
    this.cachedBottomClip = bottomClip;
  }

  syncAttachedSlotsNow(force = false): boolean {
    if (!Capacitor.isNativePlatform() || this.trackedNativeSlots.size === 0) {
      return false;
    }

    this.refreshClipBoundsIfNeeded();
    const topClip = this.cachedTopClip;
    const bottomClip = this.cachedBottomClip;
    const overlayActive = this.isAnyOverlayActive();

    const rows: string[] = [];
    const fallbackCalls: Array<{
      slotId: string;
      bounds: { x: number; y: number; width: number; height: number; headerBottom: number };
      visible: boolean;
    }> = [];
    let anyChanged = force;

    for (const [slotId, getEl] of this.trackedNativeSlots.entries()) {
      const el = getEl();
      if (!el || !el.isConnected) {
        const prev = this.lastSyncedSlotState.get(slotId);
        if (prev !== 'gone') {
          this.lastSyncedSlotState.set(slotId, 'gone');
          anyChanged = true;
          rows.push(`${slotId}|0|0|0|0|0`);
        }
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 50) {
        const prev = this.lastSyncedSlotState.get(slotId);
        if (prev !== 'gone') {
          this.lastSyncedSlotState.set(slotId, 'gone');
          anyChanged = true;
          rows.push(`${slotId}|0|0|0|0|0`);
        }
        continue;
      }

      const effBottom = bottomClip > 0 ? bottomClip : window.innerHeight;
      const inViewport = !overlayActive && rect.bottom > topClip && rect.top < effBottom;
      const x = Math.round(rect.left * 100) / 100;
      const y = Math.round(rect.top * 100) / 100;
      const w = Math.round(rect.width * 100) / 100;
      const h = Math.round(rect.height * 100) / 100;
      const visFlag = inViewport ? 1 : 0;
      const sig = `${x}|${y}|${w}|${h}|${visFlag}`;

      const prev = this.lastSyncedSlotState.get(slotId);
      if (prev !== sig) {
        this.lastSyncedSlotState.set(slotId, sig);
        anyChanged = true;
      }
      rows.push(`${slotId}|${sig}`);
      fallbackCalls.push({
        slotId,
        bounds: { x, y, width: w, height: h, headerBottom: topClip },
        visible: inViewport,
      });
    }

    if (!anyChanged || rows.length === 0) {
      return false;
    }

    const bridge = (
      window as unknown as {
        VidoraNativeAdBridge?: {
          syncFrame?: (topDp: number, bottomDp: number, batchPayload: string) => void;
          updatePosition?: (
            slotId: string,
            x: number,
            y: number,
            width: number,
            height: number,
            headerBottom: number,
            isVisible: boolean
          ) => void;
          setViewportBottom?: (bottomDp: number) => void;
        };
      }
    ).VidoraNativeAdBridge;

    if (bridge && typeof bridge.syncFrame === 'function') {
      bridge.syncFrame(topClip, bottomClip, rows.join(';'));
    } else if (bridge && typeof bridge.updatePosition === 'function') {
      if (typeof bridge.setViewportBottom === 'function') {
        bridge.setViewportBottom(bottomClip);
      }
      for (const item of fallbackCalls) {
        bridge.updatePosition(
          item.slotId,
          item.bounds.x,
          item.bounds.y,
          item.bounds.width,
          item.bounds.height,
          item.bounds.headerBottom,
          item.visible
        );
      }
    } else {
      for (const item of fallbackCalls) {
        void this.updateNativeViewPosition(item.slotId, item.bounds, item.visible);
      }
    }

    return true;
  }

  // =========================================================
  // 3. BOTTOM BANNER ADS (EVERYWHERE EXCEPT HOME, LIBRARY, PLAYER)
  // =========================================================

  isRouteEligibleForBanner(url: string): boolean {
    if (!url) return false;
    const cleanUrl = url.split('?')[0].toLowerCase();
    // Rule: NOT Home, NOT Library, NOT Player, NOT Music, NOT Status Saver (they host native ads + bottom nav)
    if (cleanUrl === '/' || cleanUrl === '' || cleanUrl === '/home') return false;
    if (cleanUrl === '/library' || cleanUrl.startsWith('/library/')) return false;
    if (cleanUrl === '/player' || cleanUrl.startsWith('/player/')) return false;
    if (cleanUrl === '/music' || cleanUrl.startsWith('/music/')) return false;
    if (cleanUrl === '/status-saver' || cleanUrl.startsWith('/status-saver/')) return false;
    return true;
  }

  private isBottomBannerRequested = false;
  private isPlayerPauseBannerRequested = false;

  async showBottomBanner(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;

    this.isBottomBannerRequested = true;

    if (!this.isInitialized()) {
      await this.initAdMobAndUmp();
    }

    if (!this.isBottomBannerRequested || !this.canRequestAds()) return;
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
      if (!this.isBottomBannerRequested) {
        this.isBannerVisible.set(false);
        this.bannerHeight.set(0);
        if (typeof document !== 'undefined') {
          document.documentElement.style.setProperty('--banner-height', '0px');
        }
        await AdMob.removeBanner().catch(() => {});
      }
    } catch (err) {
      console.warn('AdMobService: Banner failed to show:', err);
      this.isBannerVisible.set(false);
      this.bannerHeight.set(0);
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--banner-height', '0px');
      }
    }
  }

  async hideBottomBanner(): Promise<void> {
    this.isBottomBannerRequested = false;
    if (this.bannerRetryTimer) {
      clearTimeout(this.bannerRetryTimer);
      this.bannerRetryTimer = null;
    }
    const wasVisible = this.isBannerVisible();
    this.isBannerVisible.set(false);
    this.isBannerLoaded.set(false);
    this.bannerHeight.set(0);
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--banner-height', '0px');
    }

    if (!Capacitor.isNativePlatform() || !wasVisible) return;
    try {
      await AdMob.removeBanner();
    } catch (err) {}
  }

  // =========================================================
  // 4. CENTER BANNER AD FOR PLAYER SCREEN (WHEN VIDEO IS PAUSED)
  // =========================================================

  async showPlayerPauseBanner(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      this.isPlayerPauseBannerVisible.set(true);
      return;
    }

    this.isPlayerPauseBannerRequested = true;

    if (!this.isInitialized()) {
      await this.initAdMobAndUmp();
    }

    if (!this.isPlayerPauseBannerRequested || !this.canRequestAds()) return;
    if (this.isPlayerPauseBannerVisible()) return;

    this.isPlayerPauseBannerVisible.set(true);

    try {
      // Remove any prior banner instance to guarantee fresh layout placement at CENTER
      await AdMob.removeBanner().catch(() => {});

      if (!this.isPlayerPauseBannerRequested) {
        this.isPlayerPauseBannerVisible.set(false);
        return;
      }

      await AdMob.showBanner({
        adId: ADMOB_CONFIG.bannerAdUnitId,
        position: BannerAdPosition.CENTER,
        adSize: BannerAdSize.BANNER,
        isTesting: false,
        margin: 0,
      });
      console.log('AdMobService: Player pause center banner shown successfully.');
    } catch (err) {
      console.warn('AdMobService: Player pause banner failed to show:', err);
      this.isPlayerPauseBannerVisible.set(false);
    }
  }

  async hidePlayerPauseBanner(): Promise<void> {
    this.isPlayerPauseBannerRequested = false;
    this.isPlayerPauseBannerVisible.set(false);
    if (!Capacitor.isNativePlatform()) return;

    try {
      await AdMob.removeBanner();
      console.log('AdMobService: Player pause center banner removed.');
    } catch (err) {
      // Ignored
    }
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
    if (!Capacitor.isNativePlatform() || this.listenersRegistered) return;
    this.listenersRegistered = true;

    try {
      AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
        this.isBannerLoaded.set(true);
        if (this.bannerRetryTimer) {
          clearTimeout(this.bannerRetryTimer);
          this.bannerRetryTimer = null;
        }
      });

      AdMob.addListener(BannerAdPluginEvents.FailedToLoad, (err: any) => {
        console.warn('AdMobService: Banner ad failed to load:', err);
        this.isBannerLoaded.set(false);
        this.isBannerVisible.set(false);
        if (this.isBottomBannerRequested && !this.bannerRetryTimer) {
          this.bannerRetryTimer = setTimeout(() => {
            this.bannerRetryTimer = null;
            if (this.isBottomBannerRequested) {
              void this.showBottomBanner();
            }
          }, 3000);
        }
      });

      AdMob.addListener('onInterstitialAdDismissed' as any, () => {
        this.isInterstitialLoaded.set(false);
        void this.preloadExitInterstitial();
      });
    } catch (e) {}
  }

  ngOnDestroy(): void {
    if (this.domModalCheckRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.domModalCheckRafId);
      this.domModalCheckRafId = null;
    }
    this.domModalObserver?.disconnect();
    this.domModalObserver = undefined;
    if (this.bannerRetryTimer) {
      clearTimeout(this.bannerRetryTimer);
      this.bannerRetryTimer = null;
    }
    if (this.nativePoolReplenishTimer) {
      clearTimeout(this.nativePoolReplenishTimer);
      this.nativePoolReplenishTimer = null;
    }
  }
}

