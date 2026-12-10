import { Injectable, signal, computed, inject } from '@angular/core';
import { Video } from '../models/video';
import { LibraryService, VideoScanner } from './library';
import { PlaylistService } from './playlist';
import { MusicPlayerNative, MusicPlayerService, MusicTrack } from './music-player.service';
import { Capacitor } from '@capacitor/core';

export interface TrashedVideo {
  id: string;
  trashId?: string;
  trashPath?: string;
  trashUri?: string;
  video: Video;
  deletedAt: number;
  expiresAt: number; // deletedAt + 30 days
  originalFolder: string;
  originalFolderPath?: string;
  originalPath?: string;
  originalUri?: string;
}

export interface TrashedAudio {
  id: string;
  trashId?: string;
  trashPath?: string;
  trashUri?: string;
  track: MusicTrack;
  deletedAt: number;
  expiresAt: number; // deletedAt + 30 days
  originalFolder: string;
  originalFolderPath?: string;
  originalPath?: string;
  originalUri?: string;
}

export interface TrashedFolder {
  name: string;
  count: number;
  totalSize: number;
  daysRemaining: number;
  expiresAt: number;
  latestDeletedAt: number;
  videos: TrashedVideo[];
}

const RECYCLE_BIN_STORAGE_KEY = 'vidora-player-recycle-bin';
const LEGACY_RECYCLE_BIN_STORAGE_KEY = 'chaupal-player-recycle-bin';
const AUDIO_RECYCLE_BIN_STORAGE_KEY = 'vidora-player-audio-recycle-bin';
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 Days

