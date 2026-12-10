import { Component, computed, inject, signal, ElementRef, ViewChild, OnInit, OnDestroy } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { ThemeService, ClassicColor } from '../../core/services/theme';
import { SettingsService } from '../../core/services/settings';
import { AppInfoService } from '../../core/services/app-info';
import { NavigationService } from '../../core/services/navigation';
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

export interface TouchGestureItem {
  gesture: string;
  direction: string;
  action: string;
  detail: string;
  icon: string;
}

export interface CodecCapability {
  format: string;
  hwSupported: boolean;
  swSupported: boolean;
  maxRes: string;
  notes: string;
}

export interface TroubleshootingItem {
  problem: string;
  cause: string;
  solution: string;
  actionLabel?: string;
  actionRoute?: string;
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

export interface SimGestureFeedback {
  type: string;
  title: string;
  val: string;
  icon: string;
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
  private readonly navService = inject(NavigationService);

  readonly appVersion = computed(() => `v${this.appInfoService.version()} Pro`);

  // App Theme State
  readonly activeTheme = this.themeService.activeClassicColor;
  readonly isLightMode = this.themeService.isLight;
  readonly themeMode = this.themeService.mode;
  readonly classicThemes = this.themeService.classicThemes;

  // Active Category Tab
  readonly activeSectionId = signal<string>('getting-started');

  // Search Filter State
  readonly searchQuery = signal<string>('');

  // Document Text Size Scaling (80% to 140%)
  readonly documentZoom = signal<number>(100);

  // Simulated Gesture Live Preview State (for Chapter 02 interactive demo)
  readonly simGestureFeedback = signal<SimGestureFeedback | null>(null);
  private gestureFeedbackTimeout: any = null;

  // =========================================================
  // INTERACTIVE PINCH-TO-ZOOM SIMULATOR STATE (Chapter 03)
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
  // SECTIONS DEFINITION (12 Core Chapters)
  // =========================================================
  readonly sections: ManualSection[] = [
    {
      id: 'getting-started',
      number: '01',
      icon: '🚀',
      title: 'Getting Started',
      subtitle: 'Engine architecture, permissions & media formats',
      badge: 'Core',
      keywords: ['start', 'permission', 'storage', 'formats', 'mp4', 'mkv', 'codecs', 'media3', 'decoder', 'hw', 'sw', 'hardware', 'software', 'mediastore', 'android 10', 'android 16', 'privacy'],
    },
    {
      id: 'player-gestures',
      number: '02',
      icon: '🎬',
      title: 'Player Gestures',
      subtitle: 'Swipe, tap, seek, lock & screen controls',
      badge: 'Interactive',
      keywords: ['gesture', 'swipe', 'brightness', 'volume', 'boost', 'seek', 'double tap', 'long press', 'lock', 'speed', 'turbo', 'loop', 'ab repeat', 'night mode', 'pip', 'timer', 'quick tools'],
    },
    {
      id: 'pinch-to-zoom',
      number: '03',
      icon: '🔍',
      title: 'Pinch-to-Zoom',
      subtitle: '2-finger zoom in video player & interactive explorer',
      badge: 'Spotlight',
      keywords: ['pinch', 'zoom', 'magnify', 'scale', 'aspect', 'multitouch', 'two finger', 'pan', 'inspect', 'playground', 'demo'],
    },
    {
      id: 'theme-sync',
      number: '04',
      icon: '🎨',
      title: 'Theme Sync',
      subtitle: '36 designer colors & real-time CSS token synchronization',
      badge: '36 Colors',
      keywords: ['theme', 'color', 'palette', 'light', 'dark', 'adaptive', 'accent', 'gradient', 'styling', 'customization', 'ambiance'],
    },
    {
      id: 'subtitles-audio',
      number: '05',
      icon: '💬',
      title: 'Subtitles & Audio',
      subtitle: 'Captions styling, sync delay, 200% boost & equalizer',
      badge: 'Media Engine',
      keywords: ['subtitle', 'caption', 'font', 'color', 'delay', 'offset', 'sync', 'audio', 'track', 'language', 'boost', 'sound', 'equalizer', 'bluetooth', 'lip sync', 'presets'],
    },
    {
      id: 'library-sorting',
      number: '06',
      icon: '📁',
      title: 'Library & Sorting',
      subtitle: 'View modes, 10 sorting algorithms & batch actions',
      badge: '10 Modes',
      keywords: ['library', 'folder', 'files', 'grid', 'list', 'sort', 'date', 'size', 'resolution', 'fps', 'batch', 'select', 'metadata', 'inspector'],
    },
    {
      id: 'playlists-history',
      number: '07',
      icon: '📑',
      title: 'Playlists & Resume',
      subtitle: 'Custom playlists, resume FAB & incognito mode',
      keywords: ['playlist', 'favorites', 'history', 'resume', 'continue watching', 'progress', 'incognito', 'private'],
    },
    {
      id: 'recycle-bin',
      number: '08',
      icon: '🗑️',
      title: 'Safe Recycle Bin & Secure Vault',
      subtitle: '30-day trash recovery & PIN/biometric video vault',
      badge: 'Security',
      keywords: ['delete', 'trash', 'recycle', 'restore', 'recover', 'safe', 'storage', 'retention', 'vault', 'secure', 'private', 'pin', 'biometric', 'hide', 'lock'],
    },
    {
      id: 'music-player',
      number: '09',
      icon: '🎵',
      title: 'Music Player',
      subtitle: 'Offline song library, slide tabs, background playback & vinyl UI',
      badge: 'New',
      keywords: ['music', 'audio', 'songs', 'mp3', 'flac', 'm4a', 'folders', 'albums', 'artists', 'favorites', 'shuffle', 'repeat', 'sleep timer', 'speed', 'background', 'mini player', 'slide', 'swipe', 'vinyl', 'equalizer'],
    },
    {
      id: 'status-saver',
      number: '10',
      icon: '📥',
      title: 'WA Status Saver',
      subtitle: 'Save & share WhatsApp & Business photos and status videos locally',
      badge: 'New',
      keywords: ['whatsapp', 'business', 'status', 'saver', 'download', 'save', 'photos', 'videos', 'saved', 'statuses', 'folder access', 'share', 'slide', 'swipe', 'gallery'],
    },
    {
      id: 'shortcuts-tips',
      number: '11',
      icon: '⚡',
      title: 'PiP, Background Audio & Shortcuts',
      subtitle: 'Floating PiP overlay, background audio playback & hardware controls',
      badge: 'Multi-Task',
      keywords: ['shortcut', 'hardware', 'volume key', 'earphone', 'bluetooth', 'remote', 'pip', 'picture in picture', 'floating', 'background', 'audio', 'battery', 'amoled', 'pro tips'],
    },
    {
      id: 'faq-troubleshooting',
      number: '12',
      icon: '❓',
      title: 'FAQ & Help',
      subtitle: 'Solutions for common questions & playback diagnostics',
      badge: 'Support',
      keywords: ['faq', 'troubleshooting', 'help', 'problem', 'lag', 'codec', 'sound issue', 'black screen', 'report', 'question'],
    },
  ];

