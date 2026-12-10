export type LyricsSourceType = 'imported' | 'embedded' | 'lrc_sidecar' | 'none';

export interface LyricLine {
  readonly timeMs: number | null;
  readonly text: string;
}

export interface LyricsMetadataTags {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly offsetMs: number;
}

export interface ParsedLyrics {
  readonly hasTimestamps: boolean;
  readonly lines: readonly LyricLine[];
  readonly rawText: string;
  readonly metadata: LyricsMetadataTags;
}

export const LYRICS_PRIORITY_ORDER: readonly LyricsSourceType[] = [
  'imported',
  'embedded',
  'lrc_sidecar',
  'none',
];

const LRC_TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{1,2})(?:[.:,](\d{1,3}))?\]/g;
const LRC_HHMMSS_REGEX = /\[(\d{1,2}):(\d{2}):(\d{2})(?:[.:,](\d{1,3}))?\]/g;
const LRC_META_TAG_REGEX = /^\s*\[([a-zA-Z]{2,10})\s*:\s*([^\]]*)\]\s*$/;
const MAX_OFFSET_MS = 60000;

function parseSubsecondsToMs(sub?: string): number {
  if (!sub) return 0;
  if (sub.length === 1) return Number(sub) * 100;
  if (sub.length === 2) return Number(sub) * 10;
  return Number(sub.slice(0, 3));
}

function clampOffsetMs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(value)));
}

/**
 * Parses .lrc, SYLT-formatted, or plain-text lyrics safely without throwing on malformed lines.
 * Supports multiple timestamps on a single line and [ti:], [ar:], [al:], [offset:] metadata tags.
 */
export function parseLyricsText(rawInput: string | null | undefined): ParsedLyrics {
  if (!rawInput || typeof rawInput !== 'string') {
    return {
      hasTimestamps: false,
      lines: [],
      rawText: '',
      metadata: { offsetMs: 0 },
    };
  }

  const normalized = rawInput.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const trimmedWhole = normalized.trim();
  if (!trimmedWhole) {
    return {
      hasTimestamps: false,
      lines: [],
      rawText: '',
      metadata: { offsetMs: 0 },
    };
  }

  const rawLines = normalized.split('\n');
  let title: string | undefined;
  let artist: string | undefined;
  let album: string | undefined;
  let offsetMs = 0;

  const timedLines: LyricLine[] = [];
  const plainLines: LyricLine[] = [];

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    // Extract timestamp tags (supports multiple timestamps per line, plus optional hh:mm:ss)
    const timestampsMs: number[] = [];
    let match: RegExpExecArray | null;

    LRC_HHMMSS_REGEX.lastIndex = 0;
    let workingLine = line;
    while ((match = LRC_HHMMSS_REGEX.exec(line)) !== null) {
      const hrs = Number(match[1]);
      const mins = Number(match[2]);
      const secs = Number(match[3]);
      if (Number.isFinite(hrs) && Number.isFinite(mins) && Number.isFinite(secs) && mins < 60 && secs < 60) {
        const ms = ((hrs * 3600 + mins * 60 + secs) * 1000) + parseSubsecondsToMs(match[4]);
        timestampsMs.push(ms);
      }
    }
    if (timestampsMs.length > 0) {
      workingLine = workingLine.replace(LRC_HHMMSS_REGEX, '');
    }

    LRC_TIMESTAMP_REGEX.lastIndex = 0;
    while ((match = LRC_TIMESTAMP_REGEX.exec(workingLine)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      if (Number.isFinite(mins) && Number.isFinite(secs) && secs < 60) {
        const ms = ((mins * 60 + secs) * 1000) + parseSubsecondsToMs(match[3]);
        timestampsMs.push(ms);
      }
    }

    if (timestampsMs.length > 0) {
      const cleanText = workingLine
        .replace(LRC_TIMESTAMP_REGEX, '')
        // Strip optional enhanced LRC word-level <mm:ss.xx> tags safely for clean line display
        .replace(/<\d{1,3}:\d{1,2}(?:[.:,]\d{1,3})?>/g, '')
        .trim();
      for (const timeMs of timestampsMs) {
        timedLines.push({ timeMs, text: cleanText });
      }
      continue;
    }

    // Metadata line such as [ti:Song], [ar:Artist], [al:Album], [offset:+500]
    const metaMatch = LRC_META_TAG_REGEX.exec(line);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = (metaMatch[2] || '').trim();
      if (key === 'ti' && val) title = val;
      else if (key === 'ar' && val) artist = val;
      else if (key === 'al' && val) album = val;
      else if (key === 'offset' && val) {
        const parsedOffset = parseInt(val, 10);
        if (Number.isFinite(parsedOffset)) {
          offsetMs = clampOffsetMs(parsedOffset);
        }
      }
      continue;
    }

    // Non-timestamped line: collect for plain-text fallback if file has no timestamps at all
    if (!line.startsWith('[') || !line.endsWith(']')) {
      plainLines.push({ timeMs: null, text: line });
    }
  }

  if (timedLines.length > 0) {
    timedLines.sort((a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0));
    // Collapse consecutive duplicate empty break markers at the exact same timestamp
    const deduped: LyricLine[] = [];
    for (const item of timedLines) {
      const prev = deduped[deduped.length - 1];
      if (prev && prev.timeMs === item.timeMs && prev.text === item.text) {
        continue;
      }
      deduped.push(item);
    }
    return {
      hasTimestamps: true,
      lines: deduped,
      rawText: normalized,
      metadata: { title, artist, album, offsetMs },
    };
  }

  return {
    hasTimestamps: false,
    lines: plainLines,
    rawText: normalized,
    metadata: { title, artist, album, offsetMs },
  };
}

/**
 * Finds the active synchronized lyric index in O(log n) using binary search.
 * Positive totalOffsetMs advances lyrics (matches standard LRC [offset:+N] & user sync boost).
 */
export function findActiveLyricIndex(
  lines: readonly LyricLine[],
  positionMs: number,
  totalOffsetMs = 0
): number {
  if (!lines || lines.length === 0) return -1;
  const effectivePos = positionMs + totalOffsetMs;

  let low = 0;
  let high = lines.length - 1;
  let result = -1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const t = lines[mid].timeMs;
    if (t === null) {
      // Non-timestamped array guard
      return -1;
    }
    if (t <= effectivePos) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}
