import { Injectable, signal } from '@angular/core';
import type { MusicTrack } from './music-player.service';

export type AnalyticsDateFilter = 'today' | '7d' | '30d' | 'all';

export interface ListeningHistoryEntry {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  path?: string;
  playedAt: number;
  listenedMs: number;
}

export interface RankedSongStat {
  track: MusicTrack | null;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  playCount: number;
  listenedMs: number;
  lastPlayedAt: number;
}

export interface RankedArtistStat {
  artist: string;
  playCount: number;
  listenedMs: number;
  songCount: number;
}

export interface RankedAlbumStat {
  album: string;
  artist: string;
  playCount: number;
  listenedMs: number;
  artworkTrack: MusicTrack | null;
}

export interface MusicAnalyticsSummary {
  filter: AnalyticsDateFilter;
  totalSongs: number;
  totalListeningMs: number;
  totalPlays: number;
  topSongs: RankedSongStat[];
  topArtists: RankedArtistStat[];
  topAlbums: RankedAlbumStat[];
  history: ListeningHistoryEntry[];
  recentlyPlayed: MusicTrack[];
  recentlyAdded: MusicTrack[];
}

export interface PlaybackSampleInput {
  track: MusicTrack | null;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  sessionToken?: number;
  isRestore?: boolean;
  nowMs?: number;
}

export interface AnalyticsPersistenceSnapshot {
  totalListeningMs: number;
  trackListeningMs: Record<string, number>;
  playCounts: Record<string, number>;
  lastPlayedMap: Record<string, number>;
  historyEvents: ListeningHistoryEntry[];
}

const STORAGE_ANALYTICS_KEY = 'chaupal_music_listening_stats_v1';
const STORAGE_LEGACY_PLAY_COUNTS_KEY = 'chaupal_music_play_counts_v1';
const STORAGE_LEGACY_RECENT_KEY = 'chaupal_music_recent_v1';
const MAX_HISTORY_EVENTS = 2500;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable({
  providedIn: 'root'
})
export class MusicAnalyticsService {
  readonly totalListeningMs = signal<number>(0);
  readonly trackListeningMs = signal<Record<string, number>>({});
  readonly playCounts = signal<Record<string, number>>({});
  readonly lastPlayedMap = signal<Record<string, number>>({});
  readonly historyEvents = signal<ListeningHistoryEntry[]>([]);

  private activeSession: {
    trackId: string;
    sessionToken: number;
    accumulatedMs: number;
    pendingDeltaMs: number;
    lastSampleWallMs: number;
    lastPositionSec: number;
    counted: boolean;
    activeHistoryEventId: string | null;
  } | null = null;

