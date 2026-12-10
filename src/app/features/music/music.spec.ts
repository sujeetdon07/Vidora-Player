import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Music } from './music';

describe('Music Component', () => {
  let component: Music;
  let fixture: ComponentFixture<Music>;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Music],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(Music);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    component.closeNowPlaying();
  });

  it('should create music player component with home dashboard tab active by default', () => {
    expect(component).toBeTruthy();
    expect(component.activeTab()).toBe('home');
  });

  it('should slide between music tabs, track direction, and exclusively highlight the active tab', () => {
    component.musicService.hasPermission.set(true);
    fixture.detectChanges();

    const getActiveTabAttr = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.music-tabs-bar .tab-chip.active')).map((el: any) =>
        el.getAttribute('data-music-tab')
      );

    expect(getActiveTabAttr()).toEqual(['home']);

    component.switchTab('songs');
    fixture.detectChanges();
    expect(component.activeTab()).toBe('songs');
    expect(component.slideDirection()).toBe('left');
    expect(getActiveTabAttr()).toEqual(['songs']);

    component.switchTab('albums');
    fixture.detectChanges();
    expect(component.activeTab()).toBe('albums');
    expect(getActiveTabAttr()).toEqual(['albums']);

    component.switchTab('home');
    fixture.detectChanges();
    expect(component.activeTab()).toBe('home');
    expect(component.slideDirection()).toBe('right');
    expect(getActiveTabAttr()).toEqual(['home']);
  });

  it('should start 10-second native ad timer when opening Now Playing and clear on close', () => {
    component.musicService.currentTrack.set({
      id: 't1',
      title: 'Test Track',
      artist: 'Artist',
      album: 'Album',
      albumId: 1,
      duration: 180,
      size: 4096,
      mimeType: 'audio/mpeg',
      uri: 'content://audio/1',
      path: '/music/test.mp3',
      folderName: 'Music',
      folderPath: '/music',
      dateAdded: Date.now(),
    });

    component.openNowPlaying();
    expect(component.nowPlayingOpen()).toBe(true);
    expect(component.npAdTimerActive()).toBe(true);
    expect(component.npAdSecondsLeft()).toBe(10);

    component.closeNowPlaying();
    expect(component.nowPlayingOpen()).toBe(false);
    expect(component.npAdTimerActive()).toBe(false);
    expect(component.npAdSecondsLeft()).toBe(0);
  });

  it('should format track durations and toggle favorites cleanly', () => {
    expect(component.formatDuration(125)).toBe('2:05');
    expect(component.formatDuration(3665)).toBe('1:01:05');

    component.toggleFavorite('track_1');
    expect(component.musicService.isFavorite('track_1')).toBe(true);
    component.toggleFavorite('track_1');
    expect(component.musicService.isFavorite('track_1')).toBe(false);
  });

  it('should open, update, and reset the Music Equalizer Pro sheet cleanly', async () => {
    await component.openEqualizer();
    expect(component.eqOpen()).toBe(true);
    expect(component.equalizerData()?.bands.length).toBe(10);

    await component.toggleEqualizerEnabled();
    expect(component.equalizerData()?.enabled).toBe(true);

    await component.onBandChange(0, 400);
    expect(component.equalizerData()?.bands[0].level).toBe(400);
    expect(component.musicService.dspState().presetName).toBe('Custom');

    await component.selectDspPreset('Rock');
    expect(component.musicService.dspState().presetName).toBe('Rock');

    await component.resetEqualizer();
    expect(component.equalizerData()?.enabled).toBe(false);
    expect(component.equalizerData()?.bassBoost).toBe(0);
    expect(component.equalizerData()?.bands[0].level).toBe(0);
    expect(component.musicService.dspState().presetName).toBe('Flat');
  });

  it('should switch DSP sub-tabs and adjust speed, pitch, mono, and balance cleanly', async () => {
    await component.openEqualizer('playback');
    expect(component.eqSubTab()).toBe('playback');

    await component.setSpeedPreset(1.75);
    expect(component.musicService.playbackSpeed()).toBe(1.75);
    expect(component.musicService.playbackPitch()).toBe(1.0);

    await component.resetPitch();
    expect(component.musicService.playbackPitch()).toBe(1.0);

    await component.toggleMonoAudio();
    expect(component.musicService.dspState().monoEnabled).toBe(true);
    expect(component.formatBalanceLabel(-0.5)).toBe('50% L');
    expect(component.formatBalanceLabel(0)).toBe('Center');
  });

  it('should support multi-select bulk favorites, queue append, sorting, remaining time toggle, and lyrics sheet (Phase 3)', async () => {
    const t1 = {
      id: 's1',
      title: 'Zebra Song',
      artist: 'Artist A',
      album: 'Album X',
      albumId: 10,
      duration: 200,
      size: 1024,
      mimeType: 'audio/mpeg',
      uri: 'content://audio/s1',
      path: '/music/s1.mp3',
      folderName: 'Music',
      folderPath: '/music',
      dateAdded: 2000,
      genre: 'Rock',
    };
    const t2 = {
      id: 's2',
      title: 'Alpha Song',
      artist: 'Artist B',
      album: 'Album X',
      albumId: 10,
      duration: 20,
      size: 512,
      mimeType: 'audio/flac',
      uri: 'content://audio/s2',
      path: '/music/s2.flac',
      folderName: 'Music',
      folderPath: '/music',
      dateAdded: 3000,
      genre: 'Jazz',
    };

    component.musicService.tracks.set([t1, t2]);
    component.switchTab('songs');

    // Genres tab becomes visible only when genre metadata exists
    expect(component.visibleTabs()).toContain('genres');

    // Default Title A-Z sorting puts Alpha first
    expect(component.filteredSongs().map((t) => t.id)).toEqual(['s2', 's1']);

    // Filter out short clips (< 30s) excludes s2 (20s)
    component.toggleHideShortClips();
    expect(component.filteredSongs().map((t) => t.id)).toEqual(['s1']);
    component.toggleHideShortClips();

    // Multi-select & bulk favorite/queue
    component.enterSelectionMode(t1);
    component.toggleTrackSelection(t2);
    expect(component.selectedCount()).toBe(2);

    component.bulkToggleFavorites();
    expect(component.musicService.isFavorite('s1')).toBe(true);
    expect(component.musicService.isFavorite('s2')).toBe(true);
    expect(component.selectionMode()).toBe(false);

    component.enterSelectionMode(t1);
    await component.bulkAddToQueue();
    expect(component.musicService.queue().some((q) => q.id === 's1')).toBe(true);

    // Remaining time toggle & lyrics sheet
    component.musicService.currentTrack.set(t1);
    component.musicService.duration.set(200);
    component.musicService.position.set(50);
    expect(component.showRemainingTime()).toBe(false);
    component.toggleRemainingTime();
    expect(component.showRemainingTime()).toBe(true);
    expect(component.getRemainingTimeLabel()).toBe('-2:30');

    component.openLyricsSheet();
    expect(component.lyricsOpen()).toBe(true);
    component.lyricsOpen.set(false);
  });

  it('should synchronize lyrics on track switch, seek from lyric line with offset, and manage queue actions cleanly (Phase 4)', async () => {
    const t1 = {
      id: 'q1',
      title: 'First Song',
      artist: 'Artist 1',
      album: 'Album 1',
      albumId: 1,
      duration: 180,
      size: 2048,
      mimeType: 'audio/mpeg',
      uri: 'content://audio/q1',
      path: '/music/q1.mp3',
      folderName: 'Music',
      folderPath: '/music',
      dateAdded: 1000,
    };
    const t2 = {
      id: 'q2',
      title: 'Second Song',
      artist: 'Artist 2',
      album: 'Album 1',
      albumId: 1,
      duration: 210,
      size: 2048,
      mimeType: 'audio/mpeg',
      uri: 'content://audio/q2',
      path: '/music/q2.mp3',
      folderName: 'Music',
      folderPath: '/music',
      dateAdded: 2000,
    };

    component.musicService.tracks.set([t1, t2]);
    await component.lyricsService.importLyricsText(
      'q1',
      `[00:10.00]Line One\n[00:20.00]Line Two`
    );
    await component.lyricsService.importLyricsText(
      'q2',
      `[00:05.00]Track Two Start`
    );

    await component.playTrack(t1, [t1, t2]);
    component.openLyricsSheet();
    await Promise.resolve();
    await Promise.resolve();

    expect(component.lyricsOpen()).toBe(true);
    expect(component.activeLyrics()?.trackId).toBe('q1');

    // Sync offset +500ms & position 19.5s hits index 1 ("Line Two")
    component.lyricsService.setTrackOffsetMs('q1', 500);
    component.musicService.position.set(19.5);
    expect(component.activeLyricIndex()).toBe(1);

    // Seeking from Line Two compensates offset (20.0s - 0.5s = 19.5s)
    await component.seekToLyricLine({ timeMs: 20000, text: 'Line Two' });
    expect(component.musicService.position()).toBe(19.5);

    // Switching tracks while lyrics remain open swaps active lyrics automatically
    await component.musicService.skipToQueueIndex(1);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    expect(component.musicService.currentTrack()?.id).toBe('q2');

    // Queue Power Tools: Save queue, confirm Clear Queue, and load Playlist back
    component.openNowPlaying();
    component.queueOpen.set(true);
    component.openSaveQueuePlaylist();
    component.saveQueuePlaylistName.set('Phase 4 Mix');
    component.confirmSaveQueuePlaylist();
    expect(component.musicService.playlists().some((p) => p.name === 'Phase 4 Mix')).toBe(true);

    component.openClearQueueConfirm();
    expect(component.clearQueueConfirmOpen()).toBe(true);
    await component.confirmClearQueue();
    expect(component.musicService.queue().length).toBe(0);
    expect(component.nowPlayingOpen()).toBe(true);

    const saved = component.musicService.playlists().find((p) => p.name === 'Phase 4 Mix')!;
    await component.loadPlaylistIntoQueueFromModal(saved);
    expect(component.musicService.queue().length).toBe(2);
    expect(component.musicService.currentTrack()?.id).toBe('q1');
  });

  it('should route grantPermission to App Settings when audio permission is permanently denied', async () => {
    component.musicService.hasPermission.set(false);
    component.musicService.permissionPermanentlyDenied.set(true);
    fixture.detectChanges();

    const btn = fixture.nativeElement.querySelector('.grant-music-btn');
    expect(btn?.textContent).toContain('Open App Settings');

    const settingsSpy = vi.spyOn(component.musicService, 'openAudioAppSettings').mockResolvedValue();
    await component.grantPermission();
    expect(settingsSpy).toHaveBeenCalledTimes(1);
  });
});
