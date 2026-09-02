import { Component, computed, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { LibraryService } from '../../core/services/library';
import { VideoStateService } from '../../core/services/video-state';
import { HistoryService, HistoryItem } from '../../core/services/history';
import { PlaylistService, Playlist } from '../../core/services/playlist';
import { SettingsService, PlayerSettings } from '../../core/services/settings';
import { ThemeService } from '../../core/services/theme';
import { Video } from '../../core/models/video';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { TranslatePipe } from '../../core/services/translation';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [NativeAdCardComponent, TranslatePipe],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly libraryService = inject(LibraryService);
  private readonly videoState = inject(VideoStateService);
  private readonly historyService = inject(HistoryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly settingsService = inject(SettingsService);
  readonly themeService = inject(ThemeService);

  readonly videos = this.libraryService.libraryVideos;
  readonly history = this.historyService.history;
  readonly playlists = this.playlistService.playlists;
  readonly favorites = this.playlistService.favorites;
  readonly settings = this.settingsService.settings;
  readonly activeThemeColor = this.themeService.activeClassicColor;
  readonly themeMode = this.themeService.mode;
  readonly isLight = this.themeService.isLight;

  // Search State
  readonly searchActive = signal(false);
  readonly searchQuery = signal('');

  // Settings Panel State
  readonly settingsActive = signal(false);

  // Playlists Panel State
  readonly playlistsActive = signal(false);
  readonly newPlaylistName = signal('');

  private backListener: any = null;

  // Continue Watching list (not finished)
  readonly continueWatching = computed(() => {
    return this.history().filter(item => !item.finished).slice(0, 5);
  });

  readonly continueWatchingSingle = computed(() => {
    const list = this.history().filter(item => !item.finished);
    return list.length ? list[0] : null;
  });

  // Recently Added (last 6 scanned videos)
  readonly recentlyAdded = computed(() => {
    return this.videos().slice(0, 6);
  });

  // Folders calculated dynamically from video metadata
  readonly folders = computed(() => {
    const map = new Map<string, number>();

    for (const video of this.videos()) {
      const folder = video.folderName || 'Other';
      map.set(folder, (map.get(folder) || 0) + 1);
    }

    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  // Search results
  readonly searchResults = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return [];
    return this.videos().filter(
      video =>
        video.title.toLowerCase().includes(q) ||
        (video.folderName || '').toLowerCase().includes(q)
    );
  });

  getNewVideosCount(folderName: string): number {
    const folderVideos = this.videos().filter(v => (v.folderName || 'Other') === folderName);
    const watchedIds = new Set(this.history().map(h => h.videoId));
    return folderVideos.filter(v => !watchedIds.has(v.id)).length;
  }

  async ngOnInit(): Promise<void> {
    try {
      this.backListener = await App.addListener('backButton', () => {
        if (this.searchActive()) {
          this.toggleSearch();
        } else if (this.settingsActive()) {
          this.settingsActive.set(false);
        } else if (this.playlistsActive()) {
          this.playlistsActive.set(false);
        } else {
          // Exit app when on home root screen
          App.exitApp();
        }
      });
    } catch {
      // web fallback
    }

    // Scan library automatically if empty
    if (!this.videos().length) {
      try {
        await this.libraryService.scanDeviceVideos();
      } catch (error) {
        console.error('Home: Auto scan failed.', error);
      }
    }
  }

  ngOnDestroy(): void {
    if (this.backListener) {
      this.backListener.remove();
    }
  }

  openVideo(video: Video): void {
    if (!video?.src) return;
    this.videoState.setSelectedVideo(video);
    this.videoState.setCurrentFolder(video.folderName || 'Other');
    this.router.navigate(['/player']);
  }

  resumeHistoryVideo(item: HistoryItem): void {
    const video = this.videos().find(v => v.id === item.videoId);
    if (video) {
      this.openVideo(video);
    } else {
      // Fallback if video isn't in scanned library anymore (e.g. mock/loaded manually)
      const fallbackVideo: Video = {
        id: item.videoId,
        title: item.title,
        src: item.src,
        thumbnail: item.thumbnail,
        duration: item.duration,
        size: item.size,
        folderName: item.folderName
      };
      this.openVideo(fallbackVideo);
    }
  }

  openFolder(folderName: string): void {
    this.videoState.setCurrentFolder(folderName);
    this.router.navigate(['/library']);
  }

  openLibrary(): void {
    this.videoState.clearCurrentFolder();
    this.router.navigate(['/library']);
  }

  // =========================================================
  // SEARCH ACTIONS
  // =========================================================

  toggleSearch(): void {
    this.searchActive.update(v => !v);
    if (!this.searchActive()) {
      this.searchQuery.set('');
    }
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery.set(value);
  }

  // =========================================================
  // SETTINGS ACTIONS
  // =========================================================

  toggleSettings(): void {
    this.settingsActive.update(v => !v);
  }

  openThemePage(): void {
    this.settingsActive.set(false);
    this.router.navigate(['/theme']);
  }

  updateSetting(key: keyof PlayerSettings, value: any): void {
    this.settingsService.updateSettings({ [key]: value });
  }

  resetSettings(): void {
    this.settingsService.resetSettings();
  }

  // =========================================================
  // PLAYLIST ACTIONS
  // =========================================================

  togglePlaylists(): void {
    this.playlistsActive.update(v => !v);
  }

  createPlaylist(nameInput: HTMLInputElement): void {
    const name = nameInput.value.trim();
    if (name) {
      this.playlistService.createPlaylist(name);
      nameInput.value = '';
    }
  }

  deletePlaylist(event: Event, id: string): void {
    event.stopPropagation();
    this.playlistService.deletePlaylist(id);
  }

  openPlaylist(playlist: Playlist): void {
    if (playlist.videos.length > 0) {
      this.videoState.setSelectedVideo(playlist.videos[0]);
      // Load entire playlist into player by setting a special playlist context
      this.openVideo(playlist.videos[0]);
    } else {
      alert('Playlist is empty. Add videos from the Library!');
    }
  }

  // =========================================================
  // UTILITIES
  // =========================================================

  getFolderIcon(folderName: string): string {
    const value = folderName.toLowerCase();
    if (value.includes('camera') || value.includes('dcim')) return '📷';
    if (value.includes('whatsapp')) return '💬';
    if (value.includes('download')) return '⬇️';
    if (value.includes('telegram')) return '✈️';
    if (value.includes('movie')) return '🎬';
    if (value.includes('screen')) return '📱';
    return '📁';
  }

  formatDuration(seconds?: number): string {
    if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
      return '--:--';
    }
    const totalSeconds = Math.floor(seconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainingSeconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
  }

  formatRemaining(item: HistoryItem): string {
    const remaining = Math.max(0, item.duration - item.lastPosition);
    return this.formatDuration(remaining);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  formatSize(bytes?: number): string {
    if (!bytes) return '';
    const mb = bytes / (1024 * 1024);
    if (mb < 1000) return `${mb.toFixed(1)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  openManualPage(): void {
    this.settingsActive.set(false);
    this.router.navigate(['/manual']);
  }

  rescanMediaFolders(): void {
    void this.libraryService.scanDeviceVideos();
  }

  clearAppCache(): void {
    this.historyService.clearHistory();
  }

  shouldShowInListAd(index: number, total: number): boolean {
    return (index + 1) % 8 === 0 || (index === total - 1 && total >= 4 && total < 8);
  }
}
