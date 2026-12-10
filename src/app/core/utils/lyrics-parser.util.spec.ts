import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import {
  LYRICS_PRIORITY_ORDER,
  findActiveLyricIndex,
  parseLyricsText,
} from './lyrics-parser.util';
import { MusicLyricsService } from '../services/music-lyrics.service';
import { MusicTrack } from '../services/music-player.service';

const makeTrack = (id: string): MusicTrack => ({
  id,
  title: `Track ${id}`,
  fileName: `track_${id}.mp3`,
  artist: `Artist ${id}`,
  album: `Album ${id}`,
  albumId: 1,
  duration: 210,
  size: 2048000,
  mimeType: 'audio/mpeg',
  uri: `content://media/external/audio/media/${id}`,
  path: `/storage/emulated/0/Music/track_${id}.mp3`,
  folderName: 'Music',
  folderPath: '/storage/emulated/0/Music',
  dateAdded: 1700000000000,
});

describe('Lyrics Parser & Sync Engine (Phase 4)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should parse valid LRC timestamps and metadata tags cleanly', () => {
    const raw = `\uFEFF[ti:Sunrise]
[ar:Choir]
[al:Dawn]
[offset:500]
[00:02.50]First line
[00:10.000]Second line
[01:02:03.10]Hour line`;

    const parsed = parseLyricsText(raw);
    expect(parsed.hasTimestamps).toBe(true);
    expect(parsed.metadata.title).toBe('Sunrise');
    expect(parsed.metadata.artist).toBe('Choir');
    expect(parsed.metadata.album).toBe('Dawn');
    expect(parsed.metadata.offsetMs).toBe(500);
    expect(parsed.lines.length).toBe(3);
    expect(parsed.lines[0]).toEqual({ timeMs: 2500, text: 'First line' });
    expect(parsed.lines[1]).toEqual({ timeMs: 10000, text: 'Second line' });
    expect(parsed.lines[2]).toEqual({ timeMs: 3723100, text: 'Hour line' });
  });

  it('should expand multiple timestamps on a single line and sort ascending', () => {
    const raw = `[00:30.00][00:05.00]Chorus Hook
[00:15.25]Verse One`;

    const parsed = parseLyricsText(raw);
    expect(parsed.hasTimestamps).toBe(true);
    expect(parsed.lines.map((l) => l.timeMs)).toEqual([5000, 15250, 30000]);
    expect(parsed.lines[0].text).toBe('Chorus Hook');
    expect(parsed.lines[2].text).toBe('Chorus Hook');
  });

  it('should apply LRC offset and user offset cleanly during binary search', () => {
    const parsed = parseLyricsText(`[offset:500]
[00:10.00]Line A
[00:20.00]Line B`);

    expect(findActiveLyricIndex(parsed.lines, 9400, parsed.metadata.offsetMs)).toBe(-1);
    // 9500 + 500 = 10000 -> hits Line A
    expect(findActiveLyricIndex(parsed.lines, 9500, parsed.metadata.offsetMs)).toBe(0);
    // With extra +500ms user offset at 19000ms -> 20000ms -> hits Line B
    expect(findActiveLyricIndex(parsed.lines, 19000, parsed.metadata.offsetMs + 500)).toBe(1);
  });

  it('should safely handle malformed LRC lines and empty inputs without throwing', () => {
    const malformed = `[99:99.99]Out of range seconds
[bad:timestamp]Still text
[offset:notanumber]
[ti:]
Just normal text line`;

    const parsedMalformed = parseLyricsText(malformed);
    expect(parsedMalformed.hasTimestamps).toBe(false);
    expect(parsedMalformed.metadata.offsetMs).toBe(0);
    expect(parsedMalformed.lines.some((l) => l.text === 'Just normal text line')).toBe(true);

    const empty = parseLyricsText('   \n\r\t  ');
    expect(empty.hasTimestamps).toBe(false);
    expect(empty.lines).toEqual([]);
  });

  it('should support plain-text lyrics without timestamps', () => {
    const parsed = parseLyricsText(`Verse one line one\nVerse one line two\nChorus`);
    expect(parsed.hasTimestamps).toBe(false);
    expect(parsed.lines.length).toBe(3);
    expect(parsed.lines[0]).toEqual({ timeMs: null, text: 'Verse one line one' });
    expect(findActiveLyricIndex(parsed.lines, 5000)).toBe(-1);
  });

  it('should enforce predictable source priority (imported > embedded > lrc_sidecar > none) and persist imports/offsets', async () => {
    expect(LYRICS_PRIORITY_ORDER).toEqual(['imported', 'embedded', 'lrc_sidecar', 'none']);

    TestBed.configureTestingModule({});
    const lyricsService = TestBed.inject(MusicLyricsService);
    const track = makeTrack('p4_1');

    // Missing lyrics -> 'none'
    const noneRes = await lyricsService.loadLyricsForTrack(track);
    expect(noneRes.source).toBe('none');
    expect(noneRes.parsed.lines.length).toBe(0);

    // Sidecar fallback when no embedded/imported
    const sidecarRes = await lyricsService.loadLyricsForTrack(track, {
      forceRefresh: true,
      webSidecarFallback: '[00:01.00]Sidecar line',
    });
    expect(sidecarRes.source).toBe('lrc_sidecar');
    expect(sidecarRes.parsed.lines[0].text).toBe('Sidecar line');

    // Embedded beats sidecar
    const embeddedRes = await lyricsService.loadLyricsForTrack(track, {
      forceRefresh: true,
      webEmbeddedFallback: '[00:02.00]Embedded line',
      webSidecarFallback: '[00:01.00]Sidecar line',
    });
    expect(embeddedRes.source).toBe('embedded');
    expect(embeddedRes.parsed.lines[0].text).toBe('Embedded line');

    // Imported beats embedded and persists in storage across service resets
    const importRes = await lyricsService.importLyricsText(track.id, '[00:03.00]Imported line');
    expect(importRes.success).toBe(true);
    expect(importRes.lyrics?.source).toBe('imported');

    lyricsService.nudgeTrackOffsetMs(track.id, 400);
    expect(lyricsService.getTrackOffsetMs(track.id)).toBe(400);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const freshService = TestBed.inject(MusicLyricsService);
    const restoredImport = await freshService.loadLyricsForTrack(track, {
      webEmbeddedFallback: '[00:02.00]Embedded line',
    });
    expect(restoredImport.source).toBe('imported');
    expect(restoredImport.parsed.lines[0].text).toBe('Imported line');
    expect(freshService.getTrackOffsetMs(track.id)).toBe(400);

    // Removing imported falls back cleanly
    const afterRemove = await freshService.removeImportedLyrics(track);
    expect(afterRemove.source).toBe('none');
  });
});
