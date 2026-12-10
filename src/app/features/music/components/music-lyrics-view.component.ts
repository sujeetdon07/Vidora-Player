import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { VidoraIconComponent } from '../../../shared/components/vidora-icon';
import { ResolvedTrackLyrics } from '../../../core/services/music-lyrics.service';
import { LyricLine } from '../../../core/utils/lyrics-parser.util';

@Component({
  selector: 'app-music-lyrics-view',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="np-lyrics-stage">
      <div class="lyrics-topbar">
        <div class="lyrics-source-meta">
          <span class="np-format-pill">{{ sourceLabel }}</span>
          @if (lyrics?.parsed?.hasTimestamps) {
            <span class="lyrics-sync-pill">Synced</span>
          } @else if (lyrics && lyrics.parsed.lines.length > 0) {
            <span class="lyrics-sync-pill">Plain Text</span>
          }
        </div>

        <div class="lyrics-actions-row">
          <button
            type="button"
            class="lyrics-chip-btn"
            (click)="triggerImport()"
            [attr.aria-label]="lyrics?.source === 'imported' ? 'Replace imported lyrics' : 'Import lyrics file'"
          >
            <vidora-icon name="upload_file" [size]="14"></vidora-icon>
            <span>{{ lyrics?.source === 'imported' ? 'Replace' : 'Import' }}</span>
          </button>

          @if (lyrics?.source === 'imported') {
            <button
              type="button"
              class="lyrics-chip-btn danger-subtle"
              (click)="removeImported.emit()"
              aria-label="Remove imported lyrics"
            >
              <vidora-icon name="delete_outline" [size]="14"></vidora-icon>
              <span>Remove</span>
            </button>
          }

          <button
            type="button"
            class="lyrics-chip-btn"
            (click)="closeLyrics.emit()"
            aria-label="Back to artwork"
          >
            <vidora-icon name="close" [size]="14"></vidora-icon>
          </button>
        </div>
      </div>

      @if (lyrics?.parsed?.hasTimestamps) {
        <div class="lyrics-offset-bar" role="group" aria-label="Lyrics synchronization offset">
          <span class="offset-title">Sync Offset</span>
          <div class="offset-controls">
            <button type="button" class="offset-step-btn" (click)="nudgeOffset.emit(-200)">-0.2s</button>
            <span class="offset-val">{{ formatOffsetLabel(userOffsetMs + (lyrics?.parsed?.metadata?.offsetMs || 0)) }}</span>
            <button type="button" class="offset-step-btn" (click)="nudgeOffset.emit(200)">+0.2s</button>
            @if (userOffsetMs !== 0) {
              <button type="button" class="offset-step-btn" (click)="resetOffset.emit()">Reset</button>
            }
          </div>
        </div>
      }

      @if (loading) {
        <div class="lyrics-state-box">
          <vidora-icon name="subtitles" [size]="30"></vidora-icon>
          <p>Loading lyrics...</p>
        </div>
      } @else if (!lyrics || lyrics.parsed.lines.length === 0) {
        <div class="lyrics-state-box">
          <vidora-icon name="subtitles" [size]="32"></vidora-icon>
          <h4>No Lyrics Available</h4>
          <p>No user-imported, embedded, or matching local .lrc file was found for this song.</p>
          <button type="button" class="lyrics-import-cta" (click)="triggerImport()">
            <vidora-icon name="upload_file" [size]="16"></vidora-icon>
            <span>Import .lrc or .txt Lyrics</span>
          </button>
        </div>
      } @else {
        <div
          class="lyrics-scroll-body"
          #lyricsScroll
          (touchstart)="onManualScroll()"
          (wheel)="onManualScroll()"
        >
          @for (line of lyrics.parsed.lines; track $index) {
            @let isActive = lyrics.parsed.hasTimestamps && $index === activeIndex;
            <button
              type="button"
              class="lyric-line-row"
              [class.active]="isActive"
              [class.past]="lyrics.parsed.hasTimestamps && activeIndex >= 0 && $index < activeIndex"
              [class.plain]="!lyrics.parsed.hasTimestamps"
              [class.instrumental]="!line.text"
              [attr.data-lyric-idx]="$index"
              (click)="onLineClick(line)"
            >
              @if (line.text) {
                <span>{{ line.text }}</span>
              } @else {
                <span class="instrumental-dots">• • •</span>
              }
            </button>
          }
        </div>
      }

      <input
        #webFileInput
        type="file"
        accept=".lrc,.txt,text/plain"
        class="sr-only-input"
        (change)="onWebFileSelected($event)"
      />
    </div>
  `,
  styles: [`
    :host {
      display: flex;
      flex: 1;
      min-height: 0;
      width: 100%;
    }

    .np-lyrics-stage {
      position: relative;
      z-index: 2;
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding-top: 6px;
    }

    .lyrics-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }

    .lyrics-source-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .lyrics-sync-pill {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      background: rgba(255, 255, 255, 0.14);
      color: inherit;
    }

    .lyrics-actions-row {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .lyrics-chip-btn {
      height: 28px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.24);
      background: rgba(255, 255, 255, 0.14);
      color: inherit;
      font-size: 11px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      cursor: pointer;

      &:active {
        transform: scale(0.95);
      }
    }

    .lyrics-offset-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 10px;
      border-radius: 12px;
      background: rgba(0, 0, 0, 0.14);
      flex-shrink: 0;
    }

    .offset-title {
      font-size: 11px;
      font-weight: 700;
      opacity: 0.86;
    }

    .offset-controls {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .offset-step-btn {
      padding: 3px 8px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.24);
      background: rgba(255, 255, 255, 0.12);
      color: inherit;
      font-size: 10.5px;
      font-weight: 700;
      cursor: pointer;
    }

    .offset-val {
      min-width: 48px;
      text-align: center;
      font-size: 11px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }

    .lyrics-scroll-body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 14px 4px 20px;
      scroll-behavior: smooth;
    }

    .lyric-line-row {
      width: 100%;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.62);
      text-align: center;
      font-size: 15px;
      font-weight: 600;
      line-height: 1.45;
      padding: 8px 12px;
      border-radius: 14px;
      cursor: pointer;
      transition: color 0.18s ease, background 0.18s ease, transform 0.18s ease;

      &.past {
        color: rgba(255, 255, 255, 0.48);
      }

      &.active {
        color: #ffffff;
        font-size: 17.5px;
        font-weight: 800;
        background: rgba(255, 255, 255, 0.16);
        transform: scale(1.02);
      }

      &.plain {
        color: rgba(255, 255, 255, 0.9);
        cursor: default;
      }

      .instrumental-dots {
        opacity: 0.55;
        letter-spacing: 3px;
      }
    }

    .lyrics-state-box {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 8px;
      padding: 18px 14px;

      h4 {
        margin: 0;
        font-size: 16px;
        font-weight: 800;
      }

      p {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.45;
        opacity: 0.85;
        max-width: 280px;
      }
    }

    .lyrics-import-cta {
      margin-top: 6px;
      padding: 9px 16px;
      border-radius: 999px;
      border: none;
      background: #ffffff;
      color: color-mix(in srgb, var(--primary-accent, #7c3aed) 88%, #0f172a);
      font-size: 12.5px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      box-shadow: 0 8px 20px rgba(24, 10, 56, 0.25);
    }

    .sr-only-input {
      display: none;
    }
  `],
})
export class MusicLyricsViewComponent implements OnChanges, OnDestroy {
  @Input() lyrics: ResolvedTrackLyrics | null = null;
  @Input() loading = false;
  @Input() activeIndex = -1;
  @Input() userOffsetMs = 0;
  @Input() isNative = false;

  @Output() closeLyrics = new EventEmitter<void>();
  @Output() importNative = new EventEmitter<void>();
  @Output() importRawText = new EventEmitter<string>();
  @Output() removeImported = new EventEmitter<void>();
  @Output() seekToLine = new EventEmitter<LyricLine>();
  @Output() nudgeOffset = new EventEmitter<number>();
  @Output() resetOffset = new EventEmitter<void>();

  @ViewChild('lyricsScroll') lyricsScrollRef?: ElementRef<HTMLElement>;
  @ViewChild('webFileInput') webFileInputRef?: ElementRef<HTMLInputElement>;

  private readonly manualScrollPaused = signal(false);
  private manualPauseTimer: ReturnType<typeof setTimeout> | null = null;

  get sourceLabel(): string {
    switch (this.lyrics?.source) {
      case 'imported':
        return 'Imported Lyrics';
      case 'embedded':
        return 'Embedded Lyrics';
      case 'lrc_sidecar':
        return 'Local .LRC';
      default:
        return 'No Lyrics';
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['lyrics']) {
      this.manualScrollPaused.set(false);
      this.scrollToActiveLine(false);
    } else if (changes['activeIndex'] && !this.manualScrollPaused()) {
      this.scrollToActiveLine(true);
    }
  }

  ngOnDestroy(): void {
    if (this.manualPauseTimer) {
      clearTimeout(this.manualPauseTimer);
      this.manualPauseTimer = null;
    }
  }

  onManualScroll(): void {
    this.manualScrollPaused.set(true);
    if (this.manualPauseTimer) {
      clearTimeout(this.manualPauseTimer);
    }
    this.manualPauseTimer = setTimeout(() => {
      this.manualPauseTimer = null;
      this.manualScrollPaused.set(false);
      this.scrollToActiveLine(true);
    }, 3000);
  }

  onLineClick(line: LyricLine): void {
    if (line.timeMs === null) return;
    this.manualScrollPaused.set(false);
    this.seekToLine.emit(line);
  }

  triggerImport(): void {
    if (this.isNative) {
      this.importNative.emit();
    } else {
      this.webFileInputRef?.nativeElement?.click();
    }
  }

  onWebFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.importRawText.emit(reader.result);
      }
    };
    reader.readAsText(file);
  }

  formatOffsetLabel(ms: number): string {
    if (!ms) return '0.0s';
    const sec = (ms / 1000).toFixed(1);
    return ms > 0 ? `+${sec}s` : `${sec}s`;
  }

  private scrollToActiveLine(smooth: boolean): void {
    if (this.activeIndex < 0) return;
    const container = this.lyricsScrollRef?.nativeElement;
    if (!container) return;
    const activeEl = container.querySelector(
      `[data-lyric-idx="${this.activeIndex}"]`
    ) as HTMLElement | null;
    if (!activeEl) return;

    const targetTop =
      activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
    const clampedTop = Math.max(0, targetTop);
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({
        top: clampedTop,
        behavior: smooth ? 'smooth' : 'auto',
      });
    } else {
      container.scrollTop = clampedTop;
    }
  }
}
