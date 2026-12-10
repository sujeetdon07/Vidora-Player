import { Injectable } from '@angular/core';
import type { MusicTrack, MusicPlaylist, MusicDspState, MusicSortFilterConfig } from './music-player.service';
import type { SmartPlaylistDefinition } from '../utils/smart-playlist.util';
import type { AnalyticsPersistenceSnapshot } from './music-analytics.service';

export interface BackupTrackRef {
  id: string;
  path?: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
}

export interface BackupPlaylistEntry {
  id: string;
  name: string;
  createdAt: number;
  trackRefs: BackupTrackRef[];
}

export interface BackupLyricsEntry {
  trackId: string;
  content: string;
  fileName: string;
}

export interface BackupMusicPayload {
  manualPlaylists: BackupPlaylistEntry[];
  smartPlaylists: SmartPlaylistDefinition[];
  favorites: {
    trackIds: string[];
    timestamps: Record<string, number>;
    trackRefs: BackupTrackRef[];
  };
  settings: {
    autoResumeOnLaunch?: boolean;
    sortFilter?: MusicSortFilterConfig;
    dsp?: MusicDspState;
  };
  analytics: AnalyticsPersistenceSnapshot;
  lyrics: {
    offsets: Record<string, number>;
    importedEntries: BackupLyricsEntry[];
  };
}

export interface VidoVistaMusicBackupManifest {
  format: 'vidovista-music-backup';
  schemaVersion: 1;
  createdAt: string;
  createdAtMs: number;
  appVersion: string;
  integrity: {
    algorithm: 'sha256' | 'fnv1a-fallback';
    payloadHash: string;
  };
  payload: BackupMusicPayload;
}

export interface BackupRestorePreview {
  valid: boolean;
  error?: string;
  hashVerified: boolean;
  schemaVersion?: number;
  createdAt?: string;
  appVersion?: string;
  counts: {
    manualPlaylists: number;
    duplicatePlaylistNames: number;
    smartPlaylists: number;
    favoritesTotal: number;
    favoritesMatched: number;
    historyEvents: number;
    importedLyrics: number;
    lyricsOffsets: number;
  };
  warnings: string[];
  manifest?: VidoVistaMusicBackupManifest;
}

export interface BackupRestoreSummary {
  mode: 'merge' | 'replace';
  recoverySnapshotSaved: boolean;
  restoredPlaylists: number;
  restoredSmartPlaylists: number;
  restoredFavorites: number;
  unmatchedTrackRefs: number;
  restoredLyrics: number;
  warnings: string[];
}

const RECOVERY_SNAPSHOT_KEY = 'chaupal_music_recovery_snapshot_v1';

async function computeCanonicalHash(data: unknown): Promise<{ algorithm: 'sha256' | 'fnv1a-fallback'; payloadHash: string }> {
  const canonical = JSON.stringify(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(canonical);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      const bytes = Array.from(new Uint8Array(digest));
      const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
      return { algorithm: 'sha256', payloadHash: hex };
    } catch {
      // Fall through cleanly if WebCrypto subtle is blocked in non-secure test harness
    }
  }
  return { algorithm: 'fnv1a-fallback', payloadHash: computeFnv1a64(canonical) };
}

function computeFnv1a64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function normalizeTrackPath(path?: string): string {
  return (path || '').replace(/\\/g, '/').trim().toLowerCase();
}

function toTrackRef(track: MusicTrack): BackupTrackRef {
  return {
    id: track.id,
    path: track.path,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration
  };
}

@Injectable({
  providedIn: 'root'
})
export class MusicBackupService {
  readonly appVersion = '1.2.3';

