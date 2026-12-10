import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MusicAnalyticsService } from './music-analytics.service';
import type { MusicTrack } from './music-player.service';

const makeTrack = (id: string, overrides: Partial<MusicTrack> = {}): MusicTrack => ({
  id,
  title: `Song ${id}`,
  fileName: `song_${id}.mp3`,
  artist: `Artist ${id}`,
  album: `Album ${id}`,
  albumId: Number(id) || 1,
  duration: 180,
  size: 4000000,
  mimeType: 'audio/mpeg',
  uri: `content://media/external/audio/media/${id}`,
  path: `/storage/emulated/0/Music/song_${id}.mp3`,
  folderName: 'Music',
  folderPath: '/storage/emulated/0/Music',
  dateAdded: 1700000000000,
  ...overrides,
});

describe('MusicAnalyticsService (Phase 5)', () => {
  let service: MusicAnalyticsService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(MusicAnalyticsService);
  });

  it('should NOT count immediate 0s track load or restoration events as plays', () => {
    const t1 = makeTrack('1', { duration: 180 });

    // Immediate load (0ms elapsed)
    const counted0 = service.onPlaybackSample({
      track: t1,
      isPlaying: true,
      positionSec: 0,
      durationSec: 180,
      sessionToken: 1,
      nowMs: 1000,
    });
    expect(counted0).toBe(false);

    // Service restoration at 90s into song must NOT accrue listening time or count play
    const countedRestore = service.onPlaybackSample({
      track: t1,
      isPlaying: true,
      positionSec: 90,
      durationSec: 180,
      sessionToken: 2,
      isRestore: true,
      nowMs: 2000,
    });
    expect(countedRestore).toBe(false);
    expect(service.playCounts()['1'] || 0).toBe(0);
    expect(service.totalListeningMs()).toBe(0);
  });

  it('should count play once after meaningful 10s playback and deduplicate repeated ticks', () => {
    const t1 = makeTrack('1', { duration: 200 });
    let now = 10_000;

    service.onPlaybackSample({
      track: t1,
      isPlaying: true,
      positionSec: 0,
      durationSec: 200,
      sessionToken: 1,
      nowMs: now,
    });

    // Simulate seek forward by 50s in 500ms wall time -> must not fake 10s threshold
    now += 500;
    service.onPlaybackSample({
      track: t1,
      isPlaying: true,
      positionSec: 50,
      durationSec: 200,
      sessionToken: 1,
      nowMs: now,
    });
    expect(service.playCounts()['1'] || 0).toBe(0);

    // Advance genuine 2s ticks until >= 10s accumulated
    let triggeredCount = 0;
    for (let i = 0; i < 8; i++) {
      now += 2000;
      const didTrigger = service.onPlaybackSample({
        track: t1,
        isPlaying: true,
        positionSec: 50 + (i + 1) * 2,
        durationSec: 200,
        sessionToken: 1,
        nowMs: now,
      });
      if (didTrigger) triggeredCount++;
    }

    expect(triggeredCount).toBe(1);
    expect(service.playCounts()['1']).toBe(1);
    expect(service.historyEvents().length).toBe(1);
    expect(service.totalListeningMs()).toBeGreaterThanOrEqual(10_000);
  });

  it('should support short tracks (<20s) threshold and aggregate top stats with date filters', () => {
    const shortTrack = makeTrack('short1', { duration: 10, artist: 'Adele', album: 'Mini EP' });
    const longTrack = makeTrack('long1', { duration: 240, artist: 'Adele', album: 'Mini EP', dateAdded: 1750000000000 });

    const now = Date.now();
    // Play shortTrack for 5s (50% of 10s)
    service.onPlaybackSample({ track: shortTrack, isPlaying: true, positionSec: 0, durationSec: 10, sessionToken: 1, nowMs: now });
    service.onPlaybackSample({ track: shortTrack, isPlaying: true, positionSec: 2.5, durationSec: 10, sessionToken: 1, nowMs: now + 2500 });
    const didCountShort = service.onPlaybackSample({
      track: shortTrack,
      isPlaying: true,
      positionSec: 5.0,
      durationSec: 10,
      sessionToken: 1,
      nowMs: now + 5000,
    });
    expect(didCountShort).toBe(true);

    // Inject an older history event (45 days ago) directly via importSnapshot merge
    service.importSnapshot(
      {
        totalListeningMs: 60_000,
        trackListeningMs: { long1: 55_000 },
        playCounts: { long1: 3, short1: 1 },
        lastPlayedMap: { long1: now - 45 * 86400_000, short1: now },
        historyEvents: [
          {
            id: 'old1',
            trackId: 'long1',
            title: longTrack.title,
            artist: longTrack.artist,
            album: longTrack.album,
            playedAt: now - 45 * 86400_000,
            listenedMs: 55_000,
          },
        ],
      },
      'merge'
    );

    const todaySummary = service.computeSummary([shortTrack, longTrack], 'today', now + 6000);
    expect(todaySummary.totalSongs).toBe(2);
    expect(todaySummary.totalPlays).toBe(1);
    expect(todaySummary.topSongs[0].trackId).toBe('short1');

    const allSummary = service.computeSummary([shortTrack, longTrack], 'all', now + 6000);
    expect(allSummary.topArtists[0].artist).toBe('Adele');
    expect(allSummary.topArtists[0].playCount).toBe(4);
    expect(allSummary.topAlbums[0].album).toBe('Mini EP');
    expect(allSummary.recentlyAdded[0].id).toBe('long1');

    service.clearListeningHistory();
    const afterClear = service.computeSummary([shortTrack, longTrack], 'all', now + 6000);
    expect(afterClear.totalPlays).toBe(0);
    expect(afterClear.totalListeningMs).toBe(0);
    expect(afterClear.history.length).toBe(0);
  });
});
