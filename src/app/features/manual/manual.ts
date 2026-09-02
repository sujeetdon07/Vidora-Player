import { Component, computed, inject, signal, ElementRef, ViewChild, OnInit, OnDestroy } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { App } from '@capacitor/app';
import { ThemeService, ClassicColor } from '../../core/services/theme';
import { SettingsService } from '../../core/services/settings';
import { AppInfoService } from '../../core/services/app-info';
import { TranslatePipe } from '../../core/services/translation';

export interface ManualSection {
  id: string;
  number: string;
  icon: string;
  title: string;
  subtitle: string;
  badge?: string;
  keywords: string[];
}

export interface GestureGuideItem {
  icon: string;
  title: string;
  action: string;
  description: string;
  tip?: string;
}

export interface FaqManualItem {
  q: string;
  a: string;
  tag: string;
}

@Component({
  selector: 'app-manual',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './manual.html',
  styleUrl: './manual.scss',
})
export class Manual implements OnInit, OnDestroy {
  protected readonly Math = Math;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  readonly themeService = inject(ThemeService);
  private readonly settingsService = inject(SettingsService);
  readonly appInfoService = inject(AppInfoService);

  readonly appVersion = computed(() => `v${this.appInfoService.version()} Pro`);
  private backListener: any = null;

  async ngOnInit(): Promise<void> {
    try {
      this.backListener = await App.addListener('backButton', () => {
        this.goBack();
      });
    } catch {
      // web fallback
    }
  }

  ngOnDestroy(): void {
    if (this.backListener) {
      this.backListener.remove();
      this.backListener = null;
    }
    if (this.hudTimeout) {
      clearTimeout(this.hudTimeout);
    }
  }

  // App Theme State
  readonly activeTheme = this.themeService.activeClassicColor;
  readonly isLightMode = this.themeService.isLight;
  readonly themeMode = this.themeService.mode;
  readonly classicThemes = this.themeService.classicThemes;

  // Active Category Tab
  readonly activeSectionId = signal<string>('getting-started');

  // Search Filter State
  readonly searchQuery = signal<string>('');

  // Document Text Size Scaling
  readonly documentZoom = signal<number>(100); // 80% to 150%

  // =========================================================
  // INTERACTIVE PINCH-TO-ZOOM SIMULATOR STATE
  // =========================================================
  readonly simZoom = signal<number>(1.0); // 0.5x to 4.0x
  readonly simPanX = signal<number>(0);
  readonly simPanY = signal<number>(0);
  readonly simIsDragging = signal<boolean>(false);
  readonly simHudMessage = signal<string | null>(null);

  private dragStartX = 0;
  private dragStartY = 0;
  private initialPinchDistance = 0;
  private initialPinchZoom = 1.0;
  private hudTimeout: any = null;

  @ViewChild('zoomPlayground', { static: false }) zoomPlaygroundRef!: ElementRef<HTMLDivElement>;

