import { Injectable, signal, computed } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

export interface AppReleaseInfo {
  version: string;
  edition: string;
  buildNumber: string | number;
  appName: string;
  packageName: string;
  releaseDate: string;
}

export const APP_INFO_CONFIG: AppReleaseInfo = {
  version: '1.1.3',
  edition: 'Pro',
  buildNumber: '1013',
  appName: 'VidoVista',
  packageName: 'com.vidora.player',
  releaseDate: '2026-09-16',
};

@Injectable({
  providedIn: 'root',
})
export class AppInfoService {
  readonly version = signal<string>(APP_INFO_CONFIG.version);
  readonly edition = signal<string>(APP_INFO_CONFIG.edition);
  readonly buildNumber = signal<string | number>(APP_INFO_CONFIG.buildNumber);
  readonly appName = signal<string>(APP_INFO_CONFIG.appName);
  readonly packageName = signal<string>(APP_INFO_CONFIG.packageName);

  readonly fullVersionBadge = computed(() => `v${this.version()} ${this.edition()}`);
  readonly formattedVersion = computed(() => `v${this.version()}.${this.buildNumber()} ${this.edition()}`);

  constructor() {
    this.syncNativeAppInfo();
  }

  async syncNativeAppInfo(): Promise<void> {
    try {
      if (Capacitor.isPluginAvailable('App')) {
        const info = await App.getInfo();
        if (info) {
          if (info.version) {
            this.version.set(info.version);
          }
          if (info.build) {
            this.buildNumber.set(info.build);
          }
          if (info.name) {
            this.appName.set(info.name);
          }
          if (info.id) {
            this.packageName.set(info.id);
          }
        }
      }
    } catch {
      // Fallback to configured defaults
    }
  }
}
