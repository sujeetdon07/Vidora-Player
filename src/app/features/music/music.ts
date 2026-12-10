import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import {
  AudioTagInspectionResult,
  EditableAudioTags,
  MUSIC_EQ_PRESETS,
  MUSIC_SKIP_INTERVAL_OPTIONS,
  MUSIC_SPEED_PRESETS,
  MusicAlbumSummary,
  MusicArtistSummary,
  MusicEqProfile,
  MusicFormatFilter,
  MusicPlayerService,
  MusicPlaylist,
  MusicReplayGainMode,
  MusicSleepTimerMode,
  MusicSortField,
  MusicTrack,
  MusicVisualizerMode,
  TrackTechnicalMetadata,
} from '../../core/services/music-player.service';
import {
  AnalyticsDateFilter,
  MusicAnalyticsSummary,
} from '../../core/services/music-analytics.service';
import { BackupRestorePreview } from '../../core/services/music-backup.service';
import { M3uImportResult } from '../../core/utils/m3u.util';
import {
  SmartPlaylistDefinition,
  SmartPlaylistRule,
  SmartPlaylistSortField,
  SmartRuleField,
  SmartRuleOperator,
  getSmartPlaylistRuleSummary,
} from '../../core/utils/smart-playlist.util';
import { MusicLyricsService, ResolvedTrackLyrics } from '../../core/services/music-lyrics.service';
import { LyricLine, findActiveLyricIndex } from '../../core/utils/lyrics-parser.util';
import { EqualizerInfo } from '../../core/services/player';
import { RecycleBinService } from '../../core/services/recycle-bin';
import { NavigationService } from '../../core/services/navigation';
import { ThemeService } from '../../core/services/theme';
import { AdMobService } from '../../core/services/admob';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { AppBottomNavComponent } from '../../shared/components/app-bottom-nav/app-bottom-nav.component';
import { MusicTrackListComponent } from './components/music-track-list.component';
import { MusicLyricsViewComponent } from './components/music-lyrics-view.component';
import { ArtworkAccentPalette, extractArtworkAccent } from './utils/artwork-palette.util';

export type MusicTab =
  | 'home'
  | 'songs'
  | 'albums'
  | 'artists'
  | 'genres'
  | 'folders'
  | 'playlists'
  | 'favorites';

const BASE_MUSIC_TABS: MusicTab[] = [
  'home',
  'songs',
  'albums',
  'artists',
  'folders',
  'playlists',
  'favorites',
];

const ALL_MUSIC_TABS_ORDER: MusicTab[] = [
  'home',
  'songs',
  'albums',
  'artists',
  'genres',
  'folders',
  'playlists',
  'favorites',
];

export interface MusicSortOption {
  id: MusicSortField;
  label: string;
}

export const MUSIC_SORT_OPTIONS: MusicSortOption[] = [
  { id: 'title', label: 'Title' },
  { id: 'artist', label: 'Artist' },
  { id: 'album', label: 'Album' },
  { id: 'duration', label: 'Duration' },
  { id: 'dateAdded', label: 'Recently Added' },
  { id: 'recentlyPlayed', label: 'Recently Played' },
  { id: 'mostPlayed', label: 'Most Played' },
  { id: 'trackNumber', label: 'Track Number' },
  { id: 'year', label: 'Release Year' },
];

@Component({
  selector: 'app-music',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    VidoraIconComponent,
    NativeAdCardComponent,
    AppBottomNavComponent,
    MusicTrackListComponent,
    MusicLyricsViewComponent,
  ],
  templateUrl: './music.html',
  styleUrl: './music.scss',
})
export class Music implements OnInit, OnDestroy {
  protected readonly Math = Math;
  readonly isNative = Capacitor.isNativePlatform();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly navService = inject(NavigationService);
  readonly themeService = inject(ThemeService);
  readonly admobService = inject(AdMobService);
  readonly musicService = inject(MusicPlayerService);
  readonly lyricsService = inject(MusicLyricsService);
  private readonly recycleBinService = inject(RecycleBinService);

  readonly isLight = this.themeService.isLight;
  readonly isAmoled = this.themeService.isAmoledMode;
  readonly activeTab = signal<MusicTab>('home');
  readonly slideDirection = signal<'left' | 'right' | 'none'>('none');
  readonly searchActive = signal<boolean>(false);
  readonly searchQuery = signal<string>('');

  readonly visibleTabs = computed<MusicTab[]>(() => {
    const hasGenres = this.musicService.genres().length > 0;
    return hasGenres ? ALL_MUSIC_TABS_ORDER : BASE_MUSIC_TABS;
  });

  // Drilldown inside Folders / Albums / Artists / Genres / Playlists
  readonly selectedGroupType = signal<'folder' | 'album' | 'artist' | 'genre' | null>(null);
  readonly selectedGroupTitle = signal<string | null>(null);
  readonly selectedGroupTracks = signal<MusicTrack[] | null>(null);
  readonly selectedAlbum = signal<MusicAlbumSummary | null>(null);
  readonly selectedArtist = signal<MusicArtistSummary | null>(null);
  readonly selectedPlaylistId = signal<string | null>(null);
  readonly selectedPlaylist = computed<MusicPlaylist | null>(() => {
    const id = this.selectedPlaylistId();
    if (!id) return null;
    return this.musicService.playlists().find((p) => p.id === id) || null;
  });

  // Sorting & Filtering Sheet
  readonly sortOptions = MUSIC_SORT_OPTIONS;
  readonly sortSheetOpen = signal<boolean>(false);

  // Multi-select & Bulk Actions
  readonly selectionMode = signal<boolean>(false);
  readonly selectedTrackIds = signal<Set<string>>(new Set());
  readonly selectedCount = computed(() => this.selectedTrackIds().size);

  // Track Three-Dot Menu & Action Modals
  readonly activeMenuTrack = signal<MusicTrack | null>(null);
  readonly activeMenuX = signal<number>(0);
  readonly activeMenuY = signal<number>(0);
  readonly playlistModalTracks = signal<MusicTrack[]>([]);
  readonly playlistModalTrack = computed<MusicTrack | null>(() => {
    const list = this.playlistModalTracks();
    return list.length === 1 ? list[0] : null;
  });
  readonly newPlaylistName = signal<string>('');
  readonly tabNewPlaylistName = signal<string>('');
  readonly activeRenameTrack = signal<MusicTrack | null>(null);
  readonly renameInputTitle = signal<string>('');
  readonly activeInfoTrack = signal<MusicTrack | null>(null);
  readonly activeDeleteTracks = signal<MusicTrack[]>([]);

  // Phase 5: Music Statistics & Listening Analytics
  readonly statsModalOpen = signal<boolean>(false);
  readonly statsDateFilter = signal<AnalyticsDateFilter>('all');
  readonly statsSubTab = signal<'overview' | 'history' | 'added'>('overview');
  readonly clearStatsConfirmOpen = signal<boolean>(false);
  readonly analyticsSummary = computed<MusicAnalyticsSummary>(() =>
    this.musicService.analyticsService.computeSummary(
      this.musicService.tracks(),
      this.statsDateFilter()
    )
  );

  // Phase 5: Smart Playlists & Builder
  private appStateListenerHandle: { remove: () => Promise<void> } | null = null;

