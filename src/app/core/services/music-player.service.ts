import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { EqualizerInfo } from './player';
import { MusicAnalyticsService } from './music-analytics.service';
import {
  BackupLyricsEntry,
  BackupRestorePreview,
  BackupRestoreSummary,
  MusicBackupService,
  VidoVistaMusicBackupManifest,
} from './music-backup.service';
import {
  M3uExportSummary,
  M3uImportResult,
  exportPlaylistToM3u,
  resolveM3uImport,
} from '../utils/m3u.util';
import {
  BUILTIN_SMART_PLAYLISTS,
  SmartPlaylistDefinition,
  evaluateSmartPlaylist,
} from '../utils/smart-playlist.util';

export interface EditableAudioTags {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  year: string;
  trackNumber: string;
  discNumber: string;
  composer: string;
  comment: string;
}

export interface AudioTagInspectionResult {
  container: string;
  editable: boolean;
  reason: string;
  hasArtwork: boolean;
  tags: EditableAudioTags;
}

export interface MusicTrack {
  id: string;
  title: string;
  fileName?: string;
  artist: string;
  album: string;
  albumId: number;
  duration: number;
  size: number;
  mimeType: string;
  uri: string;
  path: string;
  folderName: string;
  folderPath: string;
  dateAdded: number;
  artworkPath?: string;
  artworkSrc?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  composer?: string;
  bitrate?: number;
  sampleRate?: number;
  channels?: number;
}

export type MusicRepeatMode = 'off' | 'all' | 'one';
export type MusicSleepTimerMode = 'off' | 'duration' | 'end_of_song' | 'end_of_queue';
export type MusicSortField =
  | 'title'
  | 'artist'
  | 'album'
  | 'duration'
  | 'dateAdded'
  | 'recentlyPlayed'
  | 'mostPlayed'
  | 'trackNumber'
  | 'year';
export type MusicSortDirection = 'asc' | 'desc';
export type MusicFormatFilter = 'all' | 'mp3' | 'flac' | 'm4a' | 'wav' | 'ogg';

export interface MusicSortFilterConfig {
  sortBy: MusicSortField;
  sortDirection: MusicSortDirection;
  hideShortClips: boolean;
  formatFilter: MusicFormatFilter;
}

export interface MusicRecentPlayEntry {
  id: string;
  playedAt: number;
}

export interface MusicAlbumSummary {
  id: string;
  name: string;
  artist: string;
  isCompilation: boolean;
  year?: number;
  artworkSrc?: string;
  totalDuration: number;
  tracks: MusicTrack[];
}

export interface MusicArtistSummary {
  name: string;
  albumCount: number;
  artworkSrc?: string;
  totalDuration: number;
  albums: MusicAlbumSummary[];
  tracks: MusicTrack[];
}

export interface MusicGenreSummary {
  name: string;
  artworkSrc?: string;
  tracks: MusicTrack[];
}

export const MUSIC_DEFAULT_SORT_FILTER: MusicSortFilterConfig = {
  sortBy: 'title',
  sortDirection: 'asc',
  hideShortClips: false,
  formatFilter: 'all',
};

export interface MusicPlaylist {
  id: string;
  name: string;
  tracks: MusicTrack[];
  createdAt: number;
}

interface MusicPlaybackState {
  isPlaying: boolean;
  playbackState: number;
  position: number;
  duration: number;
  currentIndex: number;
  trackId: string;
  shuffleEnabled: boolean;
  repeatMode: MusicRepeatMode;
  playbackSpeed: number;
  playbackPitch?: number;
  sleepTimerMode?: MusicSleepTimerMode;
  sleepTimerRemainingSeconds: number;
  queueVersion?: number;
  queueCount?: number;
}

export interface TrackTechnicalMetadata {
  id: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  composer?: string;
  bitrate?: number;
  sampleRate?: number;
  channels?: number;
}

export type MusicReplayGainMode = 'off' | 'track' | 'album';
export type MusicVisualizerMode = 'off' | 'bars' | 'wave' | 'circle';

export interface MusicDspBand {
  index: number;
  centerFreq: number;
  level: number;
}

export interface MusicEqProfile {
  id: string;
  name: string;
  preampDb: number;
  bands: number[];
  bassBoostEnabled: boolean;
  bassBoost: number;
  virtualizerEnabled: boolean;
  virtualizerStrength: number;
}

export interface MusicDspPreset {
  name: string;
  preampDb: number;
  bands: number[];
}

export interface MusicDspState {
  engineType: 'dsp-10band' | string;
  supported: boolean;
  eqEnabled: boolean;
  presetName: string;
  preampDb: number;
  minBandLevel: number;
  maxBandLevel: number;
  bands: MusicDspBand[];
  bassBoostSupported: boolean;
  bassBoostHardware?: boolean;
  bassBoostEnabled: boolean;
  bassBoost: number;
  virtualizerSupported: boolean;
  virtualizerEnabled: boolean;
  virtualizerStrength: number;
  replayGainMode: MusicReplayGainMode;
  replayGainAppliedDb: number;
  monoEnabled: boolean;
  balance: number;
  fadeInOutEnabled: boolean;
  fadeDurationMs: number;
  crossfadeEnabled: boolean;
  crossfadeDurationSec: number;
  skipBackwardSec: number;
  skipForwardSec: number;
  visualizerMode: MusicVisualizerMode;
  customProfiles: MusicEqProfile[];
}

export const MUSIC_EQ_BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const MUSIC_SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
export const MUSIC_SKIP_INTERVAL_OPTIONS = [5, 10, 15, 30];

