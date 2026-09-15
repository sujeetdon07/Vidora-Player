import {
  Injectable,
  signal,
} from '@angular/core';

import {
  Video,
} from '../models/video';

export interface PlaybackSession {
  video: Video;
  playlist: Video[];
  returnUrl: string;
  folderName: string;
  lastSavedPosition?: number;
  timestamp: number;
}

const SESSION_STORAGE_KEY = 'vidora_last_playback_session';

@Injectable({
  providedIn: 'root',
})
export class VideoStateService {
  private readonly selectedVideoSignal = signal<Video | null>(null);
  readonly selectedVideo = this.selectedVideoSignal.asReadonly();

  private readonly currentFolderSignal = signal<string | null>(null);
  readonly currentFolder = this.currentFolderSignal.asReadonly();

  private readonly playlistSignal = signal<Video[]>([]);
  readonly playlist = this.playlistSignal.asReadonly();

  private readonly returnUrlSignal = signal<string>('/library');
  readonly returnUrl = this.returnUrlSignal.asReadonly();

  // Preserved scroll positions across navigation
  readonly homeScrollPosition = signal<number>(0);
  private readonly libraryScrollMap = new Map<string, number>();

  constructor() {
    this.restoreSession();
  }

  setHomeScroll(pos: number): void {
    this.homeScrollPosition.set(pos);
  }

  getHomeScroll(): number {
    return this.homeScrollPosition();
  }

  setLibraryScroll(folder: string | null, pos: number): void {
    this.libraryScrollMap.set(folder || '__all__', pos);
  }

  getLibraryScroll(folder: string | null): number {
    return this.libraryScrollMap.get(folder || '__all__') || 0;
  }

  setSelectedVideo(video: Video): void {
    this.selectedVideoSignal.set(video);
    this.persistCurrentSession();
  }

  setPlaybackContext(video: Video, playlist?: Video[], returnUrl?: string, folderName?: string): void {
    this.selectedVideoSignal.set(video);
    if (playlist && playlist.length > 0) {
      this.playlistSignal.set(playlist);
    } else {
      this.playlistSignal.set([video]);
    }
    if (returnUrl) {
      this.returnUrlSignal.set(returnUrl);
    }
    if (folderName !== undefined) {
      this.currentFolderSignal.set(folderName);
    } else if (video.folderName) {
      this.currentFolderSignal.set(video.folderName);
    }
    this.persistCurrentSession();
  }

  clearSelectedVideo(): void {
    this.selectedVideoSignal.set(null);
  }

  setCurrentFolder(folderName: string): void {
    this.currentFolderSignal.set(folderName);
    this.persistCurrentSession();
  }

  clearCurrentFolder(): void {
    this.currentFolderSignal.set(null);
  }

  /**
   * Persists active playback session metadata into localStorage
   */
  private persistCurrentSession(): void {
    const video = this.selectedVideoSignal();
    if (
      !video ||
      video.id.startsWith('vault_') ||
      video.id.startsWith('vault-') ||
      this.currentFolderSignal() === 'Private Vault' ||
      video.folderName === 'Private Vault' ||
      (video.filePath && video.filePath.includes('.vidora_vault'))
    ) {
      return;
    }

    try {
      const session: PlaybackSession = {
        video,
        playlist: this.playlistSignal(),
        returnUrl: this.returnUrlSignal(),
        folderName: this.currentFolderSignal() || video.folderName || 'Other',
        timestamp: Date.now(),
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch (e) {
      console.warn('VideoStateService: Failed to persist playback session', e);
    }
  }

  /**
   * Restores last playback session from localStorage across app restarts
   */
  restoreSession(): PlaybackSession | null {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const session: PlaybackSession = JSON.parse(raw);
      if (session && session.video && (session.video.src || session.video.nativeUri)) {
        if (!this.selectedVideoSignal()) {
          this.selectedVideoSignal.set(session.video);
          if (session.playlist && session.playlist.length > 0) {
            this.playlistSignal.set(session.playlist);
          } else {
            this.playlistSignal.set([session.video]);
          }
          if (session.returnUrl) {
            this.returnUrlSignal.set(session.returnUrl);
          }
          if (session.folderName) {
            this.currentFolderSignal.set(session.folderName);
          }
        }
        return session;
      }
    } catch (e) {
      console.warn('VideoStateService: Failed to restore playback session', e);
    }
    return null;
  }

  /**
   * Updates last playback position in stored session
   */
  updateSessionPosition(position: number): void {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return;
      const session: PlaybackSession = JSON.parse(raw);
      session.lastSavedPosition = position;
      session.timestamp = Date.now();
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch (e) {
      // Ignored
    }
  }

  clearSession(): void {
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (e) {}
    this.selectedVideoSignal.set(null);
    this.playlistSignal.set([]);
  }
}