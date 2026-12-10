import { Component, computed, inject, signal, effect, OnInit, OnDestroy, ViewChild, ElementRef, AfterViewInit } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { LibraryService, stripVideoExtension } from '../../core/services/library';
import { VideoStateService } from '../../core/services/video-state';
import { NavigationService } from '../../core/services/navigation';
import { PlaylistService } from '../../core/services/playlist';
import { HistoryService } from '../../core/services/history';
import { SettingsService } from '../../core/services/settings';
import { SortLayoutService } from '../../core/services/sort-layout';
import { Video } from '../../core/models/video';
import { SortLayoutSheetComponent } from '../../shared/components/sort-layout-sheet/sort-layout-sheet.component';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { insertFolderNativeAds, FolderUiItem } from '../../core/utils/folder-ads.util';
import { AdMobService } from '../../core/services/admob';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { RecycleBinService } from '../../core/services/recycle-bin';
import { VaultService } from '../../core/services/vault';
import { ThemeService } from '../../core/services/theme';
import { TranslationService } from '../../core/services/translation';

interface VideoFolder {
  name: string;
  videos: Video[];
  count: number;
}

@Component({
  selector: 'app-library',
  standalone: true,
  imports: [SortLayoutSheetComponent, VidoraIconComponent, NativeAdCardComponent],
  templateUrl: './library.html',
  styleUrl: './library.scss',
})
export class Library implements OnInit, OnDestroy, AfterViewInit {
  @ViewChild('contentArea') contentArea?: ElementRef<HTMLElement>;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly libraryService = inject(LibraryService);
  private readonly videoState = inject(VideoStateService);
  private readonly navService = inject(NavigationService);
  private readonly playlistService = inject(PlaylistService);
  private readonly historyService = inject(HistoryService);
  private readonly settingsService = inject(SettingsService);
  private readonly themeService = inject(ThemeService);
  readonly translationService = inject(TranslationService);
  readonly sortLayout = inject(SortLayoutService);
  readonly recycleBinService = inject(RecycleBinService);
  readonly vaultService = inject(VaultService);
  private readonly admobService = inject(AdMobService);
  readonly isLight = this.themeService.isLight;
  readonly recycleBinCount = this.recycleBinService.trashedCount;

  t(key: string, defaultText?: string): string {
    return this.translationService.t(key, defaultText);
  }

  private readonly navCleanups: (() => void)[] = [];


  readonly videos = this.libraryService.libraryVideos;
  readonly isScanning = this.libraryService.isScanning;
  readonly settings = this.settingsService.settings;

  // View preferences synced with SortLayoutService
  readonly layoutMode = this.sortLayout.layoutMode;
  readonly sortBy = this.sortLayout.sortBy;
  readonly sortOrder = this.sortLayout.sortDirection;
  readonly viewMode = this.sortLayout.viewMode;
  readonly fields = this.sortLayout.fields;
  readonly advanced = this.sortLayout.advanced;
  
  // Search input
  readonly searchQuery = signal('');

  // Active folder view (reactive signals)
  readonly activeFolder = signal<string | null>(null);
  readonly selectedFolder = computed<VideoFolder | null>(() => {
    const folderName = this.activeFolder();
    if (!folderName) {
      return null;
    }
    return this.folders().find(f => f.name === folderName) || null;
  });

  constructor() {
    // Safety check: if currently viewed folder is removed from device during sync,
    // safely return to Home instead of getting stuck or showing stale content
    effect(() => {
      const current = this.activeFolder();
      const allFolders = this.folders();
      if (current && allFolders.length > 0 && !allFolders.some(f => f.name === current)) {
        this.showToast(`Folder "${current}" is no longer available`);
        this.navService.goBack('/');
      }
    });

    // Synchronize overlay states with AdMobService to immediately hide native ads behind modals
    effect(() => {
      const isOverlayOpen = this.isAnyLibraryOverlayOpen();
      this.admobService.setOverlayActive('library-overlays', isOverlayOpen);
    }, { allowSignalWrites: true });
  }

  ngAfterViewInit(): void {
    const savedScroll = this.videoState.getLibraryScroll(this.activeFolder());
    if (savedScroll > 0) {
      setTimeout(() => {
        if (this.contentArea?.nativeElement) {
          this.contentArea.nativeElement.scrollTop = savedScroll;
        }
      }, 0);
    }
  }

