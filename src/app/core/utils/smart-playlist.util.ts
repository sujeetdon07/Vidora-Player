import type { MusicTrack } from '../services/music-player.service';

export type SmartRuleField =
  | 'artist'
  | 'album'
  | 'genre'
  | 'durationSec'
  | 'playCount'
  | 'dateAddedDays'
  | 'lastPlayedDays'
  | 'isFavorite';

export type SmartRuleOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_true'
  | 'is_false'
  | 'never';

export type SmartPlaylistSortField =
  | 'playCount'
  | 'lastPlayedAt'
  | 'dateAdded'
  | 'duration'
  | 'title'
  | 'artist'
  | 'favoriteAt';

export interface SmartPlaylistRule {
  id: string;
  field: SmartRuleField;
  operator: SmartRuleOperator;
  value: string | number | boolean;
}

export interface SmartPlaylistDefinition {
  id: string;
  name: string;
  description?: string;
  isBuiltIn: boolean;
  matchMode: 'all' | 'any';
  rules: SmartPlaylistRule[];
  sortBy: SmartPlaylistSortField;
  sortDirection: 'asc' | 'desc';
  limit?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SmartPlaylistEvalContext {
  playCounts: Record<string, number>;
  lastPlayedMap: Record<string, number>;
  favoriteIds: Set<string>;
  favoriteTimestamps: Record<string, number>;
  nowMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SMART_TEXT_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

export const BUILTIN_SMART_PLAYLISTS: readonly SmartPlaylistDefinition[] = [
  {
    id: 'smart_builtin_most_played',
    name: 'Most Played',
    description: 'Songs you listen to most often',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_mp', field: 'playCount', operator: 'gt', value: 0 }],
    sortBy: 'playCount',
    sortDirection: 'desc',
    limit: 50,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_recently_played',
    name: 'Recently Played',
    description: 'Tracks played in your recent sessions',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_rp', field: 'playCount', operator: 'gt', value: 0 }],
    sortBy: 'lastPlayedAt',
    sortDirection: 'desc',
    limit: 50,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_recently_added',
    name: 'Recently Added',
    description: 'Newest audio files added to your device',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [],
    sortBy: 'dateAdded',
    sortDirection: 'desc',
    limit: 50,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_never_played',
    name: 'Never Played',
    description: 'Unheard tracks waiting in your library',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_np', field: 'playCount', operator: 'equals', value: 0 }],
    sortBy: 'dateAdded',
    sortDirection: 'desc',
    limit: null,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_longest',
    name: 'Longest Tracks',
    description: 'Extended mixes, live sessions, and podcasts',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_lt', field: 'durationSec', operator: 'gt', value: 0 }],
    sortBy: 'duration',
    sortDirection: 'desc',
    limit: 40,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_shortest',
    name: 'Shortest Tracks',
    description: 'Quick listens sorted shortest first',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_st', field: 'durationSec', operator: 'gt', value: 0 }],
    sortBy: 'duration',
    sortDirection: 'asc',
    limit: 40,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_favorites',
    name: 'Favorites Mix',
    description: 'All songs marked as favorite',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_fav', field: 'isFavorite', operator: 'is_true', value: true }],
    sortBy: 'title',
    sortDirection: 'asc',
    limit: null,
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'smart_builtin_recently_favorited',
    name: 'Recently Favorited',
    description: 'Songs you hearted most recently',
    isBuiltIn: true,
    matchMode: 'all',
    rules: [{ id: 'r_rf', field: 'isFavorite', operator: 'is_true', value: true }],
    sortBy: 'favoriteAt',
    sortDirection: 'desc',
    limit: 50,
    createdAt: 0,
    updatedAt: 0
  }
];

function evaluateStringRule(actualRaw: string, operator: SmartRuleOperator, expectedRaw: string): boolean {
  const actual = (actualRaw || '').trim().toLowerCase();
  const expected = (expectedRaw || '').trim().toLowerCase();
  switch (operator) {
    case 'contains':
      return expected.length > 0 && actual.includes(expected);
    case 'not_contains':
      return expected.length === 0 || !actual.includes(expected);
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    default:
      return false;
  }
}

function evaluateNumericRule(actual: number, operator: SmartRuleOperator, expected: number): boolean {
  if (!Number.isFinite(expected)) return false;
  switch (operator) {
    case 'gt':
      return actual > expected;
    case 'gte':
      return actual >= expected;
    case 'lt':
      return actual < expected;
    case 'lte':
      return actual <= expected;
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    default:
      return false;
  }
}

function normalizeEpochMs(ts: number): number {
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  // MediaStore DATE_ADDED is often stored in seconds, while JS timestamps are ms
  return ts < 1_000_000_000_000 ? ts * 1000 : ts;
}

export function evaluateRule(
  rule: SmartPlaylistRule,
  track: MusicTrack,
  ctx: SmartPlaylistEvalContext,
  nowMs: number
): boolean {
  const playCount = ctx.playCounts[track.id] || 0;
  const lastPlayedAt = ctx.lastPlayedMap[track.id] || 0;
  const isFav = ctx.favoriteIds.has(track.id);

  switch (rule.field) {
    case 'artist':
      return evaluateStringRule(track.artist, rule.operator, String(rule.value ?? ''));
    case 'album':
      return evaluateStringRule(track.album, rule.operator, String(rule.value ?? ''));
    case 'genre':
      return evaluateStringRule(track.genre || '', rule.operator, String(rule.value ?? ''));
    case 'durationSec':
      return evaluateNumericRule(track.duration || 0, rule.operator, Number(rule.value));
    case 'playCount':
      return evaluateNumericRule(playCount, rule.operator, Number(rule.value));
    case 'dateAddedDays': {
      const addedMs = normalizeEpochMs(track.dateAdded || 0);
      if (addedMs <= 0) return false;
      const daysAgo = Math.max(0, (nowMs - addedMs) / DAY_MS);
      return evaluateNumericRule(daysAgo, rule.operator, Number(rule.value));
    }
    case 'lastPlayedDays': {
      if (rule.operator === 'never') {
        return lastPlayedAt <= 0 && playCount === 0;
      }
      if (lastPlayedAt <= 0) return false;
      const daysAgo = Math.max(0, (nowMs - lastPlayedAt) / DAY_MS);
      return evaluateNumericRule(daysAgo, rule.operator, Number(rule.value));
    }
    case 'isFavorite':
      if (rule.operator === 'is_false') return !isFav;
      if (rule.operator === 'is_true') return isFav;
      return isFav === Boolean(rule.value);
    default:
      return false;
  }
}

/**
 * Dynamically evaluates a Smart Playlist definition against live tracks & analytics state.
 * Never persists static matched track lists.
 */
export function evaluateSmartPlaylist(
  definition: SmartPlaylistDefinition,
  tracks: MusicTrack[],
  ctx: SmartPlaylistEvalContext
): MusicTrack[] {
  const nowMs = ctx.nowMs ?? Date.now();
  const rules = definition.rules || [];

  const filtered = tracks.filter((track) => {
    if (rules.length === 0) {
      // Recently Played special safety guard if rules were omitted
      if (definition.id === 'smart_builtin_recently_played') {
        return (ctx.lastPlayedMap[track.id] || 0) > 0;
      }
      return true;
    }
    if (definition.matchMode === 'any') {
      return rules.some((rule) => evaluateRule(rule, track, ctx, nowMs));
    }
    return rules.every((rule) => evaluateRule(rule, track, ctx, nowMs));
  });

  // Ensure Recently Played only shows tracks with a real timestamp if evaluated dynamically
  const guarded =
    definition.id === 'smart_builtin_recently_played'
      ? filtered.filter((t) => (ctx.lastPlayedMap[t.id] || 0) > 0)
      : filtered;

  const dir = definition.sortDirection === 'asc' ? 1 : -1;
  const sorted = [...guarded].sort((a, b) => {
    let cmp = 0;
    switch (definition.sortBy) {
      case 'playCount':
        cmp = (ctx.playCounts[a.id] || 0) - (ctx.playCounts[b.id] || 0);
        break;
      case 'lastPlayedAt':
        cmp = (ctx.lastPlayedMap[a.id] || 0) - (ctx.lastPlayedMap[b.id] || 0);
        break;
      case 'dateAdded':
        cmp = normalizeEpochMs(a.dateAdded || 0) - normalizeEpochMs(b.dateAdded || 0);
        break;
      case 'duration':
        cmp = (a.duration || 0) - (b.duration || 0);
        break;
      case 'artist':
        cmp = SMART_TEXT_COLLATOR.compare(a.artist || '', b.artist || '');
        break;
      case 'favoriteAt':
        cmp = (ctx.favoriteTimestamps[a.id] || 0) - (ctx.favoriteTimestamps[b.id] || 0);
        break;
      case 'title':
      default:
        cmp = SMART_TEXT_COLLATOR.compare(a.title || '', b.title || '');
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return SMART_TEXT_COLLATOR.compare(a.title || '', b.title || '');
  });

  if (definition.limit && definition.limit > 0) {
    return sorted.slice(0, definition.limit);
  }
  return sorted;
}

export function getSmartPlaylistRuleSummary(def: SmartPlaylistDefinition): string {
  if (def.description) return def.description;
  const count = def.rules?.length || 0;
  if (count === 0) return `All songs · Sorted by ${def.sortBy}`;
  const modeLabel = def.matchMode === 'any' ? 'Match any rule' : 'Match all rules';
  return `${count} ${count === 1 ? 'rule' : 'rules'} · ${modeLabel}`;
}
