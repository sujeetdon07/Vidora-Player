import {
  Injectable,
  inject,
  signal,
} from '@angular/core';

import {
  Capacitor,
  registerPlugin,
  WebPlugin,
} from '@capacitor/core';
import { App } from '@capacitor/app';

import { Video } from '../models/video';
import { PlaylistService } from './playlist';
import { HistoryService } from './history';
import type { VaultRestoreState } from './vault';

interface NativeVideo {
  id: string;
  name: string;
  uri: string;
  duration?: number;
  size?: number;
  width?: number;
  height?: number;
  mimeType?: string;
  path?: string;
  filePath?: string;
  category?: string;
  folderName?: string;
  folderPath?: string;
  dateModified?: number;
  dateAdded?: number;
  thumbnail?: string;
}

interface VideoScannerPlugin {
  scanVideos(): Promise<{
    videos: NativeVideo[];
    count: number;
  }>;
  getVideoThumbnail(options: { id: string; uri: string; duration?: number }): Promise<{ thumbnail: string }>;
  deleteVideoFile(options: { id: string; uri?: string; path?: string }): Promise<{ success: boolean; deleted: boolean }>;
  deleteVideoFiles(options: { videos: Array<{ id: string; uri?: string; path?: string }> }): Promise<{ success: boolean; count: number }>;
  shareVideoFile(options: { uri?: string; path?: string; title?: string; mimeType?: string; dialogTitle?: string }): Promise<{ success: boolean }>;
  shareVideoFiles(options: { videos: Array<{ uri?: string; path?: string; title?: string; mimeType?: string }>; dialogTitle?: string }): Promise<{ success: boolean; count: number }>;
  renameVideoFile(options: { id?: string; uri?: string; path?: string; newTitle: string }): Promise<{
    success: boolean;
    renamed: boolean;
    newTitle: string;
    newDisplayName?: string;
    newPath?: string;
    newUri?: string;
    error?: string;
  }>;
  renameFolder(options: {
    oldFolderName: string;
    newFolderName: string;
    folderPath?: string;
    videos?: Array<{ id: string; uri?: string; path?: string }>;
  }): Promise<{
    success: boolean;
    physicalRenamed?: boolean;
    newFolderPath?: string;
    updatedCount?: number;
    error?: string;
  }>;
  moveVideoFiles(options: {
    videos: Array<{ id: string; uri?: string; path?: string }>;
    targetFolderName: string;
    targetFolderPath?: string;
  }): Promise<{
    success: boolean;
    count?: number;
    movedVideos?: Array<{ id: string; oldPath: string; newPath: string; targetFolder: string }>;
    error?: string;
  }>;
  copyVideoFiles(options: {
    videos: Array<{ id: string; uri?: string; path?: string }>;
    targetFolderName: string;
    targetFolderPath?: string;
  }): Promise<{
    success: boolean;
    count?: number;
    copiedVideos?: Array<{ originalId: string; newPath: string; newTitle: string; targetFolder: string; size?: number }>;
    error?: string;
  }>;
  deleteFolder(options: {
    folderName?: string;
    folderPath?: string;
    videos?: Array<{ id: string; uri?: string; path?: string }>;
  }): Promise<{
    success: boolean;
    deletedVideosCount?: number;
    folderDeleted?: boolean;
    error?: string;
  }>;
  checkPermissions(): Promise<{
    state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' | 'UNAVAILABLE';
    granted: boolean;
    isPartial: boolean;
    permanentlyDenied?: boolean;
    canSelectMore?: boolean;
  }>;
  requestVideoPermission(options?: { openSettingsIfBlocked?: boolean }): Promise<{
    state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' | 'UNAVAILABLE';
    granted: boolean;
    isPartial: boolean;
    permanentlyDenied?: boolean;
    canSelectMore?: boolean;
    openedSettings?: boolean;
  }>;
  openAppSettings(): Promise<{ opened: boolean }>;
  checkStorageAccess(): Promise<{ granted: boolean; apiLevel?: number }>;
  requestStorageAccess(): Promise<{ opened: boolean; granted?: boolean }>;
  moveToTrash(options: {
    id?: string;
    uri?: string;
    path?: string;
    title?: string;
    folderName?: string;
    folderPath?: string;
  }): Promise<{
    success: boolean;
    trashId: string;
    trashPath: string;
    trashUri: string;
    originalPath: string;
    originalUri: string;
    originalFolderName: string;
    originalFolderPath: string;
    size: number;
  }>;
  moveBatchToTrash(options: {
    videos: Array<{
      id?: string;
      uri?: string;
      path?: string;
      folderName?: string;
      folderPath?: string;
    }>;
  }): Promise<{
    success: boolean;
    count: number;
    trashedVideos: Array<{
      id: string;
      trashId: string;
      trashPath: string;
      trashUri: string;
      originalPath: string;
      originalUri: string;
      originalFolderName: string;
      originalFolderPath: string;
      size: number;
    }>;
  }>;
  restoreFromTrash(options: {
    trashPath: string;
    originalPath?: string;
    originalFolderName?: string;
    originalFolderPath?: string;
    title?: string;
  }): Promise<{
    success: boolean;
    restoredPath: string;
    restoredUri: string;
  }>;
  restoreBatchFromTrash(options: {
    items: Array<{
      id?: string;
      trashPath: string;
      originalPath?: string;
      originalFolderName?: string;
      originalFolderPath?: string;
    }>;
  }): Promise<{
    success: boolean;
    count: number;
    restoredVideos: Array<{
      id: string;
      restoredPath: string;
      restoredUri: string;
    }>;
  }>;
  emptyTrash(): Promise<{ success: boolean; count: number }>;
  addListener(eventName: 'mediaStoreChanged', listenerFunc: (data: any) => void): Promise<any>;
}

