import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import {
  LYRICS_PRIORITY_ORDER,
  LyricsSourceType,
  ParsedLyrics,
  parseLyricsText,
} from '../utils/lyrics-parser.util';
import { MusicPlayerNative, MusicTrack } from './music-player.service';

export interface ResolvedTrackLyrics {
  readonly trackId: string;
  readonly source: LyricsSourceType;
  readonly parsed: ParsedLyrics;
  readonly rawText: string;
  readonly sidecarName?: string;
}

const LYRICS_OFFSETS_STORAGE_KEY = 'chaupal_music_lyrics_offsets_v1';
const WEB_IMPORTED_LYRICS_STORAGE_KEY = 'chaupal_music_imported_lyrics_web_v1';
const MAX_OFFSET_ADJUST_MS = 30000;

@Injectable({
  providedIn: 'root',
})
export class MusicLyricsService {
  readonly priorityOrder = LYRICS_PRIORITY_ORDER;

  readonly offsetsMs = signal<Record<string, number>>(this.loadOffsets());
  private readonly cache = new Map<string, ResolvedTrackLyrics>();
  private readonly inFlight = new Map<string, Promise<ResolvedTrackLyrics>>();

  getTrackOffsetMs(trackId: string | null | undefined): number {
    if (!trackId) return 0;
    return this.offsetsMs()[trackId] || 0;
  }

  setTrackOffsetMs(trackId: string, offsetMs: number): number {
    if (!trackId) return 0;
    const clamped = Math.max(-MAX_OFFSET_ADJUST_MS, Math.min(MAX_OFFSET_ADJUST_MS, Math.round(offsetMs)));
    this.offsetsMs.update((cur) => {
      const next = { ...cur };
      if (clamped === 0) {
        delete next[trackId];
      } else {
        next[trackId] = clamped;
      }
      this.saveOffsets(next);
      return next;
    });
    return clamped;
  }

  nudgeTrackOffsetMs(trackId: string, deltaMs: number): number {
    const cur = this.getTrackOffsetMs(trackId);
    return this.setTrackOffsetMs(trackId, cur + deltaMs);
  }

  invalidateCache(trackId?: string): void {
    if (trackId) {
      this.cache.delete(trackId);
    } else {
      this.cache.clear();
    }
  }

  getCachedLyrics(trackId: string | null | undefined): ResolvedTrackLyrics | null {
    if (!trackId) return null;
    return this.cache.get(trackId) || null;
  }

  /**
   * Resolves lyrics for a track following strict Phase 4 priority:
   * 1. User-imported lyrics
   * 2. Embedded metadata lyrics (ID3 USLT/SYLT, Vorbis, M4A ©lyr)
   * 3. Matching local .lrc sidecar file in the same folder
   * 4. None available
   */
  async loadLyricsForTrack(
    track: MusicTrack,
    options?: { forceRefresh?: boolean; webEmbeddedFallback?: string; webSidecarFallback?: string }
  ): Promise<ResolvedTrackLyrics> {
    if (!track || !track.id) {
      return this.emptyResult('');
    }

    if (!options?.forceRefresh) {
      const cached = this.cache.get(track.id);
      if (cached) {
        return cached;
      }
      const existingReq = this.inFlight.get(track.id);
      if (existingReq) {
        return existingReq;
      }
    }

    const req = (async (): Promise<ResolvedTrackLyrics> => {
      try {
        if (Capacitor.isNativePlatform()) {
          const res = await MusicPlayerNative.getTrackLyrics({
            id: track.id,
            uri: track.uri,
            path: track.path,
            fileName: track.fileName || '',
          });
          const rawText = res?.rawText || '';
          const source: LyricsSourceType =
            res?.source === 'imported' || res?.source === 'embedded' || res?.source === 'lrc_sidecar'
              ? res.source
              : 'none';
          const parsed = parseLyricsText(rawText);
          const resolved: ResolvedTrackLyrics = {
            trackId: track.id,
            source: parsed.lines.length > 0 ? source : 'none',
            parsed,
            rawText,
            sidecarName: res?.sidecarName,
          };
          this.cache.set(track.id, resolved);
          return resolved;
        }

        // Non-native (browser preview / Vitest) resolution preserving identical priority order
        const webImported = this.loadWebImportedMap()[track.id];
        if (webImported && webImported.trim()) {
          const resolved: ResolvedTrackLyrics = {
            trackId: track.id,
            source: 'imported',
            parsed: parseLyricsText(webImported),
            rawText: webImported,
          };
          if (resolved.parsed.lines.length > 0) {
            this.cache.set(track.id, resolved);
            return resolved;
          }
        }

        if (options?.webEmbeddedFallback && options.webEmbeddedFallback.trim()) {
          const resolved: ResolvedTrackLyrics = {
            trackId: track.id,
            source: 'embedded',
            parsed: parseLyricsText(options.webEmbeddedFallback),
            rawText: options.webEmbeddedFallback,
          };
          if (resolved.parsed.lines.length > 0) {
            this.cache.set(track.id, resolved);
            return resolved;
          }
        }

        if (options?.webSidecarFallback && options.webSidecarFallback.trim()) {
          const resolved: ResolvedTrackLyrics = {
            trackId: track.id,
            source: 'lrc_sidecar',
            parsed: parseLyricsText(options.webSidecarFallback),
            rawText: options.webSidecarFallback,
          };
          if (resolved.parsed.lines.length > 0) {
            this.cache.set(track.id, resolved);
            return resolved;
          }
        }

        const none = this.emptyResult(track.id);
        this.cache.set(track.id, none);
        return none;
      } catch (err) {
        console.warn('MusicLyricsService loadLyricsForTrack failed:', err);
        return this.emptyResult(track.id);
      } finally {
        this.inFlight.delete(track.id);
      }
    })();

    this.inFlight.set(track.id, req);
    return req;
  }

