import { Injectable, signal } from '@angular/core';
import { Video } from '../models/video';

export interface Playlist {
  id: string;
  name: string;
  videos: Video[];
  createdAt: number;
}

const PLAYLISTS_STORAGE_KEY = 'chaupal-player-playlists';
const FAVORITES_STORAGE_KEY = 'chaupal-player-favorites';

@Injectable({
  providedIn: 'root',
})
export class PlaylistService {
  private readonly playlistsSignal = signal<Playlist[]>(this.loadPlaylists());
  private readonly favoritesSignal = signal<Video[]>(this.loadFavorites());

  readonly playlists = this.playlistsSignal.asReadonly();
  readonly favorites = this.favoritesSignal.asReadonly();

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
    this.playlistsSignal.update((current) => {
      const updated = current.filter((p) => p.id !== id);
      this.persistPlaylists(updated);
      return updated;
    });
  }

  renamePlaylist(id: string, newName: string): void {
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
      const stored = localStorage.getItem(PLAYLISTS_STORAGE_KEY);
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
      const stored = localStorage.getItem(FAVORITES_STORAGE_KEY);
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
}
