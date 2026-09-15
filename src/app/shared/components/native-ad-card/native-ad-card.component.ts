import {
  Component,
  Input,
  OnInit,
  AfterViewInit,
  OnDestroy,
  inject,
  signal,
  computed,
  ElementRef,
  ViewChild,
  ChangeDetectionStrategy,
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
  readonly admobService = inject(AdMobService);
  readonly isWeb = !Capacitor.isNativePlatform();

  readonly isAdLoaded = signal(false);
  readonly isAttached = signal(false);

  private isLoading = false;
  private intersectionObserver?: IntersectionObserver;
  private scrollCleanup?: () => void;
  private rafId: number | null = null;
  private lastX = -1;
  private lastY = -1;

  readonly adData = computed<NativeAdData | null>(() => {
    return this.admobService.getNativeAd(this.slotId);
  });

  ngOnInit(): void {
    void this.loadAndAttach();
  }

  ngAfterViewInit(): void {
    this.setupIntersectionTracking();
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
              if (!this.isAttached() && Capacitor.isNativePlatform()) {
                const bounds = this.getBounds();
                if (bounds.width > 0 && bounds.height > 0) {
                  void this.admobService.attachNativeView(this.slotId, bounds);
                  this.isAttached.set(true);
                  this.startPositionSync();
                }
              }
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
        if (typeof window !== 'undefined') {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(async () => {
              if (Capacitor.isNativePlatform() && !this.isAttached()) {
                const bounds = this.getBounds();
                if (bounds.width > 0 && bounds.height > 0) {
                  await this.admobService.attachNativeView(this.slotId, bounds);
                  this.isAttached.set(true);
                  this.startPositionSync();
                }
              }
            });
          });
        }
      }
    } finally {
      this.isLoading = false;
    }
  }

  private startPositionSync(): void {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) return;
    if (this.scrollCleanup) return;

    const onScrollOrResize = () => {
      if (this.rafId !== null) return;
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        this.syncPosition();
      });
    };

    window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    this.scrollCleanup = () => {
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
  }

  private stopPositionSync(): void {
    if (this.scrollCleanup) {
      this.scrollCleanup();
      this.scrollCleanup = undefined;
    }
  }

  private syncPosition(): void {
    if (!this.isAttached() || !Capacitor.isNativePlatform()) return;

    const bounds = this.getBounds();
    // Check if delta is meaningful (> 1.5px) to prevent unnecessary bridge calls
    if (Math.abs(bounds.x - this.lastX) < 1.5 && Math.abs(bounds.y - this.lastY) < 1.5) {
      return;
    }

    this.lastX = bounds.x;
    this.lastY = bounds.y;

    const inViewport = bounds.y + bounds.height > bounds.headerBottom && bounds.y < window.innerHeight;
    void this.admobService.updateNativeViewPosition(this.slotId, bounds, inViewport);
  }

  private getBounds(): { x: number; y: number; width: number; height: number; headerBottom: number } {
    const target = this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement);
    const rect = target.getBoundingClientRect();
    const header = typeof document !== 'undefined'
      ? (document.querySelector('header.home-header, header.library-header, header') as HTMLElement | null)
      : null;
    const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
    return {
      x: rect.left,
      y: rect.top,
      width: rect.width || 320,
      height: rect.height || (this.compact ? 170 : 254),
      headerBottom,
    };
  }

  ngOnDestroy(): void {
    this.stopPositionSync();
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
    }
    void this.admobService.detachNativeView(this.slotId);
    void this.admobService.destroyNativeAd(this.slotId);
  }
}
