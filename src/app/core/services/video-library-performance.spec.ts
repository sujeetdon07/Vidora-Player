import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LibraryService, VideoScanner } from './library';
import { findSubtitleCueAt, SubtitleCue } from './subtitle';
import { AdMobService } from './admob';
import { Library } from '../../features/library/library';
import { Video } from '../models/video';
import { Capacitor } from '@capacitor/core';

function buildSyntheticVideos(count: number): Video[] {
  const videos: Video[] = new Array(count);
  const baseTs = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const folderIdx = i % 24;
    videos[i] = {
      id: `syn_vid_${i}`,
      title: `Episode ${(count - i).toString()} Clip ${(i % 50) + 1}`,
      src: `content://media/external/video/media/${i + 1}`,
      nativeUri: `content://media/external/video/media/${i + 1}`,
      filePath: `/storage/emulated/0/Movies/Folder_${folderIdx}/ep_${i}.mp4`,
      folderName: `Folder_${folderIdx}`,
      folderPath: `/storage/emulated/0/Movies/Folder_${folderIdx}`,
      category: `Folder_${folderIdx}`,
      duration: 90 + (i % 3600),
      size: 12_000_000 + (i % 50) * 1_000_000,
      width: i % 3 === 0 ? 1920 : 1280,
      height: i % 3 === 0 ? 1080 : 720,
      dateAdded: baseTs + i * 1000,
      dateModified: baseTs + i * 1000,
      thumbnail: `https://localhost/_capacitor_file_/thumb_${i}.jpg`,
    };
  }
  return videos;
}

describe('Phase 8 Video & App Performance Suite', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should benchmark folder grouping, cached collator sorting, and search across 500..10000 videos', () => {
    const sizes = [500, 2000, 5000, 10000];
    const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const results: Record<string, Record<string, number>> = {};

    for (const n of sizes) {
      const videos = buildSyntheticVideos(n);

      const tGroup0 = performance.now();
      const folderMap = new Map<string, Video[]>();
      for (const v of videos) {
        const key = v.folderName || 'Other';
        let arr = folderMap.get(key);
        if (!arr) {
          arr = [];
          folderMap.set(key, arr);
        }
        arr.push(v);
      }
      const folders = Array.from(folderMap.entries()).sort((a, b) => naturalCollator.compare(a[0], b[0]));
      const groupMs = performance.now() - tGroup0;

      const tSort0 = performance.now();
      const sorted = [...videos].sort((a, b) => naturalCollator.compare(a.title, b.title));
      const sortMs = performance.now() - tSort0;

      const tSearch0 = performance.now();
      const hits = videos.filter((v) => v.title.toLowerCase().includes('clip 10'));
      const searchMs = performance.now() - tSearch0;

      results[String(n)] = {
        groupMs: Number(groupMs.toFixed(2)),
        sortMs: Number(sortMs.toFixed(2)),
        searchMs: Number(searchMs.toFixed(2)),
        folders: folders.length,
        sortedCount: sorted.length,
        hits: hits.length,
      };
    }

    console.log('PHASE8_VIDEO_BENCHMARK:', JSON.stringify(results));
    expect(results['5000']['folders']).toBe(24);
    expect(results['5000']['sortedCount']).toBe(5000);
    expect(results['10000']['sortMs']).toBeLessThan(1500);
    expect(results['10000']['groupMs']).toBeLessThan(200);
  });

  it('should resolve subtitle cues via O(log N) binary search accurately and fast', () => {
    const cues: SubtitleCue[] = [];
    for (let i = 0; i < 5000; i++) {
      cues.push({
        start: i * 2,
        end: i * 2 + 1.5,
        text: `Line ${i}`,
      });
    }

    expect(findSubtitleCueAt([], 10)).toBeNull();
    expect(findSubtitleCueAt(cues, -1)).toBeNull();
    expect(findSubtitleCueAt(cues, 1.75)).toBeNull();
    expect(findSubtitleCueAt(cues, 0)?.text).toBe('Line 0');
    expect(findSubtitleCueAt(cues, 2000.5)?.text).toBe('Line 1000');
    expect(findSubtitleCueAt(cues, 9998.5)?.text).toBe('Line 4999');

    // Overlapping cues must match Array.find semantics (earliest-starting cue wins)
    const overlapping: SubtitleCue[] = [
      { start: 10, end: 20, text: 'First overlapping' },
      { start: 12, end: 18, text: 'Second overlapping' },
    ];
    expect(findSubtitleCueAt(overlapping, 14)?.text).toBe('First overlapping');

    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) {
      findSubtitleCueAt(cues, (i * 4.7) % 10000);
    }
    const elapsed = performance.now() - t0;
    console.log('PHASE8_SUBTITLE_BINARY_SEARCH_2000_LOOKUPS_MS:', elapsed.toFixed(3));
    expect(elapsed).toBeLessThan(50);
  });

  it('should skip redundant automatic Library scans during cooldown unless forced', async () => {
    const getPlatformSpy = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const isNativeSpy = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

    try {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({});
      const lib = TestBed.inject(LibraryService);
      const scanSpy = vi.spyOn(lib as any, 'fetchNativeVideos').mockResolvedValue({
        videos: [
          {
            id: '101',
            name: 'sample.mp4',
            uri: 'content://media/external/video/media/101',
            duration: 120000,
            size: 5_000_000,
            width: 1920,
            height: 1080,
            mimeType: 'video/mp4',
            folderName: 'Camera',
            folderPath: '/storage/emulated/0/DCIM/Camera',
          },
        ],
        count: 1,
      });

      await lib.scanDeviceVideos(true);
      expect(scanSpy).toHaveBeenCalledTimes(1);
      expect(lib.libraryVideos().length).toBe(1);

      // Cooldown should skip immediate duplicate automatic scan
      await lib.scanDeviceVideos(false);
      expect(scanSpy).toHaveBeenCalledTimes(1);

      // Explicit manual force scan bypasses cooldown
      await lib.scanDeviceVideos(true);
      expect(scanSpy).toHaveBeenCalledTimes(2);
    } finally {
      getPlatformSpy.mockRestore();
      isNativeSpy.mockRestore();
    }
  });

  it('should debounce search input in Library component and clear immediately on empty query', () => {
    vi.useFakeTimers();
    try {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [Library],
        providers: [provideRouter([])],
      });
      const fixture = TestBed.createComponent(Library);
      const component = fixture.componentInstance;
      fixture.detectChanges();

      component.onSearch({ target: { value: 'bat' } } as unknown as Event);
      component.onSearch({ target: { value: 'batman' } } as unknown as Event);
      expect(component.searchQuery()).toBe('');

      vi.advanceTimersByTime(150);
      expect(component.searchQuery()).toBe('batman');

      component.onSearch({ target: { value: '' } } as unknown as Event);
      expect(component.searchQuery()).toBe('');
      fixture.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('should clean up AdMobService timers and observers on destroy', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const admob = TestBed.inject(AdMobService);

    admob.setOverlayActive('test-modal', true);
    expect(admob.isAnyOverlayActive()).toBe(true);
    admob.setOverlayActive('test-modal', false);
    expect(admob.isAnyOverlayActive()).toBe(false);

    expect(() => admob.ngOnDestroy()).not.toThrow();
  });
});