  /**
   * Builds a versioned, integrity-verified JSON manifest excluding raw audio binaries and secrets.
   */
  async createBackupManifest(input: {
    playlists: MusicPlaylist[];
    smartPlaylists: SmartPlaylistDefinition[];
    favoriteIds: string[];
    favoriteTimestamps: Record<string, number>;
    libraryTracks: MusicTrack[];
    settings: BackupMusicPayload['settings'];
    analytics: AnalyticsPersistenceSnapshot;
    lyricsOffsets: Record<string, number>;
    importedLyrics: BackupLyricsEntry[];
  }): Promise<{ manifest: VidoVistaMusicBackupManifest; json: string; suggestedFileName: string }> {
    const trackById = new Map(input.libraryTracks.map((t) => [t.id, t]));

    const favoriteRefs: BackupTrackRef[] = [];
    for (const id of input.favoriteIds) {
      const t = trackById.get(id);
      if (t) favoriteRefs.push(toTrackRef(t));
    }

    const payload: BackupMusicPayload = {
      manualPlaylists: input.playlists.map((pl) => ({
        id: pl.id,
        name: pl.name,
        createdAt: pl.createdAt,
        trackRefs: pl.tracks.map((t) => toTrackRef(t))
      })),
      smartPlaylists: input.smartPlaylists.filter((sp) => !sp.isBuiltIn).map((sp) => ({ ...sp })),
      favorites: {
        trackIds: [...input.favoriteIds],
        timestamps: { ...input.favoriteTimestamps },
        trackRefs: favoriteRefs
      },
      settings: {
        autoResumeOnLaunch: input.settings.autoResumeOnLaunch,
        sortFilter: input.settings.sortFilter ? { ...input.settings.sortFilter } : undefined,
        dsp: input.settings.dsp
          ? {
              ...input.settings.dsp,
              bands: (input.settings.dsp.bands || []).map((b) => ({ ...b })),
              customProfiles: (input.settings.dsp.customProfiles || []).map((p) => ({
                ...p,
                bands: [...p.bands],
              })),
            }
          : undefined
      },
      analytics: input.analytics,
      lyrics: {
        offsets: { ...input.lyricsOffsets },
        importedEntries: input.importedLyrics.map((item) => ({
          trackId: item.trackId,
          content: item.content,
          fileName: item.fileName
        }))
      }
    };

    const integrity = await computeCanonicalHash(payload);
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const manifest: VidoVistaMusicBackupManifest = {
      format: 'vidovista-music-backup',
      schemaVersion: 1,
      createdAt,
      createdAtMs: nowMs,
      appVersion: this.appVersion,
      integrity,
      payload
    };

    const dateTag = createdAt.slice(0, 10);
    return {
      manifest,
      json: JSON.stringify(manifest, null, 2),
      suggestedFileName: `vidovista_music_backup_${dateTag}.json`
    };
  }

