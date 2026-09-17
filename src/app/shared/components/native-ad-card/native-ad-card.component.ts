import {
  Component,
  Input,
  OnInit,
  AfterViewInit,
  OnDestroy,
  inject,
  signal,
  computed,
  effect,
  ElementRef,
  ViewChild,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Capacitor } from '@capacitor/core';
import { AdMobService, NativeAdData } from '../../../core/services/admob';

@Component({
  selector: 'app-native-ad-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './native-ad-card.component.html',
  styleUrl: './native-ad-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.ad-loaded]': 'isAdLoaded()',
    '[class.ad-hidden]': '!isAdLoaded()',
  },
})
export class NativeAdCardComponent implements OnInit, AfterViewInit, OnDestroy {
  @Input({ required: true }) slotId!: string;
  @Input() compact = false;

  @ViewChild('adContainer') adContainer?: ElementRef<HTMLElement>;

  private readonly el = inject(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly admobService = inject(AdMobService);
  readonly isWeb = !Capacitor.isNativePlatform();

  readonly isAdLoaded = signal(false);
  readonly isAttached = signal(false);

  private isLoading = false;
  private intersectionObserver?: IntersectionObserver;
  private resizeObserver?: ResizeObserver;
  private scrollCleanup?: () => void;
  private stabilizationRafId: number | null = null;
  private lastX = -1;
  private lastY = -1;

  readonly adData = computed<NativeAdData | null>(() => {
    return this.admobService.getNativeAd(this.slotId);
  });

  constructor() {
    effect(() => {
      const overlayActive = this.admobService.isAnyOverlayActive();
      if (this.isAttached() && Capacitor.isNativePlatform()) {
        const bounds = this.getBounds();
        if (bounds) {
          const visible = !overlayActive && this.isAdVisibleInViewport(bounds);
          this.dispatchPosition(bounds, visible);
        }
      }
    }, { allowSignalWrites: true });
  }

  ngOnInit(): void {
    void this.loadAndAttach();
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        void this.tryAttachOrSync();
      });
      const target = this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement);
      if (target) {
        this.resizeObserver.observe(target);
      }
    }
    this.setupIntersectionTracking();
    void this.tryAttachOrSync();
  }

  private setupIntersectionTracking(): void {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return;
    }

    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > 0.02) {
            if (this.isAdLoaded()) {
              void this.tryAttachOrSync();
            } else {
              void this.loadAndAttach();
            }
          } else {
            this.stopPositionSync();
            if (this.isAttached()) {
              void this.admobService.detachNativeView(this.slotId);
              this.isAttached.set(false);
            }
          }
        }
      },
      {
        threshold: [0, 0.05, 0.25, 0.5, 1.0],
      }
    );

    this.intersectionObserver.observe(this.el.nativeElement);
  }

  private async loadAndAttach(): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    try {
      const existing = this.admobService.getNativeAd(this.slotId);
      let loaded = !!existing;
      if (!existing) {
        const data = await this.admobService.loadNativeAd(this.slotId);
        if (data) {
          loaded = true;
        }
      }

      if (loaded) {
        this.isAdLoaded.set(true);
        this.cdr.markForCheck();
        if (typeof window !== 'undefined') {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              void this.tryAttachOrSync();
            });
          });
        }
      }
    } finally {
      this.isLoading = false;
    }
  }

  private isRafActive = false;
  private stationaryFrames = 0;
  private rafLoopId: number | null = null;
  private cachedHeaderBottom = -1;
  private cachedHeaderEl: HTMLElement | null = null;

  private updateCachedHeader(): void {
    if (typeof document === 'undefined') return;
    if (!this.cachedHeaderEl) {
      this.cachedHeaderEl = document.querySelector('header.home-header, header.library-header, header') as HTMLElement | null;
    }
    if (this.cachedHeaderEl) {
      this.cachedHeaderBottom = Math.round(this.cachedHeaderEl.getBoundingClientRect().bottom);
    } else {
      this.cachedHeaderBottom = 0;
    }
  }

  private isAdVisibleInViewport(bounds: { y: number; height: number; headerBottom: number }): boolean {
    if (this.admobService.isAnyOverlayActive()) {
      return false;
    }
    return bounds.y + bounds.height > bounds.headerBottom && bounds.y < window.innerHeight;
  }

  private async tryAttachOrSync(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !this.isAdLoaded()) return;

    this.updateCachedHeader();
    const bounds = this.getBounds();
    if (!bounds) {
      // Element not yet laid out with valid dimensions
      return;
    }

    if (!this.isAttached()) {
      await this.admobService.attachNativeView(this.slotId, bounds);
      this.isAttached.set(true);
      this.lastX = bounds.x;
      this.lastY = bounds.y;
      this.startPositionSync();
    } else {
      if (Math.abs(bounds.x - this.lastX) > 1.5 || Math.abs(bounds.y - this.lastY) > 1.5) {
        this.lastX = bounds.x;
        this.lastY = bounds.y;
        const inViewport = this.isAdVisibleInViewport(bounds);
        this.dispatchPosition(bounds, inViewport);
      }
    }
  }

  private startPositionSync(): void {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) return;
    if (this.scrollCleanup) return;

    const onMotion = () => {
      this.triggerActiveSync();
    };

    const onResize = () => {
      this.updateCachedHeader();
      this.triggerActiveSync();
    };

    window.addEventListener('scroll', onMotion, { passive: true, capture: true });
    document.addEventListener('scroll', onMotion, { passive: true, capture: true });
    window.addEventListener('touchmove', onMotion, { passive: true, capture: true });
    window.addEventListener('touchend', onMotion, { passive: true, capture: true });
    window.addEventListener('touchcancel', onMotion, { passive: true, capture: true });
    window.addEventListener('resize', onResize, { passive: true });

    // Multi-frame stabilization pass for animated modal entrances (e.g. pause ad overlay)
    let stabilizationFrames = 0;
    const stabilize = () => {
      if (!this.isAttached()) return;
      this.syncPosition();
      if (++stabilizationFrames < 12) {
        this.stabilizationRafId = window.requestAnimationFrame(stabilize);
      } else {
        this.stabilizationRafId = null;
      }
    };
    this.stabilizationRafId = window.requestAnimationFrame(stabilize);

    this.scrollCleanup = () => {
      window.removeEventListener('scroll', onMotion, { capture: true });
      document.removeEventListener('scroll', onMotion, { capture: true });
      window.removeEventListener('touchmove', onMotion, { capture: true });
      window.removeEventListener('touchend', onMotion, { capture: true });
      window.removeEventListener('touchcancel', onMotion, { capture: true });
      window.removeEventListener('resize', onResize);
      if (this.stabilizationRafId !== null) {
        window.cancelAnimationFrame(this.stabilizationRafId);
        this.stabilizationRafId = null;
      }
    };
  }

  private stopPositionSync(): void {
    this.isRafActive = false;
    if (this.rafLoopId !== null) {
      window.cancelAnimationFrame(this.rafLoopId);
      this.rafLoopId = null;
    }
    if (this.scrollCleanup) {
      this.scrollCleanup();
      this.scrollCleanup = undefined;
    }
  }

  private triggerActiveSync(): void {
    // Reset stationary counter so motion is tracked continuously during scroll/momentum
    this.stationaryFrames = 0;
    if (!this.isRafActive) {
      this.isRafActive = true;
      this.runRafLoop();
    }
  }

  private runRafLoop(): void {
    if (!this.isAttached()) {
      this.isRafActive = false;
      this.rafLoopId = null;
      return;
    }

    this.rafLoopId = window.requestAnimationFrame(() => {
      const bounds = this.getBounds();
      if (!bounds) {
        this.isRafActive = false;
        this.rafLoopId = null;
        return;
      }

      const moved = Math.abs(bounds.x - this.lastX) > 0.1 || Math.abs(bounds.y - this.lastY) > 0.1;
      if (moved) {
        this.lastX = bounds.x;
        this.lastY = bounds.y;
        this.stationaryFrames = 0;
        const inViewport = this.isAdVisibleInViewport(bounds);
        this.dispatchPosition(bounds, inViewport);
      } else {
        this.stationaryFrames++;
      }

      // Track during inertial momentum scroll; stop after 15 consecutive stationary frames
      if (this.stationaryFrames < 15) {
        this.runRafLoop();
      } else {
        this.isRafActive = false;
        this.rafLoopId = null;
      }
    });
  }

  private syncPosition(): void {
    if (!this.isAttached() || !Capacitor.isNativePlatform()) return;

    const bounds = this.getBounds();
    if (!bounds) return;

    if (Math.abs(bounds.x - this.lastX) < 0.1 && Math.abs(bounds.y - this.lastY) < 0.1) {
      return;
    }

    this.lastX = bounds.x;
    this.lastY = bounds.y;

    const inViewport = this.isAdVisibleInViewport(bounds);
    this.dispatchPosition(bounds, inViewport);
  }

  private dispatchPosition(
    bounds: { x: number; y: number; width: number; height: number; headerBottom: number },
    inViewport: boolean
  ): void {
    const effectiveVisible = inViewport && !this.admobService.isAnyOverlayActive();
    const bridge = (
      window as unknown as {
        VidoraNativeAdBridge?: {
          updatePosition: (
            slotId: string,
            x: number,
            y: number,
            width: number,
            height: number,
            headerBottom: number,
            isVisible: boolean
          ) => void;
        };
      }
    ).VidoraNativeAdBridge;

    if (bridge) {
      bridge.updatePosition(
        this.slotId,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        bounds.headerBottom,
        effectiveVisible
      );
    } else {
      void this.admobService.updateNativeViewPosition(this.slotId, bounds, effectiveVisible);
    }
  }

  private getBounds(): { x: number; y: number; width: number; height: number; headerBottom: number } | null {
    const target = this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement);
    if (!target) return null;

    const rect = target.getBoundingClientRect();
    // Safety check: element must have real layout dimensions
    if (rect.width < 50 || rect.height < 50) {
      return null;
    }

    // Safety check: unlaid-out elements reporting 0,0 with collapsed bounds must not attach
    if (rect.left === 0 && rect.top === 0 && rect.width <= 10) {
      return null;
    }

    if (this.cachedHeaderBottom < 0) {
      this.updateCachedHeader();
    }

    return {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      headerBottom: this.cachedHeaderBottom,
    };
  }

  ngOnDestroy(): void {
    this.stopPositionSync();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
    }
    void this.admobService.detachNativeView(this.slotId);
    void this.admobService.destroyNativeAd(this.slotId);
  }
}