@Injectable({
  providedIn: 'root',
})
export class RecycleBinService {
  private readonly libraryService = inject(LibraryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly musicPlayerService = inject(MusicPlayerService);

  private readonly trashedSignal = signal<TrashedVideo[]>(this.loadFromStorage());
  private readonly trashedAudiosSignal = signal<TrashedAudio[]>(this.loadAudiosFromStorage());
  readonly trashedVideos = this.trashedSignal.asReadonly();
  readonly trashedCount = computed(() => this.trashedSignal().length);
  readonly trashedAudios = this.trashedAudiosSignal.asReadonly();
  readonly trashedAudioCount = computed(() => this.trashedAudiosSignal().length);
  readonly totalTrashedCount = computed(() => this.trashedSignal().length + this.trashedAudiosSignal().length);

  readonly trashedFolders = computed<TrashedFolder[]>(() => {
    const map = new Map<string, TrashedFolder>();
    for (const item of this.trashedSignal()) {
      const folderName = item.originalFolder || item.video.folderName || 'Other';
      const existing = map.get(folderName);
      const size = item.video.size || 0;
      if (existing) {
        existing.count += 1;
        existing.totalSize += size;
        existing.videos.push(item);
        if (item.deletedAt > existing.latestDeletedAt) {
          existing.latestDeletedAt = item.deletedAt;
        }
        if (item.expiresAt < existing.expiresAt) {
          existing.expiresAt = item.expiresAt;
        }
      } else {
        map.set(folderName, {
          name: folderName,
          count: 1,
          totalSize: size,
          daysRemaining: 0,
          expiresAt: item.expiresAt,
          latestDeletedAt: item.deletedAt,
          videos: [item],
        });
      }
    }

    const now = Date.now();
    return Array.from(map.values())
      .map((f) => ({
        ...f,
        daysRemaining: Math.max(0, Math.ceil((f.expiresAt - now) / (24 * 60 * 60 * 1000))),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  });

  constructor() {
    // Purge expired files on startup
    void this.purgeExpired();
    // Schedule periodic purge every 6 hours
    if (typeof window !== 'undefined') {
      setInterval(() => void this.purgeExpired(), 6 * 60 * 60 * 1000);
    }
  }

  // =========================================================
  // STORAGE PERMISSION CHECKS (COMPATIBILITY STUBS)
  // =========================================================

  async checkStorageAccess(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return true;
    try {
      const res = await VideoScanner.checkStorageAccess();
      return !!res?.granted;
    } catch {
      return true;
    }
  }

  async requestStorageAccess(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await VideoScanner.requestStorageAccess();
    } catch (err) {
      console.error('Failed to request storage access', err);
    }
  }

  async ensureStoragePermission(_actionDescription: string = 'delete and manage'): Promise<boolean> {
    return true;
  }

  // =========================================================
  // RECYCLE BIN STATUS & QUERIES
  // =========================================================

  getDaysRemaining(trashed: { expiresAt: number }): number {
    const diff = trashed.expiresAt - Date.now();
    return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
  }

  isTrashed(videoId: string): boolean {
    return this.trashedSignal().some((t) => t.id === videoId || t.video.id === videoId);
  }

  getTrashedIds(): Set<string> {
    const set = new Set<string>();
    for (const item of this.trashedSignal()) {
      set.add(item.id);
      if (item.video.id) set.add(item.video.id);
      if (item.video.nativeUri) set.add(item.video.nativeUri);
      if (item.video.src) set.add(item.video.src);
      if (item.trashPath) set.add(item.trashPath);
      if (item.trashUri) set.add(item.trashUri);
    }
    return set;
  }

  // =========================================================
  // TEMPORARY DELETE (MOVE TO .vidora_trash AT ROOT DEVICE LEVEL)
  // =========================================================

  async moveToRecycleBin(video: Video): Promise<boolean> {
    if (!video) return false;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission();
      if (!granted) {
        return false;
      }
    }

    const now = Date.now();
    let trashId: string | undefined = undefined;
    let trashPath: string | undefined = undefined;
    let trashUri: string | undefined = undefined;
    let originalPath: string | undefined = video.filePath;
    let originalUri: string | undefined = video.nativeUri || video.src;
    let originalFolderName: string = video.folderName || 'Other';
    let originalFolderPath: string | undefined = video.folderPath;

    if (Capacitor.isNativePlatform()) {
      try {
        const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
        const uri = video.nativeUri || video.src;
        const path = video.filePath || (video.folderPath ? `${video.folderPath}/${video.title}` : undefined);
        const res = await VideoScanner.moveToTrash({
          id: rawId,
          uri,
          path,
          title: video.title,
          folderName: video.folderName,
          folderPath: video.folderPath,
        });

        if (res && res.success) {
          trashId = res.trashId;
          trashPath = res.trashPath;
          trashUri = res.trashUri;
          originalPath = res.originalPath || originalPath;
          originalUri = res.originalUri || originalUri;
          originalFolderName = res.originalFolderName || originalFolderName;
          originalFolderPath = res.originalFolderPath || originalFolderPath;
        }
      } catch (err) {
        console.warn('Failed to move physical video to device recycle bin (.vidora_trash)', err);
      }
    }

    const trashedVideoCopy: Video = {
      ...video,
      filePath: trashPath || video.filePath,
      src: trashUri ? Capacitor.convertFileSrc(trashUri) : video.src,
      nativeUri: trashUri || video.nativeUri,
    };

    const trashed: TrashedVideo = {
      id: video.id,
      trashId,
      trashPath,
      trashUri,
      video: trashedVideoCopy,
      deletedAt: now,
      expiresAt: now + RETENTION_MS,
      originalFolder: originalFolderName,
      originalFolderPath,
      originalPath,
      originalUri,
    };

    // 1. Remove from active library
    this.libraryService.removeVideo(video.id);

    // 2. Remove from favorites & custom playlists
    this.playlistService.removeVideoFromAll(video.id);

    // 3. Add to trashed signal & persist
    this.trashedSignal.update((current) => [trashed, ...current.filter((t) => t.id !== video.id)]);
    this.persist();

    return true;
  }

  async moveBatchToRecycleBin(videos: Video[]): Promise<number> {
    if (!videos || !videos.length) return 0;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission();
      if (!granted) {
        return 0;
      }
    }

    const now = Date.now();
    const newTrashed: TrashedVideo[] = [];

    if (Capacitor.isNativePlatform()) {
      try {
        const payload = videos.map((v) => ({
          id: v.id.startsWith('device-') ? v.id.replace('device-', '') : v.id,
          uri: v.nativeUri || v.src,
          path: v.filePath || (v.folderPath ? `${v.folderPath}/${v.title}` : undefined),
          folderName: v.folderName,
          folderPath: v.folderPath,
        }));

        const res = await VideoScanner.moveBatchToTrash({ videos: payload });
        const trashedMap = new Map<string, any>();
        if (res && res.trashedVideos) {
          for (const item of res.trashedVideos) {
            trashedMap.set(item.id, item);
            if (item.originalPath) trashedMap.set(item.originalPath, item);
          }
        }

        for (const video of videos) {
          const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
          const match = trashedMap.get(rawId) || trashedMap.get(video.id) || (video.filePath ? trashedMap.get(video.filePath) : null);
          const trashPath = match?.trashPath;
          const trashUri = match?.trashUri;

          const trashedVideoCopy: Video = {
            ...video,
            filePath: trashPath || video.filePath,
            src: trashUri ? Capacitor.convertFileSrc(trashUri) : video.src,
            nativeUri: trashUri || video.nativeUri,
          };

          newTrashed.push({
            id: video.id,
            trashId: match?.trashId,
            trashPath,
            trashUri,
            video: trashedVideoCopy,
            deletedAt: now,
            expiresAt: now + RETENTION_MS,
            originalFolder: match?.originalFolderName || video.folderName || 'Other',
            originalFolderPath: match?.originalFolderPath || video.folderPath,
            originalPath: match?.originalPath || video.filePath,
            originalUri: match?.originalUri || video.nativeUri,
          });
        }
      } catch (err) {
        console.warn('Batch physical trash move failed, falling back to individual moves', err);
        for (const v of videos) {
          await this.moveToRecycleBin(v);
        }
        return videos.length;
      }
    } else {
      for (const video of videos) {
        newTrashed.push({
          id: video.id,
          video: { ...video },
          deletedAt: now,
          expiresAt: now + RETENTION_MS,
          originalFolder: video.folderName || 'Other',
          originalFolderPath: video.folderPath,
          originalPath: video.filePath,
          originalUri: video.nativeUri,
        });
      }
    }

    // Remove from active library and playlists
    videos.forEach((v) => {
      this.libraryService.removeVideo(v.id);
      this.playlistService.removeVideoFromAll(v.id);
    });

    const newIds = new Set(videos.map((v) => v.id));
    this.trashedSignal.update((current) => [...newTrashed, ...current.filter((t) => !newIds.has(t.id))]);
    this.persist();

    return videos.length;
  }

  // =========================================================
  // RESTORE FROM TRASH (MOVE BACK TO DEVICE PUBLIC STORAGE)
  // =========================================================

  async restoreVideo(id: string): Promise<Video | null> {
    const item = this.trashedSignal().find((t) => t.id === id || t.video.id === id);
    if (!item) return null;

    let restoredPath: string | undefined = item.originalPath || item.video.filePath;
    let restoredUri: string | undefined = item.originalUri || item.video.nativeUri;

    if (Capacitor.isNativePlatform() && item.trashPath) {
      const granted = await this.ensureStoragePermission('restore');
      if (!granted) {
        return null;
      }
      try {
        const res = await VideoScanner.restoreFromTrash({
          trashPath: item.trashPath,
          originalPath: item.originalPath,
          originalFolderName: item.originalFolder,
          originalFolderPath: item.originalFolderPath,
          title: item.video.title,
        });
        if (res && res.success) {
          restoredPath = res.restoredPath || restoredPath;
          restoredUri = res.restoredUri || restoredUri;
        }
      } catch (e) {
        console.warn('Failed to restore physical file from device trash', e);
      }
    }

    // 1. Remove from trashed signal
    this.trashedSignal.update((current) =>
      current.filter((t) => t.id !== item.id && t.video.id !== item.video.id)
    );
    this.persist();

    // 2. Re-insert video into LibraryService with restored path/URI
    const restoredVideo: Video = {
      ...item.video,
      filePath: restoredPath,
      src: restoredUri ? Capacitor.convertFileSrc(restoredUri) : item.video.src,
      nativeUri: restoredUri || item.video.nativeUri,
      folderName: item.originalFolder || item.video.folderName || 'Movies',
      folderPath: item.originalFolderPath || item.video.folderPath,
      category: item.originalFolder || item.video.category || 'Movies',
    };

    this.libraryService.restoreVideo(restoredVideo);

    return restoredVideo;
  }

  async restoreAll(): Promise<number> {
    const videoList = this.trashedSignal();
    const audioList = this.trashedAudiosSignal();
    let restored = 0;

    for (const item of videoList) {
      if (await this.restoreVideo(item.id)) restored++;
    }
    for (const item of audioList) {
      if (await this.restoreAudio(item.id)) restored++;
    }

    return restored;
  }

  // =========================================================
  // MUSIC / AUDIO RECYCLE BIN (30-DAY AUTO-PURGE + PERMANENT DELETE)
  // =========================================================

  async moveAudioToRecycleBin(track: MusicTrack): Promise<boolean> {
    if (!track || !track.id) return false;

    const now = Date.now();
    let trashId: string | undefined;
    let trashPath: string | undefined;
    let trashUri: string | undefined;
    let originalPath: string | undefined = track.path;
    let originalUri: string | undefined = track.uri;
    let originalFolderName = track.folderName || 'Music';
    let originalFolderPath = track.folderPath;

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await MusicPlayerNative.moveToTrash({
          id: track.id,
          uri: track.uri,
          path: track.path,
          fileName: track.fileName,
          title: track.title,
          folderName: track.folderName,
          folderPath: track.folderPath,
        });
        if (!res || !res.success) {
          return false;
        }
        trashId = res.trashId;
        trashPath = res.trashPath;
        trashUri = res.trashUri;
        originalPath = res.originalPath || originalPath;
        originalUri = res.originalUri || originalUri;
        originalFolderName = res.originalFolderName || originalFolderName;
        originalFolderPath = res.originalFolderPath || originalFolderPath;
      } catch (err) {
        console.warn('Failed to move audio file to Recycle Bin (.vidora_trash)', err);
        return false;
      }
    }

