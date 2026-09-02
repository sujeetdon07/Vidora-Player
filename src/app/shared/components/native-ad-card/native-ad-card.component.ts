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
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { AdMobService, NativeAdData } from '../../../core/services/admob';
import { ThemeService } from '../../../core/services/theme';

@Component({
  selector: 'app-native-ad-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './native-ad-card.component.html',
  styleUrl: './native-ad-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NativeAdCardComponent implements OnInit, AfterViewInit, OnDestroy {
  @Input({ required: true }) slotId!: string;
  @Input() compact = false;

  private readonly el = inject(ElementRef);
  readonly admobService = inject(AdMobService);
  readonly themeService = inject(ThemeService);

  readonly isLoading = signal(true);
  readonly hasError = signal(false);
  readonly errorMessage = signal('');

  private scrollHandler?: () => void;
  private resizeObserver?: ResizeObserver;

  readonly adData = computed<NativeAdData | null>(() => {
    return this.admobService.getNativeAd(this.slotId);
  });

  readonly isVisible = computed<boolean>(() => {
    return this.adData() !== null;
  });

  ngOnInit(): void {
    // Initial setup
  }

  async ngAfterViewInit(): Promise<void> {
    await this.requestAd();
    this.setupPositionSync();
  }

  private getBounds(): { x: number; y: number; width: number; height: number } {
    const rect = (this.el.nativeElement as HTMLElement).getBoundingClientRect();
    return {
      x: rect.left,
      y: rect.top,
      width: rect.width || 320,
      height: rect.height || (this.compact ? 160 : 260),
    };
  }

  async requestAd(): Promise<void> {
    this.isLoading.set(true);
    this.hasError.set(false);
    this.errorMessage.set('');

    const bounds = this.getBounds();

    try {
      const data = await this.admobService.loadNativeAd(this.slotId, bounds);
      if (data) {
        this.isLoading.set(false);
        this.hasError.set(false);
      } else {
        this.isLoading.set(false);
        this.hasError.set(true);
        this.errorMessage.set('No ad returned');
      }
    } catch (err: any) {
      this.isLoading.set(false);
      this.hasError.set(true);
      this.errorMessage.set(err?.message || 'Failed to load native ad');
    }
  }

  private setupPositionSync(): void {
    if (typeof window === 'undefined') return;

    this.scrollHandler = () => {
      if (this.isVisible()) {
        const bounds = this.getBounds();
        const inViewport = bounds.y + bounds.height > 0 && bounds.y < window.innerHeight;
        void this.admobService.updateNativeAdPosition(this.slotId, bounds, inViewport);
      }
    };

    window.addEventListener('scroll', this.scrollHandler, { passive: true, capture: true });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.isVisible()) {
          const bounds = this.getBounds();
          void this.admobService.updateNativeAdPosition(this.slotId, bounds, true);
        }
      });
      this.resizeObserver.observe(this.el.nativeElement);
    }
  }

  onCtaClick(event: MouseEvent): void {
    event.stopPropagation();
    void this.admobService.performNativeAdClick(this.slotId);
  }

  ngOnDestroy(): void {
    if (this.scrollHandler && typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.scrollHandler, { capture: true });
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    void this.admobService.destroyNativeAd(this.slotId);
  }
}