  async importLyricsFromPicker(track: MusicTrack): Promise<{
    success: boolean;
    cancelled?: boolean;
    error?: string;
    lyrics?: ResolvedTrackLyrics;
  }> {
    if (!track || !track.id) {
      return { success: false, error: 'No active track selected.' };
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await MusicPlayerNative.pickAndImportLyrics({ trackId: track.id });
        if (res?.cancelled) {
          return { success: false, cancelled: true };
        }
        if (!res?.success || !res?.rawText) {
          return { success: false, error: res?.error || 'Could not import selected lyrics file.' };
        }
        const parsed = parseLyricsText(res.rawText);
        if (parsed.lines.length === 0) {
          await MusicPlayerNative.removeImportedLyrics({ trackId: track.id }).catch(() => {});
          return { success: false, error: 'Selected file contains no readable lyrics lines.' };
        }
        const resolved: ResolvedTrackLyrics = {
          trackId: track.id,
          source: 'imported',
          parsed,
          rawText: res.rawText,
        };
        this.cache.set(track.id, resolved);
        return { success: true, lyrics: resolved };
      } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to pick lyrics file.' };
      }
    }

    return { success: false, error: 'Use file upload in browser preview.' };
  }

  async importLyricsText(trackId: string, rawText: string): Promise<{
    success: boolean;
    error?: string;
    lyrics?: ResolvedTrackLyrics;
  }> {
    if (!trackId || !rawText || !rawText.trim()) {
      return { success: false, error: 'Lyrics text cannot be empty.' };
    }
    const parsed = parseLyricsText(rawText);
    if (parsed.lines.length === 0) {
      return { success: false, error: 'No valid lyric lines found in the provided file.' };
    }

    if (Capacitor.isNativePlatform()) {
      const res = await MusicPlayerNative.saveImportedLyrics({ trackId, rawText });
      if (!res?.success) {
        return { success: false, error: 'Could not save imported lyrics.' };
      }
    } else {
      const map = this.loadWebImportedMap();
      map[trackId] = rawText;
      this.saveWebImportedMap(map);
    }

    const resolved: ResolvedTrackLyrics = {
      trackId,
      source: 'imported',
      parsed,
      rawText,
    };
    this.cache.set(trackId, resolved);
    return { success: true, lyrics: resolved };
  }

  async removeImportedLyrics(track: MusicTrack): Promise<ResolvedTrackLyrics> {
    if (!track || !track.id) {
      return this.emptyResult('');
    }
    if (Capacitor.isNativePlatform()) {
      await MusicPlayerNative.removeImportedLyrics({ trackId: track.id }).catch(() => {});
    } else {
      const map = this.loadWebImportedMap();
      delete map[track.id];
      this.saveWebImportedMap(map);
    }
    this.cache.delete(track.id);
    return this.loadLyricsForTrack(track, { forceRefresh: true });
  }

  /**
   * Phase 5: Export user-imported lyrics & sync offsets for Backup Manifest.
   */
  async exportLyricsBackupData(): Promise<{
    offsets: Record<string, number>;
    importedEntries: Array<{ trackId: string; fileName: string; content: string }>;
  }> {
    const offsets = { ...this.offsetsMs() };
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await MusicPlayerNative.exportImportedLyricsBundle();
        return {
          offsets,
          importedEntries: Array.isArray(res?.entries) ? res.entries : [],
        };
      } catch {
        return { offsets, importedEntries: [] };
      }
    }
    const webMap = this.loadWebImportedMap();
    const importedEntries = Object.entries(webMap)
      .filter(([, content]) => typeof content === 'string' && content.trim().length > 0)
      .map(([trackId, content]) => ({
        trackId,
        fileName: `lyrics_${trackId.replace(/[^a-zA-Z0-9_-]/g, '_')}.lrc`,
        content,
      }));
    return { offsets, importedEntries };
  }

  /**
   * Phase 5: Restore user-imported lyrics & sync offsets safely.
   */
  async restoreLyricsBackupData(
    data: {
      offsets?: Record<string, number>;
      importedEntries?: Array<{ trackId: string; fileName?: string; content: string }>;
    },
    mode: 'merge' | 'replace'
  ): Promise<number> {
    const incomingOffsets = data.offsets || {};
    if (mode === 'replace') {
      const next: Record<string, number> = {};
      for (const [id, v] of Object.entries(incomingOffsets)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          next[id] = Math.max(-MAX_OFFSET_ADJUST_MS, Math.min(MAX_OFFSET_ADJUST_MS, Math.round(v)));
        }
      }
      this.offsetsMs.set(next);
      this.saveOffsets(next);
    } else {
      const merged = { ...this.offsetsMs() };
      for (const [id, v] of Object.entries(incomingOffsets)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          merged[id] = Math.max(-MAX_OFFSET_ADJUST_MS, Math.min(MAX_OFFSET_ADJUST_MS, Math.round(v)));
        }
      }
      this.offsetsMs.set(merged);
      this.saveOffsets(merged);
    }

    const entries = Array.isArray(data.importedEntries)
      ? data.importedEntries.map((e) => ({
          trackId: e.trackId,
          fileName: e.fileName || `lyrics_${e.trackId}.lrc`,
          content: e.content,
        }))
      : [];

    this.cache.clear();

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await MusicPlayerNative.restoreImportedLyricsBundle({
          entries,
          replaceExisting: mode === 'replace',
        });
        return res?.restoredCount || 0;
      } catch {
        return 0;
      }
    }

    const nextWeb = mode === 'replace' ? {} : { ...this.loadWebImportedMap() };
    let restoredCount = 0;
    for (const entry of entries) {
      if (entry.trackId && entry.content?.trim()) {
        nextWeb[entry.trackId] = entry.content;
        restoredCount++;
      }
    }
    this.saveWebImportedMap(nextWeb);
    return restoredCount;
  }

  private emptyResult(trackId: string): ResolvedTrackLyrics {
    return {
      trackId,
      source: 'none',
      parsed: { hasTimestamps: false, lines: [], rawText: '', metadata: { offsetMs: 0 } },
      rawText: '',
    };
  }

  private loadOffsets(): Record<string, number> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(LYRICS_OFFSETS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          out[k] = Math.max(-MAX_OFFSET_ADJUST_MS, Math.min(MAX_OFFSET_ADJUST_MS, Math.round(v)));
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private saveOffsets(offsets: Record<string, number>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(LYRICS_OFFSETS_STORAGE_KEY, JSON.stringify(offsets));
    } catch { }
  }

  private loadWebImportedMap(): Record<string, string> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(WEB_IMPORTED_LYRICS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  private saveWebImportedMap(map: Record<string, string>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(WEB_IMPORTED_LYRICS_STORAGE_KEY, JSON.stringify(map));
    } catch { }
  }
}