  private lastPersistWallMs = 0;

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    try {
      const rawStats = localStorage.getItem(STORAGE_ANALYTICS_KEY);
      if (rawStats) {
        const parsed = JSON.parse(rawStats) as Partial<AnalyticsPersistenceSnapshot>;
        this.totalListeningMs.set(Math.max(0, Number(parsed.totalListeningMs) || 0));
        this.trackListeningMs.set(parsed.trackListeningMs && typeof parsed.trackListeningMs === 'object' ? parsed.trackListeningMs : {});
        this.playCounts.set(parsed.playCounts && typeof parsed.playCounts === 'object' ? parsed.playCounts : {});
        this.lastPlayedMap.set(parsed.lastPlayedMap && typeof parsed.lastPlayedMap === 'object' ? parsed.lastPlayedMap : {});
        this.historyEvents.set(Array.isArray(parsed.historyEvents) ? parsed.historyEvents.slice(0, MAX_HISTORY_EVENTS) : []);
      }

      // Migrate / reconcile legacy counters if analytics store has missing records
      const legacyCountsRaw = localStorage.getItem(STORAGE_LEGACY_PLAY_COUNTS_KEY);
      if (legacyCountsRaw) {
        const legacyCounts = JSON.parse(legacyCountsRaw) as Record<string, number>;
        if (legacyCounts && typeof legacyCounts === 'object') {
          const merged = { ...this.playCounts() };
          let changed = false;
          for (const [id, count] of Object.entries(legacyCounts)) {
            const numeric = Math.max(0, Math.floor(Number(count) || 0));
            if (numeric > (merged[id] || 0)) {
              merged[id] = numeric;
              changed = true;
            }
          }
          if (changed) this.playCounts.set(merged);
        }
      }

      const legacyRecentRaw = localStorage.getItem(STORAGE_LEGACY_RECENT_KEY);
      if (legacyRecentRaw) {
        const legacyRecent = JSON.parse(legacyRecentRaw) as Array<{ id: string; playedAt: number }>;
        if (Array.isArray(legacyRecent)) {
          const lastMap = { ...this.lastPlayedMap() };
          let changed = false;
          for (const entry of legacyRecent) {
            if (entry?.id && entry.playedAt > (lastMap[entry.id] || 0)) {
              lastMap[entry.id] = entry.playedAt;
              changed = true;
            }
          }
          if (changed) this.lastPlayedMap.set(lastMap);
        }
      }
    } catch {
      // Safe fallback to empty analytics
    }
  }

  private persist(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastPersistWallMs < 1500) {
      return;
    }
    this.lastPersistWallMs = now;
    try {
      const snapshot: AnalyticsPersistenceSnapshot = {
        totalListeningMs: this.totalListeningMs(),
        trackListeningMs: this.trackListeningMs(),
        playCounts: this.playCounts(),
        lastPlayedMap: this.lastPlayedMap(),
        historyEvents: this.historyEvents().slice(0, MAX_HISTORY_EVENTS)
      };
      localStorage.setItem(STORAGE_ANALYTICS_KEY, JSON.stringify(snapshot));
      localStorage.setItem(STORAGE_LEGACY_PLAY_COUNTS_KEY, JSON.stringify(snapshot.playCounts));

      const recentEntries = Object.entries(snapshot.lastPlayedMap)
        .filter(([, playedAt]) => playedAt > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 60)
        .map(([id, playedAt]) => ({ id, playedAt }));
      localStorage.setItem(STORAGE_LEGACY_RECENT_KEY, JSON.stringify(recentEntries));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  /**
   * Meaningful playback threshold & anti-duplication engine.
   * Restored sessions (`isRestore: true`) or immediate 0-second loads do NOT increment play counts.
   */
  onPlaybackSample(input: PlaybackSampleInput): boolean {
    const nowMs = input.nowMs ?? Date.now();
    const track = input.track;
    if (!track) {
      this.activeSession = null;
      return false;
    }

    const token = input.sessionToken ?? 0;
    const isNewSession =
      !this.activeSession ||
      this.activeSession.trackId !== track.id ||
      this.activeSession.sessionToken !== token;

    if (isNewSession) {
      this.flushPendingSessionDelta();
      this.activeSession = {
        trackId: track.id,
        sessionToken: token,
        accumulatedMs: 0,
        pendingDeltaMs: 0,
        lastSampleWallMs: nowMs,
        lastPositionSec: input.positionSec || 0,
        counted: false,
        activeHistoryEventId: null
      };
    }

    const session = this.activeSession!;

    // Service restoration or paused state: re-anchor clocks without accruing listening time or play count
    if (input.isRestore || !input.isPlaying) {
      this.flushPendingSessionDelta();
      session.lastSampleWallMs = nowMs;
      session.lastPositionSec = input.positionSec || 0;
      return false;
    }

    // Compute genuine active listening delta (bounded so seeks or background sleeps cannot inflate stats)
    const wallDeltaMs = Math.max(0, nowMs - session.lastSampleWallMs);
    const posDeltaSec = Math.abs((input.positionSec || 0) - session.lastPositionSec);
    const posDeltaMs = posDeltaSec * 1000;

    // If position jumped significantly (> 4s), user scrubbed/seeked; do not add seek jump to listening time
    const effectiveDeltaMs =
      posDeltaSec > 4.0
        ? Math.min(wallDeltaMs, 500)
        : wallDeltaMs > 0
          ? Math.min(wallDeltaMs, 2500)
          : Math.min(posDeltaMs, 2500);

    session.lastSampleWallMs = nowMs;
    session.lastPositionSec = input.positionSec || 0;

    if (effectiveDeltaMs > 0) {
      session.accumulatedMs += effectiveDeltaMs;
      session.pendingDeltaMs += effectiveDeltaMs;
    }

    const durationSec = input.durationSec > 0 ? input.durationSec : track.duration || 0;
    const thresholdMs =
      durationSec > 0 && durationSec < 20
        ? Math.max(3000, Math.round(durationSec * 1000 * 0.5))
        : 10_000;

    if (!session.counted && session.accumulatedMs >= thresholdMs) {
      session.counted = true;
      const eventId = `hist_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      session.activeHistoryEventId = eventId;
      session.pendingDeltaMs = 0;

      this.totalListeningMs.update((v) => v + session.accumulatedMs);
      this.trackListeningMs.update((map) => ({
        ...map,
        [track.id]: (map[track.id] || 0) + session.accumulatedMs
      }));
      this.playCounts.update((counts) => ({
        ...counts,
        [track.id]: (counts[track.id] || 0) + 1
      }));
      this.lastPlayedMap.update((map) => ({
        ...map,
        [track.id]: nowMs
      }));
      this.historyEvents.update((events) => [
        {
          id: eventId,
          trackId: track.id,
          title: track.title,
          artist: track.artist || 'Unknown Artist',
          album: track.album || 'Unknown Album',
          path: track.path,
          playedAt: nowMs,
          listenedMs: Math.round(session.accumulatedMs)
        },
        ...events
      ].slice(0, MAX_HISTORY_EVENTS));

      this.persist(true);
      return true;
    }

    // Batch signal commits (>= 2s) and update active head event in O(1) instead of copying 2,500 items every 500ms
    if (session.pendingDeltaMs >= 2000) {
      this.flushPendingSessionDelta();
    }

    return false;
  }

  private flushPendingSessionDelta(): void {
    const s = this.activeSession;
    if (!s || s.pendingDeltaMs <= 0) return;
    const delta = s.pendingDeltaMs;
    s.pendingDeltaMs = 0;
    this.totalListeningMs.update((v) => v + delta);
    this.trackListeningMs.update((map) => ({
      ...map,
      [s.trackId]: (map[s.trackId] || 0) + delta
    }));
    if (s.activeHistoryEventId) {
      const targetId = s.activeHistoryEventId;
      this.historyEvents.update((events) => {
        if (events.length === 0) return events;
        if (events[0].id === targetId) {
          const updated = events.slice();
          updated[0] = { ...events[0], listenedMs: events[0].listenedMs + delta };
          return updated;
        }
        const idx = events.findIndex((e) => e.id === targetId);
        if (idx < 0) return events;
        const updated = events.slice();
        updated[idx] = { ...events[idx], listenedMs: events[idx].listenedMs + delta };
        return updated;
      });
    }
    this.persist(false);
  }

  /**
   * Resets current play-session counter (e.g. user explicitly clicks Replay/Restart on the same track).
   */
  resetSessionForTrack(trackId?: string): void {
    if (!trackId || this.activeSession?.trackId === trackId) {
      this.activeSession = null;
    }
  }

  getFilterWindowStart(filter: AnalyticsDateFilter, nowMs = Date.now()): number {
    if (filter === 'all') return 0;
    if (filter === 'today') {
      const d = new Date(nowMs);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    if (filter === '7d') return nowMs - 7 * DAY_MS;
    if (filter === '30d') return nowMs - 30 * DAY_MS;
    return 0;
  }

  computeSummary(
    tracks: MusicTrack[],
    filter: AnalyticsDateFilter,
    nowMs = Date.now()
  ): MusicAnalyticsSummary {
    const trackById = new Map<string, MusicTrack>();
    for (const t of tracks) {
      trackById.set(t.id, t);
    }

    const windowStart = this.getFilterWindowStart(filter, nowMs);
    const allEvents = this.historyEvents();
    const filteredEvents =
      windowStart > 0 ? allEvents.filter((ev) => ev.playedAt >= windowStart) : allEvents;

    // Build song aggregations
    const songAggMap = new Map<string, RankedSongStat>();

    if (filter === 'all') {
      const counts = this.playCounts();
      const listenedMap = this.trackListeningMs();
      const lastMap = this.lastPlayedMap();

      for (const [trackId, count] of Object.entries(counts)) {
        if (count <= 0) continue;
        const track = trackById.get(trackId) || null;
        const latestEvent = allEvents.find((ev) => ev.trackId === trackId);
        songAggMap.set(trackId, {
          track,
          trackId,
          title: track?.title || latestEvent?.title || 'Unknown Song',
          artist: track?.artist || latestEvent?.artist || 'Unknown Artist',
          album: track?.album || latestEvent?.album || 'Unknown Album',
          playCount: count,
          listenedMs: listenedMap[trackId] || 0,
          lastPlayedAt: lastMap[trackId] || latestEvent?.playedAt || 0
        });
      }
      // Also merge any orphan events not in counts
      for (const ev of filteredEvents) {
        const existing = songAggMap.get(ev.trackId);
        if (!existing) {
          const track = trackById.get(ev.trackId) || null;
          songAggMap.set(ev.trackId, {
            track,
            trackId: ev.trackId,
            title: track?.title || ev.title,
            artist: track?.artist || ev.artist,
            album: track?.album || ev.album,
            playCount: 1,
            listenedMs: ev.listenedMs || 0,
            lastPlayedAt: ev.playedAt
          });
        }
      }
    } else {
      for (const ev of filteredEvents) {
        const track = trackById.get(ev.trackId) || null;
        const existing = songAggMap.get(ev.trackId);
        if (existing) {
          existing.playCount += 1;
          existing.listenedMs += ev.listenedMs || 0;
          if (ev.playedAt > existing.lastPlayedAt) existing.lastPlayedAt = ev.playedAt;
        } else {
          songAggMap.set(ev.trackId, {
            track,
            trackId: ev.trackId,
            title: track?.title || ev.title,
            artist: track?.artist || ev.artist,
            album: track?.album || ev.album,
            playCount: 1,
            listenedMs: ev.listenedMs || 0,
            lastPlayedAt: ev.playedAt
          });
        }
      }
    }

    const topSongs = Array.from(songAggMap.values()).sort(
      (a, b) => b.playCount - a.playCount || b.listenedMs - a.listenedMs || b.lastPlayedAt - a.lastPlayedAt
    );

    const artistMap = new Map<string, RankedArtistStat>();
    const albumMap = new Map<string, RankedAlbumStat>();

    for (const song of topSongs) {
      const artistKey = song.artist || 'Unknown Artist';
      const existingArtist = artistMap.get(artistKey);
      if (existingArtist) {
        existingArtist.playCount += song.playCount;
        existingArtist.listenedMs += song.listenedMs;
        existingArtist.songCount += 1;
      } else {
        artistMap.set(artistKey, {
          artist: artistKey,
          playCount: song.playCount,
          listenedMs: song.listenedMs,
          songCount: 1
        });
      }

      const albumKey = `${song.album}::${artistKey}`.toLowerCase();
      const existingAlbum = albumMap.get(albumKey);
      if (existingAlbum) {
        existingAlbum.playCount += song.playCount;
        existingAlbum.listenedMs += song.listenedMs;
        if (!existingAlbum.artworkTrack && song.track) existingAlbum.artworkTrack = song.track;
      } else {
        albumMap.set(albumKey, {
          album: song.album || 'Unknown Album',
          artist: artistKey,
          playCount: song.playCount,
          listenedMs: song.listenedMs,
          artworkTrack: song.track
        });
      }
    }

    const topArtists = Array.from(artistMap.values()).sort(
      (a, b) => b.playCount - a.playCount || b.listenedMs - a.listenedMs
    );
    const topAlbums = Array.from(albumMap.values()).sort(
      (a, b) => b.playCount - a.playCount || b.listenedMs - a.listenedMs
    );

    const totalListeningMs =
      filter === 'all'
        ? this.totalListeningMs()
        : filteredEvents.reduce((sum, ev) => sum + (ev.listenedMs || 0), 0);

    const totalPlays =
      filter === 'all'
        ? Math.max(
            filteredEvents.length,
            Object.values(this.playCounts()).reduce((sum, c) => sum + (c || 0), 0)
          )
        : filteredEvents.length;

    const lastMap = this.lastPlayedMap();
    const recentlyPlayed = tracks
      .filter((t) => (lastMap[t.id] || 0) > 0)
      .sort((a, b) => (lastMap[b.id] || 0) - (lastMap[a.id] || 0))
      .slice(0, 30);

    const recentlyAdded = [...tracks]
      .sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0))
      .slice(0, 30);

    return {
      filter,
      totalSongs: tracks.length,
      totalListeningMs,
      totalPlays,
      topSongs: topSongs.slice(0, 25),
      topArtists: topArtists.slice(0, 20),
      topAlbums: topAlbums.slice(0, 20),
      history: filteredEvents.slice(0, 200),
      recentlyPlayed,
      recentlyAdded
    };
  }

  /**
   * Clears listening history & play counters after explicit user confirmation.
   */
  clearListeningHistory(): void {
    this.activeSession = null;
    this.totalListeningMs.set(0);
    this.trackListeningMs.set({});
    this.playCounts.set({});
    this.lastPlayedMap.set({});
    this.historyEvents.set([]);
    this.persist(true);
  }

  exportSnapshot(): AnalyticsPersistenceSnapshot {
    return {
      totalListeningMs: this.totalListeningMs(),
      trackListeningMs: { ...this.trackListeningMs() },
      playCounts: { ...this.playCounts() },
      lastPlayedMap: { ...this.lastPlayedMap() },
      historyEvents: this.historyEvents().map((e) => ({ ...e }))
    };
  }

  importSnapshot(
    snapshot: Partial<AnalyticsPersistenceSnapshot>,
    mode: 'merge' | 'replace'
  ): void {
    const incomingCounts = snapshot.playCounts || {};
    const incomingListened = snapshot.trackListeningMs || {};
    const incomingLast = snapshot.lastPlayedMap || {};
    const incomingHistory = Array.isArray(snapshot.historyEvents) ? snapshot.historyEvents : [];
    const incomingTotalMs = Math.max(0, Number(snapshot.totalListeningMs) || 0);

    if (mode === 'replace') {
      this.activeSession = null;
      this.totalListeningMs.set(incomingTotalMs);
      this.trackListeningMs.set({ ...incomingListened });
      this.playCounts.set({ ...incomingCounts });
      this.lastPlayedMap.set({ ...incomingLast });
      this.historyEvents.set(incomingHistory.slice(0, MAX_HISTORY_EVENTS));
      this.persist(true);
      return;
    }

    // Merge mode: combine without losing existing data and deduplicate identical events
    const mergedCounts = { ...this.playCounts() };
    for (const [id, c] of Object.entries(incomingCounts)) {
      mergedCounts[id] = Math.max(mergedCounts[id] || 0, Math.max(0, Math.floor(Number(c) || 0)));
    }

    const mergedListened = { ...this.trackListeningMs() };
    for (const [id, ms] of Object.entries(incomingListened)) {
      mergedListened[id] = Math.max(mergedListened[id] || 0, Math.max(0, Number(ms) || 0));
    }

    const mergedLast = { ...this.lastPlayedMap() };
    for (const [id, ts] of Object.entries(incomingLast)) {
      mergedLast[id] = Math.max(mergedLast[id] || 0, Math.max(0, Number(ts) || 0));
    }

    const existingEvents = this.historyEvents();
    const dedupMap = new Map<string, ListeningHistoryEntry>();
    for (const ev of [...existingEvents, ...incomingHistory]) {
      if (!ev?.trackId || !ev?.playedAt) continue;
      const key = `${ev.trackId}::${ev.playedAt}`;
      if (!dedupMap.has(key)) {
        dedupMap.set(key, ev);
      }
    }
    const mergedEvents = Array.from(dedupMap.values())
      .sort((a, b) => b.playedAt - a.playedAt)
      .slice(0, MAX_HISTORY_EVENTS);

    const recomputedTotalMs = Math.max(
      this.totalListeningMs(),
      incomingTotalMs,
      Object.values(mergedListened).reduce((s, v) => s + (v || 0), 0)
    );

    this.totalListeningMs.set(recomputedTotalMs);
    this.trackListeningMs.set(mergedListened);
    this.playCounts.set(mergedCounts);
    this.lastPlayedMap.set(mergedLast);
    this.historyEvents.set(mergedEvents);
    this.persist(true);
  }
}
