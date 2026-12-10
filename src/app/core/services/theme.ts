import { Injectable, signal, computed, effect } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface SystemBarPlugin {
  setSystemBars(options: {
    navigationBarColor: string;
    isLight: boolean;
    statusBarColor?: string;
  }): Promise<{ success: boolean; navBarHeight?: number; statusBarHeight?: number }>;
  getSystemInsets(): Promise<{ navBarHeight: number; statusBarHeight: number }>;
}

const SystemBar = registerPlugin<SystemBarPlugin>('SystemBar');

export type ThemeMode = 'adaptive' | 'light' | 'dark' | 'amoled';

export interface ClassicColor {
  id: string;
  name: string;
  category: 'Popular' | 'Vibrant' | 'Luxury' | 'Pastel' | 'Dark';
  hex: string;
  rgb: string;
  gradient: string;
  contrastText: string;
  description: string;
}

export const CLASSIC_THEMES: ClassicColor[] = [
  // Signature Default Balanced Soft Violet Theme
  {
    id: 'periwinkle-violet',
    name: 'Periwinkle Violet',
    category: 'Popular',
    hex: '#7965F5',
    rgb: '121, 101, 245',
    gradient: 'linear-gradient(155deg, #8370F8 0%, #6550E3 100%)',
    contrastText: '#FFFFFF',
    description: 'Balanced soft periwinkle violet signature theme'
  },
  // 1-6: Iconic & Vibrant
  {
    id: 'electric-blue',
    name: 'Electric Blue',
    category: 'Popular',
    hex: '#3B82F6',
    rgb: '59, 130, 246',
    gradient: 'linear-gradient(135deg, #3B82F6 0%, #1D4ED8 100%)',
    contrastText: '#FFFFFF',
    description: 'VidoVista signature energetic blue'
  },
  {
    id: 'cyber-cyan',
    name: 'Cyber Cyan',
    category: 'Popular',
    hex: '#06B6D4',
    rgb: '6, 182, 212',
    gradient: 'linear-gradient(135deg, #06B6D4 0%, #0891B2 100%)',
    contrastText: '#FFFFFF',
    description: 'Futuristic glowing cyan'
  },
  {
    id: 'royal-sapphire',
    name: 'Royal Sapphire',
    category: 'Popular',
    hex: '#2563EB',
    rgb: '37, 99, 235',
    gradient: 'linear-gradient(135deg, #2563EB 0%, #1E40AF 100%)',
    contrastText: '#FFFFFF',
    description: 'Deep royal blue with velvet undertones'
  },
  {
    id: 'neon-violet',
    name: 'Neon Violet',
    category: 'Popular',
    hex: '#8B5CF6',
    rgb: '139, 92, 246',
    gradient: 'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 100%)',
    contrastText: '#FFFFFF',
    description: 'Vibrant neon purple glow'
  },
  {
    id: 'crimson-ruby',
    name: 'Crimson Ruby',
    category: 'Popular',
    hex: '#EF4444',
    rgb: '239, 68, 68',
    gradient: 'linear-gradient(135deg, #EF4444 0%, #B91C1C 100%)',
    contrastText: '#FFFFFF',
    description: 'Passionate cinematic red'
  },
  {
    id: 'sunset-amber',
    name: 'Sunset Amber',
    category: 'Popular',
    hex: '#F59E0B',
    rgb: '245, 158, 11',
    gradient: 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)',
    contrastText: '#000000',
    description: 'Warm golden sunset hue'
  },

  // 7-12: Emeralds & Teals
  {
    id: 'emerald-luxe',
    name: 'Emerald Luxe',
    category: 'Luxury',
    hex: '#10B981',
    rgb: '16, 185, 129',
    gradient: 'linear-gradient(135deg, #10B981 0%, #047857 100%)',
    contrastText: '#FFFFFF',
    description: 'Lush jewel-tone green'
  },
  {
    id: 'mint-aqua',
    name: 'Mint Aqua',
    category: 'Vibrant',
    hex: '#14B8A6',
    rgb: '20, 184, 166',
    gradient: 'linear-gradient(135deg, #14B8A6 0%, #0F766E 100%)',
    contrastText: '#FFFFFF',
    description: 'Refreshing cool mint'
  },
  {
    id: 'deep-jade',
    name: 'Deep Jade',
    category: 'Luxury',
    hex: '#059669',
    rgb: '5, 150, 105',
    gradient: 'linear-gradient(135deg, #059669 0%, #065F46 100%)',
    contrastText: '#FFFFFF',
    description: 'Precious stone aesthetic'
  },
  {
    id: 'electric-lime',
    name: 'Electric Lime',
    category: 'Vibrant',
    hex: '#84CC16',
    rgb: '132, 204, 22',
    gradient: 'linear-gradient(135deg, #84CC16 0%, #4D7C0F 100%)',
    contrastText: '#000000',
    description: 'High-voltage electric green'
  },
  {
    id: 'forest-moss',
    name: 'Forest Moss',
    category: 'Luxury',
    hex: '#16A34A',
    rgb: '22, 163, 74',
    gradient: 'linear-gradient(135deg, #16A34A 0%, #166534 100%)',
    contrastText: '#FFFFFF',
    description: 'Deep calm botanical green'
  },
  {
    id: 'aurora-green',
    name: 'Aurora Green',
    category: 'Vibrant',
    hex: '#22C55E',
    rgb: '34, 197, 94',
    gradient: 'linear-gradient(135deg, #22C55E 0%, #15803D 100%)',
    contrastText: '#FFFFFF',
    description: 'Northern lights shimmer'
  },

  // 13-18: Purples, Magentas & Pinks
  {
    id: 'royal-amethyst',
    name: 'Royal Amethyst',
    category: 'Luxury',
    hex: '#A855F7',
    rgb: '168, 85, 247',
    gradient: 'linear-gradient(135deg, #A855F7 0%, #7E22CE 100%)',
    contrastText: '#FFFFFF',
    description: 'Regal crystalline purple'
  },
  {
    id: 'magenta-pulse',
    name: 'Magenta Pulse',
    category: 'Vibrant',
    hex: '#D946EF',
    rgb: '217, 70, 239',
    gradient: 'linear-gradient(135deg, #D946EF 0%, #A21CAF 100%)',
    contrastText: '#FFFFFF',
    description: 'Bright electric synthwave pink'
  },
  {
    id: 'fuchsia-pop',
    name: 'Fuchsia Pop',
    category: 'Vibrant',
    hex: '#EC4899',
    rgb: '236, 72, 153',
    gradient: 'linear-gradient(135deg, #EC4899 0%, #BE185D 100%)',
    contrastText: '#FFFFFF',
    description: 'Lively vibrant fuchsia'
  },
  {
    id: 'rose-gold',
    name: 'Rose Gold',
    category: 'Luxury',
    hex: '#F43F5E',
    rgb: '244, 63, 94',
    gradient: 'linear-gradient(135deg, #F43F5E 0%, #BE123C 100%)',
    contrastText: '#FFFFFF',
    description: 'Elegant luxury metallic rose'
  },
  {
    id: 'mystic-plum',
    name: 'Mystic Plum',
    category: 'Luxury',
    hex: '#9333EA',
    rgb: '147, 51, 234',
    gradient: 'linear-gradient(135deg, #9333EA 0%, #581C87 100%)',
    contrastText: '#FFFFFF',
    description: 'Deep enchanting velvet purple'
  },
  {
    id: 'velvet-maroon',
    name: 'Velvet Maroon',
    category: 'Luxury',
    hex: '#991B1B',
    rgb: '153, 27, 27',
    gradient: 'linear-gradient(135deg, #991B1B 0%, #7F1D1D 100%)',
    contrastText: '#FFFFFF',
    description: 'Rich vintage wine luxury'
  },

  // 19-24: Warm Oranges, Corals & Golds
  {
    id: 'coral-flare',
    name: 'Coral Flare',
    category: 'Vibrant',
    hex: '#F97316',
    rgb: '249, 115, 22',
    gradient: 'linear-gradient(135deg, #F97316 0%, #C2410C 100%)',
    contrastText: '#FFFFFF',
    description: 'Tropical glowing coral'
  },
  {
    id: 'champagne-gold',
    name: 'Champagne Gold',
    category: 'Luxury',
    hex: '#D97706',
    rgb: '217, 119, 6',
    gradient: 'linear-gradient(135deg, #D97706 0%, #92400E 100%)',
    contrastText: '#FFFFFF',
    description: 'Sophisticated 24k luster'
  },
  {
    id: 'solar-yellow',
    name: 'Solar Yellow',
    category: 'Vibrant',
    hex: '#EAB308',
    rgb: '234, 179, 8',
    gradient: 'linear-gradient(135deg, #EAB308 0%, #A16207 100%)',
    contrastText: '#000000',
    description: 'Pure radiant sunlight'
  },
  {
    id: 'warm-bronze',
    name: 'Warm Bronze',
    category: 'Luxury',
    hex: '#B45309',
    rgb: '180, 83, 9',
    gradient: 'linear-gradient(135deg, #B45309 0%, #78350F 100%)',
    contrastText: '#FFFFFF',
    description: 'Artisanal polished bronze'
  },
  {
    id: 'hot-peach',
    name: 'Hot Peach',
    category: 'Pastel',
    hex: '#FB923C',
    rgb: '251, 146, 60',
    gradient: 'linear-gradient(135deg, #FB923C 0%, #EA580C 100%)',
    contrastText: '#000000',
    description: 'Juicy summer peach glow'
  },
  {
    id: 'burnt-terracotta',
    name: 'Burnt Terracotta',
    category: 'Luxury',
    hex: '#C2410C',
    rgb: '194, 65, 12',
    gradient: 'linear-gradient(135deg, #C2410C 0%, #7C2D12 100%)',
    contrastText: '#FFFFFF',
    description: 'Earthy rich warmth'
  },

  // 25-30: Blues, Cyans & Ocean Tones
  {
    id: 'arctic-ice',
    name: 'Arctic Ice',
    category: 'Vibrant',
    hex: '#0EA5E9',
    rgb: '14, 165, 233',
    gradient: 'linear-gradient(135deg, #0EA5E9 0%, #0284C7 100%)',
    contrastText: '#FFFFFF',
    description: 'Crystal glacier blue'
  },
  {
    id: 'sky-azure',
    name: 'Sky Azure',
    category: 'Pastel',
    hex: '#38BDF8',
    rgb: '56, 189, 248',
    gradient: 'linear-gradient(135deg, #38BDF8 0%, #0369A1 100%)',
    contrastText: '#000000',
    description: 'Bright expansive sky blue'
  },
  {
    id: 'deep-ocean',
    name: 'Deep Ocean',
    category: 'Luxury',
    hex: '#0284C7',
    rgb: '2, 132, 199',
    gradient: 'linear-gradient(135deg, #0284C7 0%, #075985 100%)',
    contrastText: '#FFFFFF',
    description: 'Mysterious marine depths'
  },
  {
    id: 'midnight-indigo',
    name: 'Midnight Indigo',
    category: 'Luxury',
    hex: '#6366F1',
    rgb: '99, 102, 241',
    gradient: 'linear-gradient(135deg, #6366F1 0%, #4338CA 100%)',
    contrastText: '#FFFFFF',
    description: 'Starry night sky indigo'
  },
  {
    id: 'neon-cyber',
    name: 'Neon Cyber',
    category: 'Vibrant',
    hex: '#00F5D4',
    rgb: '0, 245, 212',
    gradient: 'linear-gradient(135deg, #00F5D4 0%, #00BBF9 100%)',
    contrastText: '#000000',
    description: 'Sci-Fi luminescent aqua'
  },
  {
    id: 'caribbean-turquoise',
    name: 'Caribbean Turquoise',
    category: 'Vibrant',
    hex: '#0D9488',
    rgb: '13, 148, 136',
    gradient: 'linear-gradient(135deg, #0D9488 0%, #115E59 100%)',
    contrastText: '#FFFFFF',
    description: 'Tropical coral reef turquoise'
  },

  // 31-36: Pastels, Monochromes & Special Tones
  {
    id: 'lavender-mist',
    name: 'Lavender Mist',
    category: 'Pastel',
    hex: '#C084FC',
    rgb: '192, 132, 252',
    gradient: 'linear-gradient(135deg, #C084FC 0%, #9333EA 100%)',
    contrastText: '#000000',
    description: 'Soothing soft floral violet'
  },
  {
    id: 'flamingo-rose',
    name: 'Flamingo Rose',
    category: 'Pastel',
    hex: '#FB7185',
    rgb: '251, 113, 133',
    gradient: 'linear-gradient(135deg, #FB7185 0%, #E11D48 100%)',
    contrastText: '#FFFFFF',
    description: 'Warm playful flamingo tint'
  },
  {
    id: 'titanium-slate',
    name: 'Titanium Slate',
    category: 'Dark',
    hex: '#64748B',
    rgb: '100, 116, 139',
    gradient: 'linear-gradient(135deg, #64748B 0%, #334155 100%)',
    contrastText: '#FFFFFF',
    description: 'Minimalist industrial titanium'
  },
  {
    id: 'carbon-platinum',
    name: 'Carbon Platinum',
    category: 'Dark',
    hex: '#71717A',
    rgb: '113, 113, 122',
    gradient: 'linear-gradient(135deg, #71717A 0%, #3F3F46 100%)',
    contrastText: '#FFFFFF',
    description: 'Modern neutral gunmetal'
  },
  {
    id: 'bubblegum-pink',
    name: 'Bubblegum Pink',
    category: 'Pastel',
    hex: '#F472B6',
    rgb: '244, 114, 182',
    gradient: 'linear-gradient(135deg, #F472B6 0%, #DB2777 100%)',
    contrastText: '#FFFFFF',
    description: 'Chic sweet bubblegum'
  },
  {
    id: 'hyper-gold',
    name: 'Hyper Gold',
    category: 'Vibrant',
    hex: '#FBBF24',
    rgb: '251, 191, 36',
    gradient: 'linear-gradient(135deg, #FBBF24 0%, #B45309 100%)',
    contrastText: '#000000',
    description: 'Luminous gold championship trophy'
  }
];