  readonly selectedSmartPlaylistId = signal<string | null>(null);
  readonly selectedSmartPlaylist = computed<SmartPlaylistDefinition | null>(() => {
    const id = this.selectedSmartPlaylistId();
    if (!id) return null;
    return this.musicService.allSmartPlaylists().find((sp) => sp.id === id) || null;
  });
  readonly smartPlaylistCounts = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const sp of this.musicService.allSmartPlaylists()) {
      counts[sp.id] = this.musicService.evaluateSmartPlaylistTracks(sp).length;
    }
    return counts;
  });
  readonly activeSmartPlaylistTracks = computed<MusicTrack[]>(() => {
    const def = this.selectedSmartPlaylist();
    if (!def) return [];
    const tracks = this.musicService.evaluateSmartPlaylistTracks(def);
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  });
  readonly smartBuilderOpen = signal<boolean>(false);
  readonly smartBuilderEditingId = signal<string | null>(null);
  readonly smartBuilderName = signal<string>('');
  readonly smartBuilderMatchMode = signal<'all' | 'any'>('all');
  readonly smartBuilderRules = signal<SmartPlaylistRule[]>([]);
  readonly smartBuilderSortBy = signal<SmartPlaylistSortField>('playCount');
  readonly smartBuilderSortDir = signal<'asc' | 'desc'>('desc');
  readonly smartBuilderLimit = signal<number | null>(null);

  // Phase 5: M3U Import Preview Modal
  readonly m3uImportModalOpen = signal<boolean>(false);
  readonly m3uImportResult = signal<M3uImportResult | null>(null);
  readonly m3uImportPlaylistName = signal<string>('');
  readonly m3uShowUnresolved = signal<boolean>(false);

  // Phase 5: Backup & Restore Modal
  readonly backupModalOpen = signal<boolean>(false);
  readonly backupBusy = signal<boolean>(false);
  readonly backupPreview = signal<BackupRestorePreview | null>(null);
  readonly backupRestoreMode = signal<'merge' | 'replace'>('merge');
  readonly backupLastStatus = signal<string | null>(null);

  // Phase 5: Audio Tag Editor Modal
  readonly tagEditorTrack = signal<MusicTrack | null>(null);
  readonly tagEditorLoading = signal<boolean>(false);
  readonly tagEditorSaving = signal<boolean>(false);
  readonly tagEditorInspection = signal<AudioTagInspectionResult | null>(null);
  readonly tagEditorDraft = signal<EditableAudioTags>({
    title: '',
    artist: '',
    album: '',
    albumArtist: '',
    genre: '',
    year: '',
    trackNumber: '',
    discNumber: '',
    composer: '',
    comment: '',
  });
  readonly tagEditorConfirmStep = signal<boolean>(false);
  readonly tagEditorError = signal<string | null>(null);
  readonly activeDeleteTrack = computed<MusicTrack | null>(() => {
    const list = this.activeDeleteTracks();
    return list.length > 0 ? list[0] : null;
  });
  readonly deleteModalStep = signal<'options' | 'confirm'>('options');
  readonly deleteTargetMode = signal<'recycle' | 'permanent'>('recycle');

  // Playlist management modals
  readonly renamePlaylistTarget = signal<MusicPlaylist | null>(null);
  readonly renamePlaylistInput = signal<string>('');
  readonly deletePlaylistConfirm = signal<MusicPlaylist | null>(null);
  readonly addSongsPickerOpen = signal<boolean>(false);
  readonly addSongsPickerSelectedIds = signal<Set<string>>(new Set());

  readonly toastMessage = signal<string | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Full Now Playing, Synchronized Lyrics & Queue Power Tools
  readonly nowPlayingOpen = signal<boolean>(false);
  readonly queueOpen = signal<boolean>(false);
  readonly sleepMenuOpen = signal<boolean>(false);
  readonly lyricsOpen = signal<boolean>(false);
  readonly activeLyrics = signal<ResolvedTrackLyrics | null>(null);
  readonly lyricsLoading = signal<boolean>(false);
  readonly clearQueueConfirmOpen = signal<boolean>(false);
  readonly saveQueuePlaylistOpen = signal<boolean>(false);
  readonly saveQueuePlaylistName = signal<string>('');
  readonly loadQueuePlaylistOpen = signal<boolean>(false);
  readonly queueDragFromIndex = signal<number | null>(null);
  readonly queueDragOverIndex = signal<number | null>(null);
  private queueDragCleanup: (() => void) | null = null;
  readonly eqOpen = signal<boolean>(false);
  readonly eqSubTab = signal<'eq' | 'effects' | 'playback'>('eq');
  readonly newProfileName = signal<string>('');
  readonly showRemainingTime = signal<boolean>(false);
  readonly dynamicPalette = signal<ArtworkAccentPalette | null>(null);
  readonly npArtworkTransition = signal<'left' | 'right' | 'none'>('none');

  readonly npAmbientWash = computed<string>(() => {
    const rgb =
      this.dynamicPalette()?.rgb ||
      this.themeService.activeClassicColor().rgb ||
      '124, 58, 237';
    if (this.isLight()) {
      return `linear-gradient(180deg, rgba(${rgb}, 0.16) 0%, rgba(${rgb}, 0.05) 45%, transparent 80%)`;
    }
    return `radial-gradient(circle at 50% 26%, rgba(${rgb}, 0.30) 0%, rgba(${rgb}, 0.08) 44%, transparent 74%)`;
  });

  readonly equalizerData = computed<EqualizerInfo | null>(() => {
    const dsp = this.musicService.dspState();
    return {
      supported: dsp.supported,
      enabled: dsp.eqEnabled,
      currentPreset: MUSIC_EQ_PRESETS.findIndex((p) => p.name === dsp.presetName),
      presets: MUSIC_EQ_PRESETS.map((p) => p.name),
      numBands: dsp.bands.length,
      minBandLevel: dsp.minBandLevel,
      maxBandLevel: dsp.maxBandLevel,
      bands: dsp.bands,
      bassBoost: dsp.bassBoost,
    };
  });
  readonly isSeeking = signal<boolean>(false);
  readonly seekPreview = signal<number>(0);

  readonly dspPresets = MUSIC_EQ_PRESETS;
  readonly skipIntervalOptions = MUSIC_SKIP_INTERVAL_OPTIONS;
  readonly replayGainModes: { id: MusicReplayGainMode; label: string }[] = [
    { id: 'off', label: 'Off' },
    { id: 'track', label: 'Track' },
    { id: 'album', label: 'Album' },
  ];
  readonly visualizerModes: { id: MusicVisualizerMode; label: string }[] = [
    { id: 'bars', label: 'Bars' },
    { id: 'wave', label: 'Wave' },
    { id: 'circle', label: 'Pulse' },
    { id: 'off', label: 'Off' },
  ];

  // 10-second Native Ad countdown inside Now Playing artwork showcase
  readonly npAdTimerActive = signal<boolean>(false);
  readonly npAdSecondsLeft = signal<number>(0);

  private npAdInterval: ReturnType<typeof setInterval> | null = null;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeTracking = false;

  private npSwipeStartX = 0;
  private npSwipeStartY = 0;
  private npSwipeTracking = false;

  private backCleanup: (() => void) | null = null;
  private querySub: any = null;
  private lastHandledNpTrigger = 0;

  constructor() {
    this.lastHandledNpTrigger = this.musicService.openNowPlayingTrigger();

    effect(() => {
      const overlayOpen =
        this.sleepMenuOpen() ||
        this.eqOpen() ||
        this.lyricsOpen() ||
        this.clearQueueConfirmOpen() ||
        this.saveQueuePlaylistOpen() ||
        this.loadQueuePlaylistOpen() ||
        this.sortSheetOpen() ||
        this.searchActive() ||
        Boolean(this.activeMenuTrack()) ||
        this.playlistModalTracks().length > 0 ||
        Boolean(this.activeRenameTrack()) ||
        Boolean(this.activeInfoTrack()) ||
        this.activeDeleteTracks().length > 0 ||
        Boolean(this.renamePlaylistTarget()) ||
        Boolean(this.deletePlaylistConfirm()) ||
        this.addSongsPickerOpen() ||
        this.statsModalOpen() ||
        this.smartBuilderOpen() ||
        this.m3uImportModalOpen() ||
        this.backupModalOpen() ||
        Boolean(this.tagEditorTrack()) ||
        (this.nowPlayingOpen() && this.queueOpen());
      this.admobService.setOverlayActive('music-overlays', overlayOpen);
    });

    effect(() => {
      this.musicService.isNowPlayingOpen.set(this.nowPlayingOpen());
    });

    effect(() => {
      this.musicService.setMiniPlayerSuppressed('music-selection', this.selectionMode());
    });

    effect(() => {
      const trigger = this.musicService.openNowPlayingTrigger();
      if (trigger > this.lastHandledNpTrigger && this.musicService.currentTrack()) {
        this.lastHandledNpTrigger = trigger;
        this.openNowPlaying();
      }
    });

    effect(() => {
      const visNeeded =
        this.nowPlayingOpen() &&
        !this.npAdTimerActive() &&
        !this.queueOpen() &&
        !this.lyricsOpen() &&
        this.musicService.dspState().visualizerMode !== 'off';
      void this.musicService.setVisualizerUiVisible(visNeeded);
    });

    // Dynamic accent extraction from active artwork
    effect(() => {
      const cur = this.musicService.currentTrack();
      const artSrc = cur ? this.musicService.getTrackArtwork(cur) : '';
      if (!artSrc) {
        this.dynamicPalette.set(null);
        return;
      }
      void extractArtworkAccent(artSrc).then((palette) => {
        if (this.musicService.currentTrack()?.id === cur?.id) {
          this.dynamicPalette.set(palette);
        }
      });
    });

    // Fetch technical audio quality badge lazily when Now Playing track changes
    effect(() => {
      const cur = this.musicService.currentTrack();
      if (this.nowPlayingOpen() && cur) {
        void this.musicService.fetchTrackMetadata(cur);
      }
    });

    // Reload synchronized lyrics automatically when switching tracks while lyrics view is open
    effect(() => {
      const open = this.lyricsOpen();
      const cur = this.musicService.currentTrack();
      if (open && cur) {
        void this.loadActiveTrackLyrics(cur);
      } else if (!cur) {
        this.activeLyrics.set(null);
      }
    });
  }

  readonly filteredSongs = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const sorted = this.musicService.sortAndFilterTracks(this.musicService.tracks(), true);
    if (!q) return sorted;
    return sorted.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.folderName.toLowerCase().includes(q)
    );
  });

  readonly filteredFavorites = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const sorted = this.musicService.sortAndFilterTracks(this.musicService.favoriteTracks(), true);
    if (!q) return sorted;
    return sorted.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  });

  readonly filteredFolders = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.musicService.folders();
    if (!q) return list;
    return list.filter((f) => f.name.toLowerCase().includes(q));
  });

  readonly filteredAlbums = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.musicService.albums();
    if (!q) return list;
    return list.filter((a) => a.name.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q));
  });

  readonly filteredArtists = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.musicService.artists();
    if (!q) return list;
    return list.filter((a) => a.name.toLowerCase().includes(q));
  });

  readonly filteredGenres = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.musicService.genres();
    if (!q) return list;
    return list.filter((g) => g.name.toLowerCase().includes(q));
  });

  readonly filteredPlaylists = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.musicService.playlists();
    if (!q) return list;
    return list.filter((p) => p.name.toLowerCase().includes(q));
  });

  // Track list displayed inside Folder / Album / Artist / Genre drilldown
  readonly activeGroupDisplayedTracks = computed(() => {
    const raw = this.selectedGroupTracks();
    if (!raw) return null;
    const q = this.searchQuery().trim().toLowerCase();
    let base = raw;
    if (this.selectedGroupType() === 'album') {
      base = [...raw].sort((a, b) => {
        const dA = a.discNumber || 0;
        const dB = b.discNumber || 0;
        if (dA !== dB) return dA - dB;
        const tA = a.trackNumber || 9999;
        const tB = b.trackNumber || 9999;
        if (tA !== tB) return tA - tB;
        return a.title.localeCompare(b.title);
      });
    } else {
      base = this.musicService.sortAndFilterTracks(raw, false);
    }
    if (!q) return base;
    return base.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  });

  readonly activePlaylistDisplayedTracks = computed(() => {
    const pl = this.selectedPlaylist();
    if (!pl) return [];
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return pl.tracks;
    return pl.tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  });

  // Tracks visible in the current list context for Select All / Bulk Actions
  readonly currentContextTracks = computed<MusicTrack[]>(() => {
    if (this.selectedPlaylist()) return this.activePlaylistDisplayedTracks();
    const groupTracks = this.activeGroupDisplayedTracks();
    if (groupTracks) return groupTracks;
    if (this.activeTab() === 'favorites') return this.filteredFavorites();
    if (this.activeTab() === 'songs') return this.filteredSongs();
    return [];
  });

  readonly selectedTracksList = computed<MusicTrack[]>(() => {
    const ids = this.selectedTrackIds();
    if (ids.size === 0) return [];
    const context = this.currentContextTracks();
    const map = this.musicService.trackMap();
    const fromContext = context.filter((t) => ids.has(t.id));
    if (fromContext.length === ids.size) return fromContext;
    const out: MusicTrack[] = [];
    for (const id of ids) {
      const t = map.get(id);
      if (t) out.push(t);
    }
    return out;
  });

  readonly isAllSelected = computed(() => {
    const list = this.currentContextTracks();
    return list.length > 0 && this.selectedTrackIds().size >= list.length;
  });

  readonly areAllSelectedFavorites = computed(() => {
    const list = this.selectedTracksList();
    return list.length > 0 && list.every((t) => this.musicService.isFavorite(t.id));
  });

  readonly displayedSeekValue = computed(() =>
    this.isSeeking() ? this.seekPreview() : this.musicService.position()
  );

  readonly displayedProgressPercent = computed(() => {
    const dur = this.musicService.duration();
    if (!dur || dur <= 0) return 0;
    return Math.min(100, Math.max(0, (this.displayedSeekValue() / dur) * 100));
  });

  readonly currentLyricsUserOffsetMs = computed(() => {
    const cur = this.musicService.currentTrack();
    return this.lyricsService.getTrackOffsetMs(cur?.id);
  });

  readonly activeLyricIndex = computed<number>(() => {
    if (!this.lyricsOpen()) return -1;
    const lyrics = this.activeLyrics();
    if (!lyrics || !lyrics.parsed.hasTimestamps || lyrics.parsed.lines.length === 0) {
      return -1;
    }
    const posMs = this.displayedSeekValue() * 1000;
    const totalOffset = lyrics.parsed.metadata.offsetMs + this.currentLyricsUserOffsetMs();
    return findActiveLyricIndex(lyrics.parsed.lines, posMs, totalOffset);
  });

  readonly speedOptions = MUSIC_SPEED_PRESETS;
  readonly sleepOptions = [0, 15, 30, 45, 60];
  readonly customSleepMinutes = signal<string>('');

  readonly currentNpMeta = computed<TrackTechnicalMetadata | null>(() => {
    const track = this.musicService.currentTrack();
    if (!track) return null;
    const cached = this.musicService.trackMetadataCache()[track.id];
    return {
      id: track.id,
      genre: cached?.genre || track.genre,
      year: cached?.year || track.year,
      trackNumber: cached?.trackNumber || track.trackNumber,
      discNumber: cached?.discNumber || track.discNumber,
      composer: cached?.composer || track.composer,
      bitrate: cached?.bitrate || track.bitrate,
      sampleRate: cached?.sampleRate || track.sampleRate,
      channels: cached?.channels || track.channels,
    };
  });

  readonly activeInfoMeta = computed<TrackTechnicalMetadata | null>(() => {
    const track = this.activeInfoTrack();
    if (!track) return null;
    const cached = this.musicService.trackMetadataCache()[track.id];
    return {
      id: track.id,
      genre: cached?.genre || track.genre,
      year: cached?.year || track.year,
      trackNumber: cached?.trackNumber || track.trackNumber,
      discNumber: cached?.discNumber || track.discNumber,
      composer: cached?.composer || track.composer,
      bitrate: cached?.bitrate || track.bitrate,
      sampleRate: cached?.sampleRate || track.sampleRate,
      channels: cached?.channels || track.channels,
    };
  });

  async ngOnInit(): Promise<void> {
    await this.musicService.restoreSavedSession();
    const missingCount = this.musicService.restoredMissingNotice();
    if (missingCount > 0) {
      this.musicService.restoredMissingNotice.set(0);
      this.showToast(`Removed ${missingCount} missing track(s) from saved queue`);
    }
    this.backCleanup = this.navService.registerHandler('music-page-handler', 45, () => {
      if (this.deletePlaylistConfirm()) {
        this.deletePlaylistConfirm.set(null);
        return true;
      }
      if (this.renamePlaylistTarget()) {
        this.renamePlaylistTarget.set(null);
        return true;
      }
      if (this.addSongsPickerOpen()) {
        this.closeAddSongsPicker();
        return true;
      }
      if (this.activeDeleteTracks().length > 0) {
        this.closeDeleteModal();
        return true;
      }
      if (this.activeInfoTrack()) {
        this.closeInfoModal();
        return true;
      }
      if (this.activeRenameTrack()) {
        this.closeRenameModal();
        return true;
      }
      if (this.playlistModalTracks().length > 0) {
        this.closePlaylistModal();
        return true;
      }
      if (this.activeMenuTrack()) {
        this.closeTrackMenu();
        return true;
      }
      if (this.sortSheetOpen()) {
        this.sortSheetOpen.set(false);
        return true;
      }
      if (this.clearQueueConfirmOpen()) {
        this.clearQueueConfirmOpen.set(false);
        return true;
      }
      if (this.saveQueuePlaylistOpen()) {
        this.saveQueuePlaylistOpen.set(false);
        return true;
      }
      if (this.loadQueuePlaylistOpen()) {
        this.loadQueuePlaylistOpen.set(false);
        return true;
      }
      if (this.lyricsOpen()) {
        this.lyricsOpen.set(false);
        return true;
      }
      if (this.eqOpen()) {
        this.eqOpen.set(false);
        return true;
      }
      if (this.sleepMenuOpen()) {
        this.sleepMenuOpen.set(false);
        return true;
      }
      if (this.queueOpen()) {
        this.queueOpen.set(false);
        return true;
      }
      if (this.nowPlayingOpen()) {
        this.closeNowPlaying();
        return true;
      }
      if (this.selectionMode()) {
        this.exitSelectionMode();
        return true;
      }
      if (this.tagEditorTrack()) {
        this.closeTagEditor();
        return true;
      }
      if (this.backupModalOpen()) {
        this.closeBackupModal();
        return true;
      }
      if (this.m3uImportModalOpen()) {
        this.closeM3uImportModal();
        return true;
      }
      if (this.smartBuilderOpen()) {
        this.closeSmartBuilder();
        return true;
      }
      if (this.statsModalOpen()) {
        this.closeStatsModal();
        return true;
      }
      if (this.selectedSmartPlaylistId()) {
        this.selectedSmartPlaylistId.set(null);
        return true;
      }
      if (this.selectedPlaylistId()) {
        this.clearGroupSelection();
        return true;
      }
      if (this.selectedGroupTracks()) {
        this.clearGroupSelection();
        return true;
      }
      if (this.searchActive()) {
        this.toggleSearch(false);
        return true;
      }
      if (this.activeTab() !== 'home') {
        this.switchTab('home', 'right');
        return true;
      }
      this.goBack();
      return true;
    });

    this.querySub = this.route.queryParamMap.subscribe((params) => {
      if (params.get('nowPlaying') === '1' && this.musicService.currentTrack()) {
        this.openNowPlaying();
      }
    });

    const granted = await this.musicService.checkPermission();
    if (granted && this.musicService.tracks().length === 0) {
      await this.musicService.scanMusic();
    }

    if (Capacitor.isNativePlatform()) {
      try {
        this.appStateListenerHandle = await App.addListener('appStateChange', async ({ isActive }) => {
          if (!isActive) return;
          const nowGranted = await this.musicService.checkPermission();
          if (nowGranted && this.musicService.tracks().length === 0) {
            await this.musicService.scanMusic();
          }
        });
      } catch {}
    }
  }

  ngOnDestroy(): void {
    this.backCleanup?.();
    this.querySub?.unsubscribe?.();
    this.queueDragCleanup?.();
    void this.appStateListenerHandle?.remove();
    this.appStateListenerHandle = null;
    this.stopNpAdTimer();
    this.musicService.isNowPlayingOpen.set(false);
    this.musicService.setMiniPlayerSuppressed('music-selection', false);
    void this.musicService.setVisualizerUiVisible(false);
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.admobService.setOverlayActive('music-overlays', false);
    void this.admobService.hideBottomBanner();
  }

  goBack(): void {
    if (this.selectionMode()) {
      this.exitSelectionMode();
      return;
    }
    if (this.selectedSmartPlaylistId()) {
      this.selectedSmartPlaylistId.set(null);
      return;
    }
    if (this.selectedPlaylistId() || this.selectedGroupTracks()) {
      this.clearGroupSelection();
      return;
    }
    if (this.activeTab() !== 'home') {
      this.switchTab('home', 'right');
      return;
    }
    this.navService.goBack('/');
  }

  switchTab(tab: MusicTab, direction?: 'left' | 'right'): void {
    const order = this.visibleTabs();
    const prevIdx = order.indexOf(this.activeTab());
    const nextIdx = order.indexOf(tab);
    if (prevIdx !== nextIdx) {
      this.slideDirection.set(direction ?? (nextIdx > prevIdx ? 'left' : 'right'));
    }
    this.exitSelectionMode();
    this.activeTab.set(tab);
    this.selectedSmartPlaylistId.set(null);
    this.clearGroupSelection(true);
    this.scrollActiveTabIntoView(tab);
  }

  private scrollActiveTabIntoView(tab: MusicTab): void {
    if (typeof document === 'undefined') return;
    setTimeout(() => {
      const btn = document.querySelector(`[data-music-tab="${tab}"]`) as HTMLElement | null;
      btn?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }, 0);
  }

  onContentTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1 || this.nowPlayingOpen() || this.selectionMode()) return;
    // Do not intercept horizontal carousels on dashboard
    const target = event.target as HTMLElement | null;
    if (target?.closest('.dash-carousel, .artist-albums-strip')) {
      this.swipeTracking = false;
      return;
    }
    this.swipeStartX = event.touches[0].clientX;
    this.swipeStartY = event.touches[0].clientY;
    this.swipeTracking = true;
  }

  onContentTouchEnd(event: TouchEvent): void {
    if (!this.swipeTracking || event.changedTouches.length !== 1) return;
    this.swipeTracking = false;

    const dx = event.changedTouches[0].clientX - this.swipeStartX;
    const dy = event.changedTouches[0].clientY - this.swipeStartY;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.45) {
      return;
    }

    if (this.selectedGroupTracks() || this.selectedPlaylistId()) {
      if (dx > 0) {
        this.clearGroupSelection();
      }
      return;
    }

    const order = this.visibleTabs();
    const currentIdx = order.indexOf(this.activeTab());
    if (dx < 0 && currentIdx < order.length - 1) {
      this.switchTab(order[currentIdx + 1], 'left');
    } else if (dx > 0 && currentIdx > 0) {
      this.switchTab(order[currentIdx - 1], 'right');
    }
  }

  // Group / Album / Artist / Genre / Playlist Drilldowns
  openGroup(title: string, tracks: MusicTrack[], type: 'folder' | 'genre' = 'folder'): void {
    this.exitSelectionMode();
    this.slideDirection.set('left');
    this.selectedPlaylistId.set(null);
    this.selectedAlbum.set(null);
    this.selectedArtist.set(null);
    this.selectedGroupType.set(type);
    this.selectedGroupTitle.set(title);
    this.selectedGroupTracks.set(tracks);
  }

  openAlbumDetail(album: MusicAlbumSummary): void {
    this.exitSelectionMode();
    this.slideDirection.set('left');
    this.selectedPlaylistId.set(null);
    this.selectedArtist.set(null);
    this.selectedAlbum.set(album);
    this.selectedGroupType.set('album');
    this.selectedGroupTitle.set(album.name);
    this.selectedGroupTracks.set(album.tracks);
  }

  openArtistDetail(artist: MusicArtistSummary): void {
    this.exitSelectionMode();
    this.slideDirection.set('left');
    this.selectedPlaylistId.set(null);
    this.selectedAlbum.set(null);
    this.selectedArtist.set(artist);
    this.selectedGroupType.set('artist');
    this.selectedGroupTitle.set(artist.name);
    this.selectedGroupTracks.set(artist.tracks);
  }

  openPlaylist(playlist: MusicPlaylist): void {
    this.exitSelectionMode();
    this.slideDirection.set('left');
    this.selectedGroupType.set(null);
    this.selectedGroupTitle.set(null);
    this.selectedGroupTracks.set(null);
    this.selectedAlbum.set(null);
    this.selectedArtist.set(null);
    this.selectedPlaylistId.set(playlist.id);
  }

  clearGroupSelection(preserveDirection = false): void {
    this.exitSelectionMode();
    if (!preserveDirection) {
      this.slideDirection.set('right');
    }
    this.selectedGroupType.set(null);
    this.selectedGroupTitle.set(null);
    this.selectedGroupTracks.set(null);
    this.selectedAlbum.set(null);
    this.selectedArtist.set(null);
    this.selectedPlaylistId.set(null);
  }

  toggleSearch(force?: boolean): void {
    const next = force !== undefined ? force : !this.searchActive();
    this.searchActive.set(next);
    if (!next) {
      this.searchQuery.set('');
    }
  }

  // Theme / AMOLED Quick Cycle inside Music
  cycleSurfaceTheme(): void {
    const cur = this.themeService.mode();
    const next = cur === 'amoled' ? 'dark' : cur === 'dark' ? 'light' : 'amoled';
    this.themeService.setThemeMode(next);
    const label = next === 'amoled' ? 'AMOLED Pure Black' : next === 'dark' ? 'Dark Mode' : 'Light Mode';
    this.showToast(`Theme: ${label}`);
  }

  // Sort & Filter Controls
  openSortSheet(): void {
    this.sortSheetOpen.set(true);
  }

  closeSortSheet(): void {
    this.sortSheetOpen.set(false);
  }

  setSortField(field: MusicSortField): void {
    const cur = this.musicService.sortFilter();
    if (cur.sortBy === field) {
      this.musicService.setSortFilter({
        sortDirection: cur.sortDirection === 'asc' ? 'desc' : 'asc',
      });
    } else {
      const defaultDesc =
        field === 'dateAdded' || field === 'recentlyPlayed' || field === 'mostPlayed' || field === 'year';
      this.musicService.setSortFilter({
        sortBy: field,
        sortDirection: defaultDesc ? 'desc' : 'asc',
      });
    }
  }

  setSortDirection(dir: 'asc' | 'desc'): void {
    this.musicService.setSortFilter({ sortDirection: dir });
  }

  toggleHideShortClips(): void {
    const cur = this.musicService.sortFilter().hideShortClips;
    this.musicService.setSortFilter({ hideShortClips: !cur });
  }

  setFormatFilter(fmt: MusicFormatFilter): void {
    this.musicService.setSortFilter({ formatFilter: fmt });
  }

  getActiveSortLabel(): string {
    const cfg = this.musicService.sortFilter();
    const found = MUSIC_SORT_OPTIONS.find((o) => o.id === cfg.sortBy);
    const base = found ? found.label : 'Title';
    return `${base} ${cfg.sortDirection === 'asc' ? '↑' : '↓'}`;
  }

  // Multi-Select & Bulk Operations
  enterSelectionMode(initialTrack?: MusicTrack): void {
    this.closeTrackMenu();
    this.selectionMode.set(true);
    if (initialTrack) {
      this.selectedTrackIds.set(new Set([initialTrack.id]));
    } else {
      this.selectedTrackIds.set(new Set());
    }
  }

  exitSelectionMode(): void {
    this.selectionMode.set(false);
    this.selectedTrackIds.set(new Set());
  }

  toggleTrackSelection(track: MusicTrack): void {
    this.selectedTrackIds.update((cur) => {
      const next = new Set(cur);
      if (next.has(track.id)) {
        next.delete(track.id);
      } else {
        next.add(track.id);
      }
      return next;
    });
  }

  toggleSelectAll(): void {
    const list = this.currentContextTracks();
    if (list.length === 0) return;
    if (this.isAllSelected()) {
      this.selectedTrackIds.set(new Set());
    } else {
      this.selectedTrackIds.set(new Set(list.map((t) => t.id)));
    }
  }

  async bulkAddToQueue(): Promise<void> {
    const selected = this.selectedTracksList();
    if (selected.length === 0) return;
    const count = await this.musicService.addToQueue(selected);
    this.exitSelectionMode();
    this.showToast(`Added ${count} ${count === 1 ? 'song' : 'songs'} to queue`);
  }

  async bulkPlayNext(): Promise<void> {
    const selected = this.selectedTracksList();
    if (selected.length === 0) return;
    const count = await this.musicService.playNext(selected);
    this.exitSelectionMode();
    this.showToast(`${count} ${count === 1 ? 'song' : 'songs'} queued to play next`);
  }

  bulkAddToPlaylist(): void {
    const selected = this.selectedTracksList();
    if (selected.length === 0) return;
    this.newPlaylistName.set('');
    this.playlistModalTracks.set(selected);
  }

  bulkToggleFavorites(): void {
    const selected = this.selectedTracksList();
    if (selected.length === 0) return;
    const shouldAdd = !this.areAllSelectedFavorites();
    this.musicService.setFavoritesBulk(
      selected.map((t) => t.id),
      shouldAdd
    );
    this.exitSelectionMode();
    this.showToast(
      shouldAdd
        ? `Added ${selected.length} ${selected.length === 1 ? 'song' : 'songs'} to Favorites`
        : `Removed ${selected.length} ${selected.length === 1 ? 'song' : 'songs'} from Favorites`
    );
  }

  bulkRemoveFromOpenPlaylist(): void {
    const pl = this.selectedPlaylist();
    const selected = this.selectedTracksList();
    if (!pl || selected.length === 0) return;
    for (const t of selected) {
      this.musicService.removeTrackFromPlaylist(pl.id, t.id);
    }
    this.exitSelectionMode();
    this.showToast(`Removed ${selected.length} ${selected.length === 1 ? 'song' : 'songs'} from "${pl.name}"`);
  }

  bulkOpenDeleteModal(): void {
    const selected = this.selectedTracksList();
    if (selected.length === 0) return;
    this.activeDeleteTracks.set(selected);
    this.deleteTargetMode.set('recycle');
    this.deleteModalStep.set('options');
  }

  async grantPermission(): Promise<void> {
    if (this.musicService.permissionPermanentlyDenied()) {
      await this.musicService.openAudioAppSettings();
      return;
    }
    await this.musicService.requestPermission();
  }

  async openAudioSettings(): Promise<void> {
    await this.musicService.openAudioAppSettings();
  }

  async rescan(): Promise<void> {
    await this.musicService.scanMusic();
  }

  async playTrack(track: MusicTrack, contextQueue?: MusicTrack[]): Promise<void> {
    await this.musicService.playTrack(track, contextQueue);
    this.openNowPlaying();
  }

  async playAllCurrent(list: MusicTrack[]): Promise<void> {
    if (!list || list.length === 0) return;
    await this.musicService.setShuffleEnabled(false);
    await this.playTrack(list[0], list);
  }

  async shuffleList(list: MusicTrack[]): Promise<void> {
    if (!list || list.length === 0) return;
    const randomIdx = Math.floor(Math.random() * list.length);
    await this.musicService.setShuffleEnabled(true);
    await this.playTrack(list[randomIdx], list);
  }

  async shuffleAll(): Promise<void> {
    await this.musicService.shuffleAll();
    if (this.musicService.currentTrack()) {
      this.openNowPlaying();
    }
  }

  openNowPlaying(): void {
    if (!this.musicService.currentTrack()) return;
    this.nowPlayingOpen.set(true);
    this.startNpAdTimer();
    void this.admobService.showBottomBanner();
  }

  closeNowPlaying(): void {
    this.stopNpAdTimer();
    this.queueDragCleanup?.();
    this.queueOpen.set(false);
    this.clearQueueConfirmOpen.set(false);
    this.saveQueuePlaylistOpen.set(false);
    this.loadQueuePlaylistOpen.set(false);
    this.sleepMenuOpen.set(false);
    this.lyricsOpen.set(false);
    this.eqOpen.set(false);
    this.nowPlayingOpen.set(false);
    void this.admobService.detachNativeView('music_player_native');
    void this.admobService.hideBottomBanner();
    if (this.route.snapshot.queryParamMap.has('nowPlaying')) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { nowPlaying: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  // Now Playing Artwork Horizontal Swipe Gesture
  onNpArtworkTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1 || this.npAdTimerActive()) return;
    this.npSwipeStartX = event.touches[0].clientX;
    this.npSwipeStartY = event.touches[0].clientY;
    this.npSwipeTracking = true;
  }

  onNpArtworkTouchEnd(event: TouchEvent): void {
    if (!this.npSwipeTracking || event.changedTouches.length !== 1) return;
    this.npSwipeTracking = false;

    const dx = event.changedTouches[0].clientX - this.npSwipeStartX;
    const dy = event.changedTouches[0].clientY - this.npSwipeStartY;
    // Strict horizontal dominance prevents accidental skips while scrolling/tapping
    if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.55) {
      return;
    }
    if (dx < 0) {
      this.triggerNpArtworkSlide('left');
      void this.musicService.next();
    } else {
      this.triggerNpArtworkSlide('right');
      void this.musicService.previous();
    }
  }

  private triggerNpArtworkSlide(dir: 'left' | 'right'): void {
    this.npArtworkTransition.set(dir);
    setTimeout(() => {
      this.npArtworkTransition.set('none');
    }, 260);
  }

  toggleRemainingTime(): void {
    this.showRemainingTime.update((v) => !v);
  }

  openLyricsSheet(): void {
    this.stopNpAdTimer();
    this.lyricsOpen.set(true);
    const cur = this.musicService.currentTrack();
    if (cur) {
      void this.loadActiveTrackLyrics(cur);
    }
  }

  toggleLyricsView(): void {
    if (this.lyricsOpen()) {
      this.lyricsOpen.set(false);
    } else {
      this.openLyricsSheet();
    }
  }

  private async loadActiveTrackLyrics(track: MusicTrack): Promise<void> {
    const cached = this.lyricsService.getCachedLyrics(track.id);
    if (cached) {
      this.activeLyrics.set(cached);
      this.lyricsLoading.set(false);
      return;
    }
    this.lyricsLoading.set(true);
    try {
      const resolved = await this.lyricsService.loadLyricsForTrack(track);
      if (this.musicService.currentTrack()?.id === track.id) {
        this.activeLyrics.set(resolved);
      }
    } finally {
      if (this.musicService.currentTrack()?.id === track.id) {
        this.lyricsLoading.set(false);
      }
    }
  }

  async importLyricsNative(): Promise<void> {
    const track = this.musicService.currentTrack();
    if (!track) return;
    const res = await this.lyricsService.importLyricsFromPicker(track);
    if (res.cancelled) return;
    if (res.success && res.lyrics) {
      this.activeLyrics.set(res.lyrics);
      this.showToast('Lyrics imported for this track');
    } else {
      this.showToast(res.error || 'Could not import lyrics file');
    }
  }

  async importLyricsRawText(rawText: string): Promise<void> {
    const track = this.musicService.currentTrack();
    if (!track) return;
    const res = await this.lyricsService.importLyricsText(track.id, rawText);
    if (res.success && res.lyrics) {
      this.activeLyrics.set(res.lyrics);
      this.showToast('Lyrics imported for this track');
    } else {
      this.showToast(res.error || 'Could not import lyrics');
    }
  }

  async removeImportedLyrics(): Promise<void> {
    const track = this.musicService.currentTrack();
    if (!track) return;
    const next = await this.lyricsService.removeImportedLyrics(track);
    if (this.musicService.currentTrack()?.id === track.id) {
      this.activeLyrics.set(next);
    }
    this.showToast('Removed imported lyrics');
  }

  async seekToLyricLine(line: LyricLine): Promise<void> {
    if (line.timeMs === null) return;
    const lyrics = this.activeLyrics();
    const totalOffset = (lyrics?.parsed.metadata.offsetMs || 0) + this.currentLyricsUserOffsetMs();
    const targetSec = Math.max(0, (line.timeMs - totalOffset) / 1000);
    await this.musicService.seekTo(targetSec);
  }

  nudgeLyricsOffset(deltaMs: number): void {
    const track = this.musicService.currentTrack();
    if (!track) return;
    const next = this.lyricsService.nudgeTrackOffsetMs(track.id, deltaMs);
    this.showToast(`Lyrics sync offset: ${next >= 0 ? '+' : ''}${(next / 1000).toFixed(1)}s`);
  }

  resetLyricsOffset(): void {
    const track = this.musicService.currentTrack();
    if (!track) return;
    this.lyricsService.setTrackOffsetMs(track.id, 0);
    this.showToast('Lyrics sync offset reset to 0.0s');
  }

  // =========================================================
  // ADVANCED QUEUE MANAGEMENT & DRAG REORDER
  // =========================================================

  async removeQueueTrack(index: number, event?: Event): Promise<void> {
    event?.stopPropagation();
    await this.musicService.removeFromQueue(index);
  }

  openClearQueueConfirm(): void {
    if (this.musicService.queue().length === 0) return;
    this.clearQueueConfirmOpen.set(true);
  }

  async confirmClearQueue(): Promise<void> {
    this.clearQueueConfirmOpen.set(false);
    await this.musicService.clearQueue();
    this.showToast('Queue cleared');
  }

  openSaveQueuePlaylist(): void {
    if (this.musicService.queue().length === 0) return;
    this.saveQueuePlaylistName.set(`Queue ${new Date().toLocaleDateString()}`);
    this.saveQueuePlaylistOpen.set(true);
  }

  confirmSaveQueuePlaylist(): void {
    const name = this.saveQueuePlaylistName().trim();
    if (!name) return;
    const created = this.musicService.saveCurrentQueueAsPlaylist(name);
    this.saveQueuePlaylistOpen.set(false);
    this.saveQueuePlaylistName.set('');
    if (created) {
      this.showToast(`Saved ${created.tracks.length} songs to "${created.name}"`);
    }
  }

  openLoadQueuePlaylist(): void {
    this.loadQueuePlaylistOpen.set(true);
  }

  async loadPlaylistIntoQueueFromModal(playlist: MusicPlaylist): Promise<void> {
    this.loadQueuePlaylistOpen.set(false);
    if (!playlist || playlist.tracks.length === 0) {
      this.showToast(`Playlist "${playlist?.name || ''}" is empty`);
      return;
    }
    await this.musicService.loadPlaylistIntoQueue(playlist, 0, true);
    this.showToast(`Loaded "${playlist.name}" (${playlist.tracks.length} songs)`);
  }

  onQueueDragStart(fromIndex: number, event: PointerEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (typeof window === 'undefined' || this.musicService.queue().length < 2) return;

    this.queueDragCleanup?.();
    this.queueDragFromIndex.set(fromIndex);
    this.queueDragOverIndex.set(fromIndex);

    const scrollEl = (event.target as HTMLElement | null)?.closest('.queue-scroll') as HTMLElement | null;

    const onMove = (moveEv: PointerEvent) => {
      if (scrollEl) {
        const rect = scrollEl.getBoundingClientRect();
        if (moveEv.clientY < rect.top + 38) {
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - 10);
        } else if (moveEv.clientY > rect.bottom - 38) {
          scrollEl.scrollTop += 10;
        }
        const rows = scrollEl.querySelectorAll<HTMLElement>('.queue-row[data-queue-idx]');
        let bestIdx = this.queueDragOverIndex() ?? fromIndex;
        let bestDist = Infinity;
        rows.forEach((row) => {
          const r = row.getBoundingClientRect();
          const midY = r.top + r.height / 2;
          const dist = Math.abs(moveEv.clientY - midY);
          const idxAttr = Number(row.getAttribute('data-queue-idx'));
          if (Number.isFinite(idxAttr) && dist < bestDist) {
            bestDist = dist;
            bestIdx = idxAttr;
          }
        });
        this.queueDragOverIndex.set(bestIdx);
      }
    };

    const finishDrag = () => {
      const targetIdx = this.queueDragOverIndex();
      const startIdx = this.queueDragFromIndex();
      this.queueDragFromIndex.set(null);
      this.queueDragOverIndex.set(null);
      cleanup();
      if (startIdx !== null && targetIdx !== null && startIdx !== targetIdx) {
        void this.musicService.moveQueueItem(startIdx, targetIdx);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
      this.queueDragCleanup = null;
    };

    this.queueDragCleanup = cleanup;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', finishDrag, true);
    window.addEventListener('pointercancel', finishDrag, true);
  }

  private startNpAdTimer(): void {
    this.stopNpAdTimer();
    this.npAdSecondsLeft.set(10);
    this.npAdTimerActive.set(true);
    this.npAdInterval = setInterval(() => {
      const next = this.npAdSecondsLeft() - 1;
      if (next <= 0) {
        this.stopNpAdTimer();
      } else {
        this.npAdSecondsLeft.set(next);
      }
    }, 1000);
  }

  private stopNpAdTimer(): void {
    if (this.npAdInterval) {
      clearInterval(this.npAdInterval);
      this.npAdInterval = null;
    }
    this.npAdSecondsLeft.set(0);
    this.npAdTimerActive.set(false);
  }

  onSeekInput(event: Event): void {
    const val = parseFloat((event.target as HTMLInputElement).value || '0');
    this.isSeeking.set(true);
    this.seekPreview.set(val);
  }

  async onSeekCommit(event: Event): Promise<void> {
    const val = parseFloat((event.target as HTMLInputElement).value || '0');
    this.isSeeking.set(false);
    await this.musicService.seekTo(val);
  }

  async cycleSpeed(): Promise<void> {
    const cur = this.musicService.playbackSpeed();
    const idx = this.speedOptions.findIndex((s) => Math.abs(s - cur) < 0.05);
    const next = this.speedOptions[(idx + 1) % this.speedOptions.length];
    await this.musicService.setPlaybackSpeed(next);
  }

  async chooseSleepTimer(minutes: number, mode?: MusicSleepTimerMode): Promise<void> {
    const targetMode: MusicSleepTimerMode =
      mode || (minutes > 0 ? 'duration' : 'off');
    await this.musicService.setSleepTimer(minutes, targetMode);
    this.sleepMenuOpen.set(false);
    if (targetMode === 'off') {
      this.showToast('Sleep timer cancelled');
    } else if (targetMode === 'end_of_song') {
      this.showToast('Playback will stop after current song');
    } else if (targetMode === 'end_of_queue') {
      this.showToast('Playback will stop after queue finishes');
    } else {
      this.showToast(`Sleep timer set for ${minutes} min`);
    }
  }

  onCustomSleepInput(event: Event): void {
    this.customSleepMinutes.set((event.target as HTMLInputElement).value || '');
  }

  async applyCustomSleepTimer(): Promise<void> {
    const mins = parseInt(this.customSleepMinutes().trim(), 10);
    if (!Number.isFinite(mins) || mins <= 0) return;
    const clamped = Math.min(480, mins);
    this.customSleepMinutes.set('');
    await this.chooseSleepTimer(clamped, 'duration');
  }

  async openEqualizer(tab: 'eq' | 'effects' | 'playback' = 'eq'): Promise<void> {
    this.eqSubTab.set(tab);
    this.eqOpen.set(true);
    await this.musicService.loadDspState();
  }

  async toggleEqualizerEnabled(): Promise<void> {
    const cur = this.musicService.dspState().eqEnabled;
    await this.musicService.updateDspConfig({ eqEnabled: !cur });
  }

  async selectDspPreset(presetName: string): Promise<void> {
    await this.musicService.applyEqPreset(presetName);
  }

  async onPreampChange(event: Event): Promise<void> {
    const preampDb = parseFloat((event.target as HTMLInputElement).value || '0');
    await this.musicService.updateDspConfig({ eqEnabled: true, preampDb });
  }

  async onBandChange(bandIndex: number, level: number): Promise<void> {
    await this.musicService.setBandLevel(bandIndex, level);
  }

  onProfileNameInput(event: Event): void {
    this.newProfileName.set((event.target as HTMLInputElement).value || '');
  }

  async saveEqProfile(): Promise<void> {
    const name = this.newProfileName().trim();
    if (!name) return;
    const prof = await this.musicService.saveCustomEqProfile(name);
    this.newProfileName.set('');
    if (prof) this.showToast(`Profile "${prof.name}" saved`);
  }

  async applyEqProfile(profile: MusicEqProfile): Promise<void> {
    await this.musicService.loadCustomEqProfile(profile);
    this.showToast(`Applied "${profile.name}"`);
  }

  async deleteEqProfile(profileId: string, event?: Event): Promise<void> {
    event?.stopPropagation();
    await this.musicService.deleteCustomEqProfile(profileId);
  }

  async toggleBassBoost(): Promise<void> {
    const cur = this.musicService.dspState();
    const nextEnabled = !cur.bassBoostEnabled;
    const nextStrength = nextEnabled && cur.bassBoost === 0 ? 450 : cur.bassBoost;
    await this.musicService.updateDspConfig({ bassBoostEnabled: nextEnabled, bassBoost: nextStrength });
  }

  async onBassBoostChange(event: Event): Promise<void> {
    const strength = parseInt((event.target as HTMLInputElement).value || '0', 10);
    await this.musicService.updateDspConfig({
      bassBoostEnabled: strength > 0,
      bassBoost: strength,
    });
  }

  async toggleVirtualizer(): Promise<void> {
    const cur = this.musicService.dspState();
    if (!cur.virtualizerSupported) return;
    const nextEnabled = !cur.virtualizerEnabled;
    const nextStrength = nextEnabled && cur.virtualizerStrength === 0 ? 450 : cur.virtualizerStrength;
    await this.musicService.updateDspConfig({
      virtualizerEnabled: nextEnabled,
      virtualizerStrength: nextStrength,
    });
  }

  async onVirtualizerChange(event: Event): Promise<void> {
    const cur = this.musicService.dspState();
    if (!cur.virtualizerSupported) return;
    const strength = parseInt((event.target as HTMLInputElement).value || '0', 10);
    await this.musicService.updateDspConfig({
      virtualizerEnabled: strength > 0,
      virtualizerStrength: strength,
    });
  }

  async setReplayGainMode(mode: MusicReplayGainMode): Promise<void> {
    await this.musicService.updateDspConfig({ replayGainMode: mode });
  }

  async toggleMonoAudio(): Promise<void> {
    const cur = this.musicService.dspState().monoEnabled;
    await this.musicService.updateDspConfig({ monoEnabled: !cur });
  }

  async onBalanceChange(event: Event): Promise<void> {
    const bal = parseFloat((event.target as HTMLInputElement).value || '0');
    await this.musicService.updateDspConfig({ balance: bal });
  }

  async resetBalance(): Promise<void> {
    await this.musicService.updateDspConfig({ balance: 0 });
  }

  async setSpeedPreset(speed: number): Promise<void> {
    await this.musicService.setPlaybackSpeed(speed);
  }

  async onPitchChange(event: Event): Promise<void> {
    const pitch = parseFloat((event.target as HTMLInputElement).value || '1');
    await this.musicService.setPlaybackPitch(pitch);
  }

  async resetPitch(): Promise<void> {
    await this.musicService.setPlaybackPitch(1.0);
  }

  async toggleFadeInOut(): Promise<void> {
    const cur = this.musicService.dspState().fadeInOutEnabled;
    await this.musicService.updateDspConfig({ fadeInOutEnabled: !cur });
  }

  async onFadeDurationChange(event: Event): Promise<void> {
    const ms = parseInt((event.target as HTMLInputElement).value || '600', 10);
    await this.musicService.updateDspConfig({ fadeInOutEnabled: true, fadeDurationMs: ms });
  }

  async toggleCrossfade(): Promise<void> {
    const cur = this.musicService.dspState();
    const nextEnabled = !cur.crossfadeEnabled;
    const nextSec = nextEnabled && cur.crossfadeDurationSec === 0 ? 4 : cur.crossfadeDurationSec;
    await this.musicService.updateDspConfig({
      crossfadeEnabled: nextEnabled,
      crossfadeDurationSec: nextSec,
    });
  }

  async onCrossfadeDurationChange(event: Event): Promise<void> {
    const sec = parseInt((event.target as HTMLInputElement).value || '4', 10);
    await this.musicService.updateDspConfig({
      crossfadeEnabled: sec > 0,
      crossfadeDurationSec: sec,
    });
  }

  async setSkipBackwardSec(sec: number): Promise<void> {
    await this.musicService.updateDspConfig({ skipBackwardSec: sec });
  }

  async setSkipForwardSec(sec: number): Promise<void> {
    await this.musicService.updateDspConfig({ skipForwardSec: sec });
  }

  async setVisualizerMode(mode: MusicVisualizerMode): Promise<void> {
    await this.musicService.updateDspConfig({ visualizerMode: mode });
  }

  async resetEqualizer(): Promise<void> {
    await this.musicService.resetDspToDefault();
    this.showToast('Equalizer & audio effects reset to Flat');
  }

  formatBalanceLabel(bal: number): string {
    if (Math.abs(bal) < 0.04) return 'Center';
    const pct = Math.round(Math.abs(bal) * 100);
    return bal < 0 ? `${pct}% L` : `${pct}% R`;
  }

  toggleFavorite(trackId: string, event?: Event): void {
    event?.stopPropagation();
    this.musicService.toggleFavorite(trackId);
  }

  // =========================================================
  // THREE-DOT TRACK MENU & FILE OPERATIONS
  // =========================================================

  openTrackMenu(track: MusicTrack, event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    this.activeMenuTrack.set(track);

    const targetElement = (event?.currentTarget || event?.target) as HTMLElement | null;
    const rect = targetElement?.getBoundingClientRect ? targetElement.getBoundingClientRect() : null;

    const clientX =
      event && 'clientX' in event && typeof (event as MouseEvent).clientX === 'number'
        ? (event as MouseEvent).clientX
        : event && 'touches' in event && (event as TouchEvent).touches?.length
          ? (event as TouchEvent).touches[0].clientX
          : rect?.left || 100;
    const clientY =
      event && 'clientY' in event && typeof (event as MouseEvent).clientY === 'number'
        ? (event as MouseEvent).clientY
        : event && 'touches' in event && (event as TouchEvent).touches?.length
          ? (event as TouchEvent).touches[0].clientY
          : rect?.top || 100;

    const menuWidth = 216;
    const estimatedMenuHeight = 400;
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

    let x = rect ? rect.right - menuWidth : clientX - menuWidth + 24;
    if (x < 12) x = 12;
    if (x + menuWidth > screenWidth - 12) {
      x = screenWidth - menuWidth - 12;
    }

    const anchorBottom = rect ? rect.bottom : clientY;
    const anchorTop = rect ? rect.top : clientY;

    let y: number;
    if (anchorBottom + estimatedMenuHeight <= screenHeight - safeBottom) {
      y = anchorBottom + 4;
    } else if (anchorTop - estimatedMenuHeight >= 16) {
      y = anchorTop - estimatedMenuHeight - 4;
    } else {
      y = Math.max(16, screenHeight - estimatedMenuHeight - safeBottom);
    }

    this.activeMenuX.set(Math.round(x));
    this.activeMenuY.set(Math.round(y));
  }

  closeTrackMenu(): void {
    this.activeMenuTrack.set(null);
  }

  playTrackFromMenu(track: MusicTrack): void {
    this.closeTrackMenu();
    void this.playTrack(track);
  }

  async playTrackNextFromMenu(track: MusicTrack): Promise<void> {
    this.closeTrackMenu();
    await this.musicService.playNext([track]);
    this.showToast(`Playing "${this.getDisplayTitle(track.title)}" next`);
  }

  async addTrackToQueueFromMenu(track: MusicTrack): Promise<void> {
    this.closeTrackMenu();
    await this.musicService.addToQueue([track]);
    this.showToast(`Added "${track.title}" to queue`);
  }

  toggleFavoriteFromMenu(track: MusicTrack): void {
    const wasFav = this.musicService.isFavorite(track.id);
    this.musicService.toggleFavorite(track.id);
    this.closeTrackMenu();
    this.showToast(wasFav ? 'Removed from Favorites' : 'Added to Favorites');
  }

  openPlaylistModal(track: MusicTrack): void {
    this.closeTrackMenu();
    this.newPlaylistName.set('');
    this.playlistModalTracks.set([track]);
  }

  closePlaylistModal(): void {
    this.playlistModalTracks.set([]);
    this.newPlaylistName.set('');
  }

  onNewPlaylistNameInput(event: Event): void {
    this.newPlaylistName.set((event.target as HTMLInputElement).value || '');
  }

  createAndAddToPlaylist(): void {
    const name = this.newPlaylistName().trim();
    const tracks = this.playlistModalTracks();
    if (!name || tracks.length === 0) return;
    const created = this.musicService.createPlaylist(name);
    if (created) {
      const added = this.musicService.addTracksToPlaylist(created.id, tracks);
      this.showToast(`Added ${added} ${added === 1 ? 'song' : 'songs'} to "${created.name}"`);
    }
    if (this.selectionMode()) this.exitSelectionMode();
    this.closePlaylistModal();
  }

  addTrackToExistingPlaylist(playlist: MusicPlaylist): void {
    const tracks = this.playlistModalTracks();
    if (tracks.length === 0) return;
    const added = this.musicService.addTracksToPlaylist(playlist.id, tracks);
    if (this.selectionMode()) this.exitSelectionMode();
    this.closePlaylistModal();
    this.showToast(
      added > 0
        ? `Added ${added} ${added === 1 ? 'song' : 'songs'} to "${playlist.name}"`
        : `Already in "${playlist.name}"`
    );
  }

  onTabPlaylistNameInput(event: Event): void {
    this.tabNewPlaylistName.set((event.target as HTMLInputElement).value || '');
  }

  createPlaylistFromTab(): void {
    const name = this.tabNewPlaylistName().trim();
    if (!name) return;
    const created = this.musicService.createPlaylist(name);
    this.tabNewPlaylistName.set('');
    if (created) {
      this.showToast(`Playlist "${created.name}" created`);
    }
  }

  openRenamePlaylistModal(playlist: MusicPlaylist, event?: Event): void {
    event?.stopPropagation();
    this.renamePlaylistTarget.set(playlist);
    this.renamePlaylistInput.set(playlist.name);
  }

  saveRenamePlaylist(): void {
    const pl = this.renamePlaylistTarget();
    const next = this.renamePlaylistInput().trim();
    if (!pl || !next) return;
    this.musicService.renamePlaylist(pl.id, next);
    this.renamePlaylistTarget.set(null);
    this.renamePlaylistInput.set('');
    this.showToast(`Playlist renamed to "${next}"`);
  }

  requestDeletePlaylist(playlist: MusicPlaylist, event?: Event): void {
    event?.stopPropagation();
    this.deletePlaylistConfirm.set(playlist);
  }

  confirmDeletePlaylist(): void {
    const pl = this.deletePlaylistConfirm();
    this.deletePlaylistConfirm.set(null);
    if (!pl) return;
    this.musicService.deletePlaylist(pl.id);
    if (this.selectedPlaylistId() === pl.id) {
      this.selectedPlaylistId.set(null);
    }
    this.showToast(`Deleted playlist "${pl.name}"`);
  }

  clearOpenPlaylist(): void {
    const pl = this.selectedPlaylist();
    if (!pl || pl.tracks.length === 0) return;
    this.musicService.clearPlaylist(pl.id);
    this.showToast(`Cleared all tracks from "${pl.name}"`);
  }

  openAddSongsPicker(): void {
    this.addSongsPickerSelectedIds.set(new Set());
    this.addSongsPickerOpen.set(true);
  }

  closeAddSongsPicker(): void {
    this.addSongsPickerOpen.set(false);
    this.addSongsPickerSelectedIds.set(new Set());
  }

  toggleAddSongPick(trackId: string): void {
    this.addSongsPickerSelectedIds.update((cur) => {
      const next = new Set(cur);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }

  confirmAddSongsPicker(): void {
    const pl = this.selectedPlaylist();
    const ids = this.addSongsPickerSelectedIds();
    if (!pl || ids.size === 0) {
      this.closeAddSongsPicker();
      return;
    }
    const chosen = this.musicService.tracks().filter((t) => ids.has(t.id));
    const added = this.musicService.addTracksToPlaylist(pl.id, chosen);
    this.closeAddSongsPicker();
    this.showToast(`Added ${added} ${added === 1 ? 'song' : 'songs'} to "${pl.name}"`);
  }

  removeTrackFromOpenPlaylist(track: MusicTrack, event?: Event): void {
    event?.stopPropagation();
    const pl = this.selectedPlaylist();
    if (!pl) return;
    this.musicService.removeTrackFromPlaylist(pl.id, track.id);
    this.showToast(`Removed from "${pl.name}"`);
  }

  async setAsRingtone(track: MusicTrack): Promise<void> {
    this.closeTrackMenu();
    const res = await this.musicService.setAsRingtone(track);
    if (res.success) {
      this.showToast(`Ringtone set: "${track.title}"`);
    } else if (res.needsPermission) {
      this.showToast('Please allow Modify system settings to set ringtone');
    } else {
      this.showToast(res.error || 'Could not set ringtone');
    }
  }

  openRenameModal(track: MusicTrack): void {
    this.closeTrackMenu();
    this.renameInputTitle.set(track.title);
    this.activeRenameTrack.set(track);
  }

  closeRenameModal(): void {
    this.activeRenameTrack.set(null);
    this.renameInputTitle.set('');
  }

  onRenameInput(event: Event): void {
    this.renameInputTitle.set((event.target as HTMLInputElement).value ?? '');
  }

  async saveRename(): Promise<void> {
    const track = this.activeRenameTrack();
    const newName = this.renameInputTitle().trim();
    if (!track || !newName) return;

    this.closeRenameModal();
    const res = await this.musicService.renameTrack(track.id, newName);
    if (res.success) {
      this.syncGroupTrackAfterRename(track.id, res.newTitle);
      this.showToast(`Renamed to "${res.newTitle}"`);
    } else {
      this.showToast('Could not rename audio file');
    }
  }

  private syncGroupTrackAfterRename(trackId: string, newTitle: string): void {
    const group = this.selectedGroupTracks();
    if (group) {
      this.selectedGroupTracks.set(
        group.map((t) => (t.id === trackId ? { ...t, title: newTitle } : t))
      );
    }
  }

  openInfoModal(track: MusicTrack): void {
    this.closeTrackMenu();
    this.activeInfoTrack.set(track);
    void this.musicService.fetchTrackMetadata(track);
  }

  closeInfoModal(): void {
    this.activeInfoTrack.set(null);
  }

  playTrackFromInfo(track: MusicTrack): void {
    this.closeInfoModal();
    void this.playTrack(track);
  }

  openDeleteModal(track: MusicTrack): void {
    this.closeTrackMenu();
    this.activeDeleteTracks.set([track]);
    this.deleteTargetMode.set('recycle');
    this.deleteModalStep.set('options');
  }

  selectDeleteOption(mode: 'recycle' | 'permanent'): void {
    this.deleteTargetMode.set(mode);
    this.deleteModalStep.set('confirm');
  }

  closeDeleteModal(): void {
    this.activeDeleteTracks.set([]);
    this.deleteModalStep.set('options');
  }

  async confirmDeleteAction(): Promise<void> {
    const targets = [...this.activeDeleteTracks()];
    const isPermanent = this.deleteTargetMode() === 'permanent';
    this.closeDeleteModal();
    if (targets.length === 0) return;

    let successCount = 0;
    for (const track of targets) {
      const ok = isPermanent
        ? await this.recycleBinService.permanentlyDeleteAudio(track.id, track)
        : await this.recycleBinService.moveAudioToRecycleBin(track);
      if (ok) {
        successCount++;
        this.removeTrackFromOpenGroup(track.id);
      }
    }

    if (this.selectionMode()) {
      this.exitSelectionMode();
    }

    if (successCount === 0) {
      this.showToast(
        isPermanent
          ? 'Could not delete audio file. Storage permission may be required.'
          : 'Could not move audio to Recycle Bin. Storage permission may be required.'
      );
    } else if (targets.length === 1) {
      this.showToast(
        isPermanent
          ? 'Permanently deleted from device'
          : 'Moved to Recycle Bin (kept for 30 days)'
      );
    } else {
      this.showToast(
        isPermanent
          ? `Permanently deleted ${successCount} songs`
          : `Moved ${successCount} songs to Recycle Bin`
      );
    }
  }

  private removeTrackFromOpenGroup(trackId: string): void {
    const group = this.selectedGroupTracks();
    if (group) {
      const filtered = group.filter((t) => t.id !== trackId);
      if (filtered.length === 0) {
        this.clearGroupSelection();
      } else {
        this.selectedGroupTracks.set(filtered);
      }
    }
  }

  getGreetingTitle(): string {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  }

  getHeroDurationLabel(seconds: number): string {
    if (!seconds || seconds <= 0) return '0m';
    const totalMin = Math.round(seconds / 60);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return hrs > 0 ? `${hrs}h ${mins}m` : `${totalMin}m`;
  }

  getRemainingTimeLabel(): string {
    const dur = this.musicService.duration() || 0;
    const pos = this.displayedSeekValue();
    const rem = Math.max(0, dur - pos);
    return `-${this.formatDuration(rem)}`;
  }

  showToast(msg: string): void {
    this.toastMessage.set(msg);
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set(null);
      }
    }, 2800);
  }

  formatFileSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return '--';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  }

  formatDate(ms?: number): string {
    if (!ms || ms <= 0) return '--';
    try {
      return new Date(ms).toLocaleDateString();
    } catch {
      return '--';
    }
  }

  isCurrentTrack(track: MusicTrack): boolean {
    return this.musicService.currentTrack()?.id === track.id;
  }

  getFormatTag(track: MusicTrack): string {
    const src = (track.fileName || track.mimeType || '').toLowerCase();
    if (src.includes('flac')) return 'FLAC';
    if (src.includes('wav')) return 'WAV';
    if (src.includes('ogg') || src.includes('opus')) return 'OGG';
    if (src.includes('m4a') || src.includes('aac') || src.includes('mp4')) return 'AAC';
    return 'MP3';
  }

  formatDuration(seconds: number): string {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '0:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  formatSleepRemaining(seconds: number): string {
    const mode = this.musicService.sleepTimerMode();
    if (mode === 'end_of_song') return '1 Song';
    if (mode === 'end_of_queue') return 'Queue';
    if (!seconds || seconds <= 0) return 'Sleep';
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.ceil(seconds / 60);
    return `${mins}m`;
  }

  formatAudioSpecs(meta: TrackTechnicalMetadata | null): string {
    if (!meta) return '';
    const parts: string[] = [];
    if (meta.bitrate && meta.bitrate > 0) parts.push(`${meta.bitrate} kbps`);
    if (meta.sampleRate && meta.sampleRate > 0) {
      parts.push(`${(meta.sampleRate / 1000).toFixed(meta.sampleRate % 1000 === 0 ? 0 : 1)} kHz`);
    }
    if (meta.channels && meta.channels > 0) {
      parts.push(meta.channels === 1 ? 'Mono' : meta.channels === 2 ? 'Stereo' : `${meta.channels}ch`);
    }
    return parts.join(' · ');
  }

  getDisplayTitle(rawTitle: string): string {
    if (!rawTitle) return 'Unknown Track';
    const trimmed = rawTitle.trim().replace(/^["']+|["']+$/g, '');
    if (!trimmed.includes(' ') && trimmed.includes('_')) {
      return trimmed.replace(/_+/g, ' ').trim();
    }
    return trimmed;
  }

  getSliderPct(val: number, min: number, max: number): number {
    if (max <= min) return 0;
    return Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  }

  // =========================================================
  // PHASE 5: STATISTICS, SMART PLAYLISTS, M3U, BACKUP & TAGS
  // =========================================================

  openStatsModal(): void {
    this.statsSubTab.set('overview');
    this.clearStatsConfirmOpen.set(false);
    this.statsModalOpen.set(true);
  }

  closeStatsModal(): void {
    this.clearStatsConfirmOpen.set(false);
    this.statsModalOpen.set(false);
  }

  confirmClearListeningHistory(): void {
    this.musicService.clearListeningHistory();
    this.clearStatsConfirmOpen.set(false);
    this.showToast('Listening history and analytics cleared.');
  }

  formatListeningTime(ms: number): string {
    if (!ms || ms <= 0) return '0m';
    const totalSec = Math.floor(ms / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return `${totalSec}s`;
  }

  openSmartPlaylist(def: SmartPlaylistDefinition): void {
    this.exitSelectionMode();
    this.slideDirection.set('left');
    this.clearGroupSelection(true);
    this.selectedSmartPlaylistId.set(def.id);
    if (typeof document !== 'undefined') {
      document.querySelector('.music-content')?.scrollTo({ top: 0 });
    }
  }

  describeSmartPlaylist(def: SmartPlaylistDefinition): string {
    return getSmartPlaylistRuleSummary(def);
  }

  getSmartPlaylistCount(def: SmartPlaylistDefinition): number {
    return this.musicService.evaluateSmartPlaylistTracks(def).length;
  }

  openNewSmartPlaylistBuilder(): void {
    this.smartBuilderEditingId.set(null);
    this.smartBuilderName.set('');
    this.smartBuilderMatchMode.set('all');
    this.smartBuilderRules.set([
      { id: `r_${Date.now()}`, field: 'artist', operator: 'contains', value: '' },
    ]);
    this.smartBuilderSortBy.set('playCount');
    this.smartBuilderSortDir.set('desc');
    this.smartBuilderLimit.set(50);
    this.smartBuilderOpen.set(true);
  }

  openEditSmartPlaylistBuilder(def: SmartPlaylistDefinition, event?: Event): void {
    event?.stopPropagation();
    if (def.isBuiltIn) return;
    this.smartBuilderEditingId.set(def.id);
    this.smartBuilderName.set(def.name);
    this.smartBuilderMatchMode.set(def.matchMode);
    this.smartBuilderRules.set((def.rules || []).map((r) => ({ ...r })));
    this.smartBuilderSortBy.set(def.sortBy);
    this.smartBuilderSortDir.set(def.sortDirection);
    this.smartBuilderLimit.set(def.limit ?? null);
    this.smartBuilderOpen.set(true);
  }

  closeSmartBuilder(): void {
    this.smartBuilderOpen.set(false);
  }

  addSmartBuilderRule(): void {
    this.smartBuilderRules.update((list) => [
      ...list,
      {
        id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        field: 'genre',
        operator: 'contains',
        value: '',
      },
    ]);
  }

  removeSmartBuilderRule(ruleId: string): void {
    this.smartBuilderRules.update((list) => list.filter((r) => r.id !== ruleId));
  }

  getOperatorsForRuleField(field: SmartRuleField): { id: SmartRuleOperator; label: string }[] {
    switch (field) {
      case 'artist':
      case 'album':
      case 'genre':
        return [
          { id: 'contains', label: 'Contains' },
          { id: 'not_contains', label: 'Does not contain' },
          { id: 'equals', label: 'Equals' },
          { id: 'not_equals', label: 'Does not equal' },
        ];
      case 'isFavorite':
        return [
          { id: 'is_true', label: 'Is Favorite' },
          { id: 'is_false', label: 'Not Favorite' },
        ];
      case 'lastPlayedDays':
        return [
          { id: 'lte', label: 'Within last N days' },
          { id: 'gt', label: 'More than N days ago' },
          { id: 'never', label: 'Never played' },
        ];
      case 'dateAddedDays':
        return [
          { id: 'lte', label: 'Within last N days' },
          { id: 'gt', label: 'Older than N days' },
        ];
      default:
        return [
          { id: 'gt', label: 'Greater than' },
          { id: 'gte', label: 'At least' },
          { id: 'lt', label: 'Less than' },
          { id: 'equals', label: 'Equals' },
        ];
    }
  }

  onSmartRuleFieldChange(ruleId: string, field: SmartRuleField): void {
    const defaultOps = this.getOperatorsForRuleField(field);
    const defaultVal =
      field === 'isFavorite' ? true : field === 'durationSec' || field === 'playCount' || field === 'dateAddedDays' || field === 'lastPlayedDays' ? 0 : '';
    this.smartBuilderRules.update((list) =>
      list.map((r) =>
        r.id === ruleId ? { ...r, field, operator: defaultOps[0].id, value: defaultVal } : r
      )
    );
  }

  onSmartRuleOperatorChange(ruleId: string, operator: SmartRuleOperator): void {
    this.smartBuilderRules.update((list) =>
      list.map((r) =>
        r.id === ruleId ? { ...r, operator, value: operator === 'is_false' ? false : operator === 'is_true' ? true : r.value } : r
      )
    );
  }

  onSmartRuleValueChange(ruleId: string, value: string): void {
    this.smartBuilderRules.update((list) =>
      list.map((r) => {
        if (r.id !== ruleId) return r;
        const isNum =
          r.field === 'durationSec' ||
          r.field === 'playCount' ||
          r.field === 'dateAddedDays' ||
          r.field === 'lastPlayedDays';
        return { ...r, value: isNum ? Number(value || 0) : value };
      })
    );
  }

  saveSmartPlaylistFromBuilder(): void {
    const name = this.smartBuilderName().trim();
    if (!name) {
      this.showToast('Please enter a smart playlist name.');
      return;
    }
    const rules = this.smartBuilderRules().filter((r) => {
      if (r.field === 'isFavorite' || r.operator === 'never') return true;
      if (typeof r.value === 'string') return r.value.trim().length > 0;
      return Number.isFinite(Number(r.value));
    });

    const editId = this.smartBuilderEditingId();
    if (editId) {
      this.musicService.updateCustomSmartPlaylist(editId, {
        name,
        matchMode: this.smartBuilderMatchMode(),
        rules,
        sortBy: this.smartBuilderSortBy(),
        sortDirection: this.smartBuilderSortDir(),
        limit: this.smartBuilderLimit() || null,
      });
      this.showToast(`Updated smart playlist "${name}"`);
    } else {
      const created = this.musicService.createCustomSmartPlaylist({
        name,
        matchMode: this.smartBuilderMatchMode(),
        rules,
        sortBy: this.smartBuilderSortBy(),
        sortDirection: this.smartBuilderSortDir(),
        limit: this.smartBuilderLimit() || null,
      });
      if (created) {
        this.showToast(`Created smart playlist "${created.name}"`);
      }
    }
    this.closeSmartBuilder();
  }

  deleteCustomSmartPlaylist(def: SmartPlaylistDefinition, event?: Event): void {
    event?.stopPropagation();
    if (def.isBuiltIn) return;
    if (this.selectedSmartPlaylistId() === def.id) {
      this.selectedSmartPlaylistId.set(null);
    }
    this.musicService.deleteCustomSmartPlaylist(def.id);
    this.showToast(`Deleted "${def.name}"`);
  }

  async triggerM3uImport(webFileInput?: HTMLInputElement): Promise<void> {
    if (!this.isNative && webFileInput) {
      webFileInput.value = '';
      webFileInput.click();
      return;
    }
    const res = await this.musicService.pickAndParseM3uPlaylist();
    if (res.cancelled) return;
    if (res.error || !res.result) {
      this.showToast(res.error || 'Could not import M3U file.');
      return;
    }
    this.m3uImportResult.set(res.result);
    this.m3uImportPlaylistName.set(res.result.suggestedName);
    this.m3uShowUnresolved.set(false);
    this.m3uImportModalOpen.set(true);
  }

  onWebM3uFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        this.showToast('Selected M3U file is empty.');
        return;
      }
      const parsed = this.musicService.parseM3uRaw(text, file.name);
      this.m3uImportResult.set(parsed);
      this.m3uImportPlaylistName.set(parsed.suggestedName);
      this.m3uShowUnresolved.set(false);
      this.m3uImportModalOpen.set(true);
    };
    reader.readAsText(file);
  }

  closeM3uImportModal(): void {
    this.m3uImportModalOpen.set(false);
    this.m3uImportResult.set(null);
  }

  confirmSaveImportedM3u(): void {
    const res = this.m3uImportResult();
    if (!res) return;
    if (res.matchedTracks.length === 0) {
      this.showToast('No matching tracks from your library were found in this M3U file.');
      return;
    }
    const pl = this.musicService.saveImportedM3uPlaylist(
      this.m3uImportPlaylistName() || res.suggestedName,
      res.matchedTracks
    );
    this.closeM3uImportModal();
    if (pl) {
      this.showToast(`Imported "${pl.name}" with ${pl.tracks.length} tracks.`);
    }
  }

  async exportManualPlaylistM3u(pl: MusicPlaylist, event?: Event): Promise<void> {
    event?.stopPropagation();
    const res = await this.musicService.exportPlaylistAsM3u(pl.id);
    if (res.cancelled) return;
    if (res.success) {
      this.showToast(`Exported "${res.fileName || pl.name + '.m3u8'}" (${pl.tracks.length} tracks)`);
    } else {
      this.showToast(res.error || 'Failed to export M3U playlist.');
    }
  }

  openBackupModal(): void {
    this.backupPreview.set(null);
    this.backupRestoreMode.set('merge');
    this.backupLastStatus.set(null);
    this.backupModalOpen.set(true);
  }

  closeBackupModal(): void {
    this.backupModalOpen.set(false);
    this.backupPreview.set(null);
  }

  async createMusicLibraryBackup(): Promise<void> {
    this.backupBusy.set(true);
    this.backupLastStatus.set(null);
    try {
      const lyricsBundle = await this.lyricsService.exportLyricsBackupData();
      const res = await this.musicService.exportMusicBackup(lyricsBundle.importedEntries);
      if (res.cancelled) return;
      if (res.success) {
        this.backupLastStatus.set(`Backup saved: ${res.fileName}`);
        this.showToast('Music library backup exported.');
      } else {
        this.backupLastStatus.set(res.error || 'Backup export failed.');
      }
    } finally {
      this.backupBusy.set(false);
    }
  }

  async pickBackupForPreview(webFileInput?: HTMLInputElement): Promise<void> {
    if (!this.isNative && webFileInput) {
      webFileInput.value = '';
      webFileInput.click();
      return;
    }
    this.backupBusy.set(true);
    this.backupLastStatus.set(null);
    try {
      const res = await this.musicService.pickAndPreviewMusicBackup();
      if (res.cancelled) return;
      if (res.error) {
        this.backupLastStatus.set(res.error);
        return;
      }
      if (res.preview) {
        this.backupPreview.set(res.preview);
      }
    } finally {
      this.backupBusy.set(false);
    }
  }

  onWebBackupFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const preview = await this.musicService.previewMusicBackupJson(text);
      this.backupPreview.set(preview);
    };
    reader.readAsText(file);
  }

  async confirmApplyBackupRestore(): Promise<void> {
    const preview = this.backupPreview();
    if (!preview?.valid || !preview.manifest) return;
    this.backupBusy.set(true);
    try {
      const curLyrics = await this.lyricsService.exportLyricsBackupData();
      const summary = await this.musicService.applyMusicBackupRestore(
        preview.manifest,
        this.backupRestoreMode(),
        curLyrics.importedEntries,
        (data, mode) => this.lyricsService.restoreLyricsBackupData(data, mode)
      );
      this.backupPreview.set(null);
      this.backupLastStatus.set(
        `Restored (${summary.mode}): ${summary.restoredPlaylists} playlists, ${summary.restoredSmartPlaylists} smart playlists, ${summary.restoredFavorites} favorites, ${summary.restoredLyrics} lyrics.`
      );
      this.showToast('Music library backup restored.');
    } finally {
      this.backupBusy.set(false);
    }
  }

  async openTagEditor(track: MusicTrack): Promise<void> {
    this.closeTrackMenu();
    this.activeInfoTrack.set(null);
    this.tagEditorTrack.set(track);
    this.tagEditorLoading.set(true);
    this.tagEditorSaving.set(false);
    this.tagEditorConfirmStep.set(false);
    this.tagEditorError.set(null);
    this.tagEditorInspection.set(null);

    try {
      const inspection = await this.musicService.inspectTrackTags(track);
      if (this.tagEditorTrack()?.id !== track.id) return;
      this.tagEditorInspection.set(inspection);
      this.tagEditorDraft.set({ ...inspection.tags });
    } catch (e: any) {
      this.tagEditorError.set(e?.message || 'Failed to inspect audio tags.');
    } finally {
      this.tagEditorLoading.set(false);
    }
  }

  closeTagEditor(): void {
    this.tagEditorTrack.set(null);
    this.tagEditorInspection.set(null);
    this.tagEditorConfirmStep.set(false);
    this.tagEditorError.set(null);
  }

  updateTagDraftField(field: keyof EditableAudioTags, value: string): void {
    this.tagEditorDraft.update((cur) => ({ ...cur, [field]: value }));
  }

  getChangedTagSummary(): Array<{ label: string; before: string; after: string }> {
    const orig = this.tagEditorInspection()?.tags;
    const draft = this.tagEditorDraft();
    if (!orig) return [];
    const fields: Array<[keyof EditableAudioTags, string]> = [
      ['title', 'Title'],
      ['artist', 'Artist'],
      ['album', 'Album'],
      ['albumArtist', 'Album Artist'],
      ['genre', 'Genre'],
      ['year', 'Year'],
      ['trackNumber', 'Track #'],
      ['discNumber', 'Disc #'],
      ['composer', 'Composer'],
      ['comment', 'Comment'],
    ];
    return fields
      .filter(([key]) => (orig[key] || '').trim() !== (draft[key] || '').trim())
      .map(([key, label]) => ({
        label,
        before: orig[key] || '—',
        after: draft[key] || '—',
      }));
  }

  requestSaveTagConfirm(): void {
    if (this.getChangedTagSummary().length === 0) {
      this.showToast('No tag changes detected.');
      return;
    }
    this.tagEditorError.set(null);
    this.tagEditorConfirmStep.set(true);
  }

  async confirmSaveAudioTags(): Promise<void> {
    const track = this.tagEditorTrack();
    if (!track) return;
    this.tagEditorSaving.set(true);
    this.tagEditorError.set(null);
    try {
      const res = await this.musicService.saveTrackTags(track, this.tagEditorDraft());
      if (res.cancelled) {
        this.tagEditorConfirmStep.set(false);
        this.tagEditorError.set('Storage write permission was cancelled.');
        return;
      }
      if (!res.success) {
        this.tagEditorConfirmStep.set(false);
        this.tagEditorError.set(res.error || 'Could not write tags to audio file.');
        return;
      }
      this.closeTagEditor();
      this.showToast('Audio tags updated cleanly.');
    } finally {
      this.tagEditorSaving.set(false);
    }
  }
}
