import { Injectable, signal, computed } from '@angular/core';

export interface AppReleaseInfo {
  version: string;
  edition: string;
  buildNumber: number;
  appName: string;
  packageName: string;
  releaseDate: string;
}

export const APP_INFO_CONFIG: AppReleaseInfo = {
  version: '2.4',
  edition: 'Pro',
  buildNumber: 24,
  appName: 'Vidora Player',
  packageName: 'com.vidora.player',
  releaseDate: '2026-09-02',
};

@Injectable({
  providedIn: 'root',
})
export class AppInfoService {
  readonly version = signal(APP_INFO_CONFIG.version);
  readonly edition = signal(APP_INFO_CONFIG.edition);
  readonly buildNumber = signal(APP_INFO_CONFIG.buildNumber);
  readonly appName = signal(APP_INFO_CONFIG.appName);
  readonly packageName = signal(APP_INFO_CONFIG.packageName);

  readonly fullVersionBadge = computed(() => `v${this.version()} ${this.edition()}`);
  readonly formattedVersion = computed(() => `v${this.version()}.${this.buildNumber()} ${this.edition()}`);
}
