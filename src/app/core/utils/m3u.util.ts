import type { MusicTrack } from '../services/music-player.service';

export interface M3uParsedEntry {
  rawLocation: string;
  normalizedPath: string;
  fileName: string;
  durationSec: number | null;
  extinfTitle: string;
  extinfArtist: string;
  lineNumber: number;
}

export interface M3uUnresolvedEntry {
  rawLocation: string;
  displayLabel: string;
  lineNumber: number;
  reason: string;
}

export interface M3uImportResult {
  suggestedName: string;
  isExtendedM3u: boolean;
  totalEntries: number;
  matchedTracks: MusicTrack[];
  unresolvedEntries: M3uUnresolvedEntry[];
  skippedDuplicates: number;
  warnings: string[];
}

export interface M3uExportSummary {
  content: string;
  trackCount: number;
  suggestedFileName: string;
  crossDeviceNote: string;
}

function normalizePathSlashes(raw: string): string {
  let clean = raw.trim().replace(/^["']+|["']+$/g, '');
  if (clean.toLowerCase().startsWith('file://')) {
    clean = clean.slice(7);
  }
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Preserve raw string if malformed URI escape is present
  }
  clean = clean.replace(/\\/g, '/').replace(/\/+/g, '/');
  // Resolve simple ./ and ../ segments for comparison
  const parts = clean.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      }
      continue;
    }
    resolved.push(part);
  }
  return (clean.startsWith('/') ? '/' : '') + resolved.join('/');
}

function getFileName(pathLike: string): string {
  const norm = pathLike.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return (idx >= 0 ? norm.slice(idx + 1) : norm).trim();
}

function getFolderTailNormalized(normLower: string, segments = 2): string {
  const parts = normLower.split('/').filter(Boolean);
  if (parts.length <= segments) return parts.join('/');
  return parts.slice(-segments).join('/');
}

function normalizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function sanitizeM3uText(value: string): string {
  return (value || '').replace(/[\r\n]+/g, ' ').trim();
}

function buildPortableTrackPath(track: MusicTrack): string {
  const raw = (track.path || '').replace(/\\/g, '/').trim();
  if (raw && !raw.startsWith('content://') && !raw.startsWith('/data/')) {
    // Strip Android primary storage prefix so paths stay portable across devices & do not expose internal sandbox paths
    const stripped = raw
      .replace(/^\/storage\/emulated\/\d+\//i, '')
      .replace(/^\/storage\/[0-9A-Za-z-]+\//i, '')
      .replace(/^\/sdcard\//i, '')
      .replace(/^\/+/, '');
    if (stripped) {
      return stripped;
    }
  }
  const folder = (track.folderName || 'Music').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim() || 'Music';
  const baseName =
    getFileName(raw || track.title || 'track') ||
    `${(track.title || 'track').replace(/[\\/:*?"<>|\r\n]+/g, '_')}.mp3`;
  return `${folder}/${baseName}`;
}

/**
 * Parses M3U / M3U8 playlist text safely without guessing or modifying audio files.
 */
export function parseM3uContent(rawContent: string, fallbackName = 'Imported Playlist'): {
  suggestedName: string;
  isExtendedM3u: boolean;
  entries: M3uParsedEntry[];
  warnings: string[];
} {
  const cleaned = (rawContent || '').replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r\n|\n|\r/);

  let isExtendedM3u = false;
  let suggestedName = fallbackName.replace(/\.(m3u8?|txt)$/i, '').trim() || 'Imported Playlist';
  const entries: M3uParsedEntry[] = [];
  const warnings: string[] = [];

  let pendingDuration: number | null = null;
  let pendingTitle = '';
  let pendingArtist = '';

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      const upper = trimmed.toUpperCase();
      if (upper === '#EXTM3U' || upper.startsWith('#EXTM3U ')) {
        isExtendedM3u = true;
        continue;
      }
      if (upper.startsWith('#PLAYLIST:')) {
        const name = trimmed.slice('#PLAYLIST:'.length).trim();
        if (name) suggestedName = name;
        continue;
      }
      if (upper.startsWith('#EXTINF:')) {
        isExtendedM3u = true;
        const body = trimmed.slice('#EXTINF:'.length);
        const commaIdx = body.indexOf(',');
        const durPart = (commaIdx >= 0 ? body.slice(0, commaIdx) : body).trim().split(/\s+/)[0];
        const parsedDur = Number(durPart);
        pendingDuration = Number.isFinite(parsedDur) && parsedDur >= 0 ? parsedDur : null;
        const label = (commaIdx >= 0 ? body.slice(commaIdx + 1) : '').trim();
        const dashIdx = label.indexOf(' - ');
        if (dashIdx > 0) {
          pendingArtist = label.slice(0, dashIdx).trim();
          pendingTitle = label.slice(dashIdx + 3).trim();
        } else {
          pendingArtist = '';
          pendingTitle = label;
        }
        continue;
      }
      // Other M3U directives/comments are safely ignored
      continue;
    }

    if (/^(https?|rtsp|rtmp|mms):\/\//i.test(trimmed)) {
      warnings.push(`Line ${lineNumber}: Skipped network stream "${trimmed}". Local library tracks only.`);
      pendingDuration = null;
      pendingTitle = '';
      pendingArtist = '';
      continue;
    }

    const normalizedPath = normalizePathSlashes(trimmed);
    const fileName = getFileName(normalizedPath);
    entries.push({
      rawLocation: trimmed,
      normalizedPath,
      fileName,
      durationSec: pendingDuration,
      extinfTitle: pendingTitle,
      extinfArtist: pendingArtist,
      lineNumber
    });

    pendingDuration = null;
    pendingTitle = '';
    pendingArtist = '';
  }

  return { suggestedName, isExtendedM3u, entries, warnings };
}