const THEME_STORAGE_KEY = 'vidora_app_theme_v3';
const LEGACY_THEME_STORAGE_KEY = 'vidora_app_theme_v2';

interface StoredThemeData {
  mode: ThemeMode;
  classicColorId: string;
}

const DEFAULT_THEME_DATA: StoredThemeData = {
  mode: 'adaptive',
  classicColorId: 'periwinkle-violet'
};

@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  readonly classicThemes = CLASSIC_THEMES;

  // State Signals (defaulting to system-adaptive mode with Periwinkle Violet identity)
  private readonly modeSignal = signal<ThemeMode>('adaptive');
  private readonly classicColorIdSignal = signal<string>('periwinkle-violet');
  private readonly systemIsDarkSignal = signal<boolean>(true);

  // Read-only exports
  readonly mode = this.modeSignal.asReadonly();
  readonly classicColorId = this.classicColorIdSignal.asReadonly();

  // Active classic color object
  readonly activeClassicColor = computed<ClassicColor>(() => {
    const id = this.classicColorIdSignal();
    return this.classicThemes.find(c => c.id === id) || this.classicThemes[0];
  });

  // Effective Base Theme ('dark' or 'light')
  readonly effectiveBaseTheme = computed<'dark' | 'light'>(() => {
    const m = this.modeSignal();
    if (m === 'adaptive') {
      return this.systemIsDarkSignal() ? 'dark' : 'light';
    }
    if (m === 'amoled') {
      return 'dark';
    }
    return m;
  });

  readonly isLightMode = computed(() => this.effectiveBaseTheme() === 'light');
  readonly isAmoledMode = computed(() => this.modeSignal() === 'amoled');
  readonly isLight = this.isLightMode;

  constructor() {
    this.initSystemMediaQuery();
    this.loadFromStorage();

    if (Capacitor.isNativePlatform()) {
      try {
        void SystemBar.getSystemInsets().then((res) => {
          if (res?.navBarHeight && typeof document !== 'undefined') {
            const navPx = `${res.navBarHeight}px`;
            document.documentElement.style.setProperty('--system-nav-bar-height', navPx);
            document.documentElement.style.setProperty('--safe-area-bottom', navPx);
            document.documentElement.style.setProperty('--safe-area-inset-bottom', navPx);
            document.documentElement.style.setProperty('--sab', navPx);
          }
          if (res?.statusBarHeight && typeof document !== 'undefined') {
            const statusPx = `${res.statusBarHeight}px`;
            document.documentElement.style.setProperty('--system-status-bar-height', statusPx);
            document.documentElement.style.setProperty('--safe-area-top', statusPx);
            document.documentElement.style.setProperty('--safe-area-inset-top', statusPx);
            document.documentElement.style.setProperty('--sat', statusPx);
          }
        });
      } catch { }
    }

    // Re-apply whenever effective theme, AMOLED flag, or active classic color changes
    effect(() => {
      const isLight = this.isLightMode();
      const isAmoled = this.isAmoledMode();
      const color = this.activeClassicColor();
      this.applyThemeToDOM(isLight, color, isAmoled);
    });
  }

  setThemeMode(mode: ThemeMode): void {
    this.modeSignal.set(mode);
    this.saveToStorage();
  }

  setClassicColor(colorId: string): void {
    const found = this.classicThemes.find(c => c.id === colorId);
    if (found) {
      this.classicColorIdSignal.set(found.id);
      this.saveToStorage();
    }
  }

  /**
   * Temporary preview helper (returns color object for previewing without saving immediately)
   */
  getColorById(id: string): ClassicColor {
    return this.classicThemes.find(c => c.id === id) || this.classicThemes[0];
  }

  setPlayerCinemaBars(): void {
    if (Capacitor.isNativePlatform()) {
      try {
        void SystemBar.setSystemBars({
          navigationBarColor: '#000000',
          statusBarColor: '#000000',
          isLight: false,
        });
      } catch { }
    }
  }

  restoreThemeBars(): void {
    if (Capacitor.isNativePlatform()) {
      try {
        this.applyThemeToDOM(this.isLightMode(), this.activeClassicColor(), this.isAmoledMode());
      } catch { }
    }
  }

  private initSystemMediaQuery(): void {
    if (typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const query = window.matchMedia('(prefers-color-scheme: dark)');
    this.systemIsDarkSignal.set(query.matches);

    const onChange = (e: MediaQueryListEvent | MediaQueryList) => {
      this.systemIsDarkSignal.set(e.matches);
    };

    if (query.addEventListener) {
      query.addEventListener('change', onChange);
    } else if ((query as any).addListener) {
      (query as any).addListener(onChange);
    }
  }

  private applyThemeToDOM(isLight: boolean, color: ClassicColor, isAmoled = false): void {
    if (typeof document === 'undefined') return;

    const root = document.documentElement;
    const body = document.body;

    // 1. Classes for mode
    if (isLight) {
      root.classList.add('theme-light');
      root.classList.remove('theme-dark', 'theme-amoled');
      body.classList.add('theme-light');
      body.classList.remove('theme-dark', 'theme-amoled');
    } else {
      root.classList.remove('theme-light');
      root.classList.add('theme-dark');
      body.classList.remove('theme-light');
      body.classList.add('theme-dark');
      if (isAmoled) {
        root.classList.add('theme-amoled');
        body.classList.add('theme-amoled');
      } else {
        root.classList.remove('theme-amoled');
        body.classList.remove('theme-amoled');
      }
    }

    // 2. CSS Custom Properties & Material 3 Semantic Color System
    root.style.setProperty('--primary-accent', color.hex);
    root.style.setProperty('--primary-accent-rgb', color.rgb);
    root.style.setProperty('--primary-accent-gradient', color.gradient);
    root.style.setProperty('--primary-accent-text', color.contrastText);
    root.style.setProperty('--accent-color', color.hex);
    root.style.setProperty('--accent-contrast', color.contrastText);
    root.style.setProperty('--bg-header', color.gradient);
    root.style.setProperty('--header-bg-solid', color.hex);
    root.style.setProperty('--header-purple', color.gradient);

    // Material 3 Semantic Color Tokens derived from active Classic Color
    root.style.setProperty('--md-sys-color-primary', color.hex);
    root.style.setProperty('--md-sys-color-on-primary', color.contrastText);

    if (isLight) {
      root.style.setProperty('--md-sys-color-primary-container', `rgba(${color.rgb}, 0.14)`);
      root.style.setProperty('--md-sys-color-on-primary-container', color.contrastText === '#000000' ? '#1e2438' : color.hex);
      root.style.setProperty('--md-sys-color-surface', '#eef2fb');
      root.style.setProperty('--md-sys-color-on-surface', '#1e2438');
      root.style.setProperty('--md-sys-color-surface-variant', '#e2e8f6');
      root.style.setProperty('--md-sys-color-on-surface-variant', '#525c7a');
      root.style.setProperty('--md-sys-color-surface-container-lowest', '#ffffff');
      root.style.setProperty('--md-sys-color-surface-container-low', '#f7f9ff');
      root.style.setProperty('--md-sys-color-surface-container', '#ffffff');
      root.style.setProperty('--md-sys-color-surface-container-high', '#ffffff');
      root.style.setProperty('--md-sys-color-surface-container-highest', '#dce3f5');
      root.style.setProperty('--md-sys-color-outline', '#8b95b5');
      root.style.setProperty('--md-sys-color-outline-variant', 'rgba(121, 101, 245, 0.16)');
      root.style.setProperty('--md-sys-color-error', '#ba1a1a');
      root.style.setProperty('--md-sys-color-on-error', '#ffffff');
      root.style.setProperty('--md-sys-color-error-container', '#ffdad6');
      root.style.setProperty('--md-sys-color-on-error-container', '#410002');

      root.style.setProperty('--app-background', '#eef2fb');
      root.style.setProperty('--app-background-secondary', '#ffffff');
      root.style.setProperty('--app-surface', '#ffffff');
      root.style.setProperty('--app-surface-elevated', '#f4f7ff');
      root.style.setProperty('--bg-dark', '#eef2fb');
      root.style.setProperty('--bg-surface', '#ffffff');
      root.style.setProperty('--bg-surface-elevated', '#f4f7ff');
      root.style.setProperty('--border-color', 'rgba(121, 101, 245, 0.12)');
      root.style.setProperty('--divider-color', 'rgba(30, 36, 56, 0.08)');
      root.style.setProperty('--text-primary', '#1e2438');
      root.style.setProperty('--text-secondary', '#525c7a');
      root.style.setProperty('--text-tertiary', '#6b7594');
      root.style.setProperty('--text-muted', '#6b7594');
      root.style.setProperty('--icon-primary', '#1e2438');
      root.style.setProperty('--icon-secondary', '#525c7a');
      root.style.setProperty('--icon-muted', '#6b7594');
      root.style.setProperty('--input-background', '#f1f4fc');
      root.style.setProperty('--input-text', '#1e2438');
      root.style.setProperty('--input-placeholder', '#6b7594');
      root.style.setProperty('--card-shadow', '0 8px 22px rgba(95, 72, 219, 0.08)');
    } else {
      root.style.setProperty('--md-sys-color-primary-container', `rgba(${color.rgb}, 0.24)`);
      root.style.setProperty('--md-sys-color-on-primary-container', '#f1f5ff');
      root.style.setProperty('--md-sys-color-surface', isAmoled ? '#000000' : '#171a2b');
      root.style.setProperty('--md-sys-color-on-surface', '#f1f5ff');
      root.style.setProperty('--md-sys-color-surface-variant', isAmoled ? '#12121a' : '#252a45');
      root.style.setProperty('--md-sys-color-on-surface-variant', '#b4bdd8');
      root.style.setProperty('--md-sys-color-surface-container-lowest', isAmoled ? '#000000' : '#121524');
      root.style.setProperty('--md-sys-color-surface-container-low', isAmoled ? '#07070c' : '#1d2136');
      root.style.setProperty('--md-sys-color-surface-container', isAmoled ? '#0e0e16' : '#22263f');
      root.style.setProperty('--md-sys-color-surface-container-high', isAmoled ? '#161622' : '#282d4a');
      root.style.setProperty('--md-sys-color-surface-container-highest', isAmoled ? '#1e1e2c' : '#313758');
      root.style.setProperty('--md-sys-color-outline', '#5a6385');
      root.style.setProperty('--md-sys-color-outline-variant', 'rgba(154, 139, 250, 0.16)');
      root.style.setProperty('--md-sys-color-error', '#ffb4ab');
      root.style.setProperty('--md-sys-color-on-error', '#690005');
      root.style.setProperty('--md-sys-color-error-container', '#93000a');
      root.style.setProperty('--md-sys-color-on-error-container', '#ffdad6');

      root.style.setProperty('--app-background', isAmoled ? '#000000' : '#171a2b');
      root.style.setProperty('--app-background-secondary', isAmoled ? '#08080e' : '#1d2136');
      root.style.setProperty('--app-surface', isAmoled ? '#090910' : '#22263f');
      root.style.setProperty('--app-surface-elevated', isAmoled ? '#13131e' : '#282d4a');
      root.style.setProperty('--bg-dark', isAmoled ? '#000000' : '#171a2b');
      root.style.setProperty('--bg-surface', isAmoled ? '#090910' : '#22263f');
      root.style.setProperty('--bg-surface-elevated', isAmoled ? '#13131e' : '#282d4a');
      root.style.setProperty('--border-color', 'rgba(154, 139, 250, 0.14)');
      root.style.setProperty('--divider-color', 'rgba(255, 255, 255, 0.08)');
      root.style.setProperty('--text-primary', '#f1f5ff');
      root.style.setProperty('--text-secondary', '#b4bdd8');
      root.style.setProperty('--text-tertiary', '#8c96b8');
      root.style.setProperty('--text-muted', '#8c96b8');
      root.style.setProperty('--icon-primary', '#f1f5ff');
      root.style.setProperty('--icon-secondary', '#b4bdd8');
      root.style.setProperty('--icon-muted', '#8c96b8');
      root.style.setProperty('--input-background', 'rgba(255, 255, 255, 0.09)');
      root.style.setProperty('--input-text', '#f1f5ff');
      root.style.setProperty('--input-placeholder', '#8c96b8');
      root.style.setProperty('--card-shadow', '0 6px 22px rgba(15, 18, 36, 0.32)');
    }

    // 3. Status Bar Theme Color Meta tag (matches chosen classic theme header color)
    try {
      let metaTheme = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement;
      if (!metaTheme) {
        metaTheme = document.createElement('meta');
        metaTheme.name = 'theme-color';
        document.head.appendChild(metaTheme);
      }
      metaTheme.content = color.hex;
    } catch {
      // ignore
    }

    // 4. Android Native 3-Button Navigation Bar & Status Bar Sync
    try {
      if (Capacitor.isNativePlatform()) {
        const navBarColor = isLight ? '#eef2fb' : (isAmoled ? '#000000' : '#171a2b');
        const statusBarColor = color.hex;
        void SystemBar.setSystemBars({
          navigationBarColor: navBarColor,
          statusBarColor: statusBarColor,
          isLight: isLight,
        }).then((res) => {
          if (res?.navBarHeight && typeof document !== 'undefined') {
            const navPx = `${res.navBarHeight}px`;
            document.documentElement.style.setProperty('--system-nav-bar-height', navPx);
            document.documentElement.style.setProperty('--safe-area-bottom', navPx);
            document.documentElement.style.setProperty('--safe-area-inset-bottom', navPx);
            document.documentElement.style.setProperty('--sab', navPx);
          }
          if (res?.statusBarHeight && typeof document !== 'undefined') {
            const statusPx = `${res.statusBarHeight}px`;
            document.documentElement.style.setProperty('--system-status-bar-height', statusPx);
            document.documentElement.style.setProperty('--safe-area-top', statusPx);
            document.documentElement.style.setProperty('--safe-area-inset-top', statusPx);
            document.documentElement.style.setProperty('--sat', statusPx);
          }
        });
      }
    } catch {
      // Ignored on web
    }
  }


  private loadFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<StoredThemeData>;
        if (parsed.mode) this.modeSignal.set(parsed.mode);
        if (parsed.classicColorId) this.classicColorIdSignal.set(parsed.classicColorId);
        return;
      }
      // First upgrade to v3: preserve user's Light/Dark/AMOLED mode if set, apply new Periwinkle Violet default
      const legacy = localStorage.getItem(LEGACY_THEME_STORAGE_KEY) || localStorage.getItem('chaupal_app_theme_v2');
      if (legacy) {
        const parsed = JSON.parse(legacy) as Partial<StoredThemeData>;
        if (parsed.mode) this.modeSignal.set(parsed.mode);
      }
      this.classicColorIdSignal.set(DEFAULT_THEME_DATA.classicColorId);
      this.saveToStorage();
    } catch (e) {
      console.warn('ThemeService: failed to load theme from storage', e);
    }
  }

  private saveToStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const data: StoredThemeData = {
        mode: this.modeSignal(),
        classicColorId: this.classicColorIdSignal()
      };
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('ThemeService: failed to save theme to storage', e);
    }
  }
}