  // =========================================================
  // SECTIONS DEFINITION
  // =========================================================
  readonly sections: ManualSection[] = [
    {
      id: 'getting-started',
      number: '01',
      icon: '🚀',
      title: 'Getting Started & Overview',
      subtitle: 'Engine architecture, permissions & media formats',
      badge: 'Core',
      keywords: ['start', 'permission', 'storage', 'formats', 'mp4', 'mkv', 'codecs', 'media3', 'decoder', 'hw', 'sw'],
    },
    {
      id: 'player-gestures',
      number: '02',
      icon: '🎬',
      title: 'Player & Gesture Controls',
      subtitle: 'Swipe, tap, seek, lock & screen controls',
      badge: 'Interactive',
      keywords: ['gesture', 'swipe', 'brightness', 'volume', 'seek', 'double tap', 'long press', 'lock', 'speed', 'turbo', 'loop', 'ab repeat', 'night mode', 'pip', 'timer'],
    },
    {
      id: 'pinch-to-zoom',
      number: '03',
      icon: '🔍',
      title: 'Pinch-to-Zoom Feature',
      subtitle: '2-finger zoom in video player & interactive explorer',
      badge: 'New Feature',
      keywords: ['pinch', 'zoom', 'magnify', 'scale', 'aspect', 'multitouch', 'two finger', 'pan', 'inspect'],
    },
    {
      id: 'theme-sync',
      number: '04',
      icon: '🎨',
      title: 'Themes & Aesthetics',
      subtitle: '36 designer colors & real-time CSS token synchronization',
      badge: '36 Colors',
      keywords: ['theme', 'color', 'palette', 'light', 'dark', 'adaptive', 'accent', 'gradient', 'styling', 'customization'],
    },
    {
      id: 'subtitles-audio',
      number: '05',
      icon: '💬',
      title: 'Subtitles & Multi-Audio',
      subtitle: 'Captions styling, sync delay & audio tracks',
      badge: 'Media Engine',
      keywords: ['subtitle', 'caption', 'font', 'color', 'delay', 'offset', 'sync', 'audio', 'track', 'language', 'boost', 'sound'],
    },
    {
      id: 'library-sorting',
      number: '06',
      icon: '📁',
      title: 'Library, Views & Sorting',
      subtitle: 'View modes, 10 sorting algorithms & batch actions',
      keywords: ['library', 'folder', 'files', 'grid', 'list', 'sort', 'date', 'size', 'resolution', 'fps', 'batch', 'select', 'metadata', 'inspector'],
    },
    {
      id: 'playlists-history',
      number: '07',
      icon: '📑',
      title: 'Playlists & Watch History',
      subtitle: 'Custom playlists, resume FAB & incognito mode',
      keywords: ['playlist', 'favorites', 'history', 'resume', 'continue watching', 'progress', 'incognito', 'private'],
    },
    {
      id: 'recycle-bin',
      number: '08',
      icon: '🗑️',
      title: 'Safe Delete & Recycle Bin',
      subtitle: '30-day retention protection & instant restore',
      keywords: ['delete', 'trash', 'recycle', 'restore', 'recover', 'safe', 'storage'],
    },
    {
      id: 'shortcuts-tips',
      number: '09',
      icon: '⚡',
      title: 'Shortcuts, Earphones & Tips',
      subtitle: 'Hardware keys, remote earphone clicks & battery tips',
      keywords: ['shortcut', 'hardware', 'volume key', 'earphone', 'bluetooth', 'remote', 'battery', 'amoled', 'pro tips'],
    },
    {
      id: 'faq-troubleshooting',
      number: '10',
      icon: '❓',
      title: 'FAQ & Troubleshooting',
      subtitle: 'Solutions for common questions & playback diagnostics',
      keywords: ['faq', 'troubleshooting', 'help', 'problem', 'lag', 'codec', 'sound issue', 'black screen', 'report'],
    },
  ];

  // Gesture Cheat Sheet
  readonly gestureGuides: GestureGuideItem[] = [
    {
      icon: '☀️',
      title: 'Left Screen Drag',
      action: 'Vertical Swipe (Left Half)',
      description: 'Slide finger up or down on the left side of the screen to adjust brightness from 5% to 100%. A sleek brightness HUD appears on the right edge.',
      tip: 'Night mode dimming allows ultra-low brightness in pitch-black rooms.'
    },
    {
      icon: '🔊',
      title: 'Right Screen Drag',
      action: 'Vertical Swipe (Right Half)',
      description: 'Slide finger up or down on the right side of the screen to smoothly regulate audio volume from 0% to 100%. Volume HUD appears on the left edge.',
      tip: 'Works in harmony with physical Android volume hardware keys.'
    },
    {
      icon: '⏩',
      title: 'Horizontal Time Scrubbing',
      action: 'Horizontal Swipe (Anywhere)',
      description: 'Drag horizontally across the video to seek forward or backward with live timestamp offset and real-time target preview.',
      tip: 'The scrub sensitivity intelligently adapts to video length (60s / 90s / 120s span).'
    },
    {
      icon: '🔍',
      title: '2-Finger Pinch to Zoom',
      action: 'Pinch Out / In with 2 Fingers',
      description: 'Pinch two fingers outwards to magnify the video up to 400% (4.0x) to inspect fine details. Pinch inward to zoom out down to 50%.',
      tip: 'Double-tap with 2 fingers or click the Reset Zoom badge to return to standard fit.'
    },
    {
      icon: '⚡',
      title: 'Double-Tap Quick Seek',
      action: 'Double-Tap Left or Right Edge',
      description: 'Double-tap the left screen edge to jump back (5s, 10s, 15s, 30s) or the right edge to jump forward with a glowing ripple animation.',
      tip: 'Seek duration can be customized in Player Settings.'
    },
    {
      icon: '⏯️',
      title: 'Double-Tap Play/Pause',
      action: 'Double-Tap Screen Center',
      description: 'Double-tap the center of the video frame to instantly toggle video playback on or pause.',
      tip: 'Single-tap displays or hides the top/bottom player HUD controls.'
    },
    {
      icon: '🚀',
      title: 'Long-Press 2.0x Turbo Boost',
      action: 'Press & Hold Screen (>500ms)',
      description: 'Hold your finger anywhere on the video to trigger instant 2.0x Turbo Playback speed. Release your finger to return to normal speed.',
      tip: 'Great for quickly skimming through long lectures or slow video segments.'
    },
    {
      icon: '🔒',
      title: 'Screen Touch Lock',
      action: 'Tap Lock Icon in Controls',
      description: 'Locks the entire touch screen to prevent accidental touches while watching videos or giving phone to kids. Displays glowing unlock badge.',
      tip: 'Tap the glowing lock icon twice to unlock controls.'
    },
    {
      icon: '🔁',
      title: 'A-B Repeat Looper',
      action: 'Set Point A & Point B',
      description: 'Set marker A at start and marker B at end to seamlessly loop any specific portion of a video continuously.',
      tip: 'Perfect for learning choreography, music, speeches, or sports analysis.'
    },
    {
      icon: '🌙',
      title: 'Eye-Comfort Night Mode',
      action: 'Quick Settings / Display Mode',
      description: 'Activates gentle dark contrast filter for pleasant late-night viewing without eye strain.',
      tip: 'Pairs seamlessly with AMOLED pure black theme.'
    }
  ];