class VideoScannerWeb extends WebPlugin implements VideoScannerPlugin {
  async scanVideos(): Promise<{ videos: NativeVideo[]; count: number }> {
    return { videos: [], count: 0 };
  }
  async getVideoThumbnail(_options: { id: string; uri: string; duration?: number }): Promise<{ thumbnail: string }> {
    return { thumbnail: '' };
  }
  async deleteVideoFile(_options: { id: string; uri?: string; path?: string }): Promise<{ success: boolean; deleted: boolean }> {
    return { success: true, deleted: true };
  }
  async deleteVideoFiles(_options: { videos: Array<{ id: string; uri?: string; path?: string }> }): Promise<{ success: boolean; count: number }> {
    return { success: true, count: 0 };
  }
  async shareVideoFile(_options: { uri?: string; path?: string; title?: string; mimeType?: string; dialogTitle?: string }): Promise<{ success: boolean }> {
    return { success: true };
  }
  async shareVideoFiles(_options: { videos: Array<{ uri?: string; path?: string; title?: string; mimeType?: string }>; dialogTitle?: string }): Promise<{ success: boolean; count: number }> {
    return { success: true, count: 0 };
  }
  async renameVideoFile(options: { id?: string; uri?: string; path?: string; newTitle: string }): Promise<{
    success: boolean;
    renamed: boolean;
    newTitle: string;
    newDisplayName?: string;
    newPath?: string;
    newUri?: string;
    error?: string;
  }> {
    return { success: true, renamed: true, newTitle: options.newTitle };
  }
  async renameFolder(_options: {
    oldFolderName: string;
    newFolderName: string;
    folderPath?: string;
    videos?: Array<{ id: string; uri?: string; path?: string }>;
  }): Promise<{
    success: boolean;
    physicalRenamed?: boolean;
    newFolderPath?: string;
    updatedCount?: number;
    error?: string;
  }> {
    return { success: true, physicalRenamed: true, updatedCount: 0 };
  }
  async moveVideoFiles(_options: {
    videos: Array<{ id: string; uri?: string; path?: string }>;
    targetFolderName: string;
    targetFolderPath?: string;
  }): Promise<{
    success: boolean;
    count?: number;
    movedVideos?: Array<{ id: string; oldPath: string; newPath: string; targetFolder: string }>;
    error?: string;
  }> {
    return { success: true, count: 0, movedVideos: [] };
  }
  async copyVideoFiles(_options: {
    videos: Array<{ id: string; uri?: string; path?: string }>;
    targetFolderName: string;
    targetFolderPath?: string;
  }): Promise<{
    success: boolean;
    count?: number;
    copiedVideos?: Array<{ originalId: string; newPath: string; newTitle: string; targetFolder: string; size?: number }>;
    error?: string;
  }> {
    return { success: true, count: 0, copiedVideos: [] };
  }
  async deleteFolder(_options: {
    folderName?: string;
    folderPath?: string;
    videos?: Array<{ id: string; uri?: string; path?: string }>;
  }): Promise<{
    success: boolean;
    deletedVideosCount?: number;
    folderDeleted?: boolean;
    error?: string;
  }> {
    return { success: true, deletedVideosCount: 0, folderDeleted: true };
  }
  async checkPermissions(): Promise<{
    state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' | 'UNAVAILABLE';
    granted: boolean;
    isPartial: boolean;
    permanentlyDenied?: boolean;
    canSelectMore?: boolean;
  }> {
    return { state: 'GRANTED_FULL', granted: true, isPartial: false, permanentlyDenied: false, canSelectMore: false };
  }
  async requestVideoPermission(): Promise<{
    state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' | 'UNAVAILABLE';
    granted: boolean;
    isPartial: boolean;
    permanentlyDenied?: boolean;
    canSelectMore?: boolean;
    openedSettings?: boolean;
  }> {
    return { state: 'GRANTED_FULL', granted: true, isPartial: false, permanentlyDenied: false, canSelectMore: false };
  }
  async openAppSettings(): Promise<{ opened: boolean }> {
    return { opened: true };
  }
  async checkStorageAccess(): Promise<{ granted: boolean; apiLevel?: number }> {
    return { granted: true, apiLevel: 33 };
  }
  async requestStorageAccess(): Promise<{ opened: boolean; granted?: boolean }> {
    return { opened: true, granted: true };
  }
  async moveToTrash(_options: any): Promise<any> {
    return {
      success: true,
      trashId: '',
      trashPath: '',
      trashUri: '',
      originalPath: '',
      originalUri: '',
      originalFolderName: '',
      originalFolderPath: '',
      size: 0,
    };
  }
  async moveBatchToTrash(_options: any): Promise<any> {
    return {
      success: true,
      count: 0,
      trashedVideos: [],
    };
  }
  async restoreFromTrash(_options: any): Promise<any> {
    return {
      success: true,
      restoredPath: '',
      restoredUri: '',
    };
  }
  async restoreBatchFromTrash(_options: any): Promise<any> {
    return {
      success: true,
      count: 0,
      restoredVideos: [],
    };
  }
  async emptyTrash(): Promise<{ success: boolean; count: number }> {
    return { success: true, count: 0 };
  }
}

export const VideoScanner = registerPlugin<VideoScannerPlugin>('VideoScanner', {
  web: () => new VideoScannerWeb(),
});

export function stripVideoExtension(title?: string): string {
  if (!title) return '';
  return title.replace(/\.(mp4|mkv|avi|mov|webm|flv|3gp|wmv|m4v|ts|vob|mpg|mpeg|m2ts|divx|ogv)$/i, '').trim();
}

/**
 * Segment-aware folder normalization prioritizing WhatsApp Business before regular WhatsApp.
 * Maps:
 * - com.whatsapp.w4b / WhatsApp Business / WhatsApp Business Video -> 'WhatsApp Business'
 * - com.whatsapp / WhatsApp/Media / WhatsApp Video -> 'WhatsApp'
 */
export function normalizeFolderName(folderName?: string, path?: string): string {
  const normName = (folderName || '').trim();
  const normPath = (path || '').replace(/\\/g, '/').trim().toLowerCase();
  const segments = normPath ? normPath.split(/\/+/).map((s) => s.trim()) : [];

  // Rule 2 & 4: WhatsApp Business detection MUST happen before regular WhatsApp.
  // Use exact/segment-aware matching for com.whatsapp.w4b, WhatsApp Business, WhatsApp Business Video.
  const isBusinessBucket =
    normName.toLowerCase() === 'whatsapp business' ||
    normName.toLowerCase() === 'whatsapp business video';

  const isBusinessSegment = segments.some(
    (s) => s === 'com.whatsapp.w4b' || s === 'whatsapp business' || s === 'whatsapp business video'
  );

  const isBusinessPath =
    normPath.includes('whatsapp business/media') ||
    normPath.includes('/com.whatsapp.w4b/') ||
    normPath.startsWith('com.whatsapp.w4b/') ||
    normPath.endsWith('/com.whatsapp.w4b');

  if (isBusinessBucket || isBusinessSegment || isBusinessPath) {
    return 'WhatsApp Business';
  }

  // Rule 3 & 5: Regular WhatsApp detection using segment-aware matching.
  // Do NOT use a broad path.contains("com.whatsapp") condition.
  // Match com.whatsapp, WhatsApp/Media, WhatsApp Video exclusively to WhatsApp.
  const isRegularBucket =
    normName.toLowerCase() === 'whatsapp' ||
    normName.toLowerCase() === 'whatsapp video';

  const isRegularSegment = segments.some(
    (s) => s === 'com.whatsapp' || s === 'whatsapp video'
  );

  const isRegularPath =
    (normPath.includes('whatsapp/media') && !normPath.includes('whatsapp business')) ||
    ((normPath.includes('/com.whatsapp/') || normPath.startsWith('com.whatsapp/') || normPath.endsWith('/com.whatsapp')) &&
      !normPath.includes('com.whatsapp.w4b'));

  if (isRegularBucket || isRegularSegment || isRegularPath) {
    return 'WhatsApp';
  }

  return normName ? normName : 'Other';
}