export const MUSIC_EQ_PRESETS: MusicDspPreset[] = [
  { name: 'Flat', preampDb: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Classical', preampDb: 0, bands: [400, 300, 200, 100, -100, -100, 0, 200, 300, 400] },
  { name: 'Dance', preampDb: 0, bands: [550, 450, 250, 0, 100, 200, 350, 400, 350, 150] },
  { name: 'Deep Bass', preampDb: -2, bands: [700, 600, 450, 200, 0, -100, -100, 50, 100, 150] },
  { name: 'Electronic', preampDb: -1, bands: [500, 450, 150, 0, -150, 150, 100, 350, 500, 550] },
  { name: 'Hip-Hop', preampDb: -1.5, bands: [600, 550, 300, 100, -100, -100, 100, 200, 300, 250] },
  { name: 'Jazz', preampDb: 0, bands: [300, 200, 100, 150, -150, -100, 100, 200, 300, 350] },
  { name: 'Metal', preampDb: -1, bands: [400, 350, 100, -150, -250, -100, 200, 450, 550, 400] },
  { name: 'Pop', preampDb: 0, bands: [-150, 100, 300, 400, 350, 100, -100, -150, 100, 200] },
  { name: 'Rock', preampDb: -1, bands: [450, 350, 150, -100, -200, -100, 200, 350, 450, 500] },
  { name: 'Vocal', preampDb: 0, bands: [-250, -200, -100, 150, 400, 450, 350, 200, 0, -150] },
  { name: 'Acoustic', preampDb: 0, bands: [350, 300, 150, 100, 150, 100, 200, 300, 250, 200] },
  { name: 'Custom', preampDb: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
];

export function createDefaultMusicDspState(): MusicDspState {
  return {
    engineType: 'dsp-10band',
    supported: true,
    eqEnabled: false,
    presetName: 'Flat',
    preampDb: 0,
    minBandLevel: -1200,
    maxBandLevel: 1200,
    bands: MUSIC_EQ_BAND_FREQS.map((freq, index) => ({ index, centerFreq: freq, level: 0 })),
    bassBoostSupported: true,
    bassBoostEnabled: false,
    bassBoost: 0,
    virtualizerSupported: false,
    virtualizerEnabled: false,
    virtualizerStrength: 0,
    replayGainMode: 'off',
    replayGainAppliedDb: 0,
    monoEnabled: false,
    balance: 0,
    fadeInOutEnabled: false,
    fadeDurationMs: 600,
    crossfadeEnabled: false,
    crossfadeDurationSec: 4,
    skipBackwardSec: 10,
    skipForwardSec: 10,
    visualizerMode: 'bars',
    customProfiles: [],
  };
}

interface MusicPlayerPluginInterface {
  checkPermission(): Promise<{ granted: boolean; permanentlyDenied?: boolean; apiLevel?: number }>;
  requestPermission(): Promise<{ granted: boolean; permanentlyDenied?: boolean; apiLevel?: number }>;
  openAppSettings(): Promise<{ opened: boolean }>;
  scanMusic(): Promise<{ granted: boolean; tracks: MusicTrack[]; count?: number }>;
  getAlbumArt(options: { id: string; uri: string; albumId?: number }): Promise<{ artworkPath: string }>;
  consumePendingRoute(): Promise<{ route: string }>;
  getTrackMetadata(options: { id: string; uri: string; path?: string }): Promise<TrackTechnicalMetadata>;
  restoreSavedSession(options?: { autoResumeOnLaunch?: boolean }): Promise<{
    restored: boolean;
    liveSession?: boolean;
    queue: MusicTrack[];
    currentIndex?: number;
    position?: number;
    droppedMissingCount?: number;
    autoResumeOnLaunch?: boolean;
    state?: MusicPlaybackState;
  }>;
  setPlaybackSettings(options: { autoResumeOnLaunch: boolean }): Promise<{ autoResumeOnLaunch: boolean }>;
  getPlaybackSettings(): Promise<{ autoResumeOnLaunch: boolean }>;
  playQueue(options: { tracks: MusicTrack[]; startIndex: number; autoPlay?: boolean }): Promise<MusicPlaybackState>;
  addToQueue(options: { tracks: MusicTrack[] }): Promise<MusicPlaybackState>;
  playNext(options: { tracks: MusicTrack[] }): Promise<MusicPlaybackState>;
  removeFromQueue(options: { index: number }): Promise<MusicPlaybackState>;
  moveQueueItem(options: { fromIndex: number; toIndex: number }): Promise<MusicPlaybackState>;
  clearQueue(): Promise<MusicPlaybackState>;
  getTrackLyrics(options: { id: string; uri: string; path?: string; fileName?: string }): Promise<{
    trackId: string;
    source: 'imported' | 'embedded' | 'lrc_sidecar' | 'none';
    rawText: string;
    sidecarName?: string;
  }>;
  pickAndImportLyrics(options: { trackId: string }): Promise<{
    success: boolean;
    cancelled?: boolean;
    trackId?: string;
    source?: string;
    rawText?: string;
    error?: string;
  }>;
  saveImportedLyrics(options: { trackId: string; rawText: string }): Promise<{ success: boolean; error?: string }>;
  removeImportedLyrics(options: { trackId: string }): Promise<{ success: boolean }>;
  play(): Promise<MusicPlaybackState>;
  pause(): Promise<MusicPlaybackState>;
  stop(): Promise<MusicPlaybackState>;
  seekTo(options: { position: number }): Promise<MusicPlaybackState>;
  seekBy(options: { deltaSeconds: number }): Promise<MusicPlaybackState>;
  next(): Promise<MusicPlaybackState>;
  previous(): Promise<MusicPlaybackState>;
  skipToIndex(options: { index: number }): Promise<MusicPlaybackState>;
  setShuffleEnabled(options: { enabled: boolean }): Promise<MusicPlaybackState>;
  setRepeatMode(options: { mode: MusicRepeatMode }): Promise<MusicPlaybackState>;
  setPlaybackSpeed(options: { speed?: number; pitch?: number }): Promise<MusicPlaybackState>;
  setSleepTimer(options: { minutes: number; mode?: MusicSleepTimerMode }): Promise<{
    remainingSeconds: number;
    mode?: MusicSleepTimerMode;
  }>;
  getState(): Promise<MusicPlaybackState>;
  getDspState(): Promise<MusicDspState>;
  setDspConfig(options: Record<string, any>): Promise<MusicDspState>;
  setVisualizerEnabled(options: { visible: boolean }): Promise<void>;
  getEqualizer(): Promise<EqualizerInfo>;
  setEqualizerEnabled(options: { enabled: boolean }): Promise<void>;
  setEqualizerPreset(options: { preset: number }): Promise<void>;
  setEqualizerBand(options: { band: number; level: number }): Promise<void>;
  setBassBoost(options: { strength: number }): Promise<void>;
  setAsRingtone(options: { id: string; uri: string; path?: string }): Promise<{
    success: boolean;
    needsPermission?: boolean;
    error?: string;
  }>;
  renameAudioFile(options: { id: string; uri: string; path?: string; newTitle: string }): Promise<{
    success: boolean;
    renamed: boolean;
    newTitle?: string;
    newFileName?: string;
    newPath?: string;
    newUri?: string;
    error?: string;
  }>;
  moveToTrash(options: {
    id: string;
    uri: string;
    path?: string;
    fileName?: string;
    title?: string;
    folderName?: string;
    folderPath?: string;
  }): Promise<{
    success: boolean;
    trashId?: string;
    trashPath?: string;
    trashUri?: string;
    originalPath?: string;
    originalUri?: string;
    originalFolderName?: string;
    originalFolderPath?: string;
    size?: number;
  }>;
  restoreFromTrash(options: {
    trashPath: string;
    originalFolderName?: string;
    title?: string;
  }): Promise<{
    success: boolean;
    restoredId?: string;
    restoredPath?: string;
    restoredUri?: string;
  }>;
  deleteAudioFile(options: { id: string; uri: string; path?: string }): Promise<{
    success: boolean;
    deleted: boolean;
  }>;
  pickM3uFile(): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    content?: string;
    error?: string;
  }>;
  createM3uFile(options: { suggestedName: string; content: string }): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    error?: string;
  }>;
  pickBackupFile(): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    content?: string;
    error?: string;
  }>;
  createBackupFile(options: { suggestedName: string; content: string }): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    error?: string;
  }>;
  exportImportedLyricsBundle(): Promise<{
    entries: Array<{ trackId: string; fileName: string; content: string }>;
  }>;
  restoreImportedLyricsBundle(options: {
    entries: Array<{ trackId: string; fileName: string; content: string }>;
    replaceExisting: boolean;
  }): Promise<{ restoredCount: number }>;
  inspectTrackTags(options: {
    id: string;
    uri?: string;
    path?: string;
    title?: string;
    artist?: string;
    album?: string;
  }): Promise<AudioTagInspectionResult>;
  updateTrackTags(options: {
    id: string;
    uri?: string;
    path?: string;
    tags: EditableAudioTags;
  }): Promise<{
    success: boolean;
    cancelled?: boolean;
    error?: string;
    inspection?: AudioTagInspectionResult;
  }>;
  syncAutoLibraryMetadata(options: {
    favoriteIds: string[];
    playlists: Array<{ id: string; name: string; trackIds: string[] }>;
    recentTrackIds: string[];
  }): Promise<{ success: boolean }>;
  getLiveQueue(): Promise<{ queueVersion: number; queue: MusicTrack[] }>;
  addListener(
    eventName: 'musicStateChanged',
    listenerFunc: (state: MusicPlaybackState) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'musicOpenRoute',
    listenerFunc: (payload: { route: string; nowPlaying?: boolean }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'visualizerData',
    listenerFunc: (payload: { spectrum: number[]; waveform: number[] }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const MusicPlayerNative = registerPlugin<MusicPlayerPluginInterface>('MusicPlayer');

const FAVORITES_STORAGE_KEY = 'chaupal_music_favorites_v1';
const FAVORITE_TIMESTAMPS_STORAGE_KEY = 'chaupal_music_favorite_timestamps_v1';
const MUSIC_PLAYLISTS_STORAGE_KEY = 'chaupal_music_playlists_v1';
const SMART_PLAYLISTS_STORAGE_KEY = 'chaupal_music_smart_playlists_v1';
const AUDIO_TRASH_STORAGE_KEY = 'vidora-player-audio-recycle-bin';
const MUSIC_SETTINGS_STORAGE_KEY = 'chaupal_music_settings_v1';
const MUSIC_PLAY_COUNTS_KEY = 'chaupal_music_play_counts_v1';
const MUSIC_RECENT_PLAYED_KEY = 'chaupal_music_recent_v1';
const MUSIC_TITLE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const MUSIC_TEXT_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

@Injectable({
  providedIn: 'root',
})
export class MusicPlayerService {
  private readonly ngZone = inject(NgZone);
  readonly analyticsService = inject(MusicAnalyticsService);
  readonly backupService = inject(MusicBackupService);

  readonly hasPermission = signal<boolean>(false);
  readonly permissionPermanentlyDenied = signal<boolean>(false);
  readonly isScanning = signal<boolean>(false);
  readonly tracks = signal<MusicTrack[]>([]);
  readonly queue = signal<MusicTrack[]>([]);

  // Optimized per-track artwork map and lazy technical metadata map so updating a single track
  // never triggers full tracks/folders/albums/artists array recalculation.
  readonly artworkCache = signal<Record<string, string>>({});
  readonly trackMetadataCache = signal<Record<string, TrackTechnicalMetadata>>({});

  readonly currentTrack = signal<MusicTrack | null>(null);
  readonly currentIndex = signal<number>(-1);
  readonly isPlaying = signal<boolean>(false);
  readonly position = signal<number>(0);
  readonly duration = signal<number>(0);
  readonly shuffleEnabled = signal<boolean>(false);
  readonly repeatMode = signal<MusicRepeatMode>('off');
  readonly playbackSpeed = signal<number>(1.0);
  readonly playbackPitch = signal<number>(1.0);
  readonly sleepTimerMode = signal<MusicSleepTimerMode>('off');
  readonly sleepTimerSeconds = signal<number>(0);
  readonly autoResumeOnLaunch = signal<boolean>(this.loadAutoResumePref());
  readonly pendingNotificationRoute = signal<string | null>(null);
  readonly openNowPlayingTrigger = signal<number>(0);
  readonly isNowPlayingOpen = signal<boolean>(false);
  readonly miniPlayerSuppressLocks = signal<Set<string>>(new Set());
  readonly isMiniPlayerSuppressed = computed(() => this.miniPlayerSuppressLocks().size > 0);
  readonly restoredMissingNotice = signal<number>(0);
  readonly dspState = signal<MusicDspState>(this.loadWebFallbackDspState());
  readonly visualizerSpectrum = signal<number[]>(new Array(16).fill(0));
  readonly visualizerWaveform = signal<number[]>(new Array(32).fill(0));

  readonly favoriteIds = signal<Set<string>>(this.loadFavorites());
  readonly favoriteTimestamps = signal<Record<string, number>>(this.loadFavoriteTimestamps());
  readonly playlists = signal<MusicPlaylist[]>(this.loadPlaylists());
  readonly customSmartPlaylists = signal<SmartPlaylistDefinition[]>(this.loadCustomSmartPlaylists());
  readonly allSmartPlaylists = computed<SmartPlaylistDefinition[]>(() => [
    ...BUILTIN_SMART_PLAYLISTS,
    ...this.customSmartPlaylists(),
  ]);
  readonly playCounts = signal<Record<string, number>>(this.loadPlayCounts());
  readonly recentlyPlayedEntries = signal<MusicRecentPlayEntry[]>(this.loadRecentPlays());
  readonly sortFilter = signal<MusicSortFilterConfig>(this.loadSortFilterConfig());
  private lastRecordedTrackId = '';
  private playbackSessionSeq = 0;
  private lastSyncedQueueVersion = 0;
  private liveQueueSyncInFlight = false;
  private autoSyncTimer: ReturnType<typeof setTimeout> | null = null;

  readonly progressPercent = computed(() => {
    const dur = this.duration();
    if (!dur || dur <= 0) return 0;
    return Math.min(100, Math.max(0, (this.position() / dur) * 100));
  });

  readonly trackMap = computed(() => {
    const map = new Map<string, MusicTrack>();
    for (const t of this.tracks()) {
      map.set(t.id, t);
    }
    return map;
  });

  readonly folders = computed(() => {
    const map = new Map<string, { name: string; path: string; tracks: MusicTrack[] }>();
    for (const track of this.tracks()) {
      const key = track.folderPath || track.folderName || 'Music';
      let bucket = map.get(key);
      if (!bucket) {
        bucket = { name: track.folderName || 'Music', path: key, tracks: [] };
        map.set(key, bucket);
      }
      bucket.tracks.push(track);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly albums = computed<MusicAlbumSummary[]>(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        artistsSet: Set<string>;
        firstArtist: string;
        year?: number;
        artworkSrc?: string;
        totalDuration: number;
        tracks: MusicTrack[];
      }
    >();
    for (const track of this.tracks()) {
      const albumName = track.album?.trim() || 'Unknown Album';
      const normalizedName = albumName.toLowerCase();
      const key =
        track.albumId && track.albumId > 0
          ? `id_${track.albumId}`
          : `name_${normalizedName}`;
      let bucket = map.get(key);
      if (!bucket) {
        const artistName = track.artist?.trim() || 'Unknown Artist';
        bucket = {
          id: key,
          name: albumName,
          artistsSet: new Set([artistName]),
          firstArtist: artistName,
          year: track.year && track.year > 0 ? track.year : undefined,
          artworkSrc: track.artworkSrc,
          totalDuration: 0,
          tracks: [],
        };
        map.set(key, bucket);
      } else {
        const artistName = track.artist?.trim() || 'Unknown Artist';
        bucket.artistsSet.add(artistName);
        if (!bucket.year && track.year && track.year > 0) {
          bucket.year = track.year;
        }
        if (!bucket.artworkSrc && track.artworkSrc) {
          bucket.artworkSrc = track.artworkSrc;
        }
      }
      bucket.totalDuration += track.duration || 0;
      bucket.tracks.push(track);
    }
    return Array.from(map.values())
      .map((b) => {
        const nonUnknownArtists = Array.from(b.artistsSet).filter(
          (a) => a.toLowerCase() !== 'unknown artist'
        );
        const isCompilation = nonUnknownArtists.length > 1;
        return {
          id: b.id,
          name: b.name,
          artist: isCompilation ? 'Various Artists' : b.firstArtist,
          isCompilation,
          year: b.year,
          artworkSrc: b.artworkSrc,
          totalDuration: b.totalDuration,
          tracks: b.tracks,
        };
      })
      .sort((a, b) => {
        const aUnk = a.name.toLowerCase() === 'unknown album';
        const bUnk = b.name.toLowerCase() === 'unknown album';
        if (aUnk !== bUnk) return aUnk ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  });

  readonly artists = computed<MusicArtistSummary[]>(() => {
    const map = new Map<
      string,
      { name: string; tracks: MusicTrack[]; totalDuration: number; artworkSrc?: string }
    >();
    for (const track of this.tracks()) {
      const name = track.artist?.trim() || 'Unknown Artist';
      let bucket = map.get(name);
      if (!bucket) {
        bucket = { name, tracks: [], totalDuration: 0, artworkSrc: track.artworkSrc };
        map.set(name, bucket);
      } else if (!bucket.artworkSrc && track.artworkSrc) {
        bucket.artworkSrc = track.artworkSrc;
      }
      bucket.totalDuration += track.duration || 0;
      bucket.tracks.push(track);
    }

    return Array.from(map.values())
      .map((entry) => {
        const albumMap = new Map<string, MusicAlbumSummary>();
        for (const t of entry.tracks) {
          const albName = t.album?.trim() || 'Unknown Album';
          const key = t.albumId && t.albumId > 0 ? `id_${t.albumId}` : `name_${albName.toLowerCase()}`;
          let alb = albumMap.get(key);
          if (!alb) {
            alb = {
              id: key,
              name: albName,
              artist: entry.name,
              isCompilation: false,
              year: t.year && t.year > 0 ? t.year : undefined,
              artworkSrc: t.artworkSrc,
              totalDuration: 0,
              tracks: [],
            };
            albumMap.set(key, alb);
          }
          if (!alb.artworkSrc && t.artworkSrc) alb.artworkSrc = t.artworkSrc;
          if (!alb.year && t.year && t.year > 0) alb.year = t.year;
          alb.totalDuration += t.duration || 0;
          alb.tracks.push(t);
        }
        const artistAlbums = Array.from(albumMap.values()).sort((a, b) => a.name.localeCompare(b.name));
        return {
          name: entry.name,
          albumCount: artistAlbums.length,
          artworkSrc: entry.artworkSrc,
          totalDuration: entry.totalDuration,
          albums: artistAlbums,
          tracks: entry.tracks,
        };
      })
      .sort((a, b) => {
        const aUnk = a.name.toLowerCase() === 'unknown artist';
        const bUnk = b.name.toLowerCase() === 'unknown artist';
        if (aUnk !== bUnk) return aUnk ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  });

  readonly genres = computed<MusicGenreSummary[]>(() => {
    const metaCache = this.trackMetadataCache();
    const map = new Map<string, MusicGenreSummary>();
    for (const track of this.tracks()) {
      const rawGenre = (track.genre || metaCache[track.id]?.genre || '').trim();
      if (!rawGenre || rawGenre.toLowerCase() === '<unknown>' || rawGenre.toLowerCase() === 'unknown') {
        continue;
      }
      let bucket = map.get(rawGenre);
      if (!bucket) {
        bucket = { name: rawGenre, artworkSrc: track.artworkSrc, tracks: [] };
        map.set(rawGenre, bucket);
      } else if (!bucket.artworkSrc && track.artworkSrc) {
        bucket.artworkSrc = track.artworkSrc;
      }
      bucket.tracks.push(track);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly availableFormats = computed<MusicFormatFilter[]>(() => {
    const found = new Set<MusicFormatFilter>();
    for (const t of this.tracks()) {
      const fmt = this.detectFormatKey(t);
      if (fmt !== 'all') found.add(fmt);
    }
    const order: MusicFormatFilter[] = ['mp3', 'flac', 'm4a', 'wav', 'ogg'];
    return order.filter((f) => found.has(f));
  });

  readonly favoriteTracks = computed(() => {
    const favs = this.favoriteIds();
    return this.tracks().filter((t) => favs.has(t.id));
  });

  readonly recentlyPlayedTracks = computed(() => {
    const map = this.trackMap();
    const out: MusicTrack[] = [];
    for (const entry of this.recentlyPlayedEntries()) {
      const found = map.get(entry.id);
      if (found) out.push(found);
      if (out.length >= 16) break;
    }
    return out;
  });

  readonly recentlyAddedTracks = computed(() => {
    return [...this.tracks()]
      .filter((t) => (t.dateAdded || 0) > 0)
      .sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0))
      .slice(0, 16);
  });

  readonly mostPlayedTracks = computed(() => {
    const counts = this.playCounts();
    return [...this.tracks()]
      .filter((t) => (counts[t.id] || 0) > 0)
      .sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0))
      .slice(0, 16);
  });

  readonly totalLibraryDuration = computed(() =>
    this.tracks().reduce((sum, t) => sum + (t.duration || 0), 0)
  );

  private listenerInitialized = false;
  private artworkQueued = new Set<string>();
  private artworkFailed = new Set<string>();
  private artworkBatchBuffer: Record<string, string> = {};
  private artworkBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionRestorePromise: Promise<void> | null = null;
  private metadataRequests = new Map<string, Promise<TrackTechnicalMetadata | null>>();

  constructor() {
    this.syncSignalsFromAnalytics();
    this.initNativeListener();
    this.scheduleAutoLibrarySync();
  }

  private syncSignalsFromAnalytics(): void {
    const counts = this.analyticsService.playCounts();
    const lastMap = this.analyticsService.lastPlayedMap();
    this.playCounts.set({ ...counts });
    const recent = Object.entries(lastMap)
      .filter(([, playedAt]) => playedAt > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([id, playedAt]) => ({ id, playedAt }));
    this.recentlyPlayedEntries.set(recent);
    this.scheduleAutoLibrarySync();
  }

  private initNativeListener(): void {
    if (this.listenerInitialized || !Capacitor.isNativePlatform()) return;
    this.listenerInitialized = true;

    void MusicPlayerNative.addListener('musicStateChanged', (state) => {
      this.ngZone.run(() => {
        this.applyNativeState(state);
      });
    });

    void MusicPlayerNative.addListener('musicOpenRoute', (payload) => {
      this.ngZone.run(() => {
        if (payload?.route) {
          this.pendingNotificationRoute.set(payload.route);
        }
      });
    });

    void MusicPlayerNative.addListener('visualizerData', (payload) => {
      this.ngZone.run(() => {
        if (Array.isArray(payload?.spectrum)) {
          this.visualizerSpectrum.set(payload.spectrum);
        }
        if (Array.isArray(payload?.waveform)) {
          this.visualizerWaveform.set(payload.waveform);
        }
      });
    });

    void this.checkPendingDeepLink();
  }

  async checkPendingDeepLink(): Promise<string | null> {
    if (!Capacitor.isNativePlatform()) return null;
    try {
      const res = await MusicPlayerNative.consumePendingRoute();
      const route = res?.route?.trim();
      if (route) {
        this.pendingNotificationRoute.set(route);
        return route;
      }
    } catch {
      // Ignore bridge init errors in web/test
    }
    return null;
  }

  clearPendingNotificationRoute(): void {
    this.pendingNotificationRoute.set(null);
  }

  triggerOpenNowPlaying(): void {
    this.openNowPlayingTrigger.update((n) => n + 1);
  }

  setMiniPlayerSuppressed(lockKey: string, suppressed: boolean): void {
    const cur = this.miniPlayerSuppressLocks();
    const has = cur.has(lockKey);
    if (suppressed === has) return;
    const next = new Set(cur);
    if (suppressed) {
      next.add(lockKey);
    } else {
      next.delete(lockKey);
    }
    this.miniPlayerSuppressLocks.set(next);
  }

  recordTrackPlay(trackId: string): void {
    if (!trackId) return;
    const now = Date.now();
    this.playCounts.update((cur) => {
      const next = { ...cur, [trackId]: (cur[trackId] || 0) + 1 };
      this.savePlayCounts(next);
      return next;
    });
    this.recentlyPlayedEntries.update((cur) => {
      const next = [{ id: trackId, playedAt: now }, ...cur.filter((e) => e.id !== trackId)].slice(0, 40);
      this.saveRecentPlays(next);
      return next;
    });
    this.lastRecordedTrackId = trackId;
  }

  getTrackPlayCount(trackId: string): number {
    return this.playCounts()[trackId] || 0;
  }

  getTrackLastPlayedAt(trackId: string): number {
    return this.recentlyPlayedEntries().find((e) => e.id === trackId)?.playedAt || 0;
  }

  setSortFilter(patch: Partial<MusicSortFilterConfig>): void {
    this.sortFilter.update((cur) => {
      const next: MusicSortFilterConfig = { ...cur, ...patch };
      this.saveSortFilterConfig(next);
      return next;
    });
  }

  resetSortFilter(): void {
    this.sortFilter.set({ ...MUSIC_DEFAULT_SORT_FILTER });
    this.saveSortFilterConfig(MUSIC_DEFAULT_SORT_FILTER);
  }

  detectFormatKey(track: MusicTrack): MusicFormatFilter {
    const src = (track.fileName || track.mimeType || track.path || '').toLowerCase();
    if (src.includes('flac')) return 'flac';
    if (src.includes('wav')) return 'wav';
    if (src.includes('ogg') || src.includes('opus')) return 'ogg';
    if (src.includes('m4a') || src.includes('aac') || src.includes('mp4')) return 'm4a';
    if (src.includes('mp3') || src.includes('mpeg')) return 'mp3';
    return 'all';
  }

  sortAndFilterTracks(source: MusicTrack[], applyFilters = true): MusicTrack[] {
    if (!source || source.length === 0) return [];
    const cfg = this.sortFilter();
    let list = source;
    if (applyFilters) {
      if (cfg.hideShortClips) {
        list = list.filter((t) => (t.duration || 0) >= 30);
      }
      if (cfg.formatFilter !== 'all') {
        list = list.filter((t) => this.detectFormatKey(t) === cfg.formatFilter);
      }
    }

    const dir = cfg.sortDirection === 'desc' ? -1 : 1;
    const playCounts = this.playCounts();
    const recentOrder = new Map<string, number>();
    if (cfg.sortBy === 'recentlyPlayed') {
      for (const e of this.recentlyPlayedEntries()) {
        recentOrder.set(e.id, e.playedAt);
      }
    }
    const metaCache = this.trackMetadataCache();

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (cfg.sortBy) {
        case 'artist':
          cmp = MUSIC_TEXT_COLLATOR.compare(a.artist || 'Unknown Artist', b.artist || 'Unknown Artist');
          break;
        case 'album':
          cmp = MUSIC_TEXT_COLLATOR.compare(a.album || 'Unknown Album', b.album || 'Unknown Album');
          break;
        case 'duration':
          cmp = (a.duration || 0) - (b.duration || 0);
          break;
        case 'dateAdded':
          cmp = (a.dateAdded || 0) - (b.dateAdded || 0);
          break;
        case 'recentlyPlayed':
          cmp = (recentOrder.get(a.id) || 0) - (recentOrder.get(b.id) || 0);
          break;
        case 'mostPlayed':
          cmp = (playCounts[a.id] || 0) - (playCounts[b.id] || 0);
          break;
        case 'trackNumber': {
          const discA = a.discNumber || metaCache[a.id]?.discNumber || 0;
          const discB = b.discNumber || metaCache[b.id]?.discNumber || 0;
          if (discA !== discB) {
            cmp = discA - discB;
            break;
          }
          const trA = a.trackNumber || metaCache[a.id]?.trackNumber || 999999;
          const trB = b.trackNumber || metaCache[b.id]?.trackNumber || 999999;
          cmp = trA - trB;
          break;
        }
        case 'year': {
          const yrA = a.year || metaCache[a.id]?.year || 0;
          const yrB = b.year || metaCache[b.id]?.year || 0;
          if (yrA === 0 && yrB === 0) cmp = 0;
          else if (yrA === 0) return 1;
          else if (yrB === 0) return -1;
          else cmp = yrA - yrB;
          break;
        }
        case 'title':
        default:
          cmp = MUSIC_TITLE_COLLATOR.compare(a.title || '', b.title || '');
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return MUSIC_TITLE_COLLATOR.compare(a.title || '', b.title || '');
    });
  }

  private applyNativeState(state: MusicPlaybackState | null | undefined, isRestore = false): void {
    if (!state) return;
    const playing = Boolean(state.isPlaying);
    this.isPlaying.set(playing);
    if (state.duration && state.duration > 0) {
      this.duration.set(state.duration);
    }
    this.shuffleEnabled.set(Boolean(state.shuffleEnabled));
    this.repeatMode.set((state.repeatMode as MusicRepeatMode) || 'off');
    this.playbackSpeed.set(state.playbackSpeed || 1.0);
    this.playbackPitch.set(state.playbackPitch || 1.0);
    this.sleepTimerMode.set((state.sleepTimerMode as MusicSleepTimerMode) || 'off');
    this.sleepTimerSeconds.set(state.sleepTimerRemainingSeconds || 0);

    const activeQueue = this.queue();
    if (
      Capacitor.isNativePlatform() &&
      typeof state.queueVersion === 'number' &&
      state.queueVersion > 0 &&
      state.queueVersion !== this.lastSyncedQueueVersion
    ) {
      void this.syncLiveQueueFromNative(state.queueVersion);
    }

    if (typeof state.currentIndex === 'number' && state.currentIndex >= 0) {
      this.currentIndex.set(state.currentIndex);
    } else if (activeQueue.length === 0) {
      this.currentIndex.set(-1);
    }

    const indexMatchedTrack =
      typeof state.currentIndex === 'number' &&
        state.currentIndex >= 0 &&
        state.currentIndex < activeQueue.length
        ? activeQueue[state.currentIndex]
        : null;

    let matchedTrack: MusicTrack | null = null;
    if (state.trackId) {
      matchedTrack =
        (indexMatchedTrack && indexMatchedTrack.id === state.trackId ? indexMatchedTrack : null) ||
        activeQueue.find((t) => t.id === state.trackId) ||
        this.tracks().find((t) => t.id === state.trackId) ||
        null;
      if (matchedTrack) {
        if (this.lastRecordedTrackId !== matchedTrack.id) {
          this.playbackSessionSeq++;
          this.lastRecordedTrackId = matchedTrack.id;
        }
        this.currentTrack.set(matchedTrack);
        if ((!state.duration || state.duration <= 0) && matchedTrack.duration > 0) {
          this.duration.set(matchedTrack.duration);
        }
        void this.ensureTrackArtwork(matchedTrack);
      }
    } else if (indexMatchedTrack) {
      matchedTrack = indexMatchedTrack;
      this.currentTrack.set(indexMatchedTrack);
    } else if (activeQueue.length === 0) {
      this.currentTrack.set(null);
    }

    if (matchedTrack) {
      const didCountPlay = this.analyticsService.onPlaybackSample({
        track: matchedTrack,
        isPlaying: playing,
        positionSec: state.position || 0,
        durationSec: state.duration || matchedTrack.duration || 0,
        sessionToken: this.playbackSessionSeq,
        isRestore,
      });
      if (didCountPlay) {
        this.syncSignalsFromAnalytics();
      }
    }

    // Snap seek position to 100% when ExoPlayer reaches STATE_ENDED (4) so the thumb finishes cleanly at max.
    const endedDur = state.duration && state.duration > 0 ? state.duration : this.duration();
    if (state.playbackState === 4 && !playing && endedDur > 0) {
      this.position.set(endedDur);
    } else {
      this.position.set(state.position || 0);
    }
  }

  async restoreSavedSession(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    if (this.sessionRestorePromise) {
      return this.sessionRestorePromise;
    }

    this.sessionRestorePromise = (async () => {
      try {
        await MusicPlayerNative.setPlaybackSettings({
          autoResumeOnLaunch: this.autoResumeOnLaunch(),
        }).catch(() => { });

        const res = await MusicPlayerNative.restoreSavedSession({
          autoResumeOnLaunch: this.autoResumeOnLaunch(),
        });
        if (res?.droppedMissingCount && res.droppedMissingCount > 0) {
          this.restoredMissingNotice.set(res.droppedMissingCount);
        }
        if (res?.restored && Array.isArray(res.queue) && res.queue.length > 0) {
          const initialArtBatch: Record<string, string> = {};
          const normalizedQueue = res.queue.map((t) => {
            const src = t.artworkPath ? Capacitor.convertFileSrc(t.artworkPath) : t.artworkSrc || '';
            if (src) initialArtBatch[t.id] = src;
            return { ...t, artworkSrc: src };
          });
          if (Object.keys(initialArtBatch).length > 0) {
            this.artworkCache.update((cur) => ({ ...cur, ...initialArtBatch }));
          }
          this.queue.set(normalizedQueue);
          const idx =
            typeof res.currentIndex === 'number' && res.currentIndex >= 0 && res.currentIndex < normalizedQueue.length
              ? res.currentIndex
              : 0;
          const cur = normalizedQueue[idx];
          if (cur) {
            this.currentTrack.set(cur);
            this.currentIndex.set(idx);
            if (typeof res.position === 'number' && res.position >= 0) {
              this.position.set(res.position);
            }
            if (cur.duration > 0) {
              this.duration.set(cur.duration);
            }
            void this.ensureTrackArtwork(cur);
          }
        }
        if (res?.state) {
          this.applyNativeState(res.state, true);
        }
        await this.loadDspState();
      } catch (err) {
        console.warn('MusicPlayerService restoreSavedSession failed:', err);
      }
    })();

    return this.sessionRestorePromise;
  }

  async setAutoResumeOnLaunch(enabled: boolean): Promise<void> {
    this.autoResumeOnLaunch.set(enabled);
    this.saveAutoResumePref(enabled);
    if (!Capacitor.isNativePlatform()) return;
    await MusicPlayerNative.setPlaybackSettings({ autoResumeOnLaunch: enabled }).catch(() => { });
  }

  async checkPermission(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      this.hasPermission.set(false);
      this.permissionPermanentlyDenied.set(false);
      return false;
    }
    try {
      const res = await MusicPlayerNative.checkPermission();
      const granted = Boolean(res?.granted);
      this.hasPermission.set(granted);
      this.permissionPermanentlyDenied.set(!granted && Boolean(res?.permanentlyDenied));
      return granted;
    } catch {
      this.hasPermission.set(false);
      return false;
    }
  }

  async requestPermission(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      const res = await MusicPlayerNative.requestPermission();
      const granted = Boolean(res?.granted);
      this.hasPermission.set(granted);
      this.permissionPermanentlyDenied.set(!granted && Boolean(res?.permanentlyDenied));
      if (granted) {
        await this.scanMusic();
      }
      return granted;
    } catch {
      return false;
    }
  }

  async openAudioAppSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await MusicPlayerNative.openAppSettings();
    } catch { }
  }

  async scanMusic(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      this.hasPermission.set(false);
      this.tracks.set([]);
      return;
    }
    this.isScanning.set(true);
    try {
      const res = await MusicPlayerNative.scanMusic();
      this.hasPermission.set(Boolean(res?.granted));
      const trashedKeys = this.getTrashedAudioKeys();
      const cachedArtBatch: Record<string, string> = {};
      const normalized = (res?.tracks || [])
        .filter((t) => {
          if (trashedKeys.has(t.id)) return false;
          if (t.path && trashedKeys.has(t.path)) return false;
          if (t.uri && trashedKeys.has(t.uri)) return false;
          return true;
        })
        .map((t) => {
          const src = t.artworkPath ? Capacitor.convertFileSrc(t.artworkPath) : '';
          if (src) cachedArtBatch[t.id] = src;
          return {
            ...t,
            artworkSrc: src,
          };
        });
      if (Object.keys(cachedArtBatch).length > 0) {
        this.artworkCache.update((cur) => ({ ...cur, ...cachedArtBatch }));
      }
      // Prune transient retry sets cleanly so repeated scans never accumulate stale deleted IDs
      const activeIds = new Set(normalized.map((t) => t.id));
      for (const id of this.artworkQueued) {
        if (!activeIds.has(id)) this.artworkQueued.delete(id);
      }
      for (const id of this.artworkFailed) {
        if (!activeIds.has(id)) this.artworkFailed.delete(id);
      }
      this.tracks.set(normalized);
      void this.warmTopArtwork(normalized.slice(0, 24));
    } catch (err) {
      console.warn('MusicPlayerService scanMusic failed:', err);
    } finally {
      this.isScanning.set(false);
    }
  }

  getTrackArtwork(track: MusicTrack | null | undefined): string {
    if (!track) return '';
    return this.artworkCache()[track.id] || track.artworkSrc || '';
  }

  getAlbumArtwork(album: { artworkSrc?: string; tracks: MusicTrack[] } | null | undefined): string {
    if (!album) return '';
    if (album.artworkSrc) return album.artworkSrc;
    const cache = this.artworkCache();
    for (const t of album.tracks) {
      const src = cache[t.id] || t.artworkSrc;
      if (src) return src;
    }
    return '';
  }

  private async warmTopArtwork(list: MusicTrack[]): Promise<void> {
    for (const track of list) {
      if (!this.getTrackArtwork(track)) {
        await this.ensureTrackArtwork(track);
      }
    }
  }

  async ensureTrackArtwork(track: MusicTrack): Promise<void> {
    if (
      !Capacitor.isNativePlatform() ||
      this.getTrackArtwork(track) ||
      this.artworkQueued.has(track.id) ||
      this.artworkFailed.has(track.id)
    ) {
      return;
    }
    this.artworkQueued.add(track.id);
    try {
      const res = await MusicPlayerNative.getAlbumArt({
        id: track.id,
        uri: track.uri,
        albumId: track.albumId,
      });
      if (res?.artworkPath) {
        const src = Capacitor.convertFileSrc(res.artworkPath);
        this.enqueueArtworkCacheUpdate(track.id, src);
        // Only patch currentTrack directly when active so lists/albums/folders never recompute
        if (this.currentTrack()?.id === track.id) {
          this.currentTrack.update((cur) => (cur ? { ...cur, artworkPath: res.artworkPath, artworkSrc: src } : cur));
        }
      } else {
        this.artworkFailed.add(track.id);
      }
    } catch {
      this.artworkFailed.add(track.id);
    }
  }

  private enqueueArtworkCacheUpdate(trackId: string, src: string): void {
    this.artworkBatchBuffer[trackId] = src;
    if (this.artworkBatchTimer) return;
    this.artworkBatchTimer = setTimeout(() => {
      const batch = this.artworkBatchBuffer;
      this.artworkBatchBuffer = {};
      this.artworkBatchTimer = null;
      if (Object.keys(batch).length > 0) {
        this.artworkCache.update((cur) => ({ ...cur, ...batch }));
      }
    }, 100);
  }

  async fetchTrackMetadata(track: MusicTrack): Promise<TrackTechnicalMetadata | null> {
    if (!track || !track.id) return null;
    const cached = this.trackMetadataCache()[track.id];
    if (cached) return cached;

    if (!Capacitor.isNativePlatform()) {
      return { id: track.id };
    }

    const inFlight = this.metadataRequests.get(track.id);
    if (inFlight) return inFlight;

    const req = (async () => {
      try {
        const meta = await MusicPlayerNative.getTrackMetadata({
          id: track.id,
          uri: track.uri,
          path: track.path,
        });
        if (meta) {
          this.trackMetadataCache.update((cur) => ({ ...cur, [track.id]: meta }));
          return meta;
        }
      } catch {
        // Gracefully ignore unavailable extended metadata
      } finally {
        this.metadataRequests.delete(track.id);
      }
      return null;
    })();

    this.metadataRequests.set(track.id, req);
    return req;
  }

  async playTrack(track: MusicTrack, contextQueue?: MusicTrack[]): Promise<void> {
    const queueList = contextQueue && contextQueue.length > 0 ? contextQueue : this.tracks();
    const startIndex = Math.max(
      0,
      queueList.findIndex((t) => t.id === track.id)
    );
    this.queue.set(queueList);
    this.currentTrack.set(track);
    this.currentIndex.set(startIndex);
    this.duration.set(track.duration || 0);
    this.position.set(0);
    this.isPlaying.set(true);
    this.playbackSessionSeq++;
    this.lastRecordedTrackId = track.id;
    this.analyticsService.resetSessionForTrack(track.id);
    void this.ensureTrackArtwork(track);

    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.playQueue({
      tracks: queueList,
      startIndex,
      autoPlay: true,
    });
    this.applyNativeState(state);
  }

  async addToQueue(tracksToAdd: MusicTrack[]): Promise<number> {
    const valid = (tracksToAdd || []).filter((t) => t && t.id);
    if (valid.length === 0) return 0;

    if (!this.currentTrack() || this.queue().length === 0) {
      this.queue.set(valid);
      this.currentTrack.set(valid[0]);
      this.currentIndex.set(0);
      this.duration.set(valid[0].duration || 0);
      void this.ensureTrackArtwork(valid[0]);
      if (Capacitor.isNativePlatform()) {
        const state = await MusicPlayerNative.addToQueue({ tracks: valid });
        this.applyNativeState(state);
      }
      return valid.length;
    }

    this.queue.update((cur) => [...cur, ...valid]);
    if (Capacitor.isNativePlatform()) {
      const state = await MusicPlayerNative.addToQueue({ tracks: valid });
      this.applyNativeState(state);
    }
    return valid.length;
  }

  async playNext(tracksToInsert: MusicTrack[]): Promise<number> {
    const valid = (tracksToInsert || []).filter((t) => t && t.id);
    if (valid.length === 0) return 0;

    const currentQueue = this.queue();
    if (!this.currentTrack() || currentQueue.length === 0) {
      await this.playTrack(valid[0], valid);
      return valid.length;
    }

    const curIdx = Math.max(0, Math.min(this.currentIndex(), currentQueue.length - 1));
    const insertIdx = curIdx + 1;
    const updated = [
      ...currentQueue.slice(0, insertIdx),
      ...valid,
      ...currentQueue.slice(insertIdx),
    ];
    this.queue.set(updated);

    if (Capacitor.isNativePlatform()) {
      const state = await MusicPlayerNative.playNext({ tracks: valid });
      this.applyNativeState(state);
    }
    return valid.length;
  }

  async removeFromQueue(index: number): Promise<void> {
    const curQueue = this.queue();
    if (index < 0 || index >= curQueue.length) return;

    if (curQueue.length === 1) {
      await this.clearQueue();
      return;
    }

    const curIdx = this.currentIndex();
    const nextQueue = curQueue.filter((_, i) => i !== index);
    this.queue.set(nextQueue);

    if (index < curIdx) {
      this.currentIndex.set(Math.max(0, curIdx - 1));
    } else if (index === curIdx) {
      const targetIdx = Math.min(index, nextQueue.length - 1);
      const nextTrack = nextQueue[targetIdx] || null;
      this.currentIndex.set(nextTrack ? targetIdx : -1);
      this.currentTrack.set(nextTrack);
      this.position.set(0);
      this.duration.set(nextTrack?.duration || 0);
      if (nextTrack) {
        void this.ensureTrackArtwork(nextTrack);
      }
    }

    if (Capacitor.isNativePlatform()) {
      const state = await MusicPlayerNative.removeFromQueue({ index });
      this.applyNativeState(state);
    }
  }

  async moveQueueItem(fromIndex: number, toIndex: number): Promise<void> {
    const curQueue = this.queue();
    if (
      fromIndex < 0 ||
      fromIndex >= curQueue.length ||
      toIndex < 0 ||
      toIndex >= curQueue.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    const nextQueue = [...curQueue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);

    const curIdx = this.currentIndex();
    let nextCurIdx = curIdx;
    if (curIdx === fromIndex) {
      nextCurIdx = toIndex;
    } else if (fromIndex < curIdx && toIndex >= curIdx) {
      nextCurIdx = curIdx - 1;
    } else if (fromIndex > curIdx && toIndex <= curIdx) {
      nextCurIdx = curIdx + 1;
    }

    this.queue.set(nextQueue);
    if (curIdx >= 0) {
      this.currentIndex.set(nextCurIdx);
    }

    if (Capacitor.isNativePlatform()) {
      const state = await MusicPlayerNative.moveQueueItem({ fromIndex, toIndex });
      this.applyNativeState(state);
    }
  }

  async clearQueue(): Promise<void> {
    this.queue.set([]);
    this.currentTrack.set(null);
    this.currentIndex.set(-1);
    this.isPlaying.set(false);
    this.position.set(0);
    this.duration.set(0);

    if (Capacitor.isNativePlatform()) {
      const state = await MusicPlayerNative.clearQueue();
      this.applyNativeState(state);
    }
  }

  saveCurrentQueueAsPlaylist(name: string): MusicPlaylist | null {
    const trimmed = name.trim();
    const curQueue = this.queue().filter((t) => t && t.id);
    if (!trimmed || curQueue.length === 0) return null;

    const pl: MusicPlaylist = {
      id: `mplaylist-${Date.now()}`,
      name: trimmed,
      tracks: [...curQueue],
      createdAt: Date.now(),
    };
    this.playlists.update((list) => {
      const updated = [...list, pl];
      this.savePlaylists(updated);
      return updated;
    });
    return pl;
  }

  async loadPlaylistIntoQueue(
    playlist: MusicPlaylist,
    startIndex = 0,
    autoPlay = true
  ): Promise<void> {
    const list = (playlist?.tracks || []).filter((t) => t && t.id);
    if (list.length === 0) return;

    const safeIdx = Math.max(0, Math.min(startIndex, list.length - 1));
    const targetTrack = list[safeIdx];
    this.queue.set(list);
    this.currentTrack.set(targetTrack);
    this.currentIndex.set(safeIdx);
    this.duration.set(targetTrack.duration || 0);
    this.position.set(0);
    this.isPlaying.set(autoPlay);
    this.playbackSessionSeq++;
    this.lastRecordedTrackId = targetTrack.id;
    this.analyticsService.resetSessionForTrack(targetTrack.id);
    void this.ensureTrackArtwork(targetTrack);

    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.playQueue({
      tracks: list,
      startIndex: safeIdx,
      autoPlay,
    });
    this.applyNativeState(state);
  }

  async shuffleAll(): Promise<void> {
    const list = this.tracks();
    if (list.length === 0) return;
    const randomIndex = Math.floor(Math.random() * list.length);
    if (!this.shuffleEnabled()) {
      await this.setShuffleEnabled(true);
    }
    await this.playTrack(list[randomIndex], list);
  }

  async togglePlayPause(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      this.isPlaying.update((v) => !v);
      return;
    }
    const state = this.isPlaying() ? await MusicPlayerNative.pause() : await MusicPlayerNative.play();
    this.applyNativeState(state);
  }

  async pauseIfPlaying(): Promise<void> {
    if (!this.isPlaying()) return;
    if (!Capacitor.isNativePlatform()) {
      this.isPlaying.set(false);
      return;
    }
    try {
      const state = await MusicPlayerNative.pause();
      this.applyNativeState(state);
    } catch {
      // Safe fallback
    }
  }

  async seekTo(positionSec: number): Promise<void> {
    this.position.set(Math.max(0, positionSec));
    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.seekTo({ position: positionSec });
    this.applyNativeState(state);
  }

  async next(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      const q = this.queue();
      if (q.length === 0) return;
      const curIdx = this.currentIndex();
      let nextIdx: number;
      if (this.shuffleEnabled() && q.length > 1) {
        const candidates = q.map((_, i) => i).filter((i) => i !== curIdx);
        nextIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
      } else {
        nextIdx = curIdx + 1 < q.length ? curIdx + 1 : 0;
      }
      await this.skipToQueueIndex(nextIdx);
      return;
    }
    const state = await MusicPlayerNative.next();
    this.applyNativeState(state);
  }

  async previous(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      const q = this.queue();
      if (q.length === 0) return;
      if (this.position() > 3.5) {
        this.position.set(0);
        return;
      }
      const curIdx = this.currentIndex();
      const prevIdx = curIdx > 0 ? curIdx - 1 : q.length - 1;
      await this.skipToQueueIndex(prevIdx);
      return;
    }
    const state = await MusicPlayerNative.previous();
    this.applyNativeState(state);
  }

  async skipToQueueIndex(index: number): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      const q = this.queue();
      if (index < 0 || index >= q.length) return;
      const target = q[index];
      this.currentIndex.set(index);
      this.currentTrack.set(target);
      this.position.set(0);
      this.duration.set(target.duration || 0);
      this.isPlaying.set(true);
      this.playbackSessionSeq++;
      this.lastRecordedTrackId = target.id;
      this.analyticsService.resetSessionForTrack(target.id);
      return;
    }
    const state = await MusicPlayerNative.skipToIndex({ index });
    this.applyNativeState(state);
  }

  async setShuffleEnabled(enabled: boolean): Promise<void> {
    this.shuffleEnabled.set(enabled);
    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.setShuffleEnabled({ enabled });
    this.applyNativeState(state);
  }

  async toggleShuffle(): Promise<void> {
    await this.setShuffleEnabled(!this.shuffleEnabled());
  }

  async cycleRepeatMode(): Promise<void> {
    const current = this.repeatMode();
    const next: MusicRepeatMode = current === 'off' ? 'all' : current === 'all' ? 'one' : 'off';
    this.repeatMode.set(next);
    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.setRepeatMode({ mode: next });
    this.applyNativeState(state);
  }

  async setPlaybackSpeed(speed: number): Promise<void> {
    const clamped = Math.max(0.5, Math.min(2.0, speed));
    this.playbackSpeed.set(clamped);
    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.setPlaybackSpeed({ speed: clamped });
    this.applyNativeState(state);
  }

  async setPlaybackPitch(pitch: number): Promise<void> {
    const clamped = Math.max(0.5, Math.min(2.0, pitch));
    this.playbackPitch.set(clamped);
    if (!Capacitor.isNativePlatform()) return;
    const state = await MusicPlayerNative.setPlaybackSpeed({ pitch: clamped });
    this.applyNativeState(state);
  }

  async skipForward(): Promise<void> {
    const delta = this.dspState().skipForwardSec || 10;
    if (!Capacitor.isNativePlatform()) {
      const dur = this.duration() || 0;
      const next = Math.min(dur > 0 ? dur : this.position() + delta, this.position() + delta);
      this.position.set(Math.max(0, next));
      return;
    }
    const state = await MusicPlayerNative.seekBy({ deltaSeconds: delta });
    this.applyNativeState(state);
  }

  async skipBackward(): Promise<void> {
    const delta = this.dspState().skipBackwardSec || 10;
    if (!Capacitor.isNativePlatform()) {
      this.position.set(Math.max(0, this.position() - delta));
      return;
    }
    const state = await MusicPlayerNative.seekBy({ deltaSeconds: -delta });
    this.applyNativeState(state);
  }

  async setSleepTimer(
    minutes: number,
    mode: MusicSleepTimerMode = minutes > 0 ? 'duration' : 'off'
  ): Promise<void> {
    this.sleepTimerMode.set(mode);
    this.sleepTimerSeconds.set(mode === 'duration' && minutes > 0 ? minutes * 60 : 0);
    if (!Capacitor.isNativePlatform()) return;
    const res = await MusicPlayerNative.setSleepTimer({ minutes, mode });
    this.sleepTimerMode.set((res?.mode as MusicSleepTimerMode) || mode);
    this.sleepTimerSeconds.set(res?.remainingSeconds || 0);
  }

  // =========================================================
  // PHASE 2 DSP ENGINE PRO (10-BAND EQ, BASS, VIRTUALIZER, REPLAYGAIN,
  // MONO/BALANCE, FADE, CROSSFADE, SKIP INTERVALS, VISUALIZER)
  // =========================================================

  async loadDspState(): Promise<MusicDspState> {
    if (!Capacitor.isNativePlatform()) {
      return this.dspState();
    }
    try {
      const state = await MusicPlayerNative.getDspState();
      if (state && Array.isArray(state.bands) && state.bands.length > 0) {
        const merged: MusicDspState = {
          ...createDefaultMusicDspState(),
          ...state,
          customProfiles: Array.isArray(state.customProfiles) ? state.customProfiles : [],
        };
        this.dspState.set(merged);
        this.saveWebFallbackDspState(merged);
        return merged;
      }
    } catch {
      // Fallback safely
    }
    return this.dspState();
  }

  async updateDspConfig(patch: {
    eqEnabled?: boolean;
    presetName?: string;
    preampDb?: number;
    bands?: number[];
    bassBoostEnabled?: boolean;
    bassBoost?: number;
    virtualizerEnabled?: boolean;
    virtualizerStrength?: number;
    replayGainMode?: MusicReplayGainMode;
    monoEnabled?: boolean;
    balance?: number;
    fadeInOutEnabled?: boolean;
    fadeDurationMs?: number;
    crossfadeEnabled?: boolean;
    crossfadeDurationSec?: number;
    skipBackwardSec?: number;
    skipForwardSec?: number;
    visualizerMode?: MusicVisualizerMode;
    customProfiles?: MusicEqProfile[];
  }): Promise<MusicDspState> {
    this.dspState.update((cur) => {
      const updatedBands = patch.bands
        ? cur.bands.map((b, idx) => ({
          ...b,
          level: Math.max(-1200, Math.min(1200, patch.bands![idx] ?? b.level)),
        }))
        : cur.bands;
      const next: MusicDspState = {
        ...cur,
        ...patch,
        bands: updatedBands,
        virtualizerEnabled:
          patch.virtualizerEnabled !== undefined
            ? (cur.virtualizerSupported ? patch.virtualizerEnabled : false)
            : cur.virtualizerEnabled,
      };
      this.saveWebFallbackDspState(next);
      return next;
    });

    if (!Capacitor.isNativePlatform()) {
      return this.dspState();
    }
    try {
      const nativeState = await MusicPlayerNative.setDspConfig(patch);
      if (nativeState && Array.isArray(nativeState.bands) && nativeState.bands.length > 0) {
        const merged: MusicDspState = {
          ...createDefaultMusicDspState(),
          ...nativeState,
          customProfiles: Array.isArray(nativeState.customProfiles) ? nativeState.customProfiles : [],
        };
        this.dspState.set(merged);
        this.saveWebFallbackDspState(merged);
        return merged;
      }
    } catch {
      // Keep local update safely
    }
    return this.dspState();
  }

  async applyEqPreset(presetName: string): Promise<void> {
    const preset = MUSIC_EQ_PRESETS.find((p) => p.name === presetName);
    if (!preset) return;
    if (preset.name === 'Custom') {
      await this.updateDspConfig({ eqEnabled: true, presetName: 'Custom' });
      return;
    }
    await this.updateDspConfig({
      eqEnabled: true,
      presetName: preset.name,
      preampDb: preset.preampDb,
      bands: [...preset.bands],
    });
  }

  async setBandLevel(bandIndex: number, levelMb: number): Promise<void> {
    const cur = this.dspState();
    const nextBands = cur.bands.map((b, i) =>
      i === bandIndex ? Math.max(cur.minBandLevel, Math.min(cur.maxBandLevel, levelMb)) : b.level
    );
    await this.updateDspConfig({
      eqEnabled: true,
      presetName: 'Custom',
      bands: nextBands,
    });
  }

  async saveCustomEqProfile(name: string): Promise<MusicEqProfile | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const cur = this.dspState();
    const profile: MusicEqProfile = {
      id: `eqprof-${Date.now()}`,
      name: trimmed,
      preampDb: cur.preampDb,
      bands: cur.bands.map((b) => b.level),
      bassBoostEnabled: cur.bassBoostEnabled,
      bassBoost: cur.bassBoost,
      virtualizerEnabled: cur.virtualizerEnabled,
      virtualizerStrength: cur.virtualizerStrength,
    };
    const nextProfiles = [...cur.customProfiles.filter((p) => p.name !== trimmed), profile];
    await this.updateDspConfig({ customProfiles: nextProfiles });
    return profile;
  }

  async loadCustomEqProfile(profile: MusicEqProfile): Promise<void> {
    await this.updateDspConfig({
      eqEnabled: true,
      presetName: 'Custom',
      preampDb: profile.preampDb,
      bands: [...profile.bands],
      bassBoostEnabled: profile.bassBoostEnabled,
      bassBoost: profile.bassBoost,
      virtualizerEnabled: profile.virtualizerEnabled,
      virtualizerStrength: profile.virtualizerStrength,
    });
  }

  async deleteCustomEqProfile(profileId: string): Promise<void> {
    const cur = this.dspState();
    const nextProfiles = cur.customProfiles.filter((p) => p.id !== profileId);
    await this.updateDspConfig({ customProfiles: nextProfiles });
  }

  async resetDspToDefault(): Promise<void> {
    await this.updateDspConfig({
      eqEnabled: false,
      presetName: 'Flat',
      preampDb: 0,
      bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      bassBoostEnabled: false,
      bassBoost: 0,
      virtualizerEnabled: false,
      virtualizerStrength: 0,
      replayGainMode: 'off',
      monoEnabled: false,
      balance: 0,
    });
  }

  async setVisualizerUiVisible(visible: boolean): Promise<void> {
    if (!visible) {
      this.visualizerSpectrum.set(new Array(16).fill(0));
      this.visualizerWaveform.set(new Array(32).fill(0));
    }
    if (!Capacitor.isNativePlatform()) return;
    await MusicPlayerNative.setVisualizerEnabled({ visible }).catch(() => { });
  }

  async getEqualizer(): Promise<EqualizerInfo> {
    const dsp = await this.loadDspState();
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
  }

  async setEqualizerEnabled(enabled: boolean): Promise<void> {
    await this.updateDspConfig({ eqEnabled: enabled });
  }

  async setEqualizerPreset(preset: number): Promise<void> {
    const p = MUSIC_EQ_PRESETS[preset];
    if (p) await this.applyEqPreset(p.name);
  }

  async setEqualizerBand(band: number, level: number): Promise<void> {
    await this.setBandLevel(band, level);
  }

  async setBassBoost(strength: number): Promise<void> {
    await this.updateDspConfig({ bassBoost: strength, bassBoostEnabled: strength > 0 });
  }

  toggleFavorite(trackId: string): void {
    const now = Date.now();
    this.favoriteIds.update((current) => {
      const next = new Set(current);
      if (next.has(trackId)) {
        next.delete(trackId);
        this.favoriteTimestamps.update((tsMap) => {
          const copy = { ...tsMap };
          delete copy[trackId];
          this.saveFavoriteTimestamps(copy);
          return copy;
        });
      } else {
        next.add(trackId);
        this.favoriteTimestamps.update((tsMap) => {
          const copy = { ...tsMap, [trackId]: now };
          this.saveFavoriteTimestamps(copy);
          return copy;
        });
      }
      this.saveFavorites(next);
      return next;
    });
  }

  isFavorite(trackId: string): boolean {
    return this.favoriteIds().has(trackId);
  }

  // =========================================================
  // MUSIC PLAYLISTS
  // =========================================================

  createPlaylist(name: string): MusicPlaylist | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const pl: MusicPlaylist = {
      id: `mplaylist-${Date.now()}`,
      name: trimmed,
      tracks: [],
      createdAt: Date.now(),
    };
    this.playlists.update((list) => {
      const updated = [...list, pl];
      this.savePlaylists(updated);
      return updated;
    });
    return pl;
  }

  deletePlaylist(playlistId: string): void {
    this.playlists.update((list) => {
      const updated = list.filter((p) => p.id !== playlistId);
      this.savePlaylists(updated);
      return updated;
    });
  }

  renamePlaylist(playlistId: string, newName: string): void {
    const trimmed = newName.trim();
    if (!trimmed) return;
    this.playlists.update((list) => {
      const updated = list.map((p) => (p.id === playlistId ? { ...p, name: trimmed } : p));
      this.savePlaylists(updated);
      return updated;
    });
  }

  addTrackToPlaylist(playlistId: string, track: MusicTrack): void {
    if (!track || !track.id) return;
    this.playlists.update((list) => {
      const updated = list.map((p) => {
        if (p.id !== playlistId) return p;
        if (p.tracks.some((t) => t.id === track.id)) return p;
        return { ...p, tracks: [...p.tracks, track] };
      });
      this.savePlaylists(updated);
      return updated;
    });
  }

  addTracksToPlaylist(playlistId: string, tracksToAdd: MusicTrack[]): number {
    const valid = (tracksToAdd || []).filter((t) => t && t.id);
    if (valid.length === 0) return 0;
    let addedCount = 0;
    this.playlists.update((list) => {
      const updated = list.map((p) => {
        if (p.id !== playlistId) return p;
        const existingIds = new Set(p.tracks.map((t) => t.id));
        const toAppend = valid.filter((t) => {
          if (existingIds.has(t.id)) return false;
          existingIds.add(t.id);
          return true;
        });
        addedCount = toAppend.length;
        if (toAppend.length === 0) return p;
        return { ...p, tracks: [...p.tracks, ...toAppend] };
      });
      if (addedCount > 0) {
        this.savePlaylists(updated);
      }
      return updated;
    });
    return addedCount;
  }

  clearPlaylist(playlistId: string): void {
    this.playlists.update((list) => {
      const updated = list.map((p) => (p.id === playlistId ? { ...p, tracks: [] } : p));
      this.savePlaylists(updated);
      return updated;
    });
  }

  getPlaylistArtworkCollage(playlist: MusicPlaylist): string[] {
    if (!playlist?.tracks?.length) return [];
    const seen = new Set<string>();
    const covers: string[] = [];
    for (const track of playlist.tracks) {
      const src = this.getTrackArtwork(track);
      if (src && !seen.has(src)) {
        seen.add(src);
        covers.push(src);
        if (covers.length >= 4) break;
      }
    }
    return covers;
  }

  getPlaylistTotalDuration(playlist: MusicPlaylist): number {
    if (!playlist?.tracks?.length) return 0;
    return playlist.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  }

  setFavoritesBulk(trackIds: string[], add: boolean): void {
    if (!trackIds || trackIds.length === 0) return;
    this.favoriteIds.update((current) => {
      const next = new Set(current);
      for (const id of trackIds) {
        if (add) next.add(id);
        else next.delete(id);
      }
      this.saveFavorites(next);
      return next;
    });
  }

  removeTrackFromPlaylist(playlistId: string, trackId: string): void {
    this.playlists.update((list) => {
      const updated = list.map((p) =>
        p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) } : p
      );
      this.savePlaylists(updated);
      return updated;
    });
  }

  isTrackInPlaylist(playlistId: string, trackId: string): boolean {
    const pl = this.playlists().find((p) => p.id === playlistId);
    return pl ? pl.tracks.some((t) => t.id === trackId) : false;
  }

  // =========================================================
  // RINGTONE, RENAME, REMOVE & RESTORE TRACK OPERATIONS
  // =========================================================

  async setAsRingtone(track: MusicTrack): Promise<{ success: boolean; needsPermission?: boolean; error?: string }> {
    if (!track) return { success: false, error: 'No track selected' };
    if (!Capacitor.isNativePlatform()) {
      return { success: true };
    }
    try {
      return await MusicPlayerNative.setAsRingtone({
        id: track.id,
        uri: track.uri,
        path: track.path,
      });
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to set ringtone' };
    }
  }

  async renameTrack(trackId: string, newTitleRaw: string): Promise<{ success: boolean; newTitle: string }> {
    const cleanTitle = newTitleRaw.replace(/\.(mp3|m4a|flac|wav|ogg|opus|aac|wma|amr)$/i, '').trim();
    const target = this.tracks().find((t) => t.id === trackId) || this.currentTrack();
    if (!target || !cleanTitle) {
      return { success: false, newTitle: target?.title || '' };
    }

    let nextTitle = cleanTitle;
    let nextFileName = target.fileName;
    let nextPath = target.path;
    let nextUri = target.uri;
    let nativeRenamed = false;

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await MusicPlayerNative.renameAudioFile({
          id: target.id,
          uri: target.uri,
          path: target.path,
          newTitle: cleanTitle,
        });
        if (res && res.success && res.renamed) {
          nativeRenamed = true;
          nextTitle = res.newTitle || cleanTitle;
          nextFileName = res.newFileName || target.fileName;
          nextPath = res.newPath || target.path;
          nextUri = res.newUri || target.uri;
        }
      } catch (err) {
        console.warn('MusicPlayerService renameAudioFile failed:', err);
        return { success: false, newTitle: target.title };
      }
    }

    const patchTrack = (t: MusicTrack): MusicTrack =>
      t.id === trackId
        ? {
          ...t,
          title: nextTitle,
          fileName: nextFileName,
          path: nextPath,
          uri: nextUri,
        }
        : t;

    this.tracks.update((items) => items.map(patchTrack));
    this.queue.update((items) => items.map(patchTrack));
    if (this.currentTrack()?.id === trackId) {
      this.currentTrack.update((cur) => (cur ? patchTrack(cur) : cur));
    }
    this.playlists.update((pls) => {
      const updated = pls.map((p) => ({
        ...p,
        tracks: p.tracks.map(patchTrack),
      }));
      this.savePlaylists(updated);
      return updated;
    });

    return { success: !Capacitor.isNativePlatform() || nativeRenamed, newTitle: nextTitle };
  }

  removeTrack(trackId: string): void {
    const wasCurrent = this.currentTrack()?.id === trackId;
    if (wasCurrent) {
      if (Capacitor.isNativePlatform()) {
        void MusicPlayerNative.stop().catch(() => { });
      }
      this.isPlaying.set(false);
      this.currentTrack.set(null);
      this.currentIndex.set(-1);
      this.position.set(0);
      this.duration.set(0);
    }

    const oldQueue = this.queue();
    const curIdx = this.currentIndex();
    const removedIndices: number[] = [];
    let removedBeforeCurrent = 0;
    oldQueue.forEach((t, idx) => {
      if (t.id === trackId) {
        removedIndices.push(idx);
        if (!wasCurrent && curIdx > idx) removedBeforeCurrent++;
      }
    });

    this.tracks.update((items) => items.filter((t) => t.id !== trackId));
    this.queue.update((items) => items.filter((t) => t.id !== trackId));
    if (!wasCurrent && curIdx >= 0 && removedBeforeCurrent > 0) {
      this.currentIndex.set(Math.max(0, curIdx - removedBeforeCurrent));
    }
    if (!wasCurrent && Capacitor.isNativePlatform() && removedIndices.length > 0) {
      for (let i = removedIndices.length - 1; i >= 0; i--) {
        void MusicPlayerNative.removeFromQueue({ index: removedIndices[i] }).catch(() => { });
      }
    }
    this.favoriteIds.update((favs) => {
      if (!favs.has(trackId)) return favs;
      const next = new Set(favs);
      next.delete(trackId);
      this.saveFavorites(next);
      return next;
    });
    this.playlists.update((pls) => {
      const updated = pls.map((p) => ({
        ...p,
        tracks: p.tracks.filter((t) => t.id !== trackId),
      }));
      this.savePlaylists(updated);
      return updated;
    });
  }

  restoreTrack(track: MusicTrack): void {
    if (!track || !track.id) return;
    this.tracks.update((items) => {
      const filtered = items.filter((t) => t.id !== track.id && (!track.path || t.path !== track.path));
      return [...filtered, track].sort((a, b) => a.title.localeCompare(b.title));
    });
  }

  private getTrashedAudioKeys(): Set<string> {
    const keys = new Set<string>();
    try {
      if (typeof localStorage === 'undefined') return keys;
      const raw = localStorage.getItem(AUDIO_TRASH_STORAGE_KEY);
      if (!raw) return keys;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return keys;
      for (const item of parsed) {
        if (item?.id) keys.add(item.id);
        if (item?.track?.id) keys.add(item.track.id);
        if (item?.originalPath) keys.add(item.originalPath);
        if (item?.originalUri) keys.add(item.originalUri);
      }
    } catch { }
    return keys;
  }

  private loadPlaylists(): MusicPlaylist[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(MUSIC_PLAYLISTS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed
          .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
          .map((p) => ({
            ...p,
            tracks: Array.isArray(p.tracks) ? p.tracks.filter((t: any) => t && typeof t.id === 'string') : [],
          }))
        : [];
    } catch {
      return [];
    }
  }

  private savePlaylists(playlists: MusicPlaylist[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(MUSIC_PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
    } catch { }
    this.scheduleAutoLibrarySync();
  }

  private loadFavorites(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : new Set();
    } catch {
      return new Set();
    }
  }

  private loadAutoResumePref(): boolean {
    try {
      if (typeof localStorage === 'undefined') return false;
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.autoResumeOnLaunch);
    } catch {
      return false;
    }
  }

  private saveAutoResumePref(enabled: boolean): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const next = { ...(parsed && typeof parsed === 'object' ? parsed : {}), autoResumeOnLaunch: enabled };
      localStorage.setItem(MUSIC_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch { }
  }

  private loadWebFallbackDspState(): MusicDspState {
    const def = createDefaultMusicDspState();
    try {
      if (typeof localStorage === 'undefined') return def;
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      if (parsed?.dsp && typeof parsed.dsp === 'object') {
        return {
          ...def,
          ...parsed.dsp,
          bands: Array.isArray(parsed.dsp.bands) && parsed.dsp.bands.length === 10 ? parsed.dsp.bands : def.bands,
          customProfiles: Array.isArray(parsed.dsp.customProfiles) ? parsed.dsp.customProfiles : [],
        };
      }
      return def;
    } catch {
      return def;
    }
  }

  private saveWebFallbackDspState(state: MusicDspState): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const next = { ...(parsed && typeof parsed === 'object' ? parsed : {}), dsp: state };
      localStorage.setItem(MUSIC_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch { }
  }

  private saveFavorites(favs: Set<string>): void {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(favs)));
    } catch {
      // Ignore storage quota issues
    }
    this.scheduleAutoLibrarySync();
  }

  private loadPlayCounts(): Record<string, number> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(MUSIC_PLAY_COUNTS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          out[k] = Math.floor(v);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private savePlayCounts(counts: Record<string, number>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(MUSIC_PLAY_COUNTS_KEY, JSON.stringify(counts));
    } catch { }
  }

  private loadRecentPlays(): MusicRecentPlayEntry[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(MUSIC_RECENT_PLAYED_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((e) => e && typeof e.id === 'string' && typeof e.playedAt === 'number')
        .slice(0, 40);
    } catch {
      return [];
    }
  }

  private saveRecentPlays(entries: MusicRecentPlayEntry[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(MUSIC_RECENT_PLAYED_KEY, JSON.stringify(entries.slice(0, 40)));
    } catch { }
  }

  private loadSortFilterConfig(): MusicSortFilterConfig {
    try {
      if (typeof localStorage === 'undefined') return { ...MUSIC_DEFAULT_SORT_FILTER };
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      if (!raw) return { ...MUSIC_DEFAULT_SORT_FILTER };
      const parsed = JSON.parse(raw);
      const sf = parsed?.sortFilter;
      if (!sf || typeof sf !== 'object') return { ...MUSIC_DEFAULT_SORT_FILTER };
      return {
        sortBy: sf.sortBy || MUSIC_DEFAULT_SORT_FILTER.sortBy,
        sortDirection: sf.sortDirection === 'desc' ? 'desc' : 'asc',
        hideShortClips: Boolean(sf.hideShortClips),
        formatFilter: sf.formatFilter || 'all',
      };
    } catch {
      return { ...MUSIC_DEFAULT_SORT_FILTER };
    }
  }

  private saveSortFilterConfig(cfg: MusicSortFilterConfig): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(MUSIC_SETTINGS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const next = { ...(parsed && typeof parsed === 'object' ? parsed : {}), sortFilter: cfg };
      localStorage.setItem(MUSIC_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch { }
  }

  // =========================================================
  // PHASE 5: ANALYTICS HELPERS, SMART PLAYLISTS, M3U, BACKUP & TAG EDITOR
  // =========================================================

  clearListeningHistory(): void {
    this.analyticsService.clearListeningHistory();
    this.syncSignalsFromAnalytics();
  }

  evaluateSmartPlaylistTracks(def: SmartPlaylistDefinition): MusicTrack[] {
    return evaluateSmartPlaylist(def, this.tracks(), {
      playCounts: this.analyticsService.playCounts(),
      lastPlayedMap: this.analyticsService.lastPlayedMap(),
      favoriteIds: this.favoriteIds(),
      favoriteTimestamps: this.favoriteTimestamps(),
    });
  }

  createCustomSmartPlaylist(
    input: Omit<SmartPlaylistDefinition, 'id' | 'isBuiltIn' | 'createdAt' | 'updatedAt'>
  ): SmartPlaylistDefinition | null {
    const cleanName = (input.name || '').trim();
    if (!cleanName) return null;
    const now = Date.now();
    const created: SmartPlaylistDefinition = {
      ...input,
      id: `smart_custom_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      isBuiltIn: false,
      createdAt: now,
      updatedAt: now,
    };
    this.customSmartPlaylists.update((list) => {
      const next = [created, ...list];
      this.saveCustomSmartPlaylists(next);
      return next;
    });
    return created;
  }

  updateCustomSmartPlaylist(
    id: string,
    patch: Partial<Omit<SmartPlaylistDefinition, 'id' | 'isBuiltIn' | 'createdAt'>>
  ): void {
    this.customSmartPlaylists.update((list) => {
      const next = list.map((sp) =>
        sp.id === id ? { ...sp, ...patch, updatedAt: Date.now() } : sp
      );
      this.saveCustomSmartPlaylists(next);
      return next;
    });
  }

  deleteCustomSmartPlaylist(id: string): void {
    this.customSmartPlaylists.update((list) => {
      const next = list.filter((sp) => sp.id !== id);
      this.saveCustomSmartPlaylists(next);
      return next;
    });
  }

  parseM3uRaw(rawContent: string, fallbackName = 'Imported Playlist'): M3uImportResult {
    return resolveM3uImport(rawContent, this.tracks(), fallbackName);
  }

  async pickAndParseM3uPlaylist(): Promise<{
    cancelled?: boolean;
    error?: string;
    result?: M3uImportResult;
  }> {
    if (!Capacitor.isNativePlatform()) {
      return { error: 'Use file upload in browser preview or run on Android device.' };
    }
    const picked = await MusicPlayerNative.pickM3uFile();
    if (picked.cancelled) return { cancelled: true };
    if (!picked.success || !picked.content) {
      return { error: picked.error || 'Could not read selected M3U file.' };
    }
    return {
      result: resolveM3uImport(
        picked.content,
        this.tracks(),
        picked.fileName || 'Imported Playlist'
      ),
    };
  }

  saveImportedM3uPlaylist(name: string, tracks: MusicTrack[]): MusicPlaylist | null {
    const cleanName = (name || '').trim() || 'Imported Playlist';
    const pl = this.createPlaylist(cleanName);
    if (!pl) return null;
    if (tracks.length > 0) {
      this.addTracksToPlaylist(pl.id, tracks);
    }
    return this.playlists().find((p) => p.id === pl.id) || pl;
  }

  async exportPlaylistAsM3u(playlistId: string): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    summary?: M3uExportSummary;
    error?: string;
  }> {
    const pl = this.playlists().find((p) => p.id === playlistId);
    if (!pl) {
      return { success: false, error: 'Playlist not found.' };
    }
    const summary = exportPlaylistToM3u(pl.name, pl.tracks);
    if (!Capacitor.isNativePlatform()) {
      this.triggerBrowserFileDownload(summary.suggestedFileName, summary.content, 'audio/x-mpegurl');
      return { success: true, fileName: summary.suggestedFileName, summary };
    }
    const res = await MusicPlayerNative.createM3uFile({
      suggestedName: summary.suggestedFileName,
      content: summary.content,
    });
    if (res.cancelled) return { success: false, cancelled: true, summary };
    return {
      success: Boolean(res.success),
      fileName: res.fileName || summary.suggestedFileName,
      summary,
      error: res.error,
    };
  }

  async inspectTrackTags(track: MusicTrack): Promise<AudioTagInspectionResult> {
    if (!Capacitor.isNativePlatform()) {
      const ext = (track.fileName || track.path || '').split('.').pop()?.toUpperCase() || 'AUDIO';
      const editable = ext === 'MP3' || ext === 'FLAC';
      return {
        container: ext,
        editable,
        reason: editable
          ? `${ext} tags inspected locally.`
          : `${ext} files are read-only for metadata editing.`,
        hasArtwork: Boolean(track.artworkSrc),
        tags: {
          title: track.title || '',
          artist: track.artist || '',
          album: track.album || '',
          albumArtist: '',
          genre: track.genre || '',
          year: track.year ? String(track.year) : '',
          trackNumber: track.trackNumber ? String(track.trackNumber) : '',
          discNumber: track.discNumber ? String(track.discNumber) : '',
          composer: track.composer || '',
          comment: '',
        },
      };
    }
    return MusicPlayerNative.inspectTrackTags({
      id: track.id,
      uri: track.uri,
      path: track.path,
      title: track.title,
      artist: track.artist,
      album: track.album,
    });
  }

  async saveTrackTags(
    track: MusicTrack,
    tags: EditableAudioTags
  ): Promise<{
    success: boolean;
    cancelled?: boolean;
    error?: string;
    updatedTrack?: MusicTrack;
    inspection?: AudioTagInspectionResult;
  }> {
    if (!Capacitor.isNativePlatform()) {
      const updated = this.applyUpdatedTrackMetadata(track.id, tags);
      return { success: true, updatedTrack: updated || undefined };
    }

    const res = await MusicPlayerNative.updateTrackTags({
      id: track.id,
      uri: track.uri,
      path: track.path,
      tags,
    });

    if (!res.success) {
      return {
        success: false,
        cancelled: res.cancelled,
        error: res.error || 'Failed to save audio tags.',
      };
    }

    const verifiedTags = res.inspection?.tags || tags;
    const updatedTrack = this.applyUpdatedTrackMetadata(track.id, verifiedTags);
    return {
      success: true,
      updatedTrack: updatedTrack || undefined,
      inspection: res.inspection,
    };
  }

  /**
   * Targeted single-track metadata refresh without triggering a full library rescan.
   */
  applyUpdatedTrackMetadata(trackId: string, tags: EditableAudioTags): MusicTrack | null {
    const parsedYear = parseInt((tags.year || '').replace(/[^0-9]/g, ''), 10);
    const parsedTrackNo = parseInt((tags.trackNumber || '').split('/')[0] || '', 10);
    const parsedDiscNo = parseInt((tags.discNumber || '').split('/')[0] || '', 10);

    const patchTrack = (t: MusicTrack): MusicTrack => {
      if (t.id !== trackId) return t;
      return {
        ...t,
        title: tags.title.trim() || t.title,
        artist: tags.artist.trim() || t.artist,
        album: tags.album.trim() || t.album,
        genre: tags.genre.trim() || undefined,
        composer: tags.composer.trim() || undefined,
        year: Number.isFinite(parsedYear) && parsedYear > 0 ? parsedYear : t.year,
        trackNumber: Number.isFinite(parsedTrackNo) && parsedTrackNo > 0 ? parsedTrackNo : t.trackNumber,
        discNumber: Number.isFinite(parsedDiscNo) && parsedDiscNo > 0 ? parsedDiscNo : t.discNumber,
      };
    };

    let updatedResult: MusicTrack | null = null;
    this.tracks.update((list) =>
      list.map((t) => {
        if (t.id !== trackId) return t;
        updatedResult = patchTrack(t);
        return updatedResult;
      })
    );
    this.queue.update((q) => q.map(patchTrack));
    const cur = this.currentTrack();
    if (cur && cur.id === trackId) {
      const nextCur = patchTrack(cur);
      updatedResult = nextCur;
      this.currentTrack.set(nextCur);
    }
    this.playlists.update((pls) => {
      const next = pls.map((pl) => ({
        ...pl,
        tracks: pl.tracks.map(patchTrack),
      }));
      this.savePlaylists(next);
      return next;
    });
    this.trackMetadataCache.update((cache) => {
      const copy = { ...cache };
      delete copy[trackId];
      return copy;
    });
    return updatedResult;
  }

  async buildCurrentBackupManifest(importedLyrics: BackupLyricsEntry[]) {
    return this.backupService.createBackupManifest({
      playlists: this.playlists(),
      smartPlaylists: this.customSmartPlaylists(),
      favoriteIds: Array.from(this.favoriteIds()),
      favoriteTimestamps: this.favoriteTimestamps(),
      libraryTracks: this.tracks(),
      settings: {
        autoResumeOnLaunch: this.autoResumeOnLaunch(),
        sortFilter: this.sortFilter(),
        dsp: this.dspState(),
      },
      analytics: this.analyticsService.exportSnapshot(),
      lyricsOffsets: this.loadRawLyricsOffsets(),
      importedLyrics,
    });
  }

  async exportMusicBackup(importedLyrics: BackupLyricsEntry[]): Promise<{
    success: boolean;
    cancelled?: boolean;
    fileName?: string;
    error?: string;
  }> {
    const built = await this.buildCurrentBackupManifest(importedLyrics);
    if (!Capacitor.isNativePlatform()) {
      this.triggerBrowserFileDownload(built.suggestedFileName, built.json, 'application/json');
      return { success: true, fileName: built.suggestedFileName };
    }
    const res = await MusicPlayerNative.createBackupFile({
      suggestedName: built.suggestedFileName,
      content: built.json,
    });
    if (res.cancelled) return { success: false, cancelled: true };
    return {
      success: Boolean(res.success),
      fileName: res.fileName || built.suggestedFileName,
      error: res.error,
    };
  }

  async pickAndPreviewMusicBackup(): Promise<{
    cancelled?: boolean;
    error?: string;
    preview?: BackupRestorePreview;
  }> {
    if (!Capacitor.isNativePlatform()) {
      return { error: 'Use file upload in browser preview or run on Android device.' };
    }
    const picked = await MusicPlayerNative.pickBackupFile();
    if (picked.cancelled) return { cancelled: true };
    if (!picked.success || !picked.content) {
      return { error: picked.error || 'Could not read selected backup file.' };
    }
    const preview = await this.previewMusicBackupJson(picked.content);
    return { preview };
  }

  async previewMusicBackupJson(rawJson: string): Promise<BackupRestorePreview> {
    return this.backupService.validateAndPreviewBackup(
      rawJson,
      this.tracks(),
      this.playlists().map((p) => p.name)
    );
  }

  async applyMusicBackupRestore(
    manifest: VidoVistaMusicBackupManifest,
    mode: 'merge' | 'replace',
    currentLyricsBundle: BackupLyricsEntry[],
    restoreLyricsFn: (
      data: {
        offsets?: Record<string, number>;
        importedEntries?: Array<{ trackId: string; fileName?: string; content: string }>;
      },
      restoreMode: 'merge' | 'replace'
    ) => Promise<number>
  ): Promise<BackupRestoreSummary> {
    let recoverySnapshotSaved = false;
    if (mode === 'replace') {
      const recovery = await this.buildCurrentBackupManifest(currentLyricsBundle);
      recoverySnapshotSaved = this.backupService.saveRecoverySnapshot(recovery.json);
    }

    const library = this.tracks();
    const warnings: string[] = [];
    let unmatchedTrackRefs = 0;

    // 1. Restore manual playlists
    const resolvedPlaylists: MusicPlaylist[] = [];
    const existingNames = new Set(
      (mode === 'merge' ? this.playlists() : []).map((p) => p.name.trim().toLowerCase())
    );
    for (const plEntry of manifest.payload.manualPlaylists || []) {
      const resolvedTracks: MusicTrack[] = [];
      const seen = new Set<string>();
      for (const ref of plEntry.trackRefs || []) {
        const match = this.backupService.resolveTrackRef(ref, library);
        if (match) {
          if (!seen.has(match.id)) {
            seen.add(match.id);
            resolvedTracks.push(match);
          }
        } else {
          unmatchedTrackRefs++;
        }
      }
      let finalName = (plEntry.name || 'Restored Playlist').trim();
      if (mode === 'merge' && existingNames.has(finalName.toLowerCase())) {
        finalName = `${finalName} (Restored)`;
      }
      existingNames.add(finalName.toLowerCase());
      resolvedPlaylists.push({
        id:
          mode === 'merge'
            ? `mplaylist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
            : plEntry.id || `mplaylist-${Date.now()}`,
        name: finalName,
        tracks: resolvedTracks,
        createdAt: plEntry.createdAt || Date.now(),
      });
    }

    if (mode === 'replace') {
      this.playlists.set(resolvedPlaylists);
      this.savePlaylists(resolvedPlaylists);
    } else if (resolvedPlaylists.length > 0) {
      this.playlists.update((cur) => {
        const next = [...cur, ...resolvedPlaylists];
        this.savePlaylists(next);
        return next;
      });
    }

    // 2. Restore custom smart playlists
    const incomingSmart = (manifest.payload.smartPlaylists || []).filter((s) => s && !s.isBuiltIn);
    if (mode === 'replace') {
      this.customSmartPlaylists.set(incomingSmart);
      this.saveCustomSmartPlaylists(incomingSmart);
    } else if (incomingSmart.length > 0) {
      this.customSmartPlaylists.update((cur) => {
        const existingIds = new Set(cur.map((s) => s.id));
        const toAdd = incomingSmart.map((s) =>
          existingIds.has(s.id)
            ? { ...s, id: `smart_custom_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, name: `${s.name} (Restored)` }
            : s
        );
        const next = [...cur, ...toAdd];
        this.saveCustomSmartPlaylists(next);
        return next;
      });
    }

    // 3. Restore favorites + timestamps
    const favMatch = this.backupService.matchFavoriteIds(
      manifest.payload.favorites?.trackIds || [],
      manifest.payload.favorites?.trackRefs || [],
      library
    );
    unmatchedTrackRefs += favMatch.unmatchedCount;
    const incomingFavTs = manifest.payload.favorites?.timestamps || {};
    if (mode === 'replace') {
      const nextFavs = new Set(favMatch.matchedIds);
      this.favoriteIds.set(nextFavs);
      this.saveFavorites(nextFavs);
      const nextTs: Record<string, number> = {};
      for (const id of favMatch.matchedIds) {
        if (incomingFavTs[id]) nextTs[id] = incomingFavTs[id];
      }
      this.favoriteTimestamps.set(nextTs);
      this.saveFavoriteTimestamps(nextTs);
    } else {
      const nextFavs = new Set(this.favoriteIds());
      const nextTs = { ...this.favoriteTimestamps() };
      for (const id of favMatch.matchedIds) {
        nextFavs.add(id);
        if (incomingFavTs[id] && !nextTs[id]) nextTs[id] = incomingFavTs[id];
      }
      this.favoriteIds.set(nextFavs);
      this.saveFavorites(nextFavs);
      this.favoriteTimestamps.set(nextTs);
      this.saveFavoriteTimestamps(nextTs);
    }

    // 4. Restore playback & DSP settings
    const settings = manifest.payload.settings || {};
    if (typeof settings.autoResumeOnLaunch === 'boolean') {
      await this.setAutoResumeOnLaunch(settings.autoResumeOnLaunch);
    }
    if (settings.sortFilter) {
      this.setSortFilter(settings.sortFilter);
    }
    if (settings.dsp) {
      await this.updateDspConfig({
        ...settings.dsp,
        bands: Array.isArray(settings.dsp.bands) ? settings.dsp.bands.map((b) => b.level) : undefined,
      });
    }

    // 5. Restore listening analytics
    if (manifest.payload.analytics) {
      this.analyticsService.importSnapshot(manifest.payload.analytics, mode);
      this.syncSignalsFromAnalytics();
    }

    // 6. Restore user-imported lyrics & offsets safely
    const restoredLyrics = await restoreLyricsFn(
      {
        offsets: manifest.payload.lyrics?.offsets || {},
        importedEntries: manifest.payload.lyrics?.importedEntries || [],
      },
      mode
    );

    if (unmatchedTrackRefs > 0) {
      warnings.push(`${unmatchedTrackRefs} track reference(s) from the backup were skipped because those audio files are not on this device.`);
    }

    return {
      mode,
      recoverySnapshotSaved,
      restoredPlaylists: resolvedPlaylists.length,
      restoredSmartPlaylists: incomingSmart.length,
      restoredFavorites: favMatch.matchedIds.length,
      unmatchedTrackRefs,
      restoredLyrics,
      warnings,
    };
  }

  hasRecoverySnapshot(): boolean {
    return Boolean(this.backupService.getRecoverySnapshot());
  }

  private loadRawLyricsOffsets(): Record<string, number> {
    try {
      const raw = localStorage.getItem('chaupal_music_lyrics_offsets_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  private loadFavoriteTimestamps(): Record<string, number> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(FAVORITE_TIMESTAMPS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  private saveFavoriteTimestamps(map: Record<string, number>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(FAVORITE_TIMESTAMPS_STORAGE_KEY, JSON.stringify(map));
    } catch { }
  }

  private loadCustomSmartPlaylists(): SmartPlaylistDefinition[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(SMART_PLAYLISTS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveCustomSmartPlaylists(list: SmartPlaylistDefinition[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(SMART_PLAYLISTS_STORAGE_KEY, JSON.stringify(list));
    } catch { }
  }

  private triggerBrowserFileDownload(fileName: string, content: string, mimeType: string): void {
    if (typeof document === 'undefined') return;
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async syncLiveQueueFromNative(targetVersion: number): Promise<void> {
    if (this.liveQueueSyncInFlight || !Capacitor.isNativePlatform()) return;
    this.liveQueueSyncInFlight = true;
    try {
      const res = await MusicPlayerNative.getLiveQueue();
      if (res && Array.isArray(res.queue)) {
        const normalized = res.queue.map((t) => ({
          ...t,
          artworkSrc: t.artworkPath ? Capacitor.convertFileSrc(t.artworkPath) : t.artworkSrc || '',
        }));
        this.lastSyncedQueueVersion = res.queueVersion || targetVersion;
        if (normalized.length > 0 || this.queue().length === 0) {
          this.queue.set(normalized);
        }
      }
    } catch {
      // Safe fallback
    } finally {
      this.liveQueueSyncInFlight = false;
    }
  }

  private scheduleAutoLibrarySync(): void {
    if (!Capacitor.isNativePlatform()) return;
    if (
      this.tracks().length === 0 &&
      this.playlists().length === 0 &&
      this.favoriteIds().size === 0 &&
      this.recentlyPlayedEntries().length === 0
    ) {
      return;
    }
    if (this.autoSyncTimer) {
      clearTimeout(this.autoSyncTimer);
    }
    this.autoSyncTimer = setTimeout(() => {
      this.autoSyncTimer = null;
      void MusicPlayerNative.syncAutoLibraryMetadata({
        favoriteIds: Array.from(this.favoriteIds()),
        playlists: this.playlists().map((p) => ({
          id: p.id,
          name: p.name,
          trackIds: (p.tracks || []).map((t) => t.id),
        })),
        recentTrackIds: this.recentlyPlayedEntries().map((r) => r.id),
      }).catch(() => { });
    }, 300);
  }
}