/**
 * Resolves parsed M3U entries against the local Music library cleanly and deterministically.
 */
export function resolveM3uImport(
  rawContent: string,
  libraryTracks: MusicTrack[],
  fallbackName = 'Imported Playlist'
): M3uImportResult {
  const parsed = parseM3uContent(rawContent, fallbackName);
  const matchedTracks: MusicTrack[] = [];
  const unresolvedEntries: M3uUnresolvedEntry[] = [];
  const seenTrackIds = new Set<string>();
  let skippedDuplicates = 0;

  // Build O(1) deterministic lookup maps so large 10,000+ track libraries resolve without nested O(N) scans
  const byExactPath = new Map<string, MusicTrack>();
  const byNoLeadingPath = new Map<string, MusicTrack>();
  const byTail2 = new Map<string, MusicTrack[]>();
  const byFileName = new Map<string, MusicTrack[]>();
  const byMetaKey = new Map<string, MusicTrack[]>();

  for (const track of libraryTracks) {
    const normPath = normalizePathSlashes(track.path || track.uri || '').toLowerCase();
    if (normPath) {
      byExactPath.set(normPath, track);
      const noLead = normPath.replace(/^\/+/, '');
      if (noLead && !byNoLeadingPath.has(noLead)) {
        byNoLeadingPath.set(noLead, track);
      }
      const tail2 = getFolderTailNormalized(normPath, 2);
      if (tail2) {
        let list = byTail2.get(tail2);
        if (!list) {
          list = [];
          byTail2.set(tail2, list);
        }
        list.push(track);
      }
    }
    const fName = getFileName(track.path || '').toLowerCase();
    if (fName) {
      let list = byFileName.get(fName);
      if (!list) {
        list = [];
        byFileName.set(fName, list);
      }
      list.push(track);
    }
    const metaKey = `${normalizeLabel(track.artist)}||${normalizeLabel(track.title)}`;
    if (metaKey.length > 2) {
      let mList = byMetaKey.get(metaKey);
      if (!mList) {
        mList = [];
        byMetaKey.set(metaKey, mList);
      }
      mList.push(track);
    }
  }

  for (const entry of parsed.entries) {
    const entryNormLower = entry.normalizedPath.toLowerCase();
    const entryNoLeadingSlash = entryNormLower.replace(/^\/+/, '');
    let matched: MusicTrack | null = null;

    // 1. Exact path match
    if (entryNormLower && byExactPath.has(entryNormLower)) {
      matched = byExactPath.get(entryNormLower) || null;
    } else if (entryNoLeadingSlash && byNoLeadingPath.has(entryNoLeadingSlash)) {
      matched = byNoLeadingPath.get(entryNoLeadingSlash) || null;
    }

    // 2. Relative path suffix / folder tail match in O(1) average
    if (!matched && entryNoLeadingSlash.includes('/')) {
      const tail2 = getFolderTailNormalized(entryNormLower, 2);
      const tailCandidates = byTail2.get(tail2) || [];
      for (const candidate of tailCandidates) {
        const candNorm = normalizePathSlashes(candidate.path || '').toLowerCase();
        if (candNorm.endsWith('/' + entryNoLeadingSlash) || candNorm === entryNoLeadingSlash) {
          matched = candidate;
          break;
        }
      }
      if (!matched && tailCandidates.length === 1) {
        matched = tailCandidates[0];
      }
    }

    // 3. Unique filename match (or tie-broken via EXTINF title/artist if multiple files share filename)
    if (!matched && entry.fileName) {
      const candidates = byFileName.get(entry.fileName.toLowerCase()) || [];
      if (candidates.length === 1) {
        matched = candidates[0];
      } else if (candidates.length > 1 && entry.extinfTitle) {
        const targetTitle = normalizeLabel(entry.extinfTitle);
        const targetArtist = normalizeLabel(entry.extinfArtist);
        matched =
          candidates.find(
            (t) =>
              normalizeLabel(t.title) === targetTitle &&
              (!targetArtist || normalizeLabel(t.artist) === targetArtist)
          ) || candidates[0];
      }
    }

    // 4. O(1) metadata match only if both artist and title were present in #EXTINF
    if (!matched && entry.extinfTitle && entry.extinfArtist) {
      const metaKey = `${normalizeLabel(entry.extinfArtist)}||${normalizeLabel(entry.extinfTitle)}`;
      const metaCandidates = byMetaKey.get(metaKey) || [];
      if (metaCandidates.length === 1) {
        matched = metaCandidates[0];
      } else if (metaCandidates.length > 1 && entry.durationSec != null) {
        matched =
          metaCandidates.find((t) => Math.abs((t.duration || 0) - entry.durationSec!) <= 3) || null;
      }
    }

    if (!matched) {
      unresolvedEntries.push({
        rawLocation: entry.rawLocation,
        displayLabel: entry.extinfTitle
          ? `${entry.extinfArtist ? entry.extinfArtist + ' - ' : ''}${entry.extinfTitle}`
          : entry.fileName || entry.rawLocation,
        lineNumber: entry.lineNumber,
        reason: 'No matching audio file found in local library'
      });
      continue;
    }

    if (seenTrackIds.has(matched.id)) {
      skippedDuplicates++;
      continue;
    }

    seenTrackIds.add(matched.id);
    matchedTracks.push(matched);
  }

  return {
    suggestedName: parsed.suggestedName,
    isExtendedM3u: parsed.isExtendedM3u,
    totalEntries: parsed.entries.length,
    matchedTracks,
    unresolvedEntries,
    skippedDuplicates,
    warnings: parsed.warnings
  };
}

/**
 * Serializes a playlist into UTF-8 #EXTM3U format using portable relative paths
 * without exposing app-private sandbox directories.
 */
export function exportPlaylistToM3u(playlistName: string, tracks: MusicTrack[]): M3uExportSummary {
  const safeTitle = sanitizeM3uText(playlistName) || 'VidoVista Playlist';
  const lines: string[] = ['#EXTM3U', `#PLAYLIST:${safeTitle}`];

  for (const track of tracks) {
    const durationSec = Math.max(0, Math.round(track.duration || 0));
    const artist = sanitizeM3uText(track.artist || 'Unknown Artist');
    const title = sanitizeM3uText(track.title || getFileName(track.path) || 'Unknown Track');
    lines.push(`#EXTINF:${durationSec},${artist} - ${title}`);
    lines.push(buildPortableTrackPath(track));
  }

  const slug = safeTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'playlist';

  return {
    content: lines.join('\n') + '\n',
    trackCount: tracks.length,
    suggestedFileName: `${slug}.m3u8`,
    crossDeviceNote:
      'Paths are exported relative to device music folders so they remain clean and safe. Importing on another device requires matching audio files to be present there.'
  };
}
