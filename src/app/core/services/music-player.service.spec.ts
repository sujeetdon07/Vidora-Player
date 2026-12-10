import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MUSIC_EQ_PRESETS, MusicPlayerService, MusicTrack } from './music-player.service';

const makeTrack = (id: string, overrides: Partial<MusicTrack> = {}): MusicTrack => ({
  id,
  title: `Track ${id}`,
  fileName: `track_${id}.mp3`,
  artist: `Artist ${id}`,
  album: `Album ${id}`,
  albumId: Number(id) || 1,
  duration: 210,
  size: 4096000,
  mimeType: 'audio/mpeg',
  uri: `content://media/external/audio/media/${id}`,
  path: `/storage/emulated/0/Music/track_${id}.mp3`,
  folderName: 'Music',
  folderPath: '/storage/emulated/0/Music',
  dateAdded: 1700000000000,
  ...overrides,
});

describe('MusicPlayerService (Phase 1 Reliability & Persistence)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should create and default autoResumeOnLaunch to false', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);
    expect(service).toBeTruthy();
    expect(service.autoResumeOnLaunch()).toBe(false);
    expect(service.sleepTimerMode()).toBe('off');
    expect(service.playbackPitch()).toBe(1.0);
  });

  it('should preserve existing favorites and playlists and recover gracefully from corrupted storage', () => {
    localStorage.setItem('chaupal_music_favorites_v1', JSON.stringify(['101', 123, '202']));
    localStorage.setItem(
      'chaupal_music_playlists_v1',
      JSON.stringify([
        { id: 'pl-1', name: 'Roadtrip', tracks: [makeTrack('101')], createdAt: 1000 },
        { broken: true },
      ])
    );

    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    expect(service.isFavorite('101')).toBe(true);
    expect(service.isFavorite('202')).toBe(true);
    expect(service.favoriteIds().size).toBe(2);
    expect(service.playlists().length).toBe(1);
    expect(service.playlists()[0].name).toBe('Roadtrip');
  });

  it('should not crash on malformed JSON in localStorage', () => {
    localStorage.setItem('chaupal_music_favorites_v1', '{broken-json');
    localStorage.setItem('chaupal_music_playlists_v1', '{broken-json');
    localStorage.setItem('chaupal_music_settings_v1', '{broken-json');

    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    expect(service.favoriteIds().size).toBe(0);
    expect(service.playlists()).toEqual([]);
    expect(service.autoResumeOnLaunch()).toBe(false);
  });

  it('should update artworkCache in O(1) without mutating or recomputing tracks, folders, albums, or artists arrays', () => {
    vi.useFakeTimers();
    try {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const t1 = makeTrack('1');
      const t2 = makeTrack('2');
      service.tracks.set([t1, t2]);

      const initialTracksRef = service.tracks();
      const initialAlbumsRef = service.albums();
      const initialFoldersRef = service.folders();
      const initialArtistsRef = service.artists();

      service.artworkCache.set({ '1': 'file:///cache/art_1.jpg' });

      expect(service.getTrackArtwork(t1)).toBe('file:///cache/art_1.jpg');
      expect(service.getAlbumArtwork(service.albums()[0])).toBe('file:///cache/art_1.jpg');
      expect(service.tracks()).toBe(initialTracksRef);
      expect(service.albums()).toBe(initialAlbumsRef);
      expect(service.folders()).toBe(initialFoldersRef);
      expect(service.artists()).toBe(initialArtistsRef);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should support sleep timer modes including duration, end_of_song, end_of_queue, and off', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    await service.setSleepTimer(25, 'duration');
    expect(service.sleepTimerMode()).toBe('duration');
    expect(service.sleepTimerSeconds()).toBe(25 * 60);

    await service.setSleepTimer(0, 'end_of_song');
    expect(service.sleepTimerMode()).toBe('end_of_song');
    expect(service.sleepTimerSeconds()).toBe(0);

    await service.setSleepTimer(0, 'end_of_queue');
    expect(service.sleepTimerMode()).toBe('end_of_queue');
    expect(service.sleepTimerSeconds()).toBe(0);

    await service.setSleepTimer(0, 'off');
    expect(service.sleepTimerMode()).toBe('off');
    expect(service.sleepTimerSeconds()).toBe(0);
  });

  it('should persist autoResumeOnLaunch setting separately from existing storage keys', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    await service.setAutoResumeOnLaunch(true);
    expect(service.autoResumeOnLaunch()).toBe(true);
    const saved = JSON.parse(localStorage.getItem('chaupal_music_settings_v1') || '{}');
    expect(saved.autoResumeOnLaunch).toBe(true);
  });

  it('should clear pendingNotificationRoute after consumption and increment openNowPlayingTrigger cleanly', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    service.pendingNotificationRoute.set('/music');
    expect(service.pendingNotificationRoute()).toBe('/music');
    service.clearPendingNotificationRoute();
    expect(service.pendingNotificationRoute()).toBeNull();

    const before = service.openNowPlayingTrigger();
    service.triggerOpenNowPlaying();
    expect(service.openNowPlayingTrigger()).toBe(before + 1);
  });

  it('should support 10-band EQ presets, band clamping, custom profiles, and default reset (Phase 2)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    expect(MUSIC_EQ_PRESETS.length).toBe(13);
    expect(service.dspState().bands.length).toBe(10);

    await service.applyEqPreset('Deep Bass');
    expect(service.dspState().eqEnabled).toBe(true);
    expect(service.dspState().presetName).toBe('Deep Bass');
    expect(service.dspState().preampDb).toBe(-2);
    expect(service.dspState().bands[0].level).toBe(700);

    await service.setBandLevel(3, 9999);
    expect(service.dspState().presetName).toBe('Custom');
    expect(service.dspState().bands[3].level).toBe(1200);

    const profile = await service.saveCustomEqProfile('Studio Night');
    expect(profile?.name).toBe('Studio Night');
    expect(service.dspState().customProfiles.length).toBe(1);

    await service.resetDspToDefault();
    expect(service.dspState().eqEnabled).toBe(false);
    expect(service.dspState().presetName).toBe('Flat');
    expect(service.dspState().bands.every((b) => b.level === 0)).toBe(true);
    expect(service.dspState().customProfiles.length).toBe(1);

    await service.loadCustomEqProfile(profile!);
    expect(service.dspState().eqEnabled).toBe(true);
    expect(service.dspState().bands[3].level).toBe(1200);

    await service.deleteCustomEqProfile(profile!.id);
    expect(service.dspState().customProfiles.length).toBe(0);
  });

  it('should keep playback speed and pitch completely independent (Phase 2)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    await service.setPlaybackSpeed(1.5);
    expect(service.playbackSpeed()).toBe(1.5);
    expect(service.playbackPitch()).toBe(1.0);

    await service.setPlaybackPitch(1.25);
    expect(service.playbackPitch()).toBe(1.25);
    expect(service.playbackSpeed()).toBe(1.5);
  });

  it('should guard virtualizer when unsupported and clamp skip intervals safely (Phase 2)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    await service.updateDspConfig({
      virtualizerEnabled: true,
      monoEnabled: true,
      balance: -0.5,
      replayGainMode: 'album',
      fadeInOutEnabled: true,
      crossfadeEnabled: true,
      crossfadeDurationSec: 6,
      skipBackwardSec: 15,
      skipForwardSec: 30,
    });

    // Virtualizer stays disabled when hardware HAL does not report support
    expect(service.dspState().virtualizerEnabled).toBe(false);
    expect(service.dspState().monoEnabled).toBe(true);
    expect(service.dspState().balance).toBe(-0.5);
    expect(service.dspState().replayGainMode).toBe('album');
    expect(service.dspState().crossfadeDurationSec).toBe(6);

    service.duration.set(100);
    service.position.set(10);
    await service.skipForward();
    expect(service.position()).toBe(40);
    await service.skipBackward();
    expect(service.position()).toBe(25);
    await service.skipBackward();
    await service.skipBackward();
    expect(service.position()).toBe(0);
  });

  it('should reset visualizer spectrum and waveform arrays when UI is hidden (Phase 2)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);
    service.visualizerSpectrum.set(new Array(16).fill(80));
    service.visualizerWaveform.set(new Array(32).fill(50));

    await service.setVisualizerUiVisible(false);
    expect(service.visualizerSpectrum().every((v) => v === 0)).toBe(true);
    expect(service.visualizerWaveform().every((v) => v === 0)).toBe(true);
  });

  it('should track real play counts/recent plays, detect compilations, sort/filter non-mutatingly, and batch playlists (Phase 3)', async () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);

    const a = makeTrack('a', {
      title: 'Bravo',
      artist: 'Artist One',
      album: 'Mega Hits',
      albumId: 99,
      duration: 180,
      year: 2022,
      trackNumber: 2,
      genre: 'Pop',
    });
    const b = makeTrack('b', {
      title: 'Alpha',
      artist: 'Artist Two',
      album: 'Mega Hits',
      albumId: 99,
      duration: 240,
      year: 2022,
      trackNumber: 1,
      genre: '',
    });

    service.tracks.set([a, b]);

    // Before playing anything, history & most-played must remain empty (never fabricated)
    expect(service.recentlyPlayedTracks().length).toBe(0);
    expect(service.mostPlayedTracks().length).toBe(0);

    // Compilation album detection
    expect(service.albums().length).toBe(1);
    expect(service.albums()[0].isCompilation).toBe(true);
    expect(service.albums()[0].artist).toBe('Various Artists');
    expect(service.albums()[0].year).toBe(2022);

    // Genre computed only includes non-empty reliable genre tracks
    expect(service.genres().length).toBe(1);
    expect(service.genres()[0].name).toBe('Pop');

    // Phase 5: loading track at 0s does not immediately increment play count; meaningful playback threshold counts once
    await service.playTrack(a, [a, b]);
    expect(service.getTrackPlayCount('a')).toBe(0);

    let nowMs = 10_000;
    for (let i = 0; i < 6; i++) {
      nowMs += 2000;
      service.analyticsService.onPlaybackSample({
        track: a,
        isPlaying: true,
        positionSec: (i + 1) * 2,
        durationSec: a.duration,
        sessionToken: 1,
        nowMs,
      });
    }
    (service as unknown as { syncSignalsFromAnalytics: () => void }).syncSignalsFromAnalytics();
    expect(service.recentlyPlayedTracks()[0].id).toBe('a');
    expect(service.mostPlayedTracks()[0].id).toBe('a');
    expect(service.getTrackPlayCount('a')).toBe(1);

    // Append to queue preserves existing queue & adds tracks
    await service.addToQueue([b]);
    expect(service.queue().length).toBe(3);

    // Non-mutating sort by trackNumber puts track b (#1) before a (#2)
    service.setSortFilter({ sortBy: 'trackNumber', sortDirection: 'asc' });
    const sorted = service.sortAndFilterTracks(service.tracks(), true);
    expect(sorted.map((t) => t.id)).toEqual(['b', 'a']);
    expect(service.tracks().map((t) => t.id)).toEqual(['a', 'b']);

    // Batch playlist operations
    const pl = service.createPlaylist('Gym');
    expect(pl).toBeTruthy();
    const added = service.addTracksToPlaylist(pl!.id, [a, b, a]);
    expect(added).toBe(2);
    expect(service.playlists().find((p) => p.id === pl!.id)?.tracks.length).toBe(2);

    service.clearPlaylist(pl!.id);
    expect(service.playlists().find((p) => p.id === pl!.id)?.tracks.length).toBe(0);
  });

  it('should snap position and progressPercent to 100% when native playback reaches STATE_ENDED (4)', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(MusicPlayerService);
    const track = makeTrack('end1', { duration: 194.23 });
    service.tracks.set([track]);
    service.queue.set([track]);

    (service as unknown as { applyNativeState: (s: Record<string, unknown>) => void }).applyNativeState({
      isPlaying: false,
      playbackState: 4,
      position: 193.8,
      duration: 194.23,
      currentIndex: 0,
      trackId: 'end1',
      shuffleEnabled: true,
      repeatMode: 'off',
      playbackSpeed: 1.0,
      playbackPitch: 1.0,
      sleepTimerMode: 'off',
      sleepTimerRemainingSeconds: 0,
    });

    expect(service.position()).toBe(194.23);
    expect(service.progressPercent()).toBe(100);
  });

  describe('Phase 4 Queue Power Tools & Consistency', () => {
    it('should insert tracks with playNext without interrupting the active track', async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const t1 = makeTrack('1');
      const t2 = makeTrack('2');
      const t3 = makeTrack('3');

      await service.playTrack(t1, [t1, t2]);
      expect(service.currentIndex()).toBe(0);

      const inserted = await service.playNext([t3]);
      expect(inserted).toBe(1);
      expect(service.queue().map((t) => t.id)).toEqual(['1', '3', '2']);
      expect(service.currentTrack()?.id).toBe('1');
      expect(service.currentIndex()).toBe(0);
    });

    it('should adjust currentIndex safely when removing tracks before, after, or at the active index', async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const tracks = [makeTrack('1'), makeTrack('2'), makeTrack('3'), makeTrack('4')];
      await service.playTrack(tracks[2], tracks); // current = index 2 (track 3)
      expect(service.currentIndex()).toBe(2);

      // Remove track before currentIndex (index 0) -> currentIndex shifts from 2 to 1 cleanly
      await service.removeFromQueue(0);
      expect(service.queue().map((t) => t.id)).toEqual(['2', '3', '4']);
      expect(service.currentTrack()?.id).toBe('3');
      expect(service.currentIndex()).toBe(1);

      // Remove upcoming track after currentIndex (index 2 -> track 4) -> currentIndex stays 1
      await service.removeFromQueue(2);
      expect(service.queue().map((t) => t.id)).toEqual(['2', '3']);
      expect(service.currentTrack()?.id).toBe('3');
      expect(service.currentIndex()).toBe(1);

      // Remove currently playing tail track (index 1 -> track 3) -> falls predictably to index 0 (track 2)
      await service.removeFromQueue(1);
      expect(service.queue().map((t) => t.id)).toEqual(['2']);
      expect(service.currentTrack()?.id).toBe('2');
      expect(service.currentIndex()).toBe(0);
    });

    it('should preserve currently playing track identity when reordering before, after, or moving active track', async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const tracks = [makeTrack('1'), makeTrack('2'), makeTrack('3'), makeTrack('4')];
      await service.playTrack(tracks[1], tracks); // playing '2' at index 1

      // Move after->before current index: index 3 ('4') to index 0 -> currentIndex shifts 1 -> 2
      await service.moveQueueItem(3, 0);
      expect(service.queue().map((t) => t.id)).toEqual(['4', '1', '2', '3']);
      expect(service.currentTrack()?.id).toBe('2');
      expect(service.currentIndex()).toBe(2);

      // Move before->after current index: index 0 ('4') to index 3 -> currentIndex shifts 2 -> 1
      await service.moveQueueItem(0, 3);
      expect(service.queue().map((t) => t.id)).toEqual(['1', '2', '3', '4']);
      expect(service.currentTrack()?.id).toBe('2');
      expect(service.currentIndex()).toBe(1);

      // Move active track itself from index 1 to index 3
      await service.moveQueueItem(1, 3);
      expect(service.queue().map((t) => t.id)).toEqual(['1', '3', '4', '2']);
      expect(service.currentTrack()?.id).toBe('2');
      expect(service.currentIndex()).toBe(3);
    });

    it('should support duplicate tracks in queue and match exact currentIndex on native state updates', async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const a = makeTrack('dup');
      const b = makeTrack('mid');

      await service.playTrack(a, [a, b]);
      await service.addToQueue([a]);
      expect(service.queue().map((t) => t.id)).toEqual(['dup', 'mid', 'dup']);

      (service as unknown as { applyNativeState: (s: Record<string, unknown>) => void }).applyNativeState({
        isPlaying: true,
        playbackState: 3,
        position: 12,
        duration: 210,
        currentIndex: 2,
        trackId: 'dup',
        shuffleEnabled: false,
        repeatMode: 'off',
        playbackSpeed: 1.0,
        sleepTimerRemainingSeconds: 0,
      });

      expect(service.currentIndex()).toBe(2);
      expect(service.currentTrack()?.id).toBe('dup');
    });

    it('should clear queue, save current queue as playlist, load playlist into queue, and handle large 500-track queues cleanly', async () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const largeQueue = Array.from({ length: 500 }, (_, i) => makeTrack(`big_${i}`));

      await service.playTrack(largeQueue[0], largeQueue);
      expect(service.queue().length).toBe(500);

      await service.moveQueueItem(499, 1);
      expect(service.queue()[1].id).toBe('big_499');

      const savedPlaylist = service.saveCurrentQueueAsPlaylist('Mega 500 Mix');
      expect(savedPlaylist).toBeTruthy();
      expect(savedPlaylist?.tracks.length).toBe(500);

      await service.clearQueue();
      expect(service.queue().length).toBe(0);
      expect(service.currentTrack()).toBeNull();
      expect(service.currentIndex()).toBe(-1);
      expect(service.isPlaying()).toBe(false);

      await service.loadPlaylistIntoQueue(savedPlaylist!, 10, true);
      expect(service.queue().length).toBe(500);
      expect(service.currentIndex()).toBe(10);
      expect(service.currentTrack()?.id).toBe('big_9');
      expect(service.isPlaying()).toBe(true);
    });
  });

  describe('Phase 6 (Widgets & Android Auto Session Synchronization)', () => {
    it('should synchronize active track, queue state, shuffle, repeat, and speed without double-counting plays on restore', () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      const t1 = makeTrack('10', { artworkSrc: '' });
      const t2 = makeTrack('20', { title: 'Road Track' });
      service.tracks.set([t1, t2]);
      service.queue.set([t1, t2]);

      const applyState = (service as unknown as {
        applyNativeState: (s: Record<string, unknown>, isRestore?: boolean) => void;
      }).applyNativeState.bind(service);

      // Simulate restored session from widget / Android Auto without stealing play-count analytics
      applyState(
        {
          isPlaying: true,
          playbackState: 3,
          position: 42,
          duration: 210,
          currentIndex: 1,
          trackId: '20',
          shuffleEnabled: true,
          repeatMode: 'all',
          playbackSpeed: 1.25,
          sleepTimerRemainingSeconds: 0,
          queueVersion: 3,
          queueCount: 2,
        },
        true
      );

      expect(service.currentTrack()?.id).toBe('20');
      expect(service.currentIndex()).toBe(1);
      expect(service.isPlaying()).toBe(true);
      expect(service.shuffleEnabled()).toBe(true);
      expect(service.repeatMode()).toBe('all');
      expect(service.playbackSpeed()).toBe(1.25);
      expect(service.getTrackPlayCount('20')).toBe(0);
    });

    it('should handle empty library and missing artwork gracefully during state sync', () => {
      TestBed.configureTestingModule({});
      const service = TestBed.inject(MusicPlayerService);
      service.tracks.set([]);
      service.queue.set([]);

      const applyState = (service as unknown as {
        applyNativeState: (s: Record<string, unknown>, isRestore?: boolean) => void;
      }).applyNativeState.bind(service);

      applyState({
        isPlaying: false,
        playbackState: 1,
        position: 0,
        duration: 0,
        currentIndex: -1,
        trackId: '',
        shuffleEnabled: false,
        repeatMode: 'off',
        playbackSpeed: 1.0,
        sleepTimerRemainingSeconds: 0,
      });

      expect(service.currentTrack()).toBeNull();
      expect(service.currentIndex()).toBe(-1);
      expect(service.isPlaying()).toBe(false);
    });
  });
});
