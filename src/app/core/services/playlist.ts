import { Injectable, signal, computed } from '@angular/core';
import { Video } from '../models/video';

export interface Playlist {
  id: string;
  name: string;
  videos: Video[];
  createdAt: number;
}

export const FAVORITES_PLAYLIST_ID = 'playlist-favorites';

const PLAYLISTS_STORAGE_KEY = 'vidora-player-playlists';
const LEGACY_PLAYLISTS_STORAGE_KEY = 'chaupal-player-playlists';
const FAVORITES_STORAGE_KEY = 'vidora-player-favorites';
const LEGACY_FAVORITES_STORAGE_KEY = 'chaupal-player-favorites';

@Injectable({
  providedIn: 'root',
})
export class PlaylistService {
  private readonly playlistsSignal = signal<Playlist[]>(this.loadPlaylists());
  private readonly favoritesSignal = signal<Video[]>(this.loadFavorites());

  readonly playlists = computed(() => {
    const raw = this.playlistsSignal();
    const excludedIds = this.getVaultExcludedIds();
    const favs = this.favorites();

    const filtered = raw
      .filter((p) => p.id !== FAVORITES_PLAYLIST_ID)
      .map((p) => ({
        ...p,
        videos: p.videos.filter(
          (v) =>
            !v.id.startsWith('vault_') &&
            !v.id.startsWith('vault-') &&
            !excludedIds.has(v.id) &&
            (!v.nativeUri || !excludedIds.has(v.nativeUri)) &&
            (!v.filePath || (!excludedIds.has(v.filePath) && !v.filePath.includes('.vidora_vault') && !v.filePath.endsWith('.vsafe')))
        ),
      }));

    if (favs.length > 0) {
      const favPlaylist: Playlist = {
        id: FAVORITES_PLAYLIST_ID,
        name: 'Favorites',
        videos: favs,
        createdAt: 0,
      };
      return [favPlaylist, ...filtered];
    }

    return filtered;
  });

  readonly favorites = computed(() => {
    const raw = this.favoritesSignal();
    const excludedIds = this.getVaultExcludedIds();
    return raw.filter(
      (v) =>
        !v.id.startsWith('vault_') &&
        !v.id.startsWith('vault-') &&
        !excludedIds.has(v.id) &&
        (!v.nativeUri || !excludedIds.has(v.nativeUri)) &&
        (!v.filePath || (!excludedIds.has(v.filePath) && !v.filePath.includes('.vidora_vault') && !v.filePath.endsWith('.vsafe')))
    );
  });

  // =========================================================
  // FAVORITES
  // =========================================================

  addToFavorites(video: Video): void {
    if (!video || !video.id) return;
    
    this.favoritesSignal.update((current) => {
      if (current.some((v) => v.id === video.id)) {
        return current;
      }
      const updated = [video, ...current];
      this.persistFavorites(updated);
      return updated;
    });
  }

  removeFromFavorites(videoId: string): void {
    this.favoritesSignal.update((current) => {
      const updated = current.filter((v) => v.id !== videoId);
      this.persistFavorites(updated);
      return updated;
    });
  }

  isFavorite(videoId: string): boolean {
    return this.favoritesSignal().some((v) => v.id === videoId);
  }

  toggleFavorite(video: Video): void {
    if (this.isFavorite(video.id)) {
      this.removeFromFavorites(video.id);
    } else {
      this.addToFavorites(video);
    }
  }

  // =========================================================
  // PLAYLISTS
  // =========================================================

  createPlaylist(name: string): Playlist | null {
    const trimmed = name.trim();
    if (!trimmed) return null;

    const id = `playlist-${Date.now()}`;
    const newPlaylist: Playlist = {
      id,
      name: trimmed,
      videos: [],
      createdAt: Date.now(),
    };

    this.playlistsSignal.update((current) => {
      const updated = [...current, newPlaylist];
      this.persistPlaylists(updated);
      return updated;
    });

    return newPlaylist;
  }