  // Frequently Asked Questions definition
  readonly faqItems: FaqManualItem[] = [
    {
      tag: 'Themes & Aesthetics',
      q: 'How does theme synchronization work across the app?',
      a: 'Vidora Player features 36 Designer Classic Color Themes (Electric Blue, Cyber Cyan, Royal Amethyst, Rose Gold, Emerald Luxe, Carbon Platinum, etc.) and 3 Ambiance Modes (Adaptive, Light, Dark). Whenever you pick a theme, all header gradients, borders, badges, buttons, and HUD controls update across the entire app synchronously.'
    },
    {
      tag: 'Subtitles & Sync',
      q: 'How do I fix audio/subtitle desynchronization?',
      a: 'Open the Subtitle settings panel in the player controls. Use the Subtitle Delay slider to shift captions forward or backward in 100ms increments (+/- 5.0 seconds). You can also customize subtitle font size, color, background opacity, and vertical position.'
    },
    {
      tag: 'File Management',
      q: 'Where do deleted videos go?',
      a: 'Deleted videos are safely moved to the in-app Recycle Bin for 30 days before permanent deletion. You can visit the Recycle Bin from Home Settings at any time to restore videos back to their original folder or permanently delete them.'
    },
    {
      tag: 'Performance & Decoders',
      q: 'What is the difference between HW, HW+, and SW decoders?',
      a: 'HW (Hardware) utilizes your phone chipset GPU for ultra-efficient, low-power playback. HW+ adds advanced video post-processing filters. SW (Software) uses CPU decoding, which is ideal if a corrupted or rare codec fails to render properly in HW mode.'
    },
    {
      tag: 'Watch History & Resume',
      q: 'How does the floating Resume FAB work?',
      a: 'Whenever you have an unfinished video in your watch history, a glowing floating Resume button appears at the bottom-right corner of the Home screen. Tapping it instantly resumes your last watched video at the exact millisecond you left off.'
    }
  ];