  // Gesture Cheat Sheet
  readonly gestureGuides: GestureGuideItem[] = [
    {
      icon: '☀️',
      title: 'Left Screen Drag',
      action: 'Vertical Swipe (Left Half)',
      description: 'Slide finger up or down on the left side of the screen to adjust brightness from 5% to 100%. A sleek brightness HUD appears instantly.',
      tip: 'Night mode dimming allows ultra-low brightness in pitch-black rooms.'
    },
    {
      icon: '🔊',
      title: 'Right Screen Drag',
      action: 'Vertical Swipe (Right Half)',
      description: 'Slide finger up or down on the right side of the screen to regulate volume from 0% to 100%, and continue swiping upward to activate Audio Boost up to 200%.',
      tip: 'Volume boost amplifies quiet dialogues; works in sync with hardware volume keys.'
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
      a: 'VidoVista features 36 Designer Classic Color Themes and 3 Ambiance Modes (Adaptive, Light, Dark). Whenever you pick a theme, all header gradients, borders, badges, buttons, and HUD controls update across the entire app synchronously in real time.'
    },
    {
      tag: 'Pinch-to-Zoom',
      q: 'Can I zoom into any video format while playing?',
      a: 'Yes! VidoVista uses hardware-accelerated matrix transformations for Pinch-to-Zoom. It works with all MP4, MKV, WebM, and AVI videos at up to 400% magnification with zero stutter and zero video reloading.'
    },
    {
      tag: 'Subtitles & Sync',
      q: 'How do I fix audio/subtitle desynchronization?',
      a: 'Open the Subtitle settings panel in the player controls. Use the Subtitle Delay slider to shift captions forward or backward in 100ms increments (+/- 5.0 seconds). You can also customize subtitle font size, color, background opacity, and vertical position.'
    },
    {
      tag: 'Subtitles & Audio',
      q: 'How do I fix Bluetooth headphone audio delay?',
      a: 'Open Audio Settings in the player and adjust the Audio Sync Delay slider from -500ms to +500ms in 50ms steps until speech matches lip movement. The player automatically remembers this offset.'
    },
    {
      tag: 'File Management',
      q: 'Where do deleted videos go?',
      a: 'Deleted videos are safely moved to the in-app Recycle Bin for 30 days before permanent deletion. You can visit the Recycle Bin from Home Settings at any time to restore videos back to their original folder or permanently delete them.'
    },
    {
      tag: 'Security & Vault',
      q: 'How does the Secure Video Vault protect my files?',
      a: 'The Secure Video Vault isolates your private videos inside a hidden, protected storage folder (.vidora_vault). It requires your custom 4-digit PIN or device biometric (fingerprint/face) authentication to access. Vault videos are hidden from Android gallery apps and third-party media scanners.'
    },
    {
      tag: 'Multitasking & Audio',
      q: 'How do Picture-in-Picture (PiP) and Background Playback work?',
      a: 'Tap the PiP icon in the player top bar or press your Android Home button during playback to shrink the video into a movable floating overlay window. To listen with your screen locked or while using other apps, enable Background Playback in Player Settings—playback continues seamlessly with notification controls on your lock screen.'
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
    },
    {
      tag: 'Music Player',
      q: 'How do I browse songs and control background music playback?',
      a: 'Tap Music in the bottom navigation bar to open the dedicated Music Player. Swipe horizontally (or tap tabs) to switch between Songs, Folders, Albums, Artists, and Favorites. Playback continues in the background via Android MediaSession with lock-screen controls, sleep timer, playback speed, and a compact mini-player bar on both Music and Home screens.'
    },
    {
      tag: 'WA Status Saver',
      q: 'How do I grant access and download WhatsApp statuses?',
      a: 'Tap Status Saver in the bottom navigation bar, choose WhatsApp or Business at the top, and tap Allow Folder Access to select the ".Statuses" folder (tap the 3-dots menu -> Show hidden files if it is hidden). Swipe horizontally between Videos, Photos, and Saved tabs, and tap Download to save a permanent copy to your device gallery under "Chaupal Statuses".'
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

  private readonly navCleanups: (() => void)[] = [];

  ngOnInit(): void {
    this.navCleanups.push(
      this.navService.registerHandler('manual-page', 10, () => {
        this.goBack();
        return true;
      })
    );

    // Check if route has an anchor / section target
    const targetSection = this.route.snapshot.queryParams['section'];
    if (targetSection && this.sections.some(s => s.id === targetSection)) {
      setTimeout(() => {
        this.selectSection(targetSection);
      }, 200);
    } else {
      setTimeout(() => {
        const body = document.querySelector('.manual-content-body') as HTMLElement;
        if (body) {
          body.scrollTop = 0;
        }
      }, 0);
    }
  }

  ngOnDestroy(): void {
    this.navCleanups.forEach((fn) => fn());
    if (this.hudTimeout) clearTimeout(this.hudTimeout);
    if (this.gestureFeedbackTimeout) clearTimeout(this.gestureFeedbackTimeout);
  }

  // =========================================================
  // ACTIONS & NAVIGATION
  // =========================================================

  goBack(): void {
    const from = this.route.snapshot.queryParams['from'];
    const scroll = this.route.snapshot.queryParams['scroll'];
    const subpage = this.route.snapshot.queryParams['subpage'];
    if (from === 'settings') {
      this.navService.goBack('/', { 
        settings: 'open', 
        scroll: scroll || undefined,
        subpage: subpage || undefined 
      });
    } else {
      this.navService.goBack('/');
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
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return true; // Show all sections during normal browsing
    return this.filteredSections().some(s => s.id === sectionId);
  }

  selectSection(id: string): void {
    this.activeSectionId.set(id);
    const element = document.getElementById('sec-' + id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    this.scrollTabIntoView(id);
  }

  private scrollTabIntoView(id: string): void {
    const tabEl = document.getElementById('tab-' + id);
    if (tabEl) {
      tabEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }

  onContentScroll(event: Event): void {
    const container = event.target as HTMLElement;
    if (!container || this.searchQuery().trim()) return;

    const scrollPos = container.scrollTop + 140;
    for (let i = this.sections.length - 1; i >= 0; i--) {
      const sec = this.sections[i];
      const el = document.getElementById('sec-' + sec.id);
      if (el && el.offsetTop <= scrollPos) {
        if (this.activeSectionId() !== sec.id) {
          this.activeSectionId.set(sec.id);
          this.scrollTabIntoView(sec.id);
        }
        break;
      }
    }
  }

  setSearch(q: string): void {
    if (this.searchQuery() === q) {
      this.clearSearch();
      return;
    }
    this.searchQuery.set(q);
    if (q.trim()) {
      const first = this.filteredSections()[0];
      if (first) {
        this.activeSectionId.set(first.id);
      }
    }
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.activeSectionId.set('getting-started');
    this.showHud('Search filter cleared');
  }

  toggleFaq(index: number): void {
    if (this.expandedFaqIndex() === index) {
      this.expandedFaqIndex.set(null);
    } else {
      this.expandedFaqIndex.set(index);
    }
  }

  // =========================================================
  // INTERACTIVE GESTURE VISUALIZER DEMO (Chapter 02)
  // =========================================================

  triggerGestureDemo(type: 'brightness' | 'volume' | 'doubletap' | 'turbo' | 'lock'): void {
    if (this.gestureFeedbackTimeout) clearTimeout(this.gestureFeedbackTimeout);

    let feedback: SimGestureFeedback;
    switch (type) {
      case 'brightness':
        feedback = { type: 'brightness', title: 'Left Swipe Brightness', val: '75%', icon: '☀️' };
        break;
      case 'volume':
        feedback = { type: 'volume', title: 'Right Swipe Volume', val: '80%', icon: '🔊' };
        break;
      case 'doubletap':
        feedback = { type: 'doubletap', title: 'Double-Tap Center', val: 'Play / Pause Toggled', icon: '⏯️' };
        break;
      case 'turbo':
        feedback = { type: 'turbo', title: 'Long-Press Boost', val: '2.0x Turbo Active', icon: '🚀' };
        break;
      case 'lock':
        feedback = { type: 'lock', title: 'Screen Lock', val: 'Controls Locked', icon: '🔒' };
        break;
    }

    this.simGestureFeedback.set(feedback);
    this.gestureFeedbackTimeout = setTimeout(() => {
      this.simGestureFeedback.set(null);
    }, 2200);
  }

  // =========================================================
  // THEME SWITCHER (LIVE SYNCHRONIZATION)
  // =========================================================

  selectThemeColor(colorId: string): void {
    this.themeService.setClassicColor(colorId);
    this.showHud(`Theme: ${this.activeTheme().name}`);
  }

  toggleThemeMode(): void {
    const current = this.themeMode();
    const next = current === 'dark' ? 'light' : (current === 'light' ? 'adaptive' : 'dark');
    this.themeService.setThemeMode(next);
    this.showHud(`Ambiance: ${next.toUpperCase()}`);
  }

  // =========================================================
  // DOCUMENT TEXT SCALING (ACCESSIBILITY & COMFORT)
  // =========================================================

  zoomInDocument(): void {
    const current = this.documentZoom();
    if (current < 140) {
      const next = current + 10;
      this.documentZoom.set(next);
      this.showHud(`Text scale: ${next}%`);
    }
  }

  zoomOutDocument(): void {
    const current = this.documentZoom();
    if (current > 80) {
      const next = current - 10;
      this.documentZoom.set(next);
      this.showHud(`Text scale: ${next}%`);
    }
  }

  resetDocumentZoom(): void {
    this.documentZoom.set(100);
    this.showHud('Text scale: 100%');
  }

  showHud(msg: string): void {
    if (this.hudTimeout) clearTimeout(this.hudTimeout);
    this.simHudMessage.set(msg);
    this.hudTimeout = setTimeout(() => {
      this.simHudMessage.set(null);
    }, 2000);
  }

  // =========================================================
  // PINCH-TO-ZOOM SIMULATOR GESTURES & CONTROLS (Chapter 03)
  // =========================================================

  onSimTouchStart(event: TouchEvent): void {
    if (event.touches.length === 2) {
      const dx = event.touches[0].clientX - event.touches[1].clientX;
      const dy = event.touches[0].clientY - event.touches[1].clientY;
      this.initialPinchDistance = Math.hypot(dx, dy);
      this.initialPinchZoom = this.simZoom();
    } else if (event.touches.length === 1 && this.simZoom() > 1.0) {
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
      const maxPan = (this.simZoom() - 1) * 120;
      const nextX = Math.max(-maxPan, Math.min(maxPan, event.touches[0].clientX - this.dragStartX));
      const nextY = Math.max(-maxPan, Math.min(maxPan, event.touches[0].clientY - this.dragStartY));
      this.simPanX.set(nextX);
      this.simPanY.set(nextY);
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
      const maxPan = (this.simZoom() - 1) * 120;
      const nextX = Math.max(-maxPan, Math.min(maxPan, event.clientX - this.dragStartX));
      const nextY = Math.max(-maxPan, Math.min(maxPan, event.clientY - this.dragStartY));
      this.simPanX.set(nextX);
      this.simPanY.set(nextY);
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
    this.showHud(`Zoom: ${Math.round(level * 100)}%`);
  }

  // =========================================================
  // GESTURE TUTORIAL RESET (from Help page)
  // =========================================================

  resetGestureTutorial(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('vidora-gesture-tutorial-completed');
      }
    } catch {}
    this.showHud('Gesture tutorial reset — open any video to see it again');
  }
}