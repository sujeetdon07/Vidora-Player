import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MusicBackupService } from './music-backup.service';
import { MusicPlayerService, MusicTrack, createDefaultMusicDspState } from './music-player.service';

const makeTrack = (id: string, overrides: Partial<MusicTrack> = {}): MusicTrack => ({
  id,
  title: `Track ${id}`,
  fileName: `track_${id}.mp3`,
  artist: `Artist ${id}`,
  album: `Album ${id}`,
  albumId: Number(id) || 1,
  duration: 210,
  size: 4000000,
  mimeType: 'audio/mpeg',
  uri: `content://media/external/audio/media/${id}`,
  path: `/storage/emulated/0/Music/track_${id}.mp3`,
  folderName: 'Music',
  folderPath: '/storage/emulated/0/Music',
  dateAdded: 1700000000000,
  ...overrides,
});

describe('MusicBackupService & Phase 5 Tag/Backup Integration', () => {
  let backupService: MusicBackupService;
  let playerService: MusicPlayerService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    backupService = TestBed.inject(MusicBackupService);
    playerService = TestBed.inject(MusicPlayerService);
  });

  it('should create valid manifest with checksum, reject tampered backups, and preview cleanly', async () => {
    const t1 = makeTrack('101');
    const built = await backupService.createBackupManifest({
      playlists: [{ id: 'pl1', name: 'Favorites Run', createdAt: 1000, tracks: [t1] }],
      smartPlaylists: [],
      favoriteIds: ['101'],
      favoriteTimestamps: { '101': 2000 },
      libraryTracks: [t1],
      settings: { autoResumeOnLaunch: true, dsp: createDefaultMusicDspState() },
      analytics: {
        totalListeningMs: 45_000,
        trackListeningMs: { '101': 45_000 },
        playCounts: { '101': 3 },
        lastPlayedMap: { '101': 2000 },
        historyEvents: [],
      },
      lyricsOffsets: { '101': 250 },
      importedLyrics: [{ trackId: '101', fileName: 'lyrics_101.lrc', content: '[00:01.00]Hello' }],
    });

    expect(built.manifest.format).toBe('vidovista-music-backup');
    expect(built.manifest.schemaVersion).toBe(1);
    expect(built.json).not.toContain('audioData');

    const previewOk = await backupService.validateAndPreviewBackup(built.json, [t1], ['Favorites Run']);
    expect(previewOk.valid).toBe(true);
    expect(previewOk.hashVerified).toBe(true);
    expect(previewOk.counts.duplicatePlaylistNames).toBe(1);
    expect(previewOk.counts.favoritesMatched).toBe(1);
    expect(previewOk.counts.importedLyrics).toBe(1);

    // Tamper payload -> integrity validation MUST fail
    const tamperedObj = JSON.parse(built.json);
    tamperedObj.payload.manualPlaylists[0].name = 'Hacked';
    const previewTampered = await backupService.validateAndPreviewBackup(
      JSON.stringify(tamperedObj),
      [t1],
      []
    );
    expect(previewTampered.valid).toBe(false);
    expect(previewTampered.hashVerified).toBe(false);
  });

  it('should support Merge vs Replace restore with recovery snapshot and targeted track tag updates', async () => {
    const t1 = makeTrack('1');
    const t2 = makeTrack('2');
    playerService.tracks.set([t1, t2]);
    playerService.createPlaylist('Local Mix');
    playerService.toggleFavorite('1');

    const built = await backupService.createBackupManifest({
      playlists: [{ id: 'bpl1', name: 'Roadtrip', createdAt: 5000, tracks: [t2] }],
      smartPlaylists: [
        {
          id: 'sp1',
          name: 'Custom Artist',
          isBuiltIn: false,
          matchMode: 'all',
          rules: [{ id: 'r1', field: 'artist', operator: 'contains', value: 'Artist 2' }],
          sortBy: 'title',
          sortDirection: 'asc',
          createdAt: 5000,
          updatedAt: 5000,
        },
      ],
      favoriteIds: ['2'],
      favoriteTimestamps: { '2': 5000 },
      libraryTracks: [t1, t2],
      settings: { autoResumeOnLaunch: false },
      analytics: {
        totalListeningMs: 25_000,
        trackListeningMs: { '2': 25_000 },
        playCounts: { '2': 2 },
        lastPlayedMap: { '2': 5000 },
        historyEvents: [],
      },
      lyricsOffsets: {},
      importedLyrics: [{ trackId: '2', fileName: 'lyrics_2.lrc', content: '[00:05.00]Line' }],
    });

    // Merge preserves 'Local Mix' and '1' while adding 'Roadtrip' and '2'
    const mergeSummary = await playerService.applyMusicBackupRestore(
      built.manifest,
      'merge',
      [],
      async (data) => data.importedEntries?.length || 0
    );
    expect(mergeSummary.mode).toBe('merge');
    expect(playerService.playlists().map((p) => p.name)).toContain('Local Mix');
    expect(playerService.playlists().map((p) => p.name)).toContain('Roadtrip');
    expect(playerService.isFavorite('1')).toBe(true);
    expect(playerService.isFavorite('2')).toBe(true);
    expect(playerService.customSmartPlaylists().length).toBe(1);

    // Replace creates recovery snapshot first and replaces cleanly
    const replaceSummary = await playerService.applyMusicBackupRestore(
      built.manifest,
      'replace',
      [],
      async (data) => data.importedEntries?.length || 0
    );
    expect(replaceSummary.recoverySnapshotSaved).toBe(true);
    expect(playerService.hasRecoverySnapshot()).toBe(true);
    expect(playerService.playlists().map((p) => p.name)).toEqual(['Roadtrip']);
    expect(playerService.isFavorite('1')).toBe(false);
    expect(playerService.isFavorite('2')).toBe(true);

    // Targeted tag update updates track metadata in tracks, queue, playlists without resetting unrelated library state
    await playerService.playTrack(t2, [t1, t2]);
    playerService.applyUpdatedTrackMetadata('2', {
      title: 'Updated Anthem',
      artist: 'New Artist',
      album: 'Remastered',
      albumArtist: '',
      genre: 'Indie',
      year: '2025',
      trackNumber: '3',
      discNumber: '1',
      composer: 'Writer',
      comment: 'Verified',
    });
    const updated = playerService.tracks().find((t) => t.id === '2');
    expect(updated?.title).toBe('Updated Anthem');
    expect(updated?.artist).toBe('New Artist');
    expect(updated?.genre).toBe('Indie');
    expect(updated?.year).toBe(2025);
    expect(playerService.currentTrack()?.title).toBe('Updated Anthem');
    expect(playerService.tracks().find((t) => t.id === '1')?.title).toBe('Track 1');
  });
});
