import { describe, it, expect } from 'vitest';
import { exportPlaylistToM3u, parseM3uContent, resolveM3uImport } from './m3u.util';
import type { MusicTrack } from '../services/music-player.service';

const makeTrack = (id: string, path: string, title: string, artist: string, duration = 200): MusicTrack => ({
  id,
  title,
  fileName: path.split('/').pop(),
  artist,
  album: 'Test Album',
  albumId: 1,
  duration,
  size: 1024000,
  mimeType: 'audio/mpeg',
  uri: `content://media/external/audio/media/${id}`,
  path,
  folderName: 'Music',
  folderPath: '/storage/emulated/0/Music',
  dateAdded: 1700000000000,
});

describe('M3U / M3U8 Import & Export (Phase 5)', () => {
  const library: MusicTrack[] = [
    makeTrack('10', '/storage/emulated/0/Music/Rock/Thunder.mp3', 'Thunder', 'Imagine', 187),
    makeTrack('11', '/storage/emulated/0/Download/LoFi Mix.flac', 'LoFi Mix', 'ChillBeat', 245),
  ];

  it('should parse EXTM3U, resolve relative & Windows paths, deduplicate, and report missing tracks', () => {
    const rawM3u = `\uFEFF#EXTM3U
#PLAYLIST:Workout Mix
#EXTINF:187,Imagine - Thunder
..\\Rock\\Thunder.mp3
#EXTINF:245,ChillBeat - LoFi Mix
Download/LoFi Mix.flac
#EXTINF:187,Imagine - Thunder
/storage/emulated/0/Music/Rock/Thunder.mp3
#EXTINF:210,Ghost - Missing Track
Missing/GhostSong.mp3
http://stream.example.com/live.mp3`;

    const res = resolveM3uImport(rawM3u, library, 'fallback.m3u8');
    expect(res.isExtendedM3u).toBe(true);
    expect(res.suggestedName).toBe('Workout Mix');
    expect(res.matchedTracks.map((t) => t.id)).toEqual(['10', '11']);
    expect(res.skippedDuplicates).toBe(1);
    expect(res.unresolvedEntries.length).toBe(1);
    expect(res.unresolvedEntries[0].displayLabel).toBe('Ghost - Missing Track');
    expect(res.warnings.length).toBe(1); // Skipped HTTP stream
  });

  it('should export playlist in UTF-8 #EXTM3U with portable paths and zero private sandbox paths', () => {
    const summary = exportPlaylistToM3u('My Mix', library);
    expect(summary.trackCount).toBe(2);
    expect(summary.suggestedFileName).toBe('my_mix.m3u8');
    expect(summary.content).toContain('#EXTM3U');
    expect(summary.content).toContain('#PLAYLIST:My Mix');
    expect(summary.content).toContain('#EXTINF:187,Imagine - Thunder');
    expect(summary.content).toContain('Music/Rock/Thunder.mp3');
    expect(summary.content).not.toContain('/storage/emulated/0/');
    expect(summary.content).not.toContain('/data/user/');

    // Round-trip re-parse resolves cleanly
    const parsedBack = parseM3uContent(summary.content);
    expect(parsedBack.entries.length).toBe(2);
    expect(resolveM3uImport(summary.content, library).matchedTracks.length).toBe(2);
  });
});