  deletePlaylist(id: string): void {
    if (id === FAVORITES_PLAYLIST_ID) {
      this.favoritesSignal.set([]);
      this.persistFavorites([]);
      return;
    }
    this.playlistsSignal.update((current) => {
      const updated = current.filter((p) => p.id !== id);
      this.persistPlaylists(updated);
      return updated;
    });
  }

  renamePlaylist(id: string, newName: string): void {
    if (id === FAVORITES_PLAYLIST_ID) return;
    const trimmed = newName.trim();
    if (!trimmed) return;

    this.playlistsSignal.update((current) => {
      const updated = current.map((p) => {
        if (p.id === id) {
          return { ...p, name: trimmed };
        }
        return p;
      });
      this.persistPlaylists(updated);
      return updated;
    });
  }

  addVideoToPlaylist(playlistId: string, video: Video): void {
    if (!video || !video.id) return;
    if (playlistId === FAVORITES_PLAYLIST_ID) {
      this.addToFavorites(video);
      return;
    }

    this.playlistsSignal.update((current) => {
      const updated = current.map((p) => {
        if (p.id === playlistId) {
          if (p.videos.some((v) => v.id === video.id)) {
            return p; // Already exists
          }
          return { ...p, videos: [...p.videos, video] };
        }
        return p;
      });
      this.persistPlaylists(updated);
      return updated;
    });
  }

  removeVideoFromPlaylist(playlistId: string, videoId: string): void {
    if (playlistId === FAVORITES_PLAYLIST_ID) {
      this.removeFromFavorites(videoId);
      return;
    }

    this.playlistsSignal.update((current) => {
      const updated = current.map((p) => {
        if (p.id === playlistId) {
          return { ...p, videos: p.videos.filter((v) => v.id !== videoId) };
        }
        return p;
      });
      this.persistPlaylists(updated);
      return updated;
    });
  }

  updateVideoTitle(videoId: string, newTitle: string): void {
    const trimmed = newTitle.trim();
    if (!trimmed) return;

    this.favoritesSignal.update((favs) => {
      const updated = favs.map((v) => (v.id === videoId ? { ...v, title: trimmed } : v));
      this.persistFavorites(updated);
      return updated;
    });

    this.playlistsSignal.update((pls) => {
      const updated = pls.map((p) => ({
        ...p,
        videos: p.videos.map((v) => (v.id === videoId ? { ...v, title: trimmed } : v)),
      }));
      this.persistPlaylists(updated);
      return updated;
    });
  }

  removeVideoFromAll(videoId: string): void {
    this.removeFromFavorites(videoId);
    this.playlistsSignal.update((pls) => {
      const updated = pls.map((p) => ({
        ...p,
        videos: p.videos.filter((v) => v.id !== videoId),
      }));
      this.persistPlaylists(updated);
      return updated;
    });
  }

  reorderVideos(playlistId: string, fromIndex: number, toIndex: number): void {
    this.playlistsSignal.update((current) => {
      const updated = current.map((p) => {
        if (p.id === playlistId) {
          const videos = [...p.videos];
          const [moved] = videos.splice(fromIndex, 1);
          videos.splice(toIndex, 0, moved);
          return { ...p, videos };
        }
        return p;
      });
      this.persistPlaylists(updated);
      return updated;
    });
  }

  // =========================================================
  // PERSISTENCE
  // =========================================================

  private loadPlaylists(): Playlist[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const stored = localStorage.getItem(PLAYLISTS_STORAGE_KEY) || localStorage.getItem(LEGACY_PLAYLISTS_STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch (e) {
      console.warn('PlaylistService: Failed to load playlists.', e);
      return [];
    }
  }

  private persistPlaylists(playlists: Playlist[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
    } catch (e) {
      console.warn('PlaylistService: Failed to save playlists.', e);
    }
  }

  private loadFavorites(): Video[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const stored = localStorage.getItem(FAVORITES_STORAGE_KEY) || localStorage.getItem(LEGACY_FAVORITES_STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch (e) {
      console.warn('PlaylistService: Failed to load favorites.', e);
      return [];
    }
  }

  private persistFavorites(favorites: Video[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
    } catch (e) {
      console.warn('PlaylistService: Failed to save favorites.', e);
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
}
