import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Video } from '../models/video';
import { LibraryService, stripVideoExtension } from './library';
import { PlaylistService } from './playlist';
import { HistoryService } from './history';

export interface VaultRestoreState {
  originalId: string;
  originalTitle: string;
  originalIndex: number;
  originalNeighborIdBefore?: string;
  originalNeighborIdAfter?: string;
  originalDateModified?: number;
  originalDateAdded?: number;
  isFavorite?: boolean;
  playlistIds?: string[];
  historyItem?: {
    currentTime: number;
    duration: number;
    timestamp: number;
    finished: boolean;
  };
  originalVideo?: Video;
}

export interface VaultVideo {
  id: string; // e.g. "vault_xxxxx"
  title: string;
  vaultPath: string;
  vaultUri: string;
  src: string;
  nativeUri: string;
  size: number;
  duration?: number;
  mimeType: string;
  originalId: string;
  originalUri: string;
  originalPath: string;
  originalFolderName: string;
  originalFolderPath?: string;
  originalDateModified?: number;
  originalDateAdded?: number;
  restoreState?: VaultRestoreState;
  hiddenAt: number;
  thumbnail?: string;
}

export interface NativeVaultPlugin {
  hasPin(): Promise<{ hasPin: boolean }>;
  setPin(options: { pin: string }): Promise<{ success: boolean }>;
  verifyPin(options: { pin: string }): Promise<{ valid: boolean; hasPin?: boolean }>;
  changePin(options: { oldPin: string; newPin: string }): Promise<{ success: boolean }>;
  checkBiometricSupport(): Promise<{ supported: boolean; enrolled: boolean; enabled: boolean }>;
  isBiometricEnabled(): Promise<{ enabled: boolean }>;
  setBiometricEnabled(options: { enabled: boolean }): Promise<{ success: boolean; enabled: boolean }>;
  authenticateBiometric(options?: { title?: string; subtitle?: string }): Promise<{
    success: boolean;
    usePinFallback?: boolean;
    error?: string;
  }>;
  hideVideo(options: {
    id?: string;
    uri?: string;
    path?: string;
    title: string;
    size?: number;
    mimeType?: string;
    folderName?: string;
    folderPath?: string;
  }): Promise<{
    success: boolean;
    vaultId: string;
    vaultPath: string;
    vaultUri: string;
    size: number;
    title: string;
    originalPath: string;
    originalUri: string;
    originalFolderName: string;
    mimeType: string;
    hiddenAt: number;
    thumbnail?: string;
  }>;
  unhideVideo(options: {
    vaultPath: string;
    originalPath?: string;
    originalFolderName?: string;
    originalDateModified?: number;
    title: string;
    mimeType?: string;
  }): Promise<{
    success: boolean;
    restoredPath: string;
    restoredUri: string;
  }>;
  deleteVaultVideo(options: { vaultPath: string }): Promise<{ success: boolean }>;
  checkStorageAccess(): Promise<{ granted: boolean; apiLevel?: number }>;
  requestStorageAccess(): Promise<{ opened: boolean; granted?: boolean }>;
}

export const VideoVault = registerPlugin<NativeVaultPlugin>('VideoVault');

export interface ActiveVaultTransfer {
  type: 'hide' | 'unhide';
  videoId?: string;
  title: string;
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  isFinalizing: boolean;
  transferMethod?: 'RENAME' | 'FILE_CHANNEL' | 'UNKNOWN';
}

export function formatTransferSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  let str: string;
  if (i >= 3) {
    str = val.toFixed(2);
  } else if (i >= 2) {
    str = val >= 100 ? Math.round(val).toString() : val.toFixed(1);
  } else if (i >= 1) {
    str = Math.round(val).toString();
  } else {
    str = Math.round(val).toString();
  }
  str = str.replace(/\.00$/, '').replace(/(\.[0-9])0$/, '$1');
  return `${str} ${units[i]}`;
}

