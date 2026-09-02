import { Component, computed, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { LibraryService } from '../../core/services/library';
import { VideoStateService } from '../../core/services/video-state';
import { PlaylistService } from '../../core/services/playlist';
import { HistoryService } from '../../core/services/history';
import { SettingsService } from '../../core/services/settings';
import { Video } from '../../core/models/video';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { TranslatePipe } from '../../core/services/translation';

interface VideoFolder {
  name: string;
  videos: Video[];
  count: number;
}

@Component({
  selector: 'app-library',
  standalone: true,
  imports: [NativeAdCardComponent, TranslatePipe],
  templateUrl: './library.html',
  styleUrl: './library.scss',
})
export class Library implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly libraryService = inject(LibraryService);
  private readonly videoState = inject(VideoStateService);
  private readonly playlistService = inject(PlaylistService);
  private readonly historyService = inject(HistoryService);
  private readonly settingsService = inject(SettingsService);

  readonly videos = this.libraryService.libraryVideos;
  readonly isScanning = this.libraryService.isScanning;
  readonly settings = this.settingsService.settings;

  // View preferences synced with Settings (default to list layout)
  readonly layoutMode = signal<'grid' | 'list'>('list');
  readonly sortBy = signal<'name' | 'date' | 'size' | 'duration'>('name');
  readonly sortOrder = signal<'asc' | 'desc'>('asc');
  readonly viewMode = signal<'folder' | 'files'>('folder');
  readonly fields = signal({ showPath: true, showSize: true, showDuration: true });
  
  // Search input
  readonly searchQuery = signal('');

  // Active folder view (reactive signals)
  readonly activeFolder = signal<string | null>(null);
  readonly selectedFolder = computed<VideoFolder | null>(() => {
    const folderName = this.activeFolder();
    if (!folderName) return null;
    return this.folders().find(f => f.name === folderName) || null;
  });

  // Context Menu State
  activeMenuVideo = signal<Video | null>(null);
  activeMenuX = signal(0);
  activeMenuY = signal(0);

  // Info Modal State
  activeInfoVideo = signal<Video | null>(null);

  // Add to Playlist Submenu State
  playlistSelectActive = signal(false);

  readonly searchActive = signal(false);
  readonly isFolderFavorite = signal(false);

  // =========================================================
  // MULTI-SELECT / ACTION MODE STATE
  // =========================================================
  readonly selectionMode = signal(false);
  readonly selectedIds = signal<Set<string>>(new Set());
  readonly selectionMenuOpen = signal(false);
  readonly markAsModalOpen = signal(false);
  readonly moveModalOpen = signal(false);
  readonly toastMessage = signal<string | null>(null);

  private touchStartX = 0;
  private touchStartY = 0;
  private longPressTimer: any = null;
  private isLongPressTriggered = false;
  private backListener: any = null;

  readonly selectedVideos = computed<Video[]>(() => {
    const ids = this.selectedIds();
    return this.videos().filter(v => ids.has(v.id));
  });

  readonly selectedCount = computed(() => this.selectedIds().size);

  readonly currentViewVideos = computed<Video[]>(() => {
    return this.selectedFolder() ? this.sortedFolderVideos() : this.videos();
  });

  readonly totalViewCount = computed(() => this.currentViewVideos().length);

  readonly isAllSelected = computed(() => {
    const total = this.totalViewCount();
    return total > 0 && this.selectedCount() === total;
  });

  toggleSearchMode(): void {
    this.searchActive.update(v => !v);
    if (!this.searchActive()) {
      this.searchQuery.set('');
    }
  }

  toggleFolderFavorite(): void {
    this.isFolderFavorite.update(v => !v);
  }

  hasSubtitles(video: Video): boolean {
    const title = video.title.toLowerCase();
    return video.id.includes('device') || title.includes('sub') || title.includes('esub') || title.includes('srt') || video.id === 'web-5';
  }
  readonly playlists = this.playlistService.playlists;

  // History mapping to show watch progress bar
  readonly watchHistoryMap = computed(() => {
    const map = new Map<string, number>(); // videoId -> watchedPercentage
    for (const item of this.historyService.history()) {
      if (!item.finished) {
        map.set(item.videoId, item.watchedPercentage);
      }
    }
    return map;
  });

  // Folder compilation with counts, filtered by search query
  readonly folders = computed<VideoFolder[]>(() => {
    const map = new Map<string, Video[]>();
    const query = this.searchQuery().trim().toLowerCase();

    for (const video of this.videos()) {
      const folderName = video.folderName || 'Other';
      
      // If query is specified, check if video title matches OR folder name matches
      if (query && !video.title.toLowerCase().includes(query) && !folderName.toLowerCase().includes(query)) {
        continue;
      }

      const existing = map.get(folderName) ?? [];
      existing.push(video);
      map.set(folderName, existing);
    }

    return Array.from(map.entries())
      .map(([name, videos]) => ({
        name,
        videos,
        count: videos.length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  // Total videos in library
  readonly totalVideos = computed(() => this.videos().length);

  // Sorted and filtered videos inside the currently selected folder
  readonly sortedFolderVideos = computed(() => {
    const folder = this.selectedFolder();
    if (!folder) return [];

    const query = this.searchQuery().trim().toLowerCase();
    
    // 1. Filter by search query
    let filtered = folder.videos;
    if (query) {
      filtered = filtered.filter(v => v.title.toLowerCase().includes(query));
    }

    // 2. Sort by active criteria
    const sortField = this.sortBy();
    const order = this.sortOrder();

    const sorted = [...filtered].sort((a, b) => {
      let comparison = 0;

      if (sortField === 'name') {
        comparison = a.title.localeCompare(b.title);
      } else if (sortField === 'duration') {
        comparison = (a.duration || 0) - (b.duration || 0);
      } else if (sortField === 'size') {
        comparison = (a.size || 0) - (b.size || 0);
      } else if (sortField === 'date') {
        // Use ID position or name sorting as date backup
        comparison = a.id.localeCompare(b.id);
      }

      return order === 'asc' ? comparison : -comparison;
    });

    return sorted;
  });

  // Sorted and filtered list of all videos on device (for flat files view)
  readonly sortedAllVideos = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    let filtered = this.videos();
    if (query) {
      filtered = filtered.filter(v => v.title.toLowerCase().includes(query) || (v.folderName && v.folderName.toLowerCase().includes(query)));
    }
    const sortField = this.sortBy();
    const order = this.sortOrder();
    return [...filtered].sort((a, b) => {
      let comparison = 0;
      if (sortField === 'name') {
        comparison = a.title.localeCompare(b.title);
      } else if (sortField === 'duration') {
        comparison = (a.duration || 0) - (b.duration || 0);
      } else if (sortField === 'size') {
        comparison = (a.size || 0) - (b.size || 0);
      } else if (sortField === 'date') {
        comparison = a.id.localeCompare(b.id);
      }
      return order === 'asc' ? comparison : -comparison;
    });
  });


  async ngOnInit(): Promise<void> {
    // 1. Load preferences (default to list mode)
    this.layoutMode.set('list');
    this.sortBy.set(this.settings().defaultSorting);
    this.sortOrder.set(this.settings().sortOrder);

    // 2. Register hardware / gesture back button listener
    try {
      this.backListener = await App.addListener('backButton', () => {
        if (this.selectionMode()) {
          this.exitSelectionMode();
        } else if (this.searchActive()) {
          this.toggleSearchMode();
        } else if (this.activeInfoVideo()) {
          this.activeInfoVideo.set(null);
        } else if (this.activeMenuVideo()) {
          this.closeContextMenu();
        } else {
          this.goBack();
        }
      });
    } catch {
      // web fallback
    }

    // 3. Scan if empty
    if (!this.videos().length) {
      await this.scanAgain();
    }

    // 4. Open folder set by router/home screen
    const targetFolder = this.videoState.currentFolder();
    if (targetFolder) {
      this.activeFolder.set(targetFolder);
    }
  }

  ngOnDestroy(): void {
    if (this.backListener) {
      this.backListener.remove();
    }
  }

  // =========================================================
  // VIEW MODIFIERS
  // =========================================================

  toggleLayout(): void {
    const nextMode = this.layoutMode() === 'grid' ? 'list' : 'grid';
    this.layoutMode.set(nextMode);
    this.settingsService.updateSettings({ layoutMode: nextMode });
  }

  setSorting(field: 'name' | 'date' | 'size' | 'duration'): void {
    if (this.sortBy() === field) {
      // Toggle order
      const nextOrder = this.sortOrder() === 'asc' ? 'desc' : 'asc';
      this.sortOrder.set(nextOrder);
      this.settingsService.updateSettings({ sortOrder: nextOrder });
    } else {
      this.sortBy.set(field);
      this.settingsService.updateSettings({ defaultSorting: field });
    }
  }

  onSearch(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery.set(value);
  }

  // =========================================================
  // GESTURE & SELECTION HANDLERS
  // =========================================================

  onTouchStart(event: PointerEvent | TouchEvent, video: Video): void {
    const clientX = 'touches' in event ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event ? event.touches[0].clientY : (event as PointerEvent).clientY;
    this.touchStartX = clientX;
    this.touchStartY = clientY;
    this.isLongPressTriggered = false;

    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
    }

    this.longPressTimer = setTimeout(() => {
      this.isLongPressTriggered = true;
      try {
        if (navigator.vibrate) {
          navigator.vibrate(40);
        }
      } catch {
        // ignore
      }
      this.handleLongPress(video);
    }, 360);
  }

  onTouchEnd(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  onTouchMove(event: PointerEvent | TouchEvent): void {
    if (!this.longPressTimer) return;
    const clientX = 'touches' in event ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event ? event.touches[0].clientY : (event as PointerEvent).clientY;
    const dist = Math.hypot(clientX - this.touchStartX, clientY - this.touchStartY);

    // Only cancel if movement exceeds 14 pixels (deliberate scroll)
    if (dist > 14) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  handleLongPress(video: Video): void {
    if (!this.selectionMode()) {
      this.enterSelectionMode(video.id);
    } else {
      this.toggleVideoSelection(video.id);
    }
  }

  handleVideoClick(video: Video): void {
    if (this.isLongPressTriggered) {
      this.isLongPressTriggered = false;
      return;
    }
    if (this.selectionMode()) {
      this.toggleVideoSelection(video.id);
      return;
    }
    this.openVideo(video);
  }

  enterSelectionMode(videoId?: string): void {
    this.selectionMode.set(true);
    if (videoId) {
      this.selectedIds.set(new Set([videoId]));
    }
    this.closeContextMenu();
  }

  exitSelectionMode(): void {
    this.selectionMode.set(false);
    this.selectedIds.set(new Set());
    this.selectionMenuOpen.set(false);
    this.markAsModalOpen.set(false);
    this.moveModalOpen.set(false);
  }

  toggleVideoSelection(videoId: string): void {
    this.selectedIds.update(current => {
      const next = new Set(current);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      if (next.size === 0) {
        this.selectionMode.set(false);
      }
      return next;
    });
  }

  toggleSelectAll(): void {
    if (this.isAllSelected()) {
      this.exitSelectionMode();
    } else {
      const allIds = this.currentViewVideos().map(v => v.id);
      this.selectedIds.set(new Set(allIds));
    }
  }

  // =========================================================
  // BATCH ACTIONS (HEADER & FOOTER BAR)
  // =========================================================

  playSelectedQueue(): void {
    const list = this.selectedVideos();
    if (!list.length) return;

    // Set first video and queue
    this.videoState.setSelectedVideo(list[0]);
    this.videoState.setCurrentFolder(list[0].folderName || 'Selected Queue');
    this.exitSelectionMode();
    this.router.navigate(['/player']);
  }

  showSelectedDetails(): void {
    const list = this.selectedVideos();
    if (list.length === 1) {
      this.activeInfoVideo.set(list[0]);
    } else if (list.length > 1) {
      const totalDuration = list.reduce((acc, v) => acc + (v.duration || 0), 0);
      const totalSize = list.reduce((acc, v) => acc + (v.size || 0), 0);
      alert(`Selected ${list.length} videos\nTotal Duration: ${this.formatDuration(totalDuration)}\nTotal Size: ${this.formatSize(totalSize)}`);
    }
  }

  playUsingExternal(): void {
    this.selectionMenuOpen.set(false);
    const list = this.selectedVideos();
    if (!list.length) return;
    const target = list[0];

    if (navigator.share) {
      navigator.share({
        title: target.title,
        text: `Play with external player: ${target.title}`,
        url: target.src
      }).catch(() => {});
    } else {
      window.open(target.src, '_blank');
    }
  }

  shareSelected(): void {
    this.selectionMenuOpen.set(false);
    const list = this.selectedVideos();
    if (!list.length) return;

    if (navigator.share) {
      navigator.share({
        title: `Chaupal Player Videos (${list.length})`,
        text: list.map(v => v.title).join(', '),
        url: list[0].src
      }).catch(() => {});
    } else {
      alert(`Sharing ${list.length} video links:\n` + list.map(v => v.src).join('\n'));
    }
  }

  hideSelected(): void {
    this.selectionMenuOpen.set(false);
    const list = this.selectedVideos();
    if (!list.length) return;

    if (confirm(`Hide ${list.length} selected video(s) from library?`)) {
      list.forEach(v => this.libraryService.removeVideo(v.id));
      this.showToast(`Hidden ${list.length} video(s) from library`);
      this.exitSelectionMode();
    }
  }

  moveSelected(): void {
    const list = this.selectedVideos();
    if (!list.length) return;
    const targetFolder = prompt('Move selected video(s) to folder:', list[0].folderName || 'Movies');
    if (targetFolder && targetFolder.trim()) {
      const trimmed = targetFolder.trim();
      list.forEach(v => { v.folderName = trimmed; });
      this.showToast(`Moved ${list.length} video(s) to "${trimmed}"`);
      this.exitSelectionMode();
    }
  }

  copySelected(): void {
    const list = this.selectedVideos();
    if (!list.length) return;
    const playlistName = prompt('Copy to Playlist name:', 'My Favorites');
    if (playlistName && playlistName.trim()) {
      const pl = this.playlistService.createPlaylist(playlistName.trim()) || this.playlists().find(p => p.name.toLowerCase() === playlistName.trim().toLowerCase());
      if (pl) {
        list.forEach(v => this.playlistService.addVideoToPlaylist(pl.id, v));
        this.showToast(`Copied ${list.length} video(s) to playlist "${playlistName}"`);
      }
      this.exitSelectionMode();
    }
  }

  markAsWatched(): void {
    const list = this.selectedVideos();
    list.forEach(v => {
      this.historyService.saveProgress(v, v.duration || 100, v.duration || 100);
    });
    this.showToast(`Marked ${list.length} video(s) as watched`);
    this.exitSelectionMode();
  }

  markAsFavorite(): void {
    const list = this.selectedVideos();
    list.forEach(v => {
      if (!this.playlistService.isFavorite(v.id)) {
        this.playlistService.toggleFavorite(v);
      }
    });
    this.showToast(`Added ${list.length} video(s) to Favorites`);
    this.exitSelectionMode();
  }

  renameSelected(): void {
    const list = this.selectedVideos();
    if (!list.length) return;
    if (list.length === 1) {
      const newTitle = prompt('Rename video:', list[0].title);
      if (newTitle && newTitle.trim()) {
        list[0].title = newTitle.trim();
        this.showToast('Video renamed successfully');
      }
    } else {
      const prefix = prompt('Batch Rename: Enter new title prefix:', 'Video');
      if (prefix && prefix.trim()) {
        list.forEach((v, idx) => {
          v.title = `${prefix.trim()} ${idx + 1}`;
        });
        this.showToast(`Renamed ${list.length} videos`);
      }
    }
    this.exitSelectionMode();
  }

  deleteSelected(): void {
    const list = this.selectedVideos();
    if (!list.length) return;

    if (confirm(`Are you sure you want to delete ${list.length} selected video(s)?`)) {
      list.forEach(v => this.libraryService.removeVideo(v.id));
      this.showToast(`Deleted ${list.length} video(s)`);
      this.exitSelectionMode();
    }
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set(null);
      }
    }, 2800);
  }

  // =========================================================
  // NAVIGATION
  // =========================================================

  openFolder(folder: VideoFolder): void {
    if (this.selectionMode()) return;
    this.activeFolder.set(folder.name);
    this.videoState.setCurrentFolder(folder.name);
  }

  backToFolders(): void {
    if (this.selectionMode()) {
      this.exitSelectionMode();
      return;
    }
    this.activeFolder.set(null);
    this.videoState.clearCurrentFolder();
  }

  openVideo(video: Video): void {
    if (!video?.src) return;

    this.videoState.setSelectedVideo(video);
    this.videoState.setCurrentFolder(video.folderName || 'Other');
    this.router.navigate(['/player']);
  }

  async scanAgain(): Promise<void> {
    try {
      await this.libraryService.scanDeviceVideos();
    } catch (error) {
      console.error('Library: Failed to scan videos.', error);
    }
  }

  goBack(): void {
    if (this.selectionMode()) {
      this.exitSelectionMode();
      return;
    }
    this.videoState.clearCurrentFolder();
    this.router.navigate(['/']);
  }

  // =========================================================
  // CONTEXT MENU ACTIONS
  // =========================================================

  openContextMenu(event: MouseEvent, video: Video): void {
    event.stopPropagation();
    event.preventDefault();
    this.activeMenuVideo.set(video);
    
    // Set position constraints (keep it inside screen bounds)
    const x = Math.min(event.clientX, window.innerWidth - 180);
    const y = Math.min(event.clientY, window.innerHeight - 250);
    this.activeMenuX.set(x);
    this.activeMenuY.set(y);
  }

  closeContextMenu(): void {
    this.activeMenuVideo.set(null);
    this.playlistSelectActive.set(false);
  }

  isFavorite(video: Video): boolean {
    return this.playlistService.isFavorite(video.id);
  }

  toggleFavorite(video: Video): void {
    this.playlistService.toggleFavorite(video);
    this.closeContextMenu();
  }

  openInfoModal(video: Video): void {
    this.activeInfoVideo.set(video);
    this.closeContextMenu();
  }

  closeInfoModal(): void {
    this.activeInfoVideo.set(null);
  }

  showPlaylistSelection(): void {
    this.playlistSelectActive.set(true);
  }

  addVideoToPlaylist(playlistId: string): void {
    const video = this.activeMenuVideo();
    if (video) {
      this.playlistService.addVideoToPlaylist(playlistId, video);
    }
    this.closeContextMenu();
  }

  shareVideo(video: Video): void {
    this.closeContextMenu();
    if (navigator.share) {
      navigator.share({
        title: video.title,
        text: `Check out this video: ${video.title}`,
        url: video.src
      }).catch(err => console.log('Share failed', err));
    } else {
      alert(`Sharing link: ${video.src}`);
    }
  }

  renameVideo(video: Video): void {
    this.closeContextMenu();
    const newName = prompt('Rename Video', video.title);
    if (newName && newName.trim()) {
      video.title = newName.trim();
    }
  }

  deleteVideo(video: Video): void {
    this.closeContextMenu();
    if (confirm(`Are you sure you want to delete ${video.title}?`)) {
      this.libraryService.removeVideo(video.id);
      
      // Update selected folder display if empty
      const folder = this.selectedFolder();
      if (folder) {
        const updated = this.libraryService.getVideosByFolder(folder.name);
        if (!updated.length) {
          this.activeFolder.set(null);
        }
      }
    }
  }

  clearLibrary(): void {
    if (confirm('Are you sure you want to clear the entire video library? This will not delete physical files.')) {
      this.libraryService.clearLibrary();
      this.activeFolder.set(null);
    }
  }

  // =========================================================
  // PRESENTATION HELPERS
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

  formatSize(bytes?: number): string {
    if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
      return '--';
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / Math.pow(1024, exponent);
    return `${value.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
  }

  getWatchedProgress(videoId: string): number {
    return this.watchHistoryMap().get(videoId) || 0;
  }

  trackFolder(index: number, folder: VideoFolder): string {
    return folder.name;
  }

  trackVideo(index: number, video: Video): string {
    return video.id;
  }

  shouldShowInListAd(index: number, total: number): boolean {
    return (index + 1) % 8 === 0 || (index === total - 1 && total >= 4 && total < 8);
  }
}