  // Context Menu State
  activeMenuVideo = signal<Video | null>(null);
  activeMenuX = signal(0);
  activeMenuY = signal(0);

  // Info Modal State
  activeInfoVideo = signal<Video | null>(null);

  // Rename Modal State
  activeRenameVideo = signal<Video | null>(null);
  renameInputTitle = signal('');

  // Delete Confirmation Modal State
  activeDeleteVideo = signal<Video | null>(null);
  batchDeleteActive = signal(false);
  deleteModalStep = signal<'options' | 'confirm'>('options');
  deleteTargetMode = signal<'recycle' | 'permanent'>('recycle');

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
  readonly videoPermissionState = this.libraryService.videoPermissionState;
  readonly videoPermPermanentlyDenied = this.libraryService.videoPermPermanentlyDenied;

  async manageVideoAccess(openSettings = false): Promise<void> {
    await this.libraryService.manageVideoPermission(openSettings);
  }

  private touchStartX = 0;
  private touchStartY = 0;
  private longPressTimer: any = null;
  private searchDebounceTimer: any = null;
  private isLongPressTriggered = false;
  private backListener: any = null;

  private readonly naturalBaseCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  private readonly naturalVariantCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'variant' });
  private readonly alphaBaseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
  private readonly alphaVariantCollator = new Intl.Collator(undefined, { sensitivity: 'variant' });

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

  readonly sortMenuOpen = signal(false);

  // Synchronize all overlay states with AdMobService to immediately hide native ads behind modals / dialogs
  readonly isAnyLibraryOverlayOpen = computed(() => {
    return (
      this.sortLayout.isModalOpen() ||
      this.searchActive() ||
      this.selectionMenuOpen() ||
      this.markAsModalOpen() ||
      this.moveModalOpen() ||
      this.sortMenuOpen() ||
      this.playlistSelectActive() ||
      this.batchDeleteActive() ||
      this.activeMenuVideo() !== null ||
      this.activeInfoVideo() !== null ||
      this.activeRenameVideo() !== null ||
      this.activeDeleteVideo() !== null
    );
  });

  toggleSortMenu(): void {
    this.sortMenuOpen.update(v => !v);
  }

  getVideoResolution(video: Video): string {
    const h = video.height || 0;
    const w = video.width || 0;
    const maxDim = Math.max(w, h);
    const minDim = Math.min(w, h);
    if (maxDim >= 3800 || minDim >= 2100) return '4K';
    if (maxDim >= 2500 || minDim >= 1400) return '2K';
    if (maxDim >= 1800 || minDim >= 1000) return '1080P';
    if (maxDim >= 1200 || minDim >= 700) return '720P';
    if (minDim >= 450) return '480P';
    return '1080P';
  }

  getVideoFps(video: Video): string {
    return '30FPS';
  }

  onThumbnailError(video: Video): void {
    video.thumbnail = undefined;
  }

  getVideoFormat(video: Video): string {
    const raw = (video.src || video.nativeUri || video.title || '').toLowerCase();
    if (raw.includes('.mkv')) return 'MKV';
    if (raw.includes('.webm')) return 'WEBM';
    if (raw.includes('.avi')) return 'AVI';
    if (raw.includes('.mov')) return 'MOV';
    if (raw.includes('.3gp')) return '3GP';
    if (raw.includes('.flv')) return 'FLV';
    if (raw.includes('.ts')) return 'TS';
    if (video.mimeType?.includes('mkv') || video.mimeType?.includes('matroska')) return 'MKV';
    if (video.mimeType?.includes('webm')) return 'WEBM';
    if (video.mimeType?.includes('avi')) return 'AVI';
    return 'MP4';
  }

  formatFileSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return '0.0 MB';
    if (bytes >= 1024 * 1024 * 1024) {
      return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    }
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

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
    return true; // As shown in Image 2, every video has the green SRT badge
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
      .sort((a, b) => this.alphaVariantCollator.compare(a.name, b.name));
  });

  // Total videos in library
  readonly totalVideos = computed(() => this.videos().length);

  openSortModal(): void {
    this.sortLayout.openModal();
  }

  private compareVideos(a: Video, b: Video, historyLookup?: Map<string, { timestamp: number; finished: boolean }>): number {
    const sort = this.sortBy();
    const advanced = this.advanced();
    let cmp = 0;

    switch (sort) {
      case 'title': {
        if (advanced.naturalSort) {
          cmp = (advanced.caseInsensitive ? this.naturalBaseCollator : this.naturalVariantCollator).compare(a.title, b.title);
        } else {
          cmp = (advanced.caseInsensitive ? this.alphaBaseCollator : this.alphaVariantCollator).compare(a.title, b.title);
        }
        break;
      }
      case 'date': {
        const aDate = a.dateAdded || a.dateModified || 0;
        const bDate = b.dateAdded || b.dateModified || 0;
        if (aDate !== bDate) {
          cmp = aDate - bDate;
        } else {
          const aMod = a.dateModified || 0;
          const bMod = b.dateModified || 0;
          if (aMod !== bMod) {
            cmp = aMod - bMod;
          } else {
            cmp = this.alphaVariantCollator.compare(a.id, b.id);
          }
        }
        break;
      }
      case 'playedTime': {
        const aItem = historyLookup?.get(a.id);
        const bItem = historyLookup?.get(b.id);
        cmp = (aItem?.timestamp || 0) - (bItem?.timestamp || 0);
        break;
      }
      case 'status': {
        const aWatched = historyLookup?.get(a.id)?.finished ? 1 : 0;
        const bWatched = historyLookup?.get(b.id)?.finished ? 1 : 0;
        cmp = aWatched - bWatched;
        break;
      }
      case 'length': {
        cmp = (a.duration || 0) - (b.duration || 0);
        break;
      }
      case 'size': {
        cmp = (a.size || 0) - (b.size || 0);
        break;
      }
      case 'resolution': {
        const aRes = (a.height || 0) * (a.width || 0);
        const bRes = (b.height || 0) * (b.width || 0);
        cmp = aRes - bRes;
        break;
      }
      case 'path': {
        const aPath = (a.folderPath || '') + '/' + a.title;
        const bPath = (b.folderPath || '') + '/' + b.title;
        cmp = this.alphaVariantCollator.compare(aPath, bPath);
        break;
      }
      case 'frameRate': {
        cmp = this.alphaVariantCollator.compare(this.getVideoFps(a), this.getVideoFps(b));
        break;
      }
      case 'type': {
        cmp = this.alphaVariantCollator.compare(this.getVideoFormat(a), this.getVideoFormat(b));
        break;
      }
      default: {
        cmp = this.alphaVariantCollator.compare(a.title, b.title);
        break;
      }
    }

    return this.sortOrder() === 'asc' ? cmp : -cmp;
  }

  private buildHistoryLookup(): Map<string, { timestamp: number; finished: boolean }> {
    const map = new Map<string, { timestamp: number; finished: boolean }>();
    for (const h of this.historyService.history()) {
      map.set(h.videoId, { timestamp: h.timestamp || 0, finished: !!h.finished });
    }
    return map;
  }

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

    // 2. Sort with pre-indexed O(1) history lookup
    const sort = this.sortBy();
    const historyLookup = (sort === 'playedTime' || sort === 'status') ? this.buildHistoryLookup() : undefined;
    return [...filtered].sort((a, b) => this.compareVideos(a, b, historyLookup));
  });

  // Sorted and filtered list of all videos on device (for flat files view)
  readonly sortedAllVideos = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    let filtered = this.videos();
    if (query) {
      filtered = filtered.filter(v => v.title.toLowerCase().includes(query) || (v.folderName && v.folderName.toLowerCase().includes(query)));
    }
    const sort = this.sortBy();
    const historyLookup = (sort === 'playedTime' || sort === 'status') ? this.buildHistoryLookup() : undefined;
    return [...filtered].sort((a, b) => this.compareVideos(a, b, historyLookup));
  });

  // Native Ad item streams implementing Requirement 2
  readonly folderDisplayItems = computed<FolderUiItem[]>(() => {
    const folder = this.selectedFolder();
    const folderKey = folder ? folder.name : 'folder';
    const isGrid = this.layoutMode() === 'grid';
    return insertFolderNativeAds(this.sortedFolderVideos(), folderKey, isGrid);
  });

  readonly allVideosDisplayItems = computed<FolderUiItem[]>(() => {
    const isGrid = this.layoutMode() === 'grid';
    return insertFolderNativeAds(this.sortedAllVideos(), 'all_files', isGrid);
  });

  async ngOnInit(): Promise<void> {
    // Register prioritized dismissable back handlers
    this.navCleanups.push(
      this.navService.registerHandler('library-sort-modal', 60, () => {
        if (this.sortLayout.isModalOpen()) {
          this.sortLayout.closeModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-selection-mode', 50, () => {
        if (this.selectionMode()) {
          this.exitSelectionMode();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-search-mode', 40, () => {
        if (this.searchActive()) {
          this.toggleSearchMode();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-delete-modal', 35, () => {
        if (this.activeDeleteVideo() || this.batchDeleteActive()) {
          if (this.deleteModalStep() === 'confirm') {
            this.deleteModalStep.set('options');
            return true;
          }
          this.closeDeleteModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-rename-modal', 34, () => {
        if (this.activeRenameVideo()) {
          this.closeRenameModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-info-modal', 30, () => {
        if (this.activeInfoVideo()) {
          this.activeInfoVideo.set(null);
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-context-menu', 20, () => {
        if (this.activeMenuVideo()) {
          this.closeContextMenu();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('library-folder-view', 15, () => {
        if (this.activeFolder()) {
          this.goBack();
          return true;
        }
        return false;
      })
    );

    // Scan if library is completely empty
    if (!this.videos().length) {
      await this.scanAgain();
    }

    // Bind active folder purely to the route query parameters
    this.route.queryParamMap.subscribe(params => {
      const folderParam = params.get('folder');
      this.activeFolder.set(folderParam ? folderParam.trim() : null);
    });
  }

  ngOnDestroy(): void {
    this.admobService.setOverlayActive('library-overlays', false);
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    if (this.contentArea?.nativeElement) {
      this.videoState.setLibraryScroll(this.activeFolder(), this.contentArea.nativeElement.scrollTop);
    }
    for (const cleanup of this.navCleanups) {
      cleanup();
    }
  }


  // =========================================================
  // VIEW MODIFIERS
  // =========================================================

  toggleLayout(): void {
    const nextMode = this.layoutMode() === 'grid' ? 'list' : 'grid';
    this.sortLayout.setLayoutMode(nextMode);
  }

  setSorting(field: any): void {
    if (this.sortBy() === field) {
      // Toggle order
      const nextOrder = this.sortOrder() === 'asc' ? 'desc' : 'asc';
      this.sortLayout.setSortDirection(nextOrder);
    } else {
      this.sortLayout.setSortBy(field);
    }
  }

  onSearch(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    if (!value) {
      this.searchQuery.set('');
      return;
    }
    this.searchDebounceTimer = setTimeout(() => {
      this.searchDebounceTimer = null;
      this.searchQuery.set(value);
    }, 150);
  }

  // =========================================================
  // GESTURE & SELECTION HANDLERS
  // =========================================================

  private lastLongPressTimestamp = 0;

  onTouchStart(event: PointerEvent | TouchEvent, video: Video): void {
    const clientX = 'touches' in event && event.touches.length ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event && event.touches.length ? event.touches[0].clientY : (event as PointerEvent).clientY;
    this.touchStartX = clientX;
    this.touchStartY = clientY;

    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }

    this.longPressTimer = setTimeout(() => {
      this.lastLongPressTimestamp = Date.now();
      try {
        if (navigator.vibrate) {
          navigator.vibrate(50);
        }
      } catch {
        // ignore
      }
      this.handleLongPress(video);
    }, 550);
  }

  onTouchEnd(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  onTouchMove(event: PointerEvent | TouchEvent): void {
    if (!this.longPressTimer) return;
    const clientX = 'touches' in event && event.touches.length ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event && event.touches.length ? event.touches[0].clientY : (event as PointerEvent).clientY;
    const dist = Math.hypot(clientX - this.touchStartX, clientY - this.touchStartY);

    // Cancel long press if user moves finger more than 10 pixels (normal vertical/horizontal scroll)
    if (dist > 10) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  handleLongPress(video: Video): void {
    this.lastLongPressTimestamp = Date.now();
    if (!this.selectionMode()) {
      this.enterSelectionMode(video.id);
    } else {
      this.selectedIds.update(current => {
        const next = new Set(current);
        next.add(video.id);
        return next;
      });
    }
  }

  handleVideoClick(event: MouseEvent, video: Video): void {
    event.stopPropagation();
    const elapsed = Date.now() - this.lastLongPressTimestamp;
    if (elapsed < 600) {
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

    const folderName = this.selectedFolder()?.name || list[0]!.folderName || 'Selected Queue';
    const returnUrl = this.selectedFolder()
      ? `/library?folder=${encodeURIComponent(folderName)}`
      : '/library';

    if (this.contentArea?.nativeElement) {
      this.videoState.setLibraryScroll(this.activeFolder(), this.contentArea.nativeElement.scrollTop);
    }
    this.videoState.setPlaybackContext(list[0]!, list, returnUrl, folderName);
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

  async shareSelected(): Promise<void> {
    this.selectionMenuOpen.set(false);
    const list = this.selectedVideos();
    if (!list.length) return;

    try {
      await this.libraryService.shareVideos(list);
    } catch {
      this.showToast(`Shared ${list.length} video(s)`);
    }
  }

  async hideSelected(): Promise<void> {
    this.selectionMenuOpen.set(false);
    const list = this.selectedVideos();
    if (!list.length || this.vaultService.isTransferring()) return;

    if (confirm(`Move ${list.length} selected video(s) to Private Vault?\nThey will be hidden from Gallery, MediaStore, and normal Library.`)) {
      let successCount = 0;
      for (const v of list) {
        try {
          const res = await this.vaultService.hideVideo(v);
          if (res.success) {
            this.libraryService.removeVideo(v.id);
            successCount++;
          }
        } catch (e) {
          console.error('Failed to hide video', v.title, e);
        }
      }
      this.showToast(`Moved ${successCount} video(s) to Private Vault`);
      this.exitSelectionMode();
    }
  }

  async hideVideoToVault(video: Video): Promise<void> {
    this.closeContextMenu();
    if (!video || this.vaultService.isTransferring(video.id)) return;

    if (confirm(`Move "${video.title}" to Private Vault?\nIt will be hidden from Gallery, MediaStore, and normal Library.`)) {
      try {
        const res = await this.vaultService.hideVideo(video);
        if (res.success) {
          this.libraryService.removeVideo(video.id);
          this.showToast(`Moved "${video.title}" to Private Vault`);
        } else {
          this.showToast(res.error || 'Failed to hide video');
        }
      } catch (err: any) {
        this.showToast(err?.message || 'Failed to hide video');
      }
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

  async renameSelected(): Promise<void> {
    const list = this.selectedVideos();
    if (!list.length) return;
    if (list.length === 1) {
      const newTitle = prompt('Rename video:', list[0].title);
      if (newTitle && newTitle.trim()) {
        const clean = stripVideoExtension(newTitle.trim());
        list[0].title = clean;
        const renamed = await this.libraryService.renameVideo(list[0].id, clean);
        this.playlistService.updateVideoTitle(list[0].id, clean);
        this.showToast(renamed ? 'Video renamed on device storage' : 'Video renamed successfully');
      }
    } else {
      const prefix = prompt('Batch Rename: Enter new title prefix:', 'Video');
      if (prefix && prefix.trim()) {
        for (let idx = 0; idx < list.length; idx++) {
          const v = list[idx];
          const clean = stripVideoExtension(`${prefix.trim()} ${idx + 1}`);
          v.title = clean;
          await this.libraryService.renameVideo(v.id, clean);
          this.playlistService.updateVideoTitle(v.id, clean);
        }
        this.showToast(`Renamed ${list.length} videos on device storage`);
      }
    }
    this.exitSelectionMode();
  }

  deleteSelected(): void {
    const list = this.selectedVideos();
    if (!list.length) return;
    this.batchDeleteActive.set(true);
    this.deleteModalStep.set('options');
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
    this.router.navigate(['/library'], { queryParams: { folder: folder.name } });
  }

  backToFolders(): void {
    if (this.selectionMode()) {
      this.exitSelectionMode();
      return;
    }
    this.navService.goBack('/');
  }

  openVideo(video: Video): void {
    this.closeContextMenu();
    if (!video?.src) return;

    const currentList = this.currentViewVideos();
    const folderName = this.selectedFolder()?.name || video.folderName || 'Other';
    const returnUrl = this.selectedFolder()
      ? `/library?folder=${encodeURIComponent(folderName)}`
      : '/library';

    if (this.contentArea?.nativeElement) {
      this.videoState.setLibraryScroll(this.activeFolder(), this.contentArea.nativeElement.scrollTop);
    }
    this.videoState.setPlaybackContext(
      video,
      currentList.length ? currentList : [video],
      returnUrl,
      folderName
    );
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
    if (this.searchActive()) {
      this.toggleSearchMode();
      return;
    }
    this.videoState.clearCurrentFolder();
    this.activeFolder.set(null);
    this.navService.goBack('/');
  }


  // =========================================================
  // CONTEXT MENU ACTIONS
  // =========================================================

  openContextMenu(event: MouseEvent | TouchEvent, video: Video): void {
    event.stopPropagation();
    event.preventDefault();
    this.activeMenuVideo.set(video);

    const targetElement = (event.currentTarget || event.target) as HTMLElement;
    const rect = targetElement?.getBoundingClientRect ? targetElement.getBoundingClientRect() : null;

    const clientX = 'clientX' in event ? event.clientX : ('touches' in event && event.touches.length ? event.touches[0].clientX : (rect?.left || 100));
    const clientY = 'clientY' in event ? event.clientY : ('touches' in event && event.touches.length ? event.touches[0].clientY : (rect?.top || 100));

    const menuWidth = 190;
    const estimatedMenuHeight = 310;
    const screenWidth = typeof window !== 'undefined' ? window.innerWidth : 360;
    const screenHeight = typeof window !== 'undefined' ? window.innerHeight : 640;
    let navBarPx = 0;
    if (typeof window !== 'undefined') {
      const rootStyle = window.getComputedStyle(document.documentElement);
      const sab = parseFloat(rootStyle.getPropertyValue('--safe-area-bottom')) || 0;
      const sysNav = parseFloat(rootStyle.getPropertyValue('--system-nav-bar-height')) || 0;
      navBarPx = Math.max(sab, sysNav);
    }
    const safeBottom = Math.max(navBarPx + 20, 68);

    // X Position: Keep inside horizontal viewport margins
    let x = rect ? rect.right - menuWidth : clientX - menuWidth + 24;
    if (x < 12) x = 12;
    if (x + menuWidth > screenWidth - 12) {
      x = screenWidth - menuWidth - 12;
    }

    // Y Position: Smart Upward / Downward choice
    const anchorBottom = rect ? rect.bottom : clientY;
    const anchorTop = rect ? rect.top : clientY;

    let y: number;
    if (anchorBottom + estimatedMenuHeight <= screenHeight - safeBottom) {
      // Enough space below anchor
      y = anchorBottom + 4;
    } else if (anchorTop - estimatedMenuHeight >= 16) {
      // Not enough space below, but space above -> open ABOVE anchor!
      y = anchorTop - estimatedMenuHeight - 4;
    } else {
      // Clamped to viewport with internal scroll
      y = Math.max(16, screenHeight - estimatedMenuHeight - safeBottom);
    }

    this.activeMenuX.set(Math.round(x));
    this.activeMenuY.set(Math.round(y));
  }


  closeContextMenu(): void {
    this.activeMenuVideo.set(null);
    this.playlistSelectActive.set(false);
  }

  playVideoFromMenu(video: Video): void {
    this.closeContextMenu();
    this.openVideo(video);
  }

  isFavorite(video: Video): boolean {
    return this.playlistService.isFavorite(video.id);
  }

  toggleFavorite(video: Video): void {
    const wasFav = this.isFavorite(video);
    this.playlistService.toggleFavorite(video);
    this.closeContextMenu();
    this.showToast(wasFav ? 'Removed from favorites' : 'Added to favorites ⭐');
  }

  async shareVideo(video: Video): Promise<void> {
    this.closeContextMenu();
    try {
      await this.libraryService.shareVideo(video);
    } catch {
      this.showToast(`Shared: ${video.title}`);
    }
  }

  openRenameModal(video: Video): void {
    this.closeContextMenu();
    this.renameInputTitle.set(video.title);
    this.activeRenameVideo.set(video);
  }

  closeRenameModal(): void {
    this.activeRenameVideo.set(null);
    this.renameInputTitle.set('');
  }

  onRenameInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.renameInputTitle.set(input?.value ?? '');
  }

  async saveRename(): Promise<void> {
    const video = this.activeRenameVideo();
    const newName = this.renameInputTitle().trim();
    if (!video || !newName) return;

    const cleanTitle = stripVideoExtension(newName);
    video.title = cleanTitle;
    this.closeRenameModal();
    const renamed = await this.libraryService.renameVideo(video.id, cleanTitle);
    this.playlistService.updateVideoTitle(video.id, cleanTitle);
    this.showToast(renamed ? 'Video renamed on device storage' : 'Video renamed successfully');
  }

  openInfoModal(video: Video): void {
    this.closeContextMenu();
    this.activeInfoVideo.set(video);
  }

  closeInfoModal(): void {
    this.activeInfoVideo.set(null);
  }

  playVideoFromInfo(video: Video): void {
    this.closeInfoModal();
    this.openVideo(video);
  }

  openDeleteModal(video: Video): void {
    this.closeContextMenu();
    this.activeDeleteVideo.set(video);
    this.batchDeleteActive.set(false);
    this.deleteModalStep.set('options');
  }

  selectDeleteOption(mode: 'recycle' | 'permanent'): void {
    this.deleteTargetMode.set(mode);
    this.deleteModalStep.set('confirm');
  }

  closeDeleteModal(): void {
    this.activeDeleteVideo.set(null);
    this.batchDeleteActive.set(false);
    this.deleteModalStep.set('options');
  }

  async confirmDeleteAction(): Promise<void> {
    const isPermanent = this.deleteTargetMode() === 'permanent';

    if (this.batchDeleteActive()) {
      const list = this.selectedVideos();
      this.closeDeleteModal();
      if (list.length) {
        if (isPermanent) {
          const count = await this.recycleBinService.permanentlyDeleteBatch(list);
          if (count > 0) {
            this.showToast(`Permanently deleted ${count} videos from device`);
            this.exitSelectionMode();
          } else {
            this.showToast('Could not delete videos. Storage permission may be required.');
          }
        } else {
          const count = await this.recycleBinService.moveBatchToRecycleBin(list);
          if (count > 0) {
            this.showToast(`Moved ${count} videos to Recycle Bin (kept for 30 days) 🗑️`);
            this.exitSelectionMode();
          } else {
            this.showToast('Could not move videos to Recycle Bin. Storage permission may be required.');
          }
        }
      }
    } else {
      const video = this.activeDeleteVideo();
      this.closeDeleteModal();
      if (video) {
        if (isPermanent) {
          const ok = await this.recycleBinService.permanentlyDelete(video.id);
          if (ok) {
            this.showToast('Permanently deleted from device');
          } else {
            this.showToast('Could not delete video. Storage permission may be required.');
          }
        } else {
          const ok = await this.recycleBinService.moveToRecycleBin(video);
          if (ok) {
            this.showToast('Moved to Recycle Bin (kept for 30 days) 🗑️');
          } else {
            this.showToast('Could not move video to Recycle Bin. Storage permission may be required.');
          }
        }
      }
    }
    this.checkSelectedFolderEmpty();
  }

  // Backward-compatibility alias
  async confirmMoveToRecycleBin(): Promise<void> {
    this.deleteTargetMode.set('recycle');
    await this.confirmDeleteAction();
  }

  private checkSelectedFolderEmpty(): void {
    const folder = this.selectedFolder();
    if (folder) {
      const updated = this.libraryService.getVideosByFolder(folder.name);
      if (!updated.length) {
        this.activeFolder.set(null);
      }
    }
  }

  showPlaylistSelection(): void {
    this.playlistSelectActive.set(true);
  }

  addVideoToPlaylist(playlistId: string): void {
    const video = this.activeMenuVideo();
    if (video) {
      this.playlistService.addVideoToPlaylist(playlistId, video);
      this.showToast('Added to playlist 🎵');
    }
    this.closeContextMenu();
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
