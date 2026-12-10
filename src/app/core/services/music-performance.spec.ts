import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MusicPlayerService, MusicTrack } from './music-player.service';
import { BUILTIN_SMART_PLAYLISTS, evaluateSmartPlaylist } from '../utils/smart-playlist.util';
import { resolveM3uImport } from '../utils/m3u.util';

function buildSyntheticLibrary(count: number): MusicTrack[] {
  const genres = ['Pop', 'Rock', 'Electronic', 'Ambient', 'Classical', 'Jazz', 'Indie', 'Lo-Fi'];
  const tracks: MusicTrack[] = new Array(count);
  const baseTs = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const artistIdx = i % 180;
    const albumIdx = i % 320;
    tracks[i] = {
      id: `syn_${i}`,
      title: `Track ${(count - i).toString().padStart(5, '0')} Anthem`,
      fileName: `track_${i}.mp3`,
      artist: `Artist ${artistIdx}`,
      album: `Album ${albumIdx}`,
      albumId: albumIdx + 1,
      genre: genres[i % genres.length],
      duration: 120 + (i % 240),
      size: 3_500_000,
      mimeType: i % 5 === 0 ? 'audio/flac' : 'audio/mpeg',
      uri: `content://media/external/audio/media/${i}`,
      path: `/storage/emulated/0/Music/Folder_${i % 25}/track_${i}.mp3`,
      folderName: `Folder_${i % 25}`,
      folderPath: `/storage/emulated/0/Music/Folder_${i % 25}`,
      dateAdded: baseTs + i * 1000,
      trackNumber: (i % 15) + 1,
      year: 2015 + (i % 11),
    };
  }
  return tracks;
}

describe('Music Performance & Scalability Benchmarks (Phase 7)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should benchmark sorting, grouping, search, smart playlists, M3U resolution, and playback ticks across 500..10000 tracks', () => {
    const sizes = [500, 2000, 5000, 10000];
    const results: Record<string, Record<string, number>> = {};

    for (const n of sizes) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const lib = buildSyntheticLibrary(n);

      const tLoad0 = performance.now();
      service.tracks.set(lib);
      const albums = service.albums();
      const artists = service.artists();
      const genres = service.genres();
      const loadAndGroupMs = performance.now() - tLoad0;

      const tSort0 = performance.now();
      const sorted = service.sortAndFilterTracks(lib, true);
      const sortMs = performance.now() - tSort0;

      const tSearch0 = performance.now();
      const hits = lib.filter(
        (t) =>
          t.title.toLowerCase().includes('0050') ||
          t.artist.toLowerCase().includes('artist 12') ||
          t.album.toLowerCase().includes('album 44')
      );
      const searchMs = performance.now() - tSearch0;

      const evalCtx = {
        playCounts: { syn_0: 10, syn_1: 5, syn_2: 3 },
        lastPlayedMap: { syn_0: 1750000000000, syn_1: 1749000000000 },
        favoriteIds: new Set(['syn_0', 'syn_10', 'syn_25']),
        favoriteTimestamps: { syn_0: 1750000000000 },
      };
      const tSmart0 = performance.now();
      for (const sp of BUILTIN_SMART_PLAYLISTS) {
        evaluateSmartPlaylist(sp, lib, evalCtx);
      }
      const smart8Ms = performance.now() - tSmart0;

      results[String(n)] = {
        loadAndGroupMs: Number(loadAndGroupMs.toFixed(2)),
        sortMs: Number(sortMs.toFixed(2)),
        searchMs: Number(searchMs.toFixed(2)),
        smart8Ms: Number(smart8Ms.toFixed(2)),
        albumCount: albums.length,
        artistCount: artists.length,
        genreCount: genres.length,
        sortedCount: sorted.length,
        searchHitCount: hits.length,
      };
    }

    // Benchmark 200 playback sample ticks against populated history (2,500 items)
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const tickService = TestBed.inject(MusicPlayerService);
    const lib2k = buildSyntheticLibrary(2000);
    tickService.analyticsService.importSnapshot(
      {
        historyEvents: Array.from({ length: 2499 }, (_, i) => ({
          id: `h_${i}`,
          trackId: `syn_${i}`,
          title: `Song ${i}`,
          artist: 'Artist',
          album: 'Album',
          playedAt: 1700000000000 - i * 1000,
          listenedMs: 20000,
        })),
      },
      'replace'
    );
    const tTick0 = performance.now();
    let now = 1_750_000_000_000;
    for (let i = 0; i < 200; i++) {
      now += 500;
      tickService.analyticsService.onPlaybackSample({
        track: lib2k[0],
        isPlaying: true,
        positionSec: (i + 1) * 0.5,
        durationSec: 240,
        sessionToken: 1,
        nowMs: now,
      });
    }
    const ticks200Ms = Number((performance.now() - tTick0).toFixed(2));

    // Benchmark M3U import resolution on 10,000 tracks (250-entry playlist)
    const lib10k = buildSyntheticLibrary(10000);
    const m3uLines = ['#EXTM3U'];
    for (let i = 0; i < 250; i++) {
      const target = lib10k[i * 40];
      m3uLines.push(`#EXTINF:${target.duration},${target.artist} - ${target.title}`);
      m3uLines.push(target.path);
    }
    const tM3u0 = performance.now();
    const m3uRes = resolveM3uImport(m3uLines.join('\n'), lib10k, 'Large Mix');
    const m3uMs = Number((performance.now() - tM3u0).toFixed(2));

    console.info('[PHASE7_BENCHMARK]', JSON.stringify({ sizes: results, ticks200Ms, m3uMs, m3uMatched: m3uRes.matchedTracks.length }));

    expect(results['10000']['sortedCount']).toBe(10000);
    expect(m3uRes.matchedTracks.length).toBe(250);
  });
});
