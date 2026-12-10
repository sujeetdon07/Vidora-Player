import { Injectable, signal } from '@angular/core';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { Filesystem } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';

export interface SubtitleCue {
  start: number; // in seconds
  end: number; // in seconds
  text: string;
}

@Injectable({
  providedIn: 'root',
})
export class SubtitleService {
  readonly activeCues = signal<SubtitleCue[]>([]);
  readonly activeSubName = signal<string>('');

  parseSubtitle(text: string): SubtitleCue[] {
    const cues: SubtitleCue[] = [];
    const normalizedText = text.trim().replace(/\r\n/g, '\n');
    
    // Split by block separator
    const blocks = normalizedText.split('\n\n');
    
    for (const block of blocks) {
      const lines = block.split('\n');
      if (lines.length < 2) continue;

      let timeLineIndex = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes('-->')) {
          timeLineIndex = i;
          break;
        }
      }

      if (timeLineIndex === -1) continue;

      const timeLine = lines[timeLineIndex];
      const textLines = lines.slice(timeLineIndex + 1);
      const parts = timeLine.split('-->');
      
      if (parts.length !== 2) continue;

      const start = this.parseTime(parts[0]);
      const end = this.parseTime(parts[1]);
      
      // Clean tags like <b>, <i>, <font>
      const cleanText = textLines
        .join('\n')
        .replace(/<[^>]*>/g, '')
        .trim();

      if (cleanText) {
        cues.push({ start, end, text: cleanText });
      }
    }

    return cues.sort((a, b) => a.start - b.start);
  }

  private parseTime(timeStr: string): number {
    const cleaned = timeStr.trim().replace(',', '.');
    const parts = cleaned.split(':');
    let hours = 0;
    let minutes = 0;
    let secondsWithMs = '';

    if (parts.length === 3) {
      hours = parseInt(parts[0], 10) || 0;
      minutes = parseInt(parts[1], 10) || 0;
      secondsWithMs = parts[2];
    } else if (parts.length === 2) {
      minutes = parseInt(parts[0], 10) || 0;
      secondsWithMs = parts[1];
    } else {
      return parseFloat(cleaned) || 0;
    }

    const secParts = secondsWithMs.split('.');
    const seconds = parseInt(secParts[0], 10) || 0;
    const ms = secParts[1] ? parseInt(secParts[1].substring(0, 3), 10) || 0 : 0;
    
    // Scale ms accordingly
    const msFactor = secParts[1] && secParts[1].length === 1 ? 100 : secParts[1] && secParts[1].length === 2 ? 10 : 1;

    return hours * 3600 + minutes * 60 + seconds + (ms * msFactor) / 1000;
  }

  async pickSubtitleFile(): Promise<{ name: string; cues: SubtitleCue[] } | null> {
    try {
      if (Capacitor.getPlatform() === 'web') {
        return new Promise((resolve) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.srt,.vtt';
          input.onchange = async (e: Event) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) {
              resolve(null);
              return;
            }
            const text = await file.text();
            const cues = this.parseSubtitle(text);
            resolve({ name: file.name, cues });
          };
          input.click();
        });
      } else {
        // Native file picker
        const result = await FilePicker.pickFiles({
          types: ['application/x-subrip', 'text/vtt', 'text/plain'],
          limit: 1,
          readData: true,
        });

        const file = result.files?.[0];
        if (!file || !file.data) {
          return null;
        }

        // Decode base64 data returned by native file picker
        const text = atob(file.data);
        const cues = this.parseSubtitle(text);
        return { name: file.name || 'External Subtitle', cues };
      }
    } catch (error) {
      console.error('SubtitleService: Failed to pick subtitle file:', error);
      return null;
    }
  }

  loadEmbeddedSubtitles(url: string): SubtitleCue[] {
    // If the video URL has an associated subtitle, or we provide mock cues:
    if (url.includes('BigBuckBunny') || url.includes('sample')) {
      return [
        { start: 1, end: 4, text: '[Music playing] Welcome to VidoVista!' },
        { start: 5, end: 10, text: 'This video demonstrates custom high-quality sub rendering.' },
        { start: 11, end: 15, text: 'You can swipe horizontally to seek, or vertically to adjust volume/brightness.' },
        { start: 20, end: 25, text: 'Enjoy a premium, distraction-free movie watching experience.' },
        { start: 30, end: 35, text: 'VidoVista: VLC versatility meets MX usability.' }
      ];
    }
    return [];
  }
}

/**
 * Finds the active subtitle cue for a playback timestamp in O(log N) time.
 * Assumes `cues` are sorted in ascending order by `start`.
 */
export function findSubtitleCueAt(
  cues: readonly SubtitleCue[],
  matchTime: number
): SubtitleCue | null {
  const len = cues.length;
  if (len === 0) return null;

  let lo = 0;
  let hi = len - 1;
  let rightMostStartIdx = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= matchTime) {
      rightMostStartIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (rightMostStartIdx < 0) return null;

  let best: SubtitleCue | null = null;
  const minProbe = Math.max(0, rightMostStartIdx - 8);
  for (let i = rightMostStartIdx; i >= minProbe; i--) {
    const cue = cues[i];
    if (matchTime >= cue.start && matchTime <= cue.end) {
      best = cue; // Keep scanning earlier cues in window to prefer earliest start
    }
  }
  return best;
}
