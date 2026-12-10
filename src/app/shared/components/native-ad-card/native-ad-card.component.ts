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
  NgZone,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Capacitor } from '@capacitor/core';
import { AdMobService, NativeAdData } from '../../../core/services/admob';
import { MusicPlayerService } from '../../../core/services/music-player.service';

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
  private readonly ngZone = inject(NgZone);
  readonly admobService = inject(AdMobService);
  private readonly musicService = inject(MusicPlayerService);
  readonly isWeb = !Capacitor.isNativePlatform();

  readonly isAdLoaded = signal(false);
  readonly isAttached = signal(false);

  private isLoading = false;
  private destroyed = false;
  private isNearViewport = false;
  private retryCount = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attachRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private attachRetryCount = 0;
  private instanceToken = '';
  private intersectionObserver?: IntersectionObserver;
  private resizeObserver?: ResizeObserver;

  readonly adData = computed<NativeAdData | null>(() => {
    return this.admobService.getNativeAd(this.slotId);
  });

  constructor() {
    effect(() => {
      void this.admobService.isAnyOverlayActive();
      // React immediately when banner height, global mini-player, or Now Playing mounts/unmounts
      void this.admobService.isBannerVisible();
      void this.admobService.bannerHeight();
      void this.musicService.currentTrack();
      void this.musicService.isPlaying();
      void this.musicService.isNowPlayingOpen();
      void this.musicService.isMiniPlayerSuppressed();
      if (!this.destroyed && this.isAttached() && Capacitor.isNativePlatform()) {
        this.admobService.requestNativeLayoutSync();
      }
    }, { allowSignalWrites: true });
  }

  private isEagerSlot(): boolean {
    const id = this.slotId || '';
    return (
      id === 'home_top_native' ||
      id === 'home_bottom_native' ||
      id === 'music_top_native' ||
      id === 'music_perm_top_native' ||
      id === 'music_bottom_native' ||
      id === 'music_player_native' ||
      id === 'status_top_native' ||
      id === 'status_bottom_native' ||
      id.endsWith('_ad_0')
    );
  }

  ngOnInit(): void {
    this.instanceToken = `${this.slotId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    if (this.isEagerSlot() || !Capacitor.isNativePlatform()) {
      this.isNearViewport = true;
      void this.loadAndAttach(true);
    }
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.isAdLoaded()) {
          void this.tryAttachOrSync();
          this.admobService.requestNativeLayoutSync();
        }
      });
      const target = this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement);
      if (target) {
        this.resizeObserver.observe(target);
      }
    }
    this.setupIntersectionTracking();
    if (this.isAdLoaded()) {
      void this.tryAttachOrSync();
    }
  }

  private setupIntersectionTracking(): void {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      if (!this.isAdLoaded()) {
        void this.loadAndAttach(true);
      }
      return;
    }

    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.isNearViewport = true;
            if (this.isAdLoaded()) {
              void this.tryAttachOrSync();
              this.admobService.syncAttachedSlotsNow(true);
            } else {
              if (this.retryTimer && !this.isLoading) {
                clearTimeout(this.retryTimer);
                this.retryTimer = null;
              }
              void this.loadAndAttach(true);
            }
          } else {
            this.isNearViewport = false;
            if (this.isAttached()) {
              this.admobService.syncAttachedSlotsNow(false);
            }
          }
        }
      },
      {
        rootMargin: '900px 0px',
        threshold: 0,
      }
    );

    this.intersectionObserver.observe(this.el.nativeElement);
  }

  private async loadAndAttach(priorityHint = false): Promise<void> {
    if (this.isLoading || this.destroyed || this.isAdLoaded()) return;
    this.isLoading = true;
    try {
      const existing = this.admobService.getNativeAd(this.slotId);
      let loaded = !!(existing && existing.requestToken === this.instanceToken);
      if (!loaded) {
        const data = await this.admobService.loadNativeAd(
          this.slotId,
          this.instanceToken,
          priorityHint || this.isNearViewport
        );
        if (data) {
          loaded = true;
        }
      }

      if (this.destroyed) {
        return;
      }

      if (loaded) {
        this.ngZone.run(() => {
          this.retryCount = 0;
          this.isAdLoaded.set(true);
          this.cdr.detectChanges();
        });
        this.attachRetryCount = 0;
        this.scheduleAttachSync();
      } else {
        // Retry quickly when near viewport, gently when off-screen
        const delays = this.isNearViewport ? [1500, 3000, 5000, 8000] : [3500, 7000, 11000, 15000];
        const delayMs = delays[Math.min(this.retryCount, delays.length - 1)];
        this.retryCount++;
        if (this.retryTimer) {
          clearTimeout(this.retryTimer);
        }
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          if (!this.destroyed && !this.isAdLoaded() && (this.isNearViewport || this.isEagerSlot())) {
            void this.loadAndAttach(this.isNearViewport);
          }
        }, delayMs);
      }
    } finally {
      this.isLoading = false;
    }
  }

  private scheduleAttachSync(): void {
    if (this.destroyed || typeof window === 'undefined') return;
    this.admobService.requestNativeLayoutSync();
    window.requestAnimationFrame(() => {
      void this.tryAttachOrSync();
    });
  }

  private async tryAttachOrSync(): Promise<void> {
    if (this.destroyed || !Capacitor.isNativePlatform() || !this.isAdLoaded()) return;

    const clip = this.admobService.getCachedViewportClipBounds();
    const bounds = this.getBounds(clip.top);
    if (!bounds) {
      // Element not yet laid out with valid dimensions; retry briefly in case CSS display/transition just toggled
      if (!this.attachRetryTimer && this.attachRetryCount < 4) {
        const retryDelays = [32, 90, 200, 400];
        const delay = retryDelays[this.attachRetryCount++];
        this.attachRetryTimer = setTimeout(() => {
          this.attachRetryTimer = null;
          void this.tryAttachOrSync();
        }, delay);
      }
      return;
    }

    if (this.attachRetryTimer) {
      clearTimeout(this.attachRetryTimer);
      this.attachRetryTimer = null;
    }

    if (!this.isAttached()) {
      await this.admobService.attachNativeView(this.slotId, bounds, this.compact);
      if (this.destroyed) {
        void this.admobService.detachNativeView(this.slotId);
        return;
      }
      this.isAttached.set(true);
      this.admobService.registerAttachedNativeSlot(
        this.slotId,
        () => this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement)
      );
      this.admobService.requestNativeLayoutSync();
    } else {
      this.admobService.syncAttachedSlotsNow(true);
    }
  }

  private getBounds(headerBottom: number): { x: number; y: number; width: number; height: number; headerBottom: number } | null {
    const target = this.adContainer?.nativeElement || (this.el.nativeElement as HTMLElement);
    if (!target) return null;

    const rect = target.getBoundingClientRect();
    if (rect.width < 50 || rect.height < 50) {
      return null;
    }

    if (rect.left === 0 && rect.top === 0 && rect.width <= 10) {
      return null;
    }

    return {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      headerBottom,
    };
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.attachRetryTimer) {
      clearTimeout(this.attachRetryTimer);
      this.attachRetryTimer = null;
    }
    this.admobService.unregisterAttachedNativeSlot(this.slotId);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
    }
    void this.admobService.detachNativeView(this.slotId);
    void this.admobService.destroyNativeAd(this.slotId, this.instanceToken);
    this.admobService.requestNativeLayoutSync();
  }
}