  // Filtered Sections based on search query
  readonly filteredSections = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return this.sections;
    return this.sections.filter(s => 
      s.title.toLowerCase().includes(q) ||
      s.subtitle.toLowerCase().includes(q) ||
      s.keywords.some(k => k.includes(q))
    );
  });

  // Filtered FAQs based on search query
  readonly filteredFaqs = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return this.faqItems;
    return this.faqItems.filter(item =>
      item.q.toLowerCase().includes(q) ||
      item.a.toLowerCase().includes(q) ||
      item.tag.toLowerCase().includes(q)
    );
  });

  // Expanded FAQ state
  readonly expandedFaqIndex = signal<number | null>(0);

  // =========================================================
  // ACTIONS & NAVIGATION
  // =========================================================

  goBack(): void {
    const from = this.route.snapshot.queryParams['from'];
    if (from === 'settings') {
      this.router.navigate(['/'], { queryParams: { settings: 'open' } });
    } else if (window.history.length > 1) {
      this.location.back();
    } else {
      this.router.navigate(['/']);
    }
  }

  navigateToHome(): void {
    this.router.navigate(['/']);
  }

  navigateToTheme(): void {
    this.router.navigate(['/theme']);
  }

  navigateToPlayer(): void {
    this.router.navigate(['/player']);
  }

    isSectionVisible(sectionId: string): boolean {
    if (this.searchQuery().trim()) {
      return this.filteredSections().some(s => s.id === sectionId);
    }
    return this.activeSectionId() === sectionId;
  }

  selectSection(id: string): void {
    this.activeSectionId.set(id);
    const element = document.getElementById('sec-' + id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  setSearch(q: string): void {
    this.searchQuery.set(q);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  toggleFaq(index: number): void {
    if (this.expandedFaqIndex() === index) {
      this.expandedFaqIndex.set(null);
    } else {
      this.expandedFaqIndex.set(index);
    }
  }

  // =========================================================
  // THEME SWITCHER (LIVE SYNCHRONIZATION)
  // =========================================================

  selectThemeColor(colorId: string): void {
    this.themeService.setClassicColor(colorId);
    this.showHud(`Theme synchronized: ${this.activeTheme().name}`);
  }

  toggleThemeMode(): void {
    const current = this.themeMode();
    const next = current === 'dark' ? 'light' : (current === 'light' ? 'adaptive' : 'dark');
    this.themeService.setThemeMode(next);
    this.showHud(`Ambiance mode: ${next.toUpperCase()}`);
  }

  // =========================================================
  // DOCUMENT TEXT SCALING (ACCESSIBILITY & COMFORT)
  // =========================================================

  zoomIn(): void {
    this.zoomInDocument();
  }

  zoomOut(): void {
    this.zoomOutDocument();
  }

  resetZoom(): void {
    this.resetDocumentZoom();
  }

  zoomInDocument(): void {
    const current = this.documentZoom();
    if (current < 140) {
      this.documentZoom.set(current + 10);
      this.showHud(`Text size: ${this.documentZoom()}%`);
    }
  }

  zoomOutDocument(): void {
    const current = this.documentZoom();
    if (current > 80) {
      this.documentZoom.set(current - 10);
      this.showHud(`Text size: ${this.documentZoom()}%`);
    }
  }

  resetDocumentZoom(): void {
    this.documentZoom.set(100);
    this.showHud('Text size reset: 100%');
  }

  showHud(msg: string): void {
    if (this.hudTimeout) clearTimeout(this.hudTimeout);
    this.simHudMessage.set(msg);
    this.hudTimeout = setTimeout(() => {
      this.simHudMessage.set(null);
    }, 2000);
  }

  // =========================================================
  // PINCH-TO-ZOOM SIMULATOR GESTURES & CONTROLS
  // =========================================================

  onSimTouchStart(event: TouchEvent): void {
    if (event.touches.length === 2) {
      const dx = event.touches[0].clientX - event.touches[1].clientX;
      const dy = event.touches[0].clientY - event.touches[1].clientY;
      this.initialPinchDistance = Math.hypot(dx, dy);
      this.initialPinchZoom = this.simZoom();
    } else if (event.touches.length === 1) {
      this.simIsDragging.set(true);
      this.dragStartX = event.touches[0].clientX - this.simPanX();
      this.dragStartY = event.touches[0].clientY - this.simPanY();
    }
  }

  onSimTouchMove(event: TouchEvent): void {
    if (event.touches.length === 2 && this.initialPinchDistance > 0) {
      const dx = event.touches[0].clientX - event.touches[1].clientX;
      const dy = event.touches[0].clientY - event.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const factor = dist / this.initialPinchDistance;
      const newZoom = Math.min(4.0, Math.max(0.5, +(this.initialPinchZoom * factor).toFixed(2)));
      this.simZoom.set(newZoom);
      this.showHud(`Pinch Zoom: ${Math.round(newZoom * 100)}%`);
    } else if (event.touches.length === 1 && this.simIsDragging() && this.simZoom() > 1.0) {
      this.simPanX.set(event.touches[0].clientX - this.dragStartX);
      this.simPanY.set(event.touches[0].clientY - this.dragStartY);
    }
  }

  onSimTouchEnd(): void {
    this.simIsDragging.set(false);
    this.initialPinchDistance = 0;
  }

  onSimWheel(event: WheelEvent): void {
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.25 : -0.25;
    this.stepSimZoom(delta);
  }

  onSimMouseDown(event: MouseEvent): void {
    if (this.simZoom() > 1.0) {
      this.simIsDragging.set(true);
      this.dragStartX = event.clientX - this.simPanX();
      this.dragStartY = event.clientY - this.simPanY();
    }
  }

  onSimMouseMove(event: MouseEvent): void {
    if (this.simIsDragging() && this.simZoom() > 1.0) {
      this.simPanX.set(event.clientX - this.dragStartX);
      this.simPanY.set(event.clientY - this.dragStartY);
    }
  }

  onSimMouseUp(): void {
    this.simIsDragging.set(false);
  }

  resetSimZoom(): void {
    this.simZoom.set(1.0);
    this.simPanX.set(0);
    this.simPanY.set(0);
    this.showHud('Zoom Reset: 100% (Fit)');
  }

  stepSimZoom(delta: number): void {
    const next = Math.min(4.0, Math.max(0.5, +(this.simZoom() + delta).toFixed(2)));
    this.simZoom.set(next);
    if (next <= 1.0) {
      this.simPanX.set(0);
      this.simPanY.set(0);
    }
    this.showHud(`Magnification: ${Math.round(next * 100)}%`);
  }

  setSimZoomLevel(level: number): void {
    this.simZoom.set(level);
    if (level <= 1.0) {
      this.simPanX.set(0);
      this.simPanY.set(0);
    }
    this.showHud(`Zoom level: ${Math.round(level * 100)}%`);
  }
}