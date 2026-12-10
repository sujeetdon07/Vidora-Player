import { describe, it, expect } from 'vitest';
import {
  BUILTIN_SMART_PLAYLISTS,
  SmartPlaylistDefinition,
  SmartPlaylistEvalContext,
  evaluateSmartPlaylist,
} from './smart-playlist.util';
import type { MusicTrack } from '../services/music-player.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_750_000_000_000;

const tracks: MusicTrack[] = [
  {
    id: '1',
    title: 'Aurora',
    artist: 'Luna',
    album: 'Nightfall',
    genre: 'Electronic',
    albumId: 1,
    duration: 320,
    size: 5_000_000,
    mimeType: 'audio/mpeg',
    uri: 'content://1',
    path: '/Music/aurora.mp3',
    folderName: 'Music',
    folderPath: '/Music',
    dateAdded: NOW - 2 * DAY_MS,
  },
  {
    id: '2',
    title: 'Breeze',
    artist: 'Solar',
    album: 'Daylight',
    genre: 'Ambient',
    albumId: 2,
    duration: 95,
    size: 2_000_000,
    mimeType: 'audio/mpeg',
    uri: 'content://2',
    path: '/Music/breeze.mp3',
    folderName: 'Music',
    folderPath: '/Music',
    dateAdded: NOW - 20 * DAY_MS,
  },
  {
    id: '3',
    title: 'Echoes',
    artist: 'Luna',
    album: 'Nightfall',
    genre: 'Rock',
    albumId: 1,
    duration: 190,
    size: 3_000_000,
    mimeType: 'audio/flac',
    uri: 'content://3',
    path: '/Music/echoes.flac',
    folderName: 'Music',
    folderPath: '/Music',
    dateAdded: NOW - 1 * DAY_MS,
  },
];

const ctx: SmartPlaylistEvalContext = {
  playCounts: { '1': 12, '2': 3 },
  lastPlayedMap: { '1': NOW - 3600_000, '2': NOW - 10 * DAY_MS },
  favoriteIds: new Set(['2', '3']),
  favoriteTimestamps: { '2': NOW - 5 * DAY_MS, '3': NOW - 1000 },
  nowMs: NOW,
};

describe('Smart Playlists Rule Engine (Phase 5)', () => {
  it('should dynamically evaluate built-in playlists', () => {
    const byId = new Map(BUILTIN_SMART_PLAYLISTS.map((p) => [p.id, p]));

    const mostPlayed = evaluateSmartPlaylist(byId.get('smart_builtin_most_played')!, tracks, ctx);
    expect(mostPlayed.map((t) => t.id)).toEqual(['1', '2']);

    const neverPlayed = evaluateSmartPlaylist(byId.get('smart_builtin_never_played')!, tracks, ctx);
    expect(neverPlayed.map((t) => t.id)).toEqual(['3']);

    const longest = evaluateSmartPlaylist(byId.get('smart_builtin_longest')!, tracks, ctx);
    expect(longest[0].id).toBe('1');

    const shortest = evaluateSmartPlaylist(byId.get('smart_builtin_shortest')!, tracks, ctx);
    expect(shortest[0].id).toBe('2');

    const recentFav = evaluateSmartPlaylist(byId.get('smart_builtin_recently_favorited')!, tracks, ctx);
    expect(recentFav.map((t) => t.id)).toEqual(['3', '2']);
  });

  it('should support AND/OR custom conditions and reflect live state changes without static storage', () => {
    const customAnd: SmartPlaylistDefinition = {
      id: 'c1',
      name: 'Luna Long Favorites',
      isBuiltIn: false,
      matchMode: 'all',
      rules: [
        { id: 'r1', field: 'artist', operator: 'equals', value: 'luna' },
        { id: 'r2', field: 'isFavorite', operator: 'is_true', value: true },
        { id: 'r3', field: 'durationSec', operator: 'gt', value: 150 },
      ],
      sortBy: 'title',
      sortDirection: 'asc',
      createdAt: NOW,
      updatedAt: NOW,
    };

    expect(evaluateSmartPlaylist(customAnd, tracks, ctx).map((t) => t.id)).toEqual(['3']);

    // Favoriting track '1' immediately updates evaluation dynamically
    const updatedCtx: SmartPlaylistEvalContext = {
      ...ctx,
      favoriteIds: new Set(['1', '2', '3']),
    };
    expect(evaluateSmartPlaylist(customAnd, tracks, updatedCtx).map((t) => t.id)).toEqual(['1', '3']);

    const customOr: SmartPlaylistDefinition = {
      id: 'c2',
      name: 'Recent or Ambient',
      isBuiltIn: false,
      matchMode: 'any',
      rules: [
        { id: 'r1', field: 'genre', operator: 'contains', value: 'ambient' },
        { id: 'r2', field: 'dateAddedDays', operator: 'lte', value: 3 },
      ],
      sortBy: 'duration',
      sortDirection: 'asc',
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(evaluateSmartPlaylist(customOr, tracks, ctx).map((t) => t.id)).toEqual(['2', '3', '1']);
  });
});