const VAULT_METADATA_KEY = 'vidora-vault-metadata';
const VAULT_EXCLUDED_IDS_KEY = 'vidora-vault-excluded-ids';
const WEB_PIN_HASH_KEY = 'vidora-vault-web-pin-hash';
const WEB_PIN_SALT_KEY = 'vidora-vault-web-pin-salt';
const WEB_BIOMETRIC_KEY = 'vidora-vault-web-biometric';

@Injectable({
  providedIn: 'root',
})
export class VaultService {
  private readonly router = inject(Router);
  private readonly libraryService = inject(LibraryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly historyService = inject(HistoryService);

  // Authentication State
  readonly isUnlocked = signal(false);
  readonly hasPinConfigured = signal(false);
  readonly biometricAvailable = signal(false);
  readonly biometricEnabled = signal(false);

  // Vault Items State
  private readonly vaultVideosSignal = signal<VaultVideo[]>(this.loadVaultMetadata());
  readonly vaultVideos = this.vaultVideosSignal.asReadonly();

  // Excluded public IDs cache (fast lookup for Library, History, Playlists)
  private readonly excludedIds = signal<Set<string>>(this.loadExcludedIds());

  // Real byte-level restoration & hide progress signals
  readonly unhideProgress = signal<{ percentage: number; bytesTransferred: number; totalBytes: number; title: string } | null>(null);
  readonly activeTransfer = signal<ActiveVaultTransfer | null>(null);

  isTransferring(videoId?: string): boolean {
    const current = this.activeTransfer();
    if (!current) return false;
    if (videoId && current.videoId && current.videoId !== videoId) return false;
    return true;
  }

  private isNavigatingToPlayer = false;

  constructor() {
    this.refreshPinStatus();
    this.refreshBiometricStatus();

    // Auto-lock when app moves to background or is minimized
    try {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          this.lock();
        }
      });
    } catch {
      // Ignored on web
    }

    // Listen to native chunked progress events during large-file hide & unhide
    if (Capacitor.isNativePlatform()) {
      try {
        (VideoVault as any).addListener('vaultUnhideProgress', (data: any) => {
          if (data && typeof data.percentage === 'number') {
            this.activeTransfer.update((curr) => {
              if (!curr || curr.type !== 'unhide') return curr;
              return {
                ...curr,
                bytesTransferred: data.bytesTransferred ?? curr.bytesTransferred,
                totalBytes: data.totalBytes ?? curr.totalBytes,
                percentage: data.percentage,
                isFinalizing: !!data.isFinalizing || data.percentage >= 100,
                transferMethod: data.transferMethod ?? curr.transferMethod,
              };
            });
            this.unhideProgress.set({
              percentage: data.percentage,
              bytesTransferred: data.bytesTransferred || 0,
              totalBytes: data.totalBytes || 0,
              title: data.title || '',
            });
          }
        });

        (VideoVault as any).addListener('vaultHideProgress', (data: any) => {
          if (data && typeof data.percentage === 'number') {
            this.activeTransfer.update((curr) => {
              if (!curr || curr.type !== 'hide') return curr;
              return {
                ...curr,
                bytesTransferred: data.bytesTransferred ?? curr.bytesTransferred,
                totalBytes: data.totalBytes ?? curr.totalBytes,
                percentage: data.percentage,
                isFinalizing: !!data.isFinalizing || data.percentage >= 100,
                transferMethod: data.transferMethod ?? curr.transferMethod,
              };
            });
          }
        });
      } catch (err) {
        console.warn('Could not attach vault transfer listeners', err);
      }
    }
  }

  // =========================================================
  // LOCK / UNLOCK LIFECYCLE
  // =========================================================

  unlock(): void {
    this.isUnlocked.set(true);
  }

  lock(): void {
    this.isUnlocked.set(false);
  }

  markNavigatingToPlayer(): void {
    this.isNavigatingToPlayer = true;
  }

  checkRouteLeave(url: string): void {
    if (this.isNavigatingToPlayer) {
      this.isNavigatingToPlayer = false;
      return;
    }
    // If leaving vault route to anywhere other than player, auto-lock
    if (url !== '/vault' && url !== '/player') {
      this.lock();
    }
  }

  // =========================================================
  // PIN MANAGEMENT
  // =========================================================

  async refreshPinStatus(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.hasPin();
        const has = !!res?.hasPin;
        this.hasPinConfigured.set(has);
        return has;
      } catch {
        this.hasPinConfigured.set(false);
        return false;
      }
    } else {
      // Web fallback
      const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(WEB_PIN_HASH_KEY) : null;
      const has = !!stored;
      this.hasPinConfigured.set(has);
      return has;
    }
  }

  async setPin(pin: string): Promise<boolean> {
    const cleanPin = pin.trim();
    if (cleanPin.length < 4) return false;

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.setPin({ pin: cleanPin });
        if (res?.success) {
          this.hasPinConfigured.set(true);
          return true;
        }
        return false;
      } catch (e) {
        console.error('VaultService: Failed to set PIN', e);
        return false;
      }
    } else {
      // Web fallback using Web Crypto PBKDF2
      try {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const hash = await this.deriveWebPbkdf2(cleanPin, salt);
        localStorage.setItem(WEB_PIN_SALT_KEY, this.bufToHex(salt));
        localStorage.setItem(WEB_PIN_HASH_KEY, this.bufToHex(hash));
        this.hasPinConfigured.set(true);
        return true;
      } catch {
        return false;
      }
    }
  }

  async verifyPin(pin: string): Promise<boolean> {
    const cleanPin = pin.trim();
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.verifyPin({ pin: cleanPin });
        return !!res?.valid;
      } catch {
        return false;
      }
    } else {
      try {
        const saltHex = localStorage.getItem(WEB_PIN_SALT_KEY);
        const hashHex = localStorage.getItem(WEB_PIN_HASH_KEY);
        if (!saltHex || !hashHex) return false;
        const salt = this.hexToBuf(saltHex);
        const expectedHash = this.hexToBuf(hashHex);
        const candidateHash = await this.deriveWebPbkdf2(cleanPin, salt);
        return this.constantTimeCompare(expectedHash, candidateHash);
      } catch {
        return false;
      }
    }
  }

  async changePin(oldPin: string, newPin: string): Promise<boolean> {
    const cleanOld = oldPin.trim();
    const cleanNew = newPin.trim();
    if (cleanNew.length < 4) return false;

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.changePin({ oldPin: cleanOld, newPin: cleanNew });
        return !!res?.success;
      } catch {
        return false;
      }
    } else {
      const isValid = await this.verifyPin(cleanOld);
      if (!isValid) return false;
      return await this.setPin(cleanNew);
    }
  }

  // =========================================================
  // BIOMETRIC MANAGEMENT
  // =========================================================

  async refreshBiometricStatus(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.checkBiometricSupport();
        this.biometricAvailable.set(!!res?.supported && !!res?.enrolled);
        this.biometricEnabled.set(!!res?.enabled);
      } catch {
        this.biometricAvailable.set(false);
        this.biometricEnabled.set(false);
      }
    } else {
      this.biometricAvailable.set(false);
      this.biometricEnabled.set(false);
    }
  }

  async setBiometricEnabled(enabled: boolean): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.setBiometricEnabled({ enabled });
        if (res?.success) {
          this.biometricEnabled.set(enabled);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    } else {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(WEB_BIOMETRIC_KEY, enabled ? 'true' : 'false');
      }
      this.biometricEnabled.set(enabled);
      return true;
    }
  }

  async authenticateBiometric(options?: { title?: string; subtitle?: string }): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.authenticateBiometric({
          title: options?.title || 'Unlock Private Vault',
          subtitle: options?.subtitle || 'Use fingerprint or face unlock',
        });
        return !!res?.success;
      } catch {
        return false;
      }
    }
    return false;
  }

  // =========================================================
  // STORAGE ACCESS (ALL FILES ACCESS FOR CLEAN REMOVAL)
  // =========================================================

  async checkStorageAccess(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return true;
    try {
      const res = await VideoVault.checkStorageAccess();
      return !!res?.granted;
    } catch {
      return true;
    }
  }

  async requestStorageAccess(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await VideoVault.requestStorageAccess();
    } catch (err) {
      console.error('Failed to request storage access', err);
    }
  }

  // =========================================================
  // HIDE VIDEO (TRANSACTIONAL & SAFE)
  // =========================================================

  async hideVideo(video: Video): Promise<{ success: boolean; vaultVideo?: VaultVideo; error?: string }> {
    if (!video || (!video.src && !video.nativeUri)) {
      return { success: false, error: 'Invalid video' };
    }

    const title = video.title || 'Untitled video';
    const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
    const uri = video.nativeUri || video.src;
    const path = video.filePath || '';
    const size = video.size || 0;
    const mimeType = video.mimeType || 'video/mp4';
    const folderName = video.folderName || 'Movies';
    const folderPath = video.folderPath || '';

    // Snapshot restore state before video is hidden
    const curVideos = this.libraryService.libraryVideos();
    const originalIndex = curVideos.findIndex(
      (v) => v.id === video.id || v.nativeUri === video.nativeUri || (video.filePath && v.filePath === video.filePath)
    );
    const neighborBefore = originalIndex > 0 ? curVideos[originalIndex - 1]?.id : undefined;
    const neighborAfter =
      originalIndex >= 0 && originalIndex < curVideos.length - 1 ? curVideos[originalIndex + 1]?.id : undefined;

    const isFavorite = this.playlistService.isFavorite(video.id);
    const containingPlaylists = this.playlistService
      .playlists()
      .filter((p) => p.videos.some((v) => v.id === video.id || (v.filePath && v.filePath === video.filePath)))
      .map((p) => p.id);
    const histItem = this.historyService.getHistoryItem(video.id);

    const restoreState: VaultRestoreState = {
      originalId: video.id,
      originalTitle: video.title,
      originalIndex: originalIndex >= 0 ? originalIndex : 0,
      originalNeighborIdBefore: neighborBefore,
      originalNeighborIdAfter: neighborAfter,
      originalDateModified: video.dateModified || 0,
      originalDateAdded: video.dateAdded || 0,
      isFavorite,
      playlistIds: containingPlaylists,
      historyItem: histItem
        ? {
            currentTime: histItem.lastPosition,
            duration: histItem.duration,
            timestamp: histItem.timestamp,
            finished: histItem.finished,
          }
        : undefined,
      originalVideo: { ...video },
    };

    if (this.isTransferring(video.id)) {
      return { success: false, error: 'Transfer already in progress for this video' };
    }

    this.activeTransfer.set({
      type: 'hide',
      videoId: video.id,
      title: stripVideoExtension(video.title),
      bytesTransferred: 0,
      totalBytes: size || 0,
      percentage: 0,
      isFinalizing: false,
      transferMethod: 'UNKNOWN',
    });

    try {
      if (Capacitor.isNativePlatform()) {
        try {
          const hasAccess = await this.checkStorageAccess();
          if (!hasAccess) {
            const proceed = confirm(
              'All Files Access (Manage Storage) permission is required to safely hide videos and delete them from public storage.\n\nOpen Settings to allow permission?'
            );
            if (proceed) {
              await this.requestStorageAccess();
            }
            return {
              success: false,
              error: 'All Files Access permission is required to remove the video from public storage.',
            };
          }

          const res = await VideoVault.hideVideo({
            id: rawId,
            uri,
            path,
            title,
            size,
            mimeType,
            folderName,
            folderPath,
          });

          if (!res?.success || !res?.vaultId) {
            return { success: false, error: 'Vault file creation failed' };
          }

          let thumbSrc: string | undefined = undefined;
          if (res.thumbnail) {
            thumbSrc = Capacitor.convertFileSrc(res.thumbnail);
          } else if (video.thumbnail && !video.thumbnail.startsWith('data:')) {
            thumbSrc = video.thumbnail;
          }

          const vaultVideo: VaultVideo = {
            id: res.vaultId,
            title: stripVideoExtension(res.title),
            vaultPath: res.vaultPath,
            vaultUri: res.vaultUri,
            src: Capacitor.convertFileSrc(res.vaultUri),
            nativeUri: res.vaultUri,
            size: res.size,
            duration: video.duration,
            mimeType: res.mimeType || mimeType,
            originalId: video.id,
            originalUri: res.originalUri || uri,
            originalPath: res.originalPath || path,
            originalFolderName: res.originalFolderName || folderName,
            originalFolderPath: folderPath,
            originalDateModified: video.dateModified,
            originalDateAdded: video.dateAdded,
            restoreState,
            hiddenAt: res.hiddenAt || Date.now(),
            thumbnail: thumbSrc,
          };

          // PART A: STATE_REFRESH_START and END logging
          console.log('VIDORA_VAULT: STATE_REFRESH_START');
          // Update vault metadata
          this.addVaultVideoToState(vaultVideo);
          // Exclude public ID from discovery
          this.addExcludedId(video.id, uri, path);
          console.log('VIDORA_VAULT: STATE_REFRESH_END');

          return { success: true, vaultVideo };
        } catch (err: any) {
          console.error('VaultService: hideVideo failed', err);
          return { success: false, error: err?.message || 'Failed to safely hide video' };
        }
      } else {
        // Web fallback
        const vaultId = `vault_web_${Date.now()}`;
        const vaultVideo: VaultVideo = {
          id: vaultId,
          title: stripVideoExtension(video.title),
          vaultPath: `/vault/${vaultId}.vsafe`,
          vaultUri: video.src,
          src: video.src,
          nativeUri: video.nativeUri || video.src,
          size: video.size || 1024000,
          duration: video.duration,
          mimeType: video.mimeType || 'video/mp4',
          originalId: video.id,
          originalUri: video.nativeUri || video.src,
          originalPath: video.filePath || '',
          originalFolderName: video.folderName || 'Movies',
          originalFolderPath: video.folderPath || '',
          originalDateModified: video.dateModified,
          originalDateAdded: video.dateAdded,
          restoreState,
          hiddenAt: Date.now(),
          thumbnail: video.thumbnail,
        };

        this.addVaultVideoToState(vaultVideo);
        this.addExcludedId(video.id, video.nativeUri || video.src, video.filePath || '');
        return { success: true, vaultVideo };
      }
    } finally {
      this.activeTransfer.set(null);
    }
  }

  // =========================================================
  // UNHIDE VIDEO (RESTORE TO PUBLIC STORAGE)
  // =========================================================

  async unhideVideo(vaultVideo: VaultVideo): Promise<{
    success: boolean;
    restoredVideo?: Video;
    restoreState?: VaultRestoreState;
    error?: string;
  }> {
    if (!vaultVideo || !vaultVideo.id) {
      return { success: false, error: 'Invalid vault video' };
    }

    if (this.isTransferring(vaultVideo.id)) {
      return { success: false, error: 'Restoration already in progress for this video' };
    }

    this.activeTransfer.set({
      type: 'unhide',
      videoId: vaultVideo.id,
      title: stripVideoExtension(vaultVideo.title),
      bytesTransferred: 0,
      totalBytes: vaultVideo.size || 0,
      percentage: 0,
      isFinalizing: false,
      transferMethod: 'UNKNOWN',
    });

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.unhideVideo({
          vaultPath: vaultVideo.vaultPath,
          originalPath: vaultVideo.originalPath,
          originalFolderName: vaultVideo.originalFolderName,
          originalDateModified: vaultVideo.originalDateModified || vaultVideo.restoreState?.originalDateModified,
          title: vaultVideo.title,
          mimeType: vaultVideo.mimeType,
        });

        if (!res?.success) {
          return { success: false, error: 'Failed to restore video' };
        }

        const restoredVideo: Video = {
          id: vaultVideo.originalId || `restored-${Date.now()}`,
          title: stripVideoExtension(vaultVideo.title),
          src: Capacitor.convertFileSrc(res.restoredUri),
          nativeUri: res.restoredUri,
          filePath: res.restoredPath,
          duration: vaultVideo.duration,
          size: vaultVideo.size,
          mimeType: vaultVideo.mimeType,
          folderName: vaultVideo.originalFolderName || 'Movies',
          folderPath: vaultVideo.originalFolderPath || '',
          category: vaultVideo.originalFolderName || 'Movies',
          dateModified: vaultVideo.originalDateModified || vaultVideo.restoreState?.originalDateModified,
          dateAdded: vaultVideo.originalDateAdded || vaultVideo.restoreState?.originalDateAdded,
          thumbnail: vaultVideo.thumbnail,
        };

        // PART A: STATE_REFRESH_START and END logging
        console.log('VIDORA_VAULT: STATE_REFRESH_START');
        // Remove from vault
        this.removeVaultVideoFromState(vaultVideo.id);
        // Clear exclusion so it reappears in Library, Playlists, etc.
        this.removeExcludedId(vaultVideo.originalId, vaultVideo.originalUri, vaultVideo.originalPath);
        console.log('VIDORA_VAULT: STATE_REFRESH_END');

        return { success: true, restoredVideo, restoreState: vaultVideo.restoreState };
      } catch (err: any) {
        console.error('VaultService: unhideVideo failed', err);
        return { success: false, error: err?.message || 'Failed to restore video' };
      } finally {
        this.unhideProgress.set(null);
        this.activeTransfer.set(null);
      }
    } else {
      try {
        // Web fallback
        const restoredVideo: Video = {
          id: vaultVideo.originalId || `web-${Date.now()}`,
          title: vaultVideo.title,
          src: vaultVideo.src,
          nativeUri: vaultVideo.nativeUri,
          duration: vaultVideo.duration,
          size: vaultVideo.size,
          mimeType: vaultVideo.mimeType,
          folderName: vaultVideo.originalFolderName,
          folderPath: vaultVideo.originalFolderPath,
          category: vaultVideo.originalFolderName,
          dateModified: vaultVideo.originalDateModified || vaultVideo.restoreState?.originalDateModified,
          dateAdded: vaultVideo.originalDateAdded || vaultVideo.restoreState?.originalDateAdded,
          thumbnail: vaultVideo.thumbnail,
        };

        this.removeVaultVideoFromState(vaultVideo.id);
        this.removeExcludedId(vaultVideo.originalId, vaultVideo.originalUri, vaultVideo.originalPath);
        return { success: true, restoredVideo, restoreState: vaultVideo.restoreState };
      } finally {
        this.activeTransfer.set(null);
      }
    }
  }

  // =========================================================
  // DELETE VAULT VIDEO PERMANENTLY
  // =========================================================

  async deletePermanently(vaultVideo: VaultVideo): Promise<boolean> {
    if (!vaultVideo) return false;

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await VideoVault.deleteVaultVideo({ vaultPath: vaultVideo.vaultPath });
        if (res?.success) {
          this.removeVaultVideoFromState(vaultVideo.id);
          this.removeExcludedId(vaultVideo.originalId, vaultVideo.originalUri, vaultVideo.originalPath);
          return true;
        }
        return false;
      } catch (err) {
        console.error('VaultService: deletePermanently failed', err);
        return false;
      }
    } else {
      this.removeVaultVideoFromState(vaultVideo.id);
      this.removeExcludedId(vaultVideo.originalId, vaultVideo.originalUri, vaultVideo.originalPath);
      return true;
    }
  }

  // =========================================================
  // EXCLUSION SET MANAGEMENT (FOR DISCOVERY FILTERING)
  // =========================================================

  getExcludedIds(): Set<string> {
    return this.excludedIds();
  }

  isExcluded(id?: string, uri?: string, path?: string): boolean {
    const set = this.excludedIds();
    if (id && (set.has(id) || set.has(`device-${id}`))) return true;
    if (uri && set.has(uri)) return true;
    if (path && (set.has(path) || path.includes('.vidora_vault') || path.endsWith('.vsafe'))) return true;
    return false;
  }

  private addExcludedId(id?: string, uri?: string, path?: string): void {
    this.excludedIds.update((set) => {
      const next = new Set(set);
      if (id) {
        next.add(id);
        if (!id.startsWith('device-')) next.add(`device-${id}`);
      }
      if (uri) next.add(uri);
      if (path) next.add(path);
      this.persistExcludedIds(next);
      return next;
    });
  }

  private removeExcludedId(id?: string, uri?: string, path?: string): void {
    this.excludedIds.update((set) => {
      const next = new Set(set);
      if (id) {
        next.delete(id);
        next.delete(`device-${id}`);
      }
      if (uri) next.delete(uri);
      if (path) next.delete(path);
      this.persistExcludedIds(next);
      return next;
    });
  }

  private loadExcludedIds(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      const raw = localStorage.getItem(VAULT_EXCLUDED_IDS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr) : new Set();
    } catch {
      return new Set();
    }
  }

  private persistExcludedIds(set: Set<string>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(VAULT_EXCLUDED_IDS_KEY, JSON.stringify(Array.from(set)));
    } catch {}
  }

  // =========================================================
  // METADATA STATE MANAGEMENT
  // =========================================================

  private addVaultVideoToState(video: VaultVideo): void {
    this.vaultVideosSignal.update((current) => {
      const filtered = current.filter((v) => v.id !== video.id);
      const updated = [video, ...filtered];
      this.persistVaultMetadata(updated);
      return updated;
    });
  }

  private removeVaultVideoFromState(vaultId: string): void {
    this.vaultVideosSignal.update((current) => {
      const updated = current.filter((v) => v.id !== vaultId);
      this.persistVaultMetadata(updated);
      return updated;
    });
  }

  private loadVaultMetadata(): VaultVideo[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(VAULT_METADATA_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.map((item: VaultVideo) => ({
        ...item,
        title: stripVideoExtension(item.title),
        src: Capacitor.isNativePlatform() && item.vaultUri ? Capacitor.convertFileSrc(item.vaultUri) : item.src,
      }));
    } catch {
      return [];
    }
  }

  private persistVaultMetadata(videos: VaultVideo[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(VAULT_METADATA_KEY, JSON.stringify(videos));
    } catch {}
  }

  // Convert VaultVideo to standard Video for Media3 player
  toPlayerVideo(vaultVideo: VaultVideo): Video {
    return {
      id: vaultVideo.id,
      title: vaultVideo.title,
      src: vaultVideo.src,
      nativeUri: vaultVideo.nativeUri,
      filePath: vaultVideo.vaultPath,
      size: vaultVideo.size,
      duration: vaultVideo.duration,
      mimeType: vaultVideo.mimeType,
      folderName: 'Private Vault',
      category: 'Private Vault',
      thumbnail: vaultVideo.thumbnail,
    };
  }

  // =========================================================
  // CRYPTO HELPERS (WEB FALLBACK)
  // =========================================================

  private async deriveWebPbkdf2(pin: string, salt: Uint8Array): Promise<Uint8Array> {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(pin),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt as any,
        iterations: 10000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return new Uint8Array(bits);
  }

  private constantTimeCompare(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff === 0;
  }

  private bufToHex(buf: Uint8Array): string {
    return Array.from(buf).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  private hexToBuf(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
    }
    return bytes;
  }
}