    const trashedTrackCopy: MusicTrack = {
      ...track,
      path: trashPath || track.path,
      uri: trashUri || track.uri,
    };

    const trashed: TrashedAudio = {
      id: track.id,
      trashId,
      trashPath,
      trashUri,
      track: trashedTrackCopy,
      deletedAt: now,
      expiresAt: now + RETENTION_MS,
      originalFolder: originalFolderName,
      originalFolderPath,
      originalPath,
      originalUri,
    };

    this.musicPlayerService.removeTrack(track.id);
    this.trashedAudiosSignal.update((current) => [trashed, ...current.filter((t) => t.id !== track.id)]);
    this.persistAudios();
    return true;
  }

  async restoreAudio(id: string): Promise<MusicTrack | null> {
    const item = this.trashedAudiosSignal().find((t) => t.id === id || t.track.id === id);
    if (!item) return null;

    let restoredId = item.track.id;
    let restoredPath = item.originalPath || item.track.path;
    let restoredUri = item.originalUri || item.track.uri;

    if (Capacitor.isNativePlatform() && item.trashPath) {
      try {
        const res = await MusicPlayerNative.restoreFromTrash({
          trashPath: item.trashPath,
          originalFolderName: item.originalFolder,
          title: item.track.title,
        });
        if (res && res.success) {
          restoredId = res.restoredId || restoredId;
          restoredPath = res.restoredPath || restoredPath;
          restoredUri = res.restoredUri || restoredUri;
        }
      } catch (e) {
        console.warn('Failed to restore physical audio file from device trash', e);
        return null;
      }
    }

    this.trashedAudiosSignal.update((current) =>
      current.filter((t) => t.id !== item.id && t.track.id !== item.track.id)
    );
    this.persistAudios();

    const restoredTrack: MusicTrack = {
      ...item.track,
      id: restoredId,
      path: restoredPath,
      uri: restoredUri,
      folderName: item.originalFolder || item.track.folderName || 'Music',
      folderPath: item.originalFolderPath || item.track.folderPath,
    };

    this.musicPlayerService.restoreTrack(restoredTrack);
    return restoredTrack;
  }

  async permanentlyDeleteAudio(id: string, directTrack?: MusicTrack): Promise<boolean> {
    const item = this.trashedAudiosSignal().find((t) => t.id === id || t.track.id === id);
    const track = item ? item.track : directTrack || this.musicPlayerService.tracks().find((t) => t.id === id);
    if (!track) return false;

    const deleted = await this.deleteAudioFromDevice(track, item?.trashPath);
    if (!deleted && Capacitor.isNativePlatform()) {
      return false;
    }

    if (item) {
      this.trashedAudiosSignal.update((current) =>
        current.filter((t) => t.id !== item.id && t.track.id !== item.track.id)
      );
      this.persistAudios();
    }

    this.musicPlayerService.removeTrack(track.id);
    return true;
  }

  private async deleteAudioFromDevice(track: MusicTrack, trashPath?: string): Promise<boolean> {
    if (!track) return false;
    if (!Capacitor.isNativePlatform()) return true;
    try {
      const path = trashPath || track.path;
      const res = await MusicPlayerNative.deleteAudioFile({
        id: track.id,
        uri: track.uri,
        path,
      });
      return !!(res && res.success && res.deleted);
    } catch (e) {
      console.warn('Failed to delete physical audio file on device', e);
      return false;
    }
  }

  async moveFolderToRecycleBin(folderName: string): Promise<number> {
    const videos = this.libraryService.libraryVideos().filter(
      (v) => (v.folderName || 'Other') === folderName
    );
    if (!videos.length) return 0;
    return await this.moveBatchToRecycleBin(videos);
  }

  async restoreFolder(folderName: string): Promise<number> {
    const items = this.trashedSignal().filter(
      (t) => (t.originalFolder || t.video.folderName || 'Other') === folderName
    );
    if (!items.length) return 0;

    for (const item of items) {
      await this.restoreVideo(item.id);
    }
    return items.length;
  }

  // =========================================================
  // PERMANENT DELETION (DESTROY FILE ON DEVICE STORAGE & MEDIASTORE)
  // =========================================================

  async permanentlyDeleteFolder(folderName: string): Promise<number> {
    const items = this.trashedSignal().filter(
      (t) => (t.originalFolder || t.video.folderName || 'Other') === folderName
    );
    if (!items.length) return 0;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission('permanently delete folder');
      if (!granted) {
        return 0;
      }
    }

    const videos = items.map((i) => i.video);
    return await this.permanentlyDeleteBatch(videos, [folderName]);
  }

  async permanentlyDelete(id: string): Promise<boolean> {
    const item = this.trashedSignal().find((t) => t.id === id || t.video.id === id);
    const video = item ? item.video : this.libraryService.getVideo(id);

    if (!video) return false;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission('permanently delete');
      if (!granted) {
        return false;
      }
    }

    // 1. Delete physical file on device FIRST
    const deleted = await this.deleteFileFromDevice(video, item?.trashPath);
    if (!deleted && Capacitor.isNativePlatform()) {
      return false;
    }

    // 2. Only remove from Trashed & Library & Playlists if deletion succeeded
    if (item) {
      this.trashedSignal.update((current) =>
        current.filter((t) => t.id !== item.id && t.video.id !== item.video.id)
      );
      this.persist();
    }

    this.libraryService.removeVideo(video.id);
    this.playlistService.removeVideoFromAll(video.id);
    return true;
  }

  async permanentlyDeleteBatch(videos: Video[], folderNames?: string[]): Promise<number> {
    if (!videos || !videos.length) return 0;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission('permanently delete');
      if (!granted) {
        return 0;
      }
    }

    const trashedMap = new Map<string, TrashedVideo>();
    for (const t of this.trashedSignal()) {
      trashedMap.set(t.id, t);
      if (t.video.id) trashedMap.set(t.video.id, t);
    }

    const actuallyDeletedIds = new Set<string>();

    if (Capacitor.isNativePlatform()) {
      try {
        const nativeList = videos.map((video) => {
          const t = trashedMap.get(video.id);
          return {
            id: video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id,
            uri: video.nativeUri || video.src,
            path: t?.trashPath || video.filePath || (video.folderPath ? `${video.folderPath}/${video.title}` : undefined),
          };
        });
        const res = await VideoScanner.deleteVideoFiles({ videos: nativeList });
        if (res && res.success && res.count > 0) {
          for (const v of videos) {
            actuallyDeletedIds.add(v.id);
          }
        } else {
          for (const v of videos) {
            const t = trashedMap.get(v.id);
            const ok = await this.deleteFileFromDevice(v, t?.trashPath);
            if (ok) actuallyDeletedIds.add(v.id);
          }
        }
      } catch (e) {
        console.warn('Failed to delete batch video files on device, falling back', e);
        for (const v of videos) {
          const t = trashedMap.get(v.id);
          const ok = await this.deleteFileFromDevice(v, t?.trashPath);
          if (ok) actuallyDeletedIds.add(v.id);
        }
      }
    } else {
      for (const v of videos) {
        actuallyDeletedIds.add(v.id);
      }
    }

    if (actuallyDeletedIds.size === 0 && Capacitor.isNativePlatform()) {
      return 0;
    }

    this.trashedSignal.update((current) =>
      current.filter((t) => !actuallyDeletedIds.has(t.id) && !actuallyDeletedIds.has(t.video.id))
    );
    this.persist();

    for (const v of videos) {
      if (actuallyDeletedIds.has(v.id)) {
        this.libraryService.removeVideo(v.id);
        this.playlistService.removeVideoFromAll(v.id);
      }
    }

    if (Capacitor.isNativePlatform() && folderNames && folderNames.length > 0) {
      for (const fn of folderNames) {
        try {
          const sample = videos.find((v) => (v.folderName || 'Other') === fn);
          await VideoScanner.deleteFolder({
            folderName: fn,
            folderPath: sample?.folderPath,
            videos: [],
          });
        } catch (ignored) {}
      }
    }

    return actuallyDeletedIds.size;
  }

  async emptyRecycleBin(): Promise<number> {
    const list = this.trashedSignal();
    const audioList = this.trashedAudiosSignal();
    const count = list.length + audioList.length;
    if (!count) return 0;

    if (Capacitor.isNativePlatform()) {
      const granted = await this.ensureStoragePermission('empty Recycle Bin');
      if (!granted) {
        return 0;
      }
      try {
        await VideoScanner.emptyTrash();
      } catch (e) {
        console.warn('Failed to empty device trash folder', e);
      }
      for (const item of list) {
        await this.deleteFileFromDevice(item.video, item.trashPath);
      }
      for (const item of audioList) {
        await this.deleteAudioFromDevice(item.track, item.trashPath);
      }
    }

    this.trashedSignal.set([]);
    this.persist();
    this.trashedAudiosSignal.set([]);
    this.persistAudios();

    return count;
  }

  async purgeExpired(): Promise<number> {
    const now = Date.now();
    const expiredVideos = this.trashedSignal().filter((t) => now >= t.expiresAt);
    const expiredAudios = this.trashedAudiosSignal().filter((t) => now >= t.expiresAt);
    if (!expiredVideos.length && !expiredAudios.length) return 0;

    if (expiredVideos.length) {
      const expiredIds = new Set(expiredVideos.map((t) => t.id));
      this.trashedSignal.update((current) => current.filter((t) => !expiredIds.has(t.id)));
      this.persist();

      for (const item of expiredVideos) {
        await this.deleteFileFromDevice(item.video, item.trashPath);
      }
    }

    if (expiredAudios.length) {
      const expiredAudioIds = new Set(expiredAudios.map((t) => t.id));
      this.trashedAudiosSignal.update((current) => current.filter((t) => !expiredAudioIds.has(t.id)));
      this.persistAudios();

      for (const item of expiredAudios) {
        await this.deleteAudioFromDevice(item.track, item.trashPath);
      }
    }

    return expiredVideos.length + expiredAudios.length;
  }

  // =========================================================
  // PRIVATE DEVICE-LEVEL FILE DELETION HELPERS
  // =========================================================

  private async deleteFileFromDevice(video: Video, trashPath?: string): Promise<boolean> {
    if (!video) return false;

    if (Capacitor.isNativePlatform()) {
      try {
        const rawId = video.id.startsWith('device-') ? video.id.replace('device-', '') : video.id;
        const uri = video.nativeUri || video.src;
        const path = trashPath || video.filePath || (video.folderPath ? `${video.folderPath}/${video.title}` : undefined);
        const res = await VideoScanner.deleteVideoFile({ id: rawId, uri, path });
        return !!(res && res.success && res.deleted);
      } catch (e) {
        console.warn('Failed to delete physical video file on device', e);
        return false;
      }
    }
    return true;
  }

  private loadFromStorage(): TrashedVideo[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const stored = localStorage.getItem(RECYCLE_BIN_STORAGE_KEY) || localStorage.getItem(LEGACY_RECYCLE_BIN_STORAGE_KEY);
      if (!stored) return [];
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((t: any) => !!t && !!t.id && !!t.video);
    } catch {
      return [];
    }
  }

  private persist(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(RECYCLE_BIN_STORAGE_KEY, JSON.stringify(this.trashedSignal()));
    } catch (e) {
      console.warn('RecycleBinService: Failed to save recycle bin', e);
    }
  }

  private loadAudiosFromStorage(): TrashedAudio[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const stored = localStorage.getItem(AUDIO_RECYCLE_BIN_STORAGE_KEY);
      if (!stored) return [];
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((t: any) => !!t && !!t.id && !!t.track);
    } catch {
      return [];
    }
  }

  private persistAudios(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(AUDIO_RECYCLE_BIN_STORAGE_KEY, JSON.stringify(this.trashedAudiosSignal()));
    } catch (e) {
      console.warn('RecycleBinService: Failed to save audio recycle bin', e);
    }
  }
}

