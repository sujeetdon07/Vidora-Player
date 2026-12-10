import { TestBed } from '@angular/core/testing';
import { AdMobService } from './admob';

describe('AdMobService', () => {
  let service: AdMobService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(AdMobService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('isRouteEligibleForBanner', () => {
    it('should exclude Home route ("/", "", "/home")', () => {
      expect(service.isRouteEligibleForBanner('/')).toBe(false);
      expect(service.isRouteEligibleForBanner('')).toBe(false);
      expect(service.isRouteEligibleForBanner('/home')).toBe(false);
      expect(service.isRouteEligibleForBanner('/home?tab=all')).toBe(false);
    });

    it('should exclude Library route ("/library", "/library/...")', () => {
      expect(service.isRouteEligibleForBanner('/library')).toBe(false);
      expect(service.isRouteEligibleForBanner('/library/folder123')).toBe(false);
      expect(service.isRouteEligibleForBanner('/library?folder=DCIM')).toBe(false);
    });

    it('should exclude Player route ("/player", "/player/...")', () => {
      expect(service.isRouteEligibleForBanner('/player')).toBe(false);
      expect(service.isRouteEligibleForBanner('/player/101')).toBe(false);
      expect(service.isRouteEligibleForBanner('/player?uri=test.mp4')).toBe(false);
    });

    it('should exclude Music and Status Saver routes', () => {
      expect(service.isRouteEligibleForBanner('/music')).toBe(false);
      expect(service.isRouteEligibleForBanner('/status-saver')).toBe(false);
    });

    it('should allow eligible routes like /theme, /manual, /recycle-bin, /vault', () => {
      expect(service.isRouteEligibleForBanner('/theme')).toBe(true);
      expect(service.isRouteEligibleForBanner('/manual')).toBe(true);
      expect(service.isRouteEligibleForBanner('/recycle-bin')).toBe(true);
      expect(service.isRouteEligibleForBanner('/vault')).toBe(true);
    });
  });

  describe('Banner Lifecycle and Overlay Management', () => {
    it('should default banner signals to false / zero', () => {
      expect(service.isBannerVisible()).toBe(false);
      expect(service.isBannerLoaded()).toBe(false);
      expect(service.bannerHeight()).toBe(0);
      expect(service.isPlayerPauseBannerVisible()).toBe(false);
    });

    it('should track overlay locks accurately', () => {
      expect(service.isAnyOverlayActive()).toBe(false);

      service.setOverlayActive('modal1', true);
      expect(service.isAnyOverlayActive()).toBe(true);

      service.setOverlayActive('modal2', true);
      expect(service.isAnyOverlayActive()).toBe(true);

      service.setOverlayActive('modal1', false);
      expect(service.isAnyOverlayActive()).toBe(true);

      service.setOverlayActive('modal2', false);
      expect(service.isAnyOverlayActive()).toBe(false);
    });

    it('should safely handle hideBottomBanner when no banner was shown', async () => {
      await expect(service.hideBottomBanner()).resolves.toBeUndefined();
      expect(service.isBannerVisible()).toBe(false);
      expect(service.bannerHeight()).toBe(0);
    });

    it('should safely handle hidePlayerPauseBanner', async () => {
      await expect(service.hidePlayerPauseBanner()).resolves.toBeUndefined();
      expect(service.isPlayerPauseBannerVisible()).toBe(false);
    });

    it('should load and cache native ad slots safely in web mode', async () => {
      const ad1 = await service.loadNativeAd('home_top_native');
      const ad2 = await service.loadNativeAd('home_top_native');
      expect(ad1).toBeTruthy();
      expect(ad2?.slotId).toBe('home_top_native');
      expect(service.getNativeAd('home_top_native')?.slotId).toBe('home_top_native');
    });

    it('should safely register, sync, and unregister native ad slots', async () => {
      const el = document.createElement('div');
      service.registerAttachedNativeSlot('test_slot', () => el);
      service.requestNativeLayoutSync();
      expect(service.syncAttachedSlotsNow(true)).toBe(false); // Web platform guard returns false
      service.unregisterAttachedNativeSlot('test_slot');
      await expect(service.preloadNativePool(2)).resolves.toBeUndefined();
    });
  });
});