const LIBRARY_STORAGE_KEY = 'vidora-video-library';
const LEGACY_LIBRARY_STORAGE_KEY = 'chaupal-video-library';

@Injectable({
  providedIn: 'root',
})
export class LibraryService {
  private readonly playlistService = inject(PlaylistService);
  private readonly historyService = inject(HistoryService);

  // Cache-first signal: loads immediately from local storage for fast startup
  private readonly videos = signal<Video[]>(this.loadFromStorage());

  readonly libraryVideos = this.videos.asReadonly();
  readonly isScanning = signal(false);
  readonly videoPermissionState = signal<'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED'>('GRANTED_FULL');
  readonly videoPermPermanentlyDenied = signal(false);
  readonly videoPermCanSelectMore = signal(false);

  private static readonly SCAN_COOLDOWN_MS = 10_000;

  private debounceTimer: any = null;
  private isScanPending = false;
  private lastScanCompletedAt = 0;
  private isGeneratingThumbnails = false;

  private readonly restoredOverrides = new Map<string, VaultRestoreState>();

  registerRestoreOverride(video: Video, state: VaultRestoreState): void {
    if (state.originalId) {
      this.restoredOverrides.set(state.originalId, state);
    }
    if (video.id) {
      this.restoredOverrides.set(video.id, state);
    }
    if (video.filePath) {
      this.restoredOverrides.set(video.filePath.trim().toLowerCase(), state);
    }
    if (state.originalVideo?.filePath) {
      this.restoredOverrides.set(state.originalVideo.filePath.trim().toLowerCase(), state);
    }
    if (video.title) {
      this.restoredOverrides.set(video.title.trim().toLowerCase(), state);
    }
  }

  getRestoreOverride(filePath?: string, name?: string, id?: string): VaultRestoreState | undefined {
    if (id && this.restoredOverrides.has(id)) {
      return this.restoredOverrides.get(id);
    }
    if (filePath) {
      const norm = filePath.trim().toLowerCase();
      if (this.restoredOverrides.has(norm)) {
        return this.restoredOverrides.get(norm);
      }
    }
    if (name) {
      const clean = stripVideoExtension(name).trim().toLowerCase();
      if (this.restoredOverrides.has(clean)) {
        return this.restoredOverrides.get(clean);
      }
    }
    return undefined;
  }

