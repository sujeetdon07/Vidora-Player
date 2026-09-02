import { Component, computed, inject, signal, ElementRef, ViewChild, AfterViewInit, OnInit, OnDestroy } from '@angular/core';
import { Location } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { App } from '@capacitor/app';
import { ThemeService, ThemeMode, ClassicColor, CLASSIC_THEMES } from '../../core/services/theme';
import { TranslatePipe } from '../../core/services/translation';

@Component({
  selector: 'app-theme',
  standalone: true,
  imports: [TranslatePipe],
  templateUrl: './theme.html',
  styleUrl: './theme.scss'
})
export class Theme implements AfterViewInit, OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  readonly themeService = inject(ThemeService);

  readonly activeMode = this.themeService.mode;
  readonly activeClassicColor = this.themeService.activeClassicColor;
  readonly classicThemes = this.themeService.classicThemes;
  readonly isLightMode = this.themeService.isLightMode;

  // Selected category filter for classic themes
  readonly selectedCategory = signal<string>('All');
  readonly categories = ['All', 'Popular', 'Luxury', 'Vibrant', 'Pastel', 'Dark'];

  readonly filteredThemes = computed(() => {
    const cat = this.selectedCategory();
    if (cat === 'All') return this.classicThemes;
    return this.classicThemes.filter(t => t.category === cat);
  });

  // =========================================================
  // POPUP / LIVE PREVIEW MODAL STATE
  // =========================================================
  readonly previewModalOpen = signal<boolean>(false);
  readonly previewColor = signal<ClassicColor>(this.activeClassicColor());
  
  // Slider / carousel index
  readonly previewColorIndex = computed(() => {
    const current = this.previewColor();
    const idx = this.classicThemes.findIndex(c => c.id === current.id);
    return idx >= 0 ? idx : 0;
  });

  // Action states: 'idle' | 'loading' | 'using'
  readonly applyState = signal<'idle' | 'loading' | 'using'>('idle');
  readonly toastMessage = signal<string | null>(null);
  private backListener: any = null;

  @ViewChild('colorSliderTrack') colorSliderTrack?: ElementRef<HTMLDivElement>;

  async ngOnInit(): Promise<void> {
    try {
      this.backListener = await App.addListener('backButton', () => {
        this.goBack();
      });
    } catch {
      // ignore
    }
  }

  ngOnDestroy(): void {
    if (this.backListener) {
      this.backListener.remove();
    }
  }

  ngAfterViewInit(): void {
    // Scroll carousel to active color if available
    this.scrollSliderToActive();
  }

  // Base Theme Options
  selectBaseMode(mode: ThemeMode): void {
    this.themeService.setThemeMode(mode);
    this.showToast(`Theme switched to ${mode.toUpperCase()} mode`);
  }

  // Classic Theme Tile Click -> Open Popup Page
  openPreviewModal(color: ClassicColor): void {
    this.previewColor.set(color);
    this.applyState.set('idle');
    this.previewModalOpen.set(true);

    // Give DOM a frame then scroll slider to this color
    setTimeout(() => {
      this.scrollSliderToActive();
    }, 50);
  }

  closePreviewModal(): void {
    if (this.applyState() === 'loading') return; // Prevent close during loading
    this.previewModalOpen.set(false);
    this.applyState.set('idle');
  }

  // Interactive Color Slider Selection
  selectPreviewColor(color: ClassicColor): void {
    if (this.applyState() !== 'idle') return;
    this.previewColor.set(color);
    this.scrollSliderToActive();
  }

  onSliderInput(event: Event): void {
    if (this.applyState() !== 'idle') return;
    const index = parseInt((event.target as HTMLInputElement).value, 10);
    if (index >= 0 && index < this.classicThemes.length) {
      this.previewColor.set(this.classicThemes[index]);
      this.scrollSliderToActive();
    }
  }

  prevPreviewColor(): void {
    if (this.applyState() !== 'idle') return;
    const currentIdx = this.previewColorIndex();
    const prevIdx = (currentIdx - 1 + this.classicThemes.length) % this.classicThemes.length;
    this.previewColor.set(this.classicThemes[prevIdx]);
    this.scrollSliderToActive();
  }

  nextPreviewColor(): void {
    if (this.applyState() !== 'idle') return;
    const currentIdx = this.previewColorIndex();
    const nextIdx = (currentIdx + 1) % this.classicThemes.length;
    this.previewColor.set(this.classicThemes[nextIdx]);
    this.scrollSliderToActive();
  }

  private scrollSliderToActive(): void {
    if (!this.colorSliderTrack) return;
    const activeChip = this.colorSliderTrack.nativeElement.querySelector('.slider-chip.active') as HTMLElement;
    if (activeChip) {
      activeChip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }

  // =========================================================
  // "USE NOW" ACTION & PROGRESS LOADER
  // =========================================================
  applyThemeNow(): void {
    if (this.applyState() !== 'idle') return;

    const chosenColor = this.previewColor();

    // 1. Show simulated loader / progress
    this.applyState.set('loading');

    setTimeout(() => {
      // 2. Apply theme in service
      this.themeService.setClassicColor(chosenColor.id);

      // 3. Show "Using" keyword
      this.applyState.set('using');

      // 4. Automatically close and return to theme page
      setTimeout(() => {
        this.previewModalOpen.set(false);
        this.applyState.set('idle');
        this.showToast(`Applied "${chosenColor.name}" theme successfully!`);
      }, 750);

    }, 1250);
  }

  goBack(): void {
    if (this.previewModalOpen()) {
      this.closePreviewModal();
      return;
    }
    const from = this.route.snapshot.queryParams['from'];
    if (from === 'settings') {
      this.router.navigate(['/'], { queryParams: { settings: 'open' } });
    } else if (window.history.length > 1) {
      this.location.back();
    } else {
      this.router.navigate(['/']);
    }
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set(null);
      }
    }, 2800);
  }
}