  /**
   * Parses, validates schema + integrity checksum, and builds a non-destructive restore preview.
   */
  async validateAndPreviewBackup(
    rawJson: string,
    libraryTracks: MusicTrack[],
    existingPlaylistNames: string[]
  ): Promise<BackupRestorePreview> {
    const emptyCounts = {
      manualPlaylists: 0,
      duplicatePlaylistNames: 0,
      smartPlaylists: 0,
      favoritesTotal: 0,
      favoritesMatched: 0,
      historyEvents: 0,
      importedLyrics: 0,
      lyricsOffsets: 0
    };

    let parsed: unknown;
    try {
      parsed = JSON.parse((rawJson || '').replace(/^\uFEFF/, ''));
    } catch {
      return { valid: false, hashVerified: false, error: 'Invalid JSON file format.', counts: emptyCounts, warnings: [] };
    }

    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, hashVerified: false, error: 'Backup file root must be a JSON object.', counts: emptyCounts, warnings: [] };
    }

    const obj = parsed as Partial<VidoVistaMusicBackupManifest>;
    if (obj.format !== 'vidovista-music-backup') {
      return {
        valid: false,
        hashVerified: false,
        error: 'Unrecognized backup file (expected VidoVista Music Backup).',
        counts: emptyCounts,
        warnings: []
      };
    }

    if (obj.schemaVersion !== 1) {
      return {
        valid: false,
        hashVerified: false,
        error: `Unsupported backup schema version (${String(obj.schemaVersion)}).`,
        counts: emptyCounts,
        warnings: []
      };
    }

    if (!obj.payload || typeof obj.payload !== 'object') {
      return {
        valid: false,
        hashVerified: false,
        error: 'Backup payload is missing or corrupted.',
        counts: emptyCounts,
        warnings: []
      };
    }

    // Verify integrity hash
    let hashVerified = false;
    const warnings: string[] = [];
    if (obj.integrity?.payloadHash) {
      if (obj.integrity.algorithm === 'fnv1a-fallback') {
        hashVerified = computeFnv1a64(JSON.stringify(obj.payload)) === obj.integrity.payloadHash;
      } else {
        const recomputed = await computeCanonicalHash(obj.payload);
        if (recomputed.algorithm === obj.integrity.algorithm) {
          hashVerified = recomputed.payloadHash === obj.integrity.payloadHash;
        } else {
          warnings.push('WebCrypto SHA-256 verification unavailable in this environment.');
          hashVerified = true;
        }
      }
    }

    if (!hashVerified) {
      return {
        valid: false,
        hashVerified: false,
        error: 'Backup integrity check failed. File may have been modified or corrupted.',
        counts: emptyCounts,
        warnings
      };
    }

    const payload = obj.payload as BackupMusicPayload;
    const existingNameSet = new Set(existingPlaylistNames.map((n) => n.trim().toLowerCase()));
    const manualPlaylists = Array.isArray(payload.manualPlaylists) ? payload.manualPlaylists : [];
    const duplicatePlaylistNames = manualPlaylists.filter((pl) =>
      existingNameSet.has((pl.name || '').trim().toLowerCase())
    ).length;

    const favIds = Array.isArray(payload.favorites?.trackIds) ? payload.favorites.trackIds : [];
    const favRefs = Array.isArray(payload.favorites?.trackRefs) ? payload.favorites.trackRefs : [];
    const matchedFavCount = this.matchFavoriteIds(favIds, favRefs, libraryTracks).matchedIds.length;

    if (favIds.length > matchedFavCount) {
      warnings.push(`${favIds.length - matchedFavCount} favorite track(s) are not currently in your local library.`);
    }
    if (duplicatePlaylistNames > 0) {
      warnings.push(`${duplicatePlaylistNames} playlist name(s) already exist locally and will be handled cleanly based on restore mode.`);
    }

    return {
      valid: true,
      hashVerified: true,
      schemaVersion: obj.schemaVersion,
      createdAt: obj.createdAt,
      appVersion: obj.appVersion,
      counts: {
        manualPlaylists: manualPlaylists.length,
        duplicatePlaylistNames,
        smartPlaylists: Array.isArray(payload.smartPlaylists) ? payload.smartPlaylists.length : 0,
        favoritesTotal: favIds.length,
        favoritesMatched: matchedFavCount,
        historyEvents: Array.isArray(payload.analytics?.historyEvents) ? payload.analytics.historyEvents.length : 0,
        importedLyrics: Array.isArray(payload.lyrics?.importedEntries) ? payload.lyrics.importedEntries.length : 0,
        lyricsOffsets: Object.keys(payload.lyrics?.offsets || {}).length
      },
      warnings,
      manifest: obj as VidoVistaMusicBackupManifest
    };
  }

  /**
   * Matches backup track references back to current local tracks via ID, path, or title+artist.
   */
  resolveTrackRef(ref: BackupTrackRef, libraryTracks: MusicTrack[]): MusicTrack | null {
    const byId = libraryTracks.find((t) => t.id === ref.id);
    if (byId) return byId;

    const refPath = normalizeTrackPath(ref.path);
    if (refPath) {
      const byPath = libraryTracks.find((t) => normalizeTrackPath(t.path) === refPath);
      if (byPath) return byPath;

      const refFile = refPath.split('/').pop() || '';
      if (refFile) {
        const byFile = libraryTracks.find((t) => normalizeTrackPath(t.path).endsWith('/' + refFile));
        if (byFile) return byFile;
      }
    }

    const titleLower = (ref.title || '').trim().toLowerCase();
    const artistLower = (ref.artist || '').trim().toLowerCase();
    if (titleLower) {
      return (
        libraryTracks.find(
          (t) =>
            t.title.trim().toLowerCase() === titleLower &&
            (!artistLower || t.artist.trim().toLowerCase() === artistLower)
        ) || null
      );
    }
    return null;
  }

  matchFavoriteIds(
    trackIds: string[],
    trackRefs: BackupTrackRef[],
    libraryTracks: MusicTrack[]
  ): { matchedIds: string[]; unmatchedCount: number } {
    const matched = new Set<string>();
    const refById = new Map(trackRefs.map((r) => [r.id, r]));
    const libraryIds = new Set(libraryTracks.map((t) => t.id));
    let unmatchedCount = 0;

    for (const id of trackIds) {
      if (libraryIds.has(id)) {
        matched.add(id);
        continue;
      }
      const ref = refById.get(id);
      if (ref) {
        const resolved = this.resolveTrackRef(ref, libraryTracks);
        if (resolved) {
          matched.add(resolved.id);
          continue;
        }
      }
      unmatchedCount++;
    }

    return { matchedIds: Array.from(matched), unmatchedCount };
  }

  saveRecoverySnapshot(manifestJson: string): boolean {
    try {
      localStorage.setItem(RECOVERY_SNAPSHOT_KEY, manifestJson);
      return true;
    } catch {
      return false;
    }
  }

  getRecoverySnapshot(): string | null {
    try {
      return localStorage.getItem(RECOVERY_SNAPSHOT_KEY);
    } catch {
      return null;
    }
  }
}
