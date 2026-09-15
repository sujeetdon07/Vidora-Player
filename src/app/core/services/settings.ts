import { Injectable, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface PlayerSettings {
  defaultSpeed: number;
  doubleTapDuration: number;
  autoplay: boolean;
  resumePlayback: boolean;
  defaultAspectRatio: string;
  defaultOrientation: string;
  
  brightnessEnabled: boolean;
  volumeEnabled: boolean;
  seekEnabled: boolean;
  doubleTapEnabled: boolean;

  subtitleSize: 'small' | 'medium' | 'large' | 'extra';
  subtitleColor: 'white' | 'yellow' | 'green' | 'cyan';
  subtitleBackground: 'none' | 'translucent' | 'solid';
  subtitlePosition: 'bottom' | 'center' | 'top';
  subtitleDelay: number;

  defaultSorting: 'name' | 'date' | 'size' | 'duration';
  sortOrder: 'asc' | 'desc';
  layoutMode: 'grid' | 'list';
  theme: 'adaptive' | 'light' | 'dark';
}

const SETTINGS_STORAGE_KEY = 'vidora-player-settings';
const LEGACY_SETTINGS_STORAGE_KEY = 'chaupal-player-settings';

const DEFAULT_SETTINGS: PlayerSettings = {
  defaultSpeed: 1,
  doubleTapDuration: 10,
  autoplay: true,
  resumePlayback: true,
  defaultAspectRatio: 'fit',
  defaultOrientation: 'auto',
  
  brightnessEnabled: true,
  volumeEnabled: true,
  seekEnabled: true,
  doubleTapEnabled: true,

  subtitleSize: 'medium',
  subtitleColor: 'white',
  subtitleBackground: 'translucent',
  subtitlePosition: 'bottom',
  subtitleDelay: 0,

  defaultSorting: 'name',
  sortOrder: 'asc',
  layoutMode: 'list',
  theme: 'dark'
};

@Injectable({
  providedIn: 'root',
})
export class SettingsService {
  private readonly settingsSignal = signal<PlayerSettings>(this.loadSettings());

  readonly settings = this.settingsSignal.asReadonly();

  updateSettings(updates: Partial<PlayerSettings>): void {
    this.settingsSignal.update((current) => {
      const next = { ...current, ...updates };
      this.saveSettings(next);
      return next;
    });
  }

  resetSettings(): void {
    this.settingsSignal.set({ ...DEFAULT_SETTINGS });
    this.saveSettings(DEFAULT_SETTINGS);
  }

  private loadSettings(): PlayerSettings {
    try {
      if (typeof localStorage === 'undefined') {
        return DEFAULT_SETTINGS;
      }
      const stored = localStorage.getItem(SETTINGS_STORAGE_KEY) || localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
      if (!stored) {
        return DEFAULT_SETTINGS;
      }
      const parsed = JSON.parse(stored);
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch (e) {
      console.warn('SettingsService: Failed to load settings, using defaults.', e);
      return DEFAULT_SETTINGS;
    }
  }

  private saveSettings(settings: PlayerSettings): void {
    try {
      if (typeof localStorage === 'undefined') {
        return;
      }
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
      console.warn('SettingsService: Failed to save settings.', e);
    }
  }
}