  constructor() {
    this.persist();

    // 1. Initial background synchronization with authoritative MediaStore
    setTimeout(() => {
      void this.scanDeviceVideos();
    }, 150);

    // 2. Synchronize whenever the app returns to the foreground / resumes
    try {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void this.handleForegroundResume();
        }
      });
    } catch {
      // Non-native / Web environment fallback
    }

    // 3. Real-time synchronization when MediaStore ContentObserver detects file changes
    try {
      void (VideoScanner as any).addListener('mediaStoreChanged', () => {
        this.scheduleDebouncedScan();
      });
    } catch {
      // Ignored on web
    }

    // 4. Background thumbnail generation for missing thumbnails
    setTimeout(() => void this.generateThumbnailsForMissing(), 2000);
  }

  private scheduleDebouncedScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.scanDeviceVideos(true);
    }, 800);
  }

  private getMockVideos(): Video[] {
    const nowSec = Math.floor(Date.now() / 1000);
    return [
      {
        id: 'web-1',
        title: 'Big Buck Bunny (Animation)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/BigBuckBunny.jpg',
        duration: 596,
        size: 158008300,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies',
        dateAdded: nowSec - 100,
        dateModified: nowSec - 100,
      },
      {
        id: 'web-2',
        title: 'Sintel (Fantasy Drama)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/Sintel.jpg',
        duration: 888,
        size: 243200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies',
        dateAdded: nowSec - 200,
        dateModified: nowSec - 200,
      },
      {
        id: 'web-3',
        title: 'Tears of Steel (Sci-Fi CGI)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/TearsOfSteel.jpg',
        duration: 734,
        size: 198000000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies',
        dateAdded: nowSec - 300,
        dateModified: nowSec - 300,
      },
      {
        id: 'web-4',
        title: "Elephant's Dream",
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ElephantsDream.jpg',
        duration: 653,
        size: 184000000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies',
        dateAdded: nowSec - 400,
        dateModified: nowSec - 400,
      },
      {
        id: 'web-5',
        title: 'For Bigger Blazes (Action Demo)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerBlazes.jpg',
        duration: 15,
        size: 4200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Downloads',
        folderPath: '/Downloads',
        category: 'Downloads',
        dateAdded: nowSec - 500,
        dateModified: nowSec - 500,
      },
      {
        id: 'web-6',
        title: 'For Bigger Escapes',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerEscapes.jpg',
        duration: 15,
        size: 4400000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Downloads',
        folderPath: '/Downloads',
        category: 'Downloads',
        dateAdded: nowSec - 600,
        dateModified: nowSec - 600,
      },
      {
        id: 'web-7',
        title: 'Subaru WRX STI Drift',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutback.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/SubaruOutback.jpg',
        duration: 10,
        size: 3200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Camera',
        folderPath: '/DCIM/Camera',
        category: 'Camera',
        dateAdded: nowSec - 700,
        dateModified: nowSec - 700,
      },
      {
        id: 'web-8',
        title: 'WhatsApp Viral Clip',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WeAreGoingOnBullrun.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/WeAreGoingOnBullrun.jpg',
        duration: 47,
        size: 12500000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'WhatsApp',
        folderPath: 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video',
        category: 'WhatsApp',
        dateAdded: nowSec - 800,
        dateModified: nowSec - 800,
      },
      {
        id: 'web-9',
        title: 'WhatsApp Business Showcase',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/VolkswagenGTIReview.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/VolkswagenGTIReview.jpg',
        duration: 45,
        size: 14200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'WhatsApp Business',
        folderPath: 'Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Video',
        category: 'WhatsApp Business',
        dateAdded: nowSec - 900,
        dateModified: nowSec - 900,
      },
      {
        id: 'web-10',
        title: 'Telegram Daily Video',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WhatCarCanYouGetForAGrand.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/WhatCarCanYouGetForAGrand.jpg',
        duration: 30,
        size: 8500000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Telegram',
        folderPath: '/Telegram/Telegram Video',
        category: 'Telegram',
        dateAdded: nowSec - 1000,
        dateModified: nowSec - 1000,
      },
    ];
  }

  /**
   * Authoritative background MediaStore synchronization.
   * Reconciles physical device state against the cache:
   * - Detects new folders and videos
   * - Removes deleted folders and videos
   * - Preserves cached thumbnails and watch metrics
   * - Never blocks UI or touches router navigation history
   */
  private async handleForegroundResume(): Promise<void> {
    const prevState = this.videoPermissionState();
    const prevCount = this.videos().length;
    await this.refreshVideoPermissionState();
    const nextState = this.videoPermissionState();
    // Force immediate scan if user just returned from App Settings or selected more media
    const permissionImproved =
      prevState !== nextState ||
      (prevState === 'GRANTED_PARTIAL' && nextState === 'GRANTED_PARTIAL' && prevCount === 0);
    await this.scanDeviceVideos(permissionImproved);
  }

  async refreshVideoPermissionState(): Promise<'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED'> {
    if (!Capacitor.isNativePlatform()) {
      this.videoPermissionState.set('GRANTED_FULL');
      this.videoPermPermanentlyDenied.set(false);
      this.videoPermCanSelectMore.set(false);
      return 'GRANTED_FULL';
    }
    try {
      const res = await VideoScanner.checkPermissions();
      const state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' =
        res?.state === 'GRANTED_PARTIAL'
          ? 'GRANTED_PARTIAL'
          : res?.state === 'GRANTED_FULL'
            ? 'GRANTED_FULL'
            : 'DENIED';
      this.videoPermissionState.set(state);
      this.videoPermPermanentlyDenied.set(Boolean(res?.permanentlyDenied));
      this.videoPermCanSelectMore.set(Boolean(res?.canSelectMore ?? (state === 'GRANTED_PARTIAL')));
      return state;
    } catch {
      return this.videoPermissionState();
    }
  }

  async manageVideoPermission(openSettings = false): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return true;
    try {
      if (openSettings) {
        await VideoScanner.openAppSettings();
        return false;
      }
      const res = await VideoScanner.requestVideoPermission({ openSettingsIfBlocked: true });
      const state: 'GRANTED_FULL' | 'GRANTED_PARTIAL' | 'DENIED' =
        res?.state === 'GRANTED_PARTIAL'
          ? 'GRANTED_PARTIAL'
          : res?.state === 'GRANTED_FULL'
            ? 'GRANTED_FULL'
            : 'DENIED';
      this.videoPermissionState.set(state);
      this.videoPermPermanentlyDenied.set(Boolean(res?.permanentlyDenied));
      this.videoPermCanSelectMore.set(Boolean(res?.canSelectMore ?? (state === 'GRANTED_PARTIAL')));
      if (state !== 'DENIED') {
        await this.scanDeviceVideos(true);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  protected fetchNativeVideos(): Promise<{ videos: NativeVideo[]; count: number }> {
    return VideoScanner.scanVideos();
  }

  async scanDeviceVideos(force = false): Promise<Video[]> {
    if (!force && this.videos().length > 0 && Date.now() - this.lastScanCompletedAt < LibraryService.SCAN_COOLDOWN_MS) {
      return this.videos();
    }
    if (this.isScanning()) {
      this.isScanPending = true;
      return this.videos();
    }

    this.isScanning.set(true);

    // If running on web without native platform, provide mock videos if empty
    if (Capacitor.getPlatform() === 'web') {
      try {
        if (!this.videos().length) {
          const mockVideos = this.getMockVideos();
          this.videos.set(mockVideos);
          this.persist();
          setTimeout(() => void this.generateThumbnailsForMissing(), 100);
          return mockVideos;
        }
        return this.videos();
      } finally {
        this.isScanning.set(false);
      }
    }

    try {
      const result = await this.fetchNativeVideos();
      void this.refreshVideoPermissionState();

      if (!result?.videos) {
        return this.videos();
      }

      // Existing cached videos mapped by ID and URI to preserve thumbnails
      const cachedMap = new Map<string, Video>();
      for (const v of this.videos()) {
        cachedMap.set(v.id, v);
        if (v.nativeUri) {
          cachedMap.set(v.nativeUri, v);
        }
      }

      const trashedIds = this.getTrashedIds();
      const vaultExcludedIds = this.getVaultExcludedIds();
      const validNativeVideos = result.videos.filter(
        (nv) =>
          !!nv?.uri &&
          !trashedIds.has(`device-${nv.id}`) &&
          !trashedIds.has(nv.id) &&
          !trashedIds.has(nv.uri) &&
          !vaultExcludedIds.has(`device-${nv.id}`) &&
          !vaultExcludedIds.has(nv.id) &&
          !vaultExcludedIds.has(nv.uri) &&
          (!nv.path || (!vaultExcludedIds.has(nv.path) && !nv.path.includes('.vidora_vault') && !nv.path.endsWith('.vsafe') && !nv.path.includes('.vidora_trash') && !nv.path.includes('.chaupal_trash'))) &&
          (!nv.filePath || (!vaultExcludedIds.has(nv.filePath) && !nv.filePath.includes('.vidora_vault') && !nv.filePath.endsWith('.vsafe') && !nv.filePath.includes('.vidora_trash') && !nv.filePath.includes('.chaupal_trash'))) &&
          (!nv.name || (!nv.name.endsWith('.vsafe') && !nv.name.startsWith('trash_')))
      );

      // Rule 7 & Deduplication: Deduplicate validNativeVideos by ID, URI, and physical file path
      const seenUris = new Set<string>();
      const seenIds = new Set<string>();
      const seenFilePaths = new Set<string>();
      const uniqueVideos: NativeVideo[] = [];

      for (const nv of validNativeVideos) {
        if (!nv?.uri) continue;
        const normId = `device-${nv.id}`.trim();
        const normUri = nv.uri.trim();
        // Deduplicate physical file path ONLY when it is an individual file path.
        // NEVER deduplicate by folderPath because all videos in the same folder share the same folderPath!
        const normFilePath = (nv.filePath || nv.path || '').trim().toLowerCase();

        if (seenIds.has(normId) || seenUris.has(normUri)) {
          continue;
        }
        if (normFilePath && seenFilePaths.has(normFilePath)) {
          continue;
        }

        seenIds.add(normId);
        seenUris.add(normUri);
        if (normFilePath) {
          seenFilePaths.add(normFilePath);
        }
        uniqueVideos.push(nv);
      }

      // Reconcile: authoritative list built directly from current MediaStore query
      const restoredVideoActions: Array<() => void> = [];

      const reconciledVideos: Video[] = uniqueVideos.map((nv) => {
        const normFilePath = (nv.filePath || nv.path || '').trim().toLowerCase();
        const override = this.getRestoreOverride(normFilePath, nv.name, `device-${nv.id}`);
        const id = override?.originalId || `device-${nv.id}`;
        const existing = cachedMap.get(id) || cachedMap.get(nv.uri);

        const rawFolder = nv.folderName && nv.folderName.trim()
          ? nv.folderName.trim()
          : this.extractFolderName(nv.folderPath || nv.path || '');
        const folderName = normalizeFolderName(rawFolder, nv.folderPath || nv.path || '');

        let thumbUrl: string | undefined = undefined;
        if (nv.thumbnail) {
          thumbUrl = Capacitor.convertFileSrc(nv.thumbnail);
        } else if (existing?.thumbnail && !existing.thumbnail.startsWith('data:')) {
          thumbUrl = existing.thumbnail;
        }

        const resolvedFilePath = (nv.filePath || nv.path || existing?.filePath || '').trim();

        const videoObj: Video = {
          id,
          title: stripVideoExtension(nv.name || existing?.title || 'Untitled video'),
          src: Capacitor.convertFileSrc(nv.uri),
          nativeUri: nv.uri,
          duration: nv.duration ? nv.duration / 1000 : existing?.duration,
          size: nv.size || existing?.size,
          width: nv.width || existing?.width,
          height: nv.height || existing?.height,
          mimeType: nv.mimeType || existing?.mimeType || 'video/mp4',
          category: folderName,
          folderName,
          folderPath: nv.folderPath || existing?.folderPath || '',
          filePath: resolvedFilePath,
          dateModified: override?.originalDateModified ?? nv.dateModified,
          dateAdded: override?.originalDateAdded ?? nv.dateAdded,
          thumbnail: thumbUrl,
        };

        if (override) {
          restoredVideoActions.push(() => {
            if (override.isFavorite) {
              this.playlistService.addToFavorites(videoObj);
            }
            if (override.playlistIds && override.playlistIds.length > 0) {
              for (const pId of override.playlistIds) {
                this.playlistService.addVideoToPlaylist(pId, videoObj);
              }
            }
            if (override.historyItem) {
              this.historyService.saveProgress(videoObj, override.historyItem.currentTime, override.historyItem.duration);
            }
          });
        }

        return videoObj;
      });

      // Reposition restored videos to their original relative location instead of defaulting to top
      for (const override of this.restoredOverrides.values()) {
        const vIndex = reconciledVideos.findIndex(v => v.id === override.originalId);
        if (vIndex !== -1) {
          const [videoItem] = reconciledVideos.splice(vIndex, 1);
          let targetIndex = -1;

          if (override.originalNeighborIdBefore) {
            const beforeIdx = reconciledVideos.findIndex(v => v.id === override.originalNeighborIdBefore);
            if (beforeIdx !== -1) {
              targetIndex = beforeIdx + 1;
            }
          }
          if (targetIndex === -1 && override.originalNeighborIdAfter) {
            const afterIdx = reconciledVideos.findIndex(v => v.id === override.originalNeighborIdAfter);
            if (afterIdx !== -1) {
              targetIndex = afterIdx;
            }
          }
          if (targetIndex === -1 && override.originalIndex != null && override.originalIndex >= 0) {
            targetIndex = Math.min(override.originalIndex, reconciledVideos.length);
          }

          if (targetIndex !== -1) {
            reconciledVideos.splice(targetIndex, 0, videoItem);
          } else {
            reconciledVideos.push(videoItem);
          }
        }
      }

      // Execute side-effect updates for restored items (favorites, playlists, history)
      restoredVideoActions.forEach(action => action());

      // Update signal and storage
      this.videos.set(reconciledVideos);
      this.lastScanCompletedAt = Date.now();
      this.persist();

      // Trigger background thumbnail extraction for newly discovered media
      setTimeout(() => void this.generateThumbnailsForMissing(), 300);

      return reconciledVideos;
    } catch (error) {
      console.warn('LibraryService: MediaStore scan encountered an issue:', error);
      void this.refreshVideoPermissionState();
      return this.videos();
    } finally {
      this.isScanning.set(false);
      if (this.isScanPending) {
        this.isScanPending = false;
        setTimeout(() => void this.scanDeviceVideos(true), 500);
      }
    }
  }

  addVideo(video: Video): void {
    if (!video?.src) return;

    const exists = this.videos().some((existingVideo) => existingVideo.id === video.id);
    if (exists) return;

    const cleanVideo: Video = {
      ...video,
      title: stripVideoExtension(video.title),
    };

    this.videos.update((currentVideos) => [...currentVideos, cleanVideo]);
    this.persist();
  }

  addVideos(videos: Video[]): void {
    if (!videos?.length) return;

    let changed = false;
    this.videos.update((currentVideos) => {
      const existingIds = new Set(currentVideos.map((video) => video.id));
      const newVideos = videos
        .filter((video) => {
          if (!video?.src || existingIds.has(video.id)) {
            return false;
          }
          existingIds.add(video.id);
          return true;
        })
        .map((video) => ({
          ...video,
          title: stripVideoExtension(video.title),
        }));

      if (newVideos.length) {
        changed = true;
      }

      return [...currentVideos, ...newVideos];
    });

    if (changed) {
      this.persist();
    }
  }

  removeVideo(id: string): void {
    this.videos.update((currentVideos) => currentVideos.filter((video) => video.id !== id));
    this.persist();
  }

  restoreVideo(video: Video, restoreState?: VaultRestoreState): void {
    if (!video) return;
    if (restoreState) {
      this.registerRestoreOverride(video, restoreState);
    }
    this.videos.update((current) => {
      if (current.some((v) => v.id === video.id)) return current;
      const copy = [...current];
      if (restoreState?.originalNeighborIdBefore) {
        const idx = copy.findIndex((v) => v.id === restoreState.originalNeighborIdBefore);
        if (idx !== -1) {
          copy.splice(idx + 1, 0, video);
          return copy;
        }
      }
      if (restoreState?.originalNeighborIdAfter) {
        const idx = copy.findIndex((v) => v.id === restoreState.originalNeighborIdAfter);
        if (idx !== -1) {
          copy.splice(idx, 0, video);
          return copy;
        }
      }
      if (
        restoreState?.originalIndex != null &&
        restoreState.originalIndex >= 0 &&
        restoreState.originalIndex <= copy.length
      ) {
        copy.splice(restoreState.originalIndex, 0, video);
        return copy;
      }
      return [video, ...copy];
    });
    this.persist();

    // Re-link favorites, playlists, and watch history
    if (restoreState?.isFavorite) {
      this.playlistService.addToFavorites(video);
    }
    if (restoreState?.playlistIds && restoreState.playlistIds.length > 0) {
      for (const plId of restoreState.playlistIds) {
        this.playlistService.addVideoToPlaylist(plId, video);
      }
    }
    if (restoreState?.historyItem) {
      this.historyService.saveProgress(
        video,
        restoreState.historyItem.currentTime,
        restoreState.historyItem.duration
      );
    }
  }

  async renameVideo(id: string, newTitle: string): Promise<boolean> {
    const cleanTitle = stripVideoExtension(newTitle.trim());
    if (!cleanTitle) return false;

    const currentVideo = this.getVideo(id);
    let deviceRenamed = false;
    let newPath: string | undefined;
    let newUri: string | undefined;

    if (Capacitor.isNativePlatform() && currentVideo) {
      try {
        const rawId = currentVideo.id.startsWith('device-')
          ? currentVideo.id.replace('device-', '')
          : currentVideo.id;
        const uri = currentVideo.nativeUri || currentVideo.src;
        const path = currentVideo.filePath || (currentVideo.folderPath
          ? `${currentVideo.folderPath}/${currentVideo.title}`
          : undefined);

        const res = await VideoScanner.renameVideoFile({
          id: rawId,
          uri,
          path,
          newTitle: cleanTitle,
        });

        if (res.success) {
          deviceRenamed = true;
          newPath = res.newPath;
          newUri = res.newUri;
        }
      } catch (e) {
        console.warn('LibraryService: Failed to rename physical file on device', e);
      }
    }

    this.videos.update((currentVideos) =>
      currentVideos.map((video) => {
        if (video.id === id) {
          const updated: Video = {
            ...video,
            title: cleanTitle,
          };
          if (newUri) {
            updated.nativeUri = newUri;
          }
          if (newPath) {
            updated.filePath = newPath;
            const slashIdx = newPath.lastIndexOf('/');
            if (slashIdx >= 0) {
              updated.folderPath = newPath.substring(0, slashIdx);
            }
          }
          return updated;
        }
        return video;
      })
    );
    this.persist();
    return deviceRenamed;
  }

  async renameFolder(oldFolderName: string, newFolderName: string): Promise<boolean> {
    const cleanNew = newFolderName.trim();
    if (!cleanNew || cleanNew === oldFolderName) return false;

    const folderVideos = this.videos().filter(
      (v) => (v.folderName || 'Other') === oldFolderName
    );

    let newFolderPathFromDevice: string | undefined;

    if (Capacitor.isNativePlatform() && folderVideos.length > 0) {
      try {
        const sampleVideo = folderVideos[0];
        const folderPath = sampleVideo.folderPath;
        const nativeList = folderVideos.map((v) => ({
          id: v.id.startsWith('device-') ? v.id.replace('device-', '') : v.id,
          uri: v.nativeUri || v.src,
          path: v.filePath || (v.folderPath ? `${v.folderPath}/${v.title}` : undefined),
        }));

        const res = await VideoScanner.renameFolder({
          oldFolderName,
          newFolderName: cleanNew,
          folderPath,
          videos: nativeList,
        });

        if (res.success && res.newFolderPath) {
          newFolderPathFromDevice = res.newFolderPath;
        }
      } catch (e) {
        console.warn('LibraryService: Device renameFolder error', e);
      }
    }

    this.videos.update((currentVideos) =>
      currentVideos.map((video) => {
        if ((video.folderName || 'Other') === oldFolderName) {
          let updatedFolderPath = newFolderPathFromDevice;
          if (!updatedFolderPath) {
            if (video.folderPath) {
              const lastSlash = video.folderPath.lastIndexOf('/');
              updatedFolderPath = lastSlash >= 0
                ? `${video.folderPath.substring(0, lastSlash)}/${cleanNew}`
                : `/${cleanNew}`;
            } else {
              updatedFolderPath = `/${cleanNew}`;
            }
          }

          let updatedFilePath = video.filePath;
          if (newFolderPathFromDevice && video.filePath) {
            const fileName = video.filePath.substring(video.filePath.lastIndexOf('/') + 1);
            updatedFilePath = `${newFolderPathFromDevice}/${fileName}`;
          }

          return {
            ...video,
            folderName: cleanNew,
            category: cleanNew,
            folderPath: updatedFolderPath,
            filePath: updatedFilePath,
          };
        }
        return video;
      })
    );
    this.persist();
    return true;
  }

  async moveVideosToFolder(videoIds: string[], targetFolderName: string): Promise<void> {
    const cleanTarget = targetFolderName.trim();
    if (!cleanTarget || !videoIds.length) return;
    const idSet = new Set(videoIds);

    const targetExistingVideo = this.videos().find(
      (v) => (v.folderName || 'Other').toLowerCase() === cleanTarget.toLowerCase()
    );
    const targetFolderPath = targetExistingVideo?.folderPath;

    const movingVideos = this.videos().filter((v) => idSet.has(v.id));
    const movedMap = new Map<string, { newPath: string }>();

    if (Capacitor.isNativePlatform() && movingVideos.length > 0) {
      try {
        const nativeList = movingVideos.map((v) => ({
          id: v.id.startsWith('device-') ? v.id.replace('device-', '') : v.id,
          uri: v.nativeUri || v.src,
          path: v.filePath || (v.folderPath ? `${v.folderPath}/${v.title}` : undefined),
        }));

        const res = await VideoScanner.moveVideoFiles({
          videos: nativeList,
          targetFolderName: cleanTarget,
          targetFolderPath,
        });

        if (res.success && res.movedVideos) {
          for (const m of res.movedVideos) {
            movedMap.set(m.id, { newPath: m.newPath });
          }
        }
      } catch (e) {
        console.warn('LibraryService: Device moveVideoFiles error', e);
      }
    }

    this.videos.update((currentVideos) =>
      currentVideos.map((video) => {
        if (idSet.has(video.id)) {
          const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
          const movedInfo = movedMap.get(rawId) || movedMap.get(video.id);

          let updatedPath = movedInfo ? movedInfo.newPath : video.filePath;
          let updatedFolderPath = targetFolderPath;
          if (!updatedFolderPath) {
            if (updatedPath) {
              const lastSlash = updatedPath.lastIndexOf('/');
              if (lastSlash >= 0) {
                updatedFolderPath = updatedPath.substring(0, lastSlash);
              }
            }
            if (!updatedFolderPath) {
              updatedFolderPath = `/${cleanTarget}`;
            }
          }

          return {
            ...video,
            folderName: cleanTarget,
            category: cleanTarget,
            folderPath: updatedFolderPath,
            filePath: updatedPath,
          };
        }
        return video;
      })
    );
    this.persist();
  }

  async copyVideosToFolder(videoIds: string[], targetFolderName: string): Promise<void> {
    const cleanTarget = targetFolderName.trim();
    if (!cleanTarget || !videoIds.length) return;
    const idSet = new Set(videoIds);
    const sourceVideos = this.videos().filter((v) => idSet.has(v.id));
    if (!sourceVideos.length) return;

    const targetExistingVideo = this.videos().find(
      (v) => (v.folderName || 'Other').toLowerCase() === cleanTarget.toLowerCase()
    );
    const targetFolderPath = targetExistingVideo?.folderPath;

    let copiedFromDevice: Array<{ originalId: string; newPath: string; newTitle: string; size?: number }> = [];

    if (Capacitor.isNativePlatform() && sourceVideos.length > 0) {
      try {
        const nativeList = sourceVideos.map((v) => ({
          id: v.id.startsWith('device-') ? v.id.replace('device-', '') : v.id,
          uri: v.nativeUri || v.src,
          path: v.filePath || (v.folderPath ? `${v.folderPath}/${v.title}` : undefined),
        }));

        const res = await VideoScanner.copyVideoFiles({
          videos: nativeList,
          targetFolderName: cleanTarget,
          targetFolderPath,
        });

        if (res.success && res.copiedVideos) {
          copiedFromDevice = res.copiedVideos;
        }
      } catch (e) {
        console.warn('LibraryService: Device copyVideoFiles error', e);
      }
    }

    const newCopies: Video[] = [];

    if (copiedFromDevice.length > 0) {
      for (const devCopy of copiedFromDevice) {
        const srcVid = sourceVideos.find(
          (v) => v.id === devCopy.originalId || v.id.replace('device-', '') === devCopy.originalId
        ) || sourceVideos[0];

        const copyId = `device-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const folderPath = devCopy.newPath.substring(0, devCopy.newPath.lastIndexOf('/'));

        newCopies.push({
          ...srcVid,
          id: copyId,
          title: stripVideoExtension(devCopy.newTitle),
          src: devCopy.newPath,
          filePath: devCopy.newPath,
          nativeUri: devCopy.newPath,
          folderName: cleanTarget,
          category: cleanTarget,
          folderPath: folderPath || (targetFolderPath || `/${cleanTarget}`),
          size: devCopy.size || srcVid.size,
          dateAdded: Date.now(),
          dateModified: Date.now(),
        });
      }
    } else {
      sourceVideos.forEach((v, i) => {
        const copyId = `copy-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 7)}`;
        newCopies.push({
          ...v,
          id: copyId,
          folderName: cleanTarget,
          category: cleanTarget,
          folderPath: targetFolderPath || `/${cleanTarget}`,
        });
      });
    }

    if (newCopies.length > 0) {
      this.addVideos(newCopies);
    }
  }

  clearLibrary(): void {
    this.videos.set([]);
    this.persist();
  }

  getVideos(): Video[] {
    return this.videos();
  }

  getVideo(id: string): Video | undefined {
    return this.videos().find((video) => video.id === id);
  }

  hasVideo(id: string): boolean {
    return this.videos().some((video) => video.id === id);
  }

  getVideosByCategory(category: string): Video[] {
    if (!category) return [];
    return this.videos().filter((video) => video.category === category);
  }

  getVideosByFolder(folderName: string): Video[] {
    if (!folderName) return [];
    return this.videos().filter((video) => (video.folderName || 'Other') === folderName);
  }

  searchVideos(query: string): Video[] {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) {
      return this.videos();
    }

    return this.videos().filter((video) =>
      video.title.toLowerCase().includes(normalizedQuery) ||
      (video.src && video.src.toLowerCase().includes(normalizedQuery)) ||
      (video.folderName && video.folderName.toLowerCase().includes(normalizedQuery))
    );
  }

  getFolderNames(): string[] {
    const folders = new Set<string>();
    for (const video of this.videos()) {
      folders.add(video.folderName || 'Other');
    }
    return Array.from(folders).sort((a, b) => a.localeCompare(b));
  }

  getFolderCount(folderName: string): number {
    return this.getVideosByFolder(folderName).length;
  }

  private persistDebounceTimer: any = null;

  private schedulePersist(delayMs = 500): void {
    if (this.persistDebounceTimer) {
      clearTimeout(this.persistDebounceTimer);
    }
    this.persistDebounceTimer = setTimeout(() => {
      this.persistDebounceTimer = null;
      this.persist();
    }, delayMs);
  }

  private persist(): void {
    if (this.persistDebounceTimer) {
      clearTimeout(this.persistDebounceTimer);
      this.persistDebounceTimer = null;
    }
    try {
      if (typeof localStorage === 'undefined') {
        return;
      }

      // Strip large base64 thumbnails to keep localStorage under the 5MB browser quota
      const lightweight = this.videos().map((v) => ({
        ...v,
        thumbnail: v.thumbnail && v.thumbnail.startsWith('data:') ? undefined : v.thumbnail,
      }));

      localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(lightweight));
    } catch (error) {
      console.warn('LibraryService: Failed to save library.', error);
    }
  }

  private async generateThumbnailsForMissing(): Promise<void> {
    if (this.isGeneratingThumbnails) return;
    const list = this.videos();
    const missing = list.filter((v) => (!v.thumbnail || v.thumbnail.startsWith('data:')) && v.src);
    if (!missing.length) return;

    this.isGeneratingThumbnails = true;
    const pendingUpdates = new Map<string, string>();
    const flushUpdates = (persistNow = false) => {
      if (pendingUpdates.size === 0) return;
      const batch = new Map(pendingUpdates);
      pendingUpdates.clear();
      this.videos.update((current) => {
        let changed = false;
        const next = current.map((v) => {
          const thumb = batch.get(v.id);
          if (thumb && v.thumbnail !== thumb) {
            changed = true;
            return { ...v, thumbnail: thumb };
          }
          return v;
        });
        return changed ? next : current;
      });
      if (persistNow) {
        this.persist();
      } else {
        this.schedulePersist(600);
      }
    };

    try {
      if (Capacitor.isNativePlatform()) {
        const concurrency = 3;
        let nextIndex = 0;
        const worker = async () => {
          while (nextIndex < missing.length) {
            const video = missing[nextIndex++];
            try {
              const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
              const uri = video.nativeUri || video.src;
              const durMs = video.duration ? Math.round(video.duration * 1000) : 0;
              const res = await (VideoScanner as any).getVideoThumbnail({ id: rawId, uri, duration: durMs });
              if (res?.thumbnail) {
                pendingUpdates.set(video.id, Capacitor.convertFileSrc(res.thumbnail));
                if (pendingUpdates.size >= 10) {
                  flushUpdates(false);
                }
              }
            } catch {
              // Keep placeholder on error
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
        flushUpdates(true);
      } else {
        // Web fallback
        for (const video of missing) {
          try {
            const thumb = await this.extractVideoThumbnailFrame(video.src);
            if (thumb) {
              pendingUpdates.set(video.id, thumb);
              if (pendingUpdates.size >= 6) {
                flushUpdates(false);
              }
            }
          } catch (e) {
            console.warn(`LibraryService: Thumbnail generation failed for ${video.title}`, e);
          }
        }
        flushUpdates(true);
      }
    } finally {
      this.isGeneratingThumbnails = false;
    }
  }

  private extractVideoThumbnailFrame(src: string): Promise<string> {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.src = src;
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;

      // Force Android WebView to decode video by appending to DOM tree
      video.style.position = 'fixed';
      video.style.top = '-9999px';
      video.style.left = '-9999px';
      video.style.width = '10px';
      video.style.height = '10px';
      video.style.visibility = 'hidden';
      document.body.appendChild(video);

      video.currentTime = 1; // Seek to 1s to skip start black frames

      let resolved = false;

      const finish = () => {
        if (resolved) return;
        resolved = true;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 320;
          canvas.height = video.videoHeight || 180;
          const ctx = canvas.getContext('2d');
          if (ctx && canvas.width > 0 && canvas.height > 0) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

            // Verify the canvas frame is not a solid black/unrendered box
            try {
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const data = imgData.data;
              let isAllBlack = true;
              for (let i = 0; i < data.length; i += 32) {
                if (data[i] > 25 || data[i + 1] > 25 || data[i + 2] > 25) {
                  isAllBlack = false;
                  break;
                }
              }
              if (isAllBlack) {
                resolve('');
                return;
              }
            } catch {
              // Ignore canvas security errors if any
            }

            const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
            resolve(dataUrl);
          } else {
            resolve('');
          }
        } catch (e) {
          resolve('');
        }
        video.src = '';
        try {
          video.load();
        } catch (e) { }
        video.remove();
      };

      video.addEventListener('seeked', finish);
      video.addEventListener('loadeddata', () => {
        video.currentTime = 1;
      });

      setTimeout(() => {
        if (!resolved) {
          finish();
        }
      }, 3000);
    });
  }

  private loadFromStorage(): Video[] {
    try {
      if (typeof localStorage === 'undefined') {
        return [];
      }

      const stored = localStorage.getItem(LIBRARY_STORAGE_KEY) || localStorage.getItem(LEGACY_LIBRARY_STORAGE_KEY);
      if (!stored) {
        return [];
      }

      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) {
        return [];
      }

      const trashedIds = this.getTrashedIds();
      const vaultExcludedIds = this.getVaultExcludedIds();
      const seenIds = new Set<string>();
      const seenUris = new Set<string>();
      const seenFilePaths = new Set<string>();

      return parsed
        .filter(
          (video: Video) =>
            !!video?.id &&
            !!video?.title &&
            !!video?.src &&
            !trashedIds.has(video.id) &&
            (!video.nativeUri || !trashedIds.has(video.nativeUri)) &&
            !video.id.startsWith('vault_') &&
            !vaultExcludedIds.has(video.id) &&
            (!video.nativeUri || !vaultExcludedIds.has(video.nativeUri)) &&
            (!video.filePath || (!vaultExcludedIds.has(video.filePath) && !video.filePath.includes('.vidora_vault') && !video.filePath.endsWith('.vsafe'))) &&
            video.folderName !== 'Private Vault'
        )
        .filter((video: Video) => {
          const normId = video.id.trim();
          const normUri = (video.nativeUri || video.src).trim();
          // DO NOT deduplicate by folderPath! Multiple videos in the same folder share folderPath.
          const normFilePath = (video.filePath || video.mediaInfo?.filePath || '').trim().toLowerCase();

          if (seenIds.has(normId) || seenUris.has(normUri)) {
            return false;
          }
          if (normFilePath && seenFilePaths.has(normFilePath)) {
            return false;
          }

          seenIds.add(normId);
          seenUris.add(normUri);
          if (normFilePath) {
            seenFilePaths.add(normFilePath);
          }
          return true;
        })
        .map((video: Video) => {
          const folder = normalizeFolderName(video.folderName, video.folderPath || video.src);
          return {
            ...video,
            title: stripVideoExtension(video.title),
            folderName: folder,
            category: folder,
            // Purge any corrupted/black data: URLs generated by older canvas extractors
            thumbnail: video.thumbnail && video.thumbnail.startsWith('data:') ? undefined : video.thumbnail,
          };
        });
    } catch (error) {
      console.warn('LibraryService: Failed to load saved library.', error);
      return [];
    }
  }

  private getVaultExcludedIds(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      const stored = localStorage.getItem('vidora-vault-excluded-ids');
      if (!stored) return new Set();
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return new Set();
      return new Set<string>(parsed);
    } catch {
      return new Set();
    }
  }

  private getTrashedIds(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      const stored = localStorage.getItem('vidora-player-recycle-bin') || localStorage.getItem('chaupal-player-recycle-bin');
      if (!stored) return new Set();
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return new Set();
      const set = new Set<string>();
      for (const item of parsed) {
        if (item?.id) set.add(item.id);
        if (item?.video?.id) set.add(item.video.id);
        if (item?.video?.nativeUri) set.add(item.video.nativeUri);
        if (item?.video?.src) set.add(item.video.src);
      }
      return set;
    } catch {
      return new Set();
    }
  }

  private extractFolderName(path: string): string {
    if (!path) {
      return 'Other';
    }

    const cleanPath = path.replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = cleanPath.split('/');

    return parts[parts.length - 1] || 'Other';
  }

  async shareVideo(video: Video): Promise<void> {
    if (!video) return;

    if (Capacitor.isNativePlatform()) {
      try {
        await VideoScanner.shareVideoFile({
          uri: video.nativeUri || video.src,
          path: video.filePath || video.folderPath,
          title: video.title,
          mimeType: video.mimeType || 'video/mp4',
          dialogTitle: `Share ${video.title}`,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.message?.includes('canceled') || err?.message?.includes('cancelled')) {
          return;
        }
        console.warn('VideoScanner.shareVideoFile failed, falling back to web share', err);
      }
    }

    // Web Fallback: Try Web Share API with File object if supported
    if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined' && video.src) {
      try {
        const res = await fetch(video.src);
        const blob = await res.blob();
        const file = new File([blob], `${video.title || 'video'}.mp4`, { type: video.mimeType || blob.type || 'video/mp4' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: video.title,
          });
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    // Fallback: Web Share API without files if files not supported on this browser
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: video.title,
          url: video.src,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    // Fallback: Copy to clipboard
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText && video.src) {
      try {
        await navigator.clipboard.writeText(video.src);
      } catch { }
    }
  }

  async shareVideos(videos: Video[]): Promise<void> {
    if (!videos || !videos.length) return;
    if (videos.length === 1) {
      await this.shareVideo(videos[0]);
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        await VideoScanner.shareVideoFiles({
          videos: videos.map(v => ({
            uri: v.nativeUri || v.src,
            path: v.filePath || v.folderPath,
            title: v.title,
            mimeType: v.mimeType || 'video/mp4',
          })),
          dialogTitle: `Share ${videos.length} Videos`,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.message?.includes('canceled') || err?.message?.includes('cancelled')) {
          return;
        }
        console.warn('VideoScanner.shareVideoFiles failed', err);
      }
    }

    // Web Fallback: Try Web Share API with multiple File objects
    if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
      try {
        const filePromises = videos.slice(0, 5).map(async v => {
          const res = await fetch(v.src);
          const blob = await res.blob();
          return new File([blob], `${v.title || 'video'}.mp4`, { type: v.mimeType || blob.type || 'video/mp4' });
        });
        const files = await Promise.all(filePromises);
        if (navigator.canShare({ files })) {
          await navigator.share({
            files,
            title: `VidoVista Videos (${videos.length})`,
          });
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }
  }
}