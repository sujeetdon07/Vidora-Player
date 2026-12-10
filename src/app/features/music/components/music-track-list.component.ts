import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MusicPlayerService, MusicTrack } from '../../../core/services/music-player.service';
import { VidoraIconComponent } from '../../../shared/components/vidora-icon';

const ROW_HEIGHT_PX = 68;
const VIRTUAL_THRESHOLD = 80;
const OVERSCAN_ROWS = 6;

@Component({
  selector: 'app-music-track-list',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="track-list virtual-host" [style.padding-top.px]="topSpacerPx()" [style.padding-bottom.px]="bottomSpacerPx()">
      @for (track of visibleTracks(); track track.id; let localIdx = $index) {
        @let isSelected = selectionMode && selectedIds.has(track.id);
        @let isActive = currentTrackId === track.id;
        <div
          class="track-row"
          [class.active]="isActive"
          [class.selected]="isSelected"
          (click)="onRowClick(track)"
          (touchstart)="onRowTouchStart(track, $event)"
          (touchmove)="onRowTouchMove($event)"
          (touchend)="cancelLongPress()"
          (touchcancel)="cancelLongPress()"
        >
          @if (selectionMode) {
            <button
              type="button"
              class="select-check-btn m3-icon-btn"
              (click)="toggleSelectTrack(track, $event)"
              [attr.aria-label]="isSelected ? 'Deselect song' : 'Select song'"
            >
              <vidora-icon
                [name]="isSelected ? 'check_box' : 'check_box_outline_blank'"
                [size]="22"
              ></vidora-icon>
            </button>
          }

          <div class="track-art-box">
            @if (musicService.getTrackArtwork(track); as artSrc) {
              <img [src]="artSrc" alt="" loading="lazy" />
            } @else {
              <div class="art-placeholder">
                <vidora-icon name="music_note" [size]="20"></vidora-icon>
              </div>
            }
            @if (isActive && isPlaying) {
              <div class="playing-overlay">
                <div class="live-eq-bars" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
              </div>
            }
          </div>

          <div class="track-meta">
            <h4 class="track-title">
              @if (showTrackNumber && track.trackNumber) {
                <span class="track-num-prefix">{{ track.trackNumber }}.</span>
              }
              {{ track.title }}
            </h4>
            <p class="track-sub">
              <span>{{ track.artist || 'Unknown Artist' }}</span>
              <span class="dot-sep">•</span>
              <span>{{ formatDuration(track.duration) }}</span>
              @if (track.album && track.album !== 'Unknown Album') {
                <span class="dot-sep hide-xs">•</span>
                <span class="album-tag hide-xs">{{ track.album }}</span>
              }
            </p>
          </div>

          @if (!selectionMode) {
            <div class="track-right-col">
              @if (allowPlaylistRemove) {
                <button
                  type="button"
                  class="fav-btn m3-icon-btn"
                  (click)="onRemovePlaylist(track, $event)"
                  title="Remove from playlist"
                  aria-label="Remove from playlist"
                >
                  <vidora-icon name="close" [size]="18"></vidora-icon>
                </button>
              } @else {
                <button
                  type="button"
                  class="fav-btn m3-icon-btn"
                  [class.is-fav]="musicService.isFavorite(track.id)"
                  (click)="onToggleFav(track.id, $event)"
                  aria-label="Toggle favorite"
                >
                  <vidora-icon
                    [name]="musicService.isFavorite(track.id) ? 'favorite' : 'favorite_border'"
                    [size]="18"
                  ></vidora-icon>
                </button>
              }
              <button
                type="button"
                class="track-more-btn m3-icon-btn"
                (click)="onOpenMenu(track, $event)"
                aria-label="Track options"
              >
                <vidora-icon name="more_vert" [size]="20"></vidora-icon>
              </button>
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host {
      display: block;
    }
    .track-list.virtual-host {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .track-row {
      min-height: 64px;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px 10px;
      border-radius: 16px;
      background: transparent;
      cursor: pointer;
      content-visibility: auto;
      contain-intrinsic-size: 68px;
      transition: transform 0.12s ease, background 0.16s ease, box-shadow 0.18s ease;
    }
    .track-row:active {
      transform: scale(0.99);
      background: rgba(255, 255, 255, 0.05);
    }
    :host-context(.theme-light) .track-row:active {
      background: rgba(15, 23, 42, 0.04);
    }
    .track-row.active {
      background: var(--music-active-row-gradient, linear-gradient(135deg, #9886f8 0%, #7d67f0 100%));
      color: var(--primary-accent-text, #ffffff);
      box-shadow: 0 10px 24px rgba(101, 80, 227, 0.26);
    }
    .track-row.selected {
      background: rgba(var(--primary-accent-rgb, 139, 92, 246), 0.18);
    }
    .track-row.active .track-title,
    .track-row.active .track-sub,
    .track-row.active .track-num-prefix {
      color: var(--primary-accent-text, #ffffff);
      opacity: 1;
    }
    .select-check-btn {
      width: 38px;
      height: 38px;
      min-width: 38px;
      min-height: 38px;
      color: var(--primary-accent, #a78bfa);
      border: none;
      background: transparent;
      display: grid;
      place-items: center;
      padding: 0;
    }
    :host-context(.theme-light) .select-check-btn {
      color: color-mix(in srgb, var(--primary-accent, #6d28d9) 82%, #0f172a);
    }
    .track-art-box {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      overflow: hidden;
      flex-shrink: 0;
      position: relative;
      border: 2px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
    }
    .track-row.active .track-art-box {
      border-color: rgba(255, 255, 255, 0.85);
    }
    .track-art-box img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .art-placeholder {
      width: 100%;
      height: 100%;
      display: grid;
      place-items: center;
      background: rgba(var(--primary-accent-rgb, 139, 92, 246), 0.18);
      color: var(--primary-accent, #a78bfa);
    }
    :host-context(.theme-light) .art-placeholder {
      background: #ffffff;
      color: var(--primary-accent, #7c3aed);
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
    }
    .track-row.active .art-placeholder {
      background: #ffffff;
      color: var(--primary-accent, #7c3aed);
    }
    .playing-overlay {
      position: absolute;
      inset: 0;
      background: rgba(0, 0, 0, 0.42);
      display: grid;
      place-items: center;
    }
    .live-eq-bars {
      display: flex;
      align-items: flex-end;
      gap: 2.5px;
      height: 14px;
    }
    .live-eq-bars span {
      width: 3px;
      height: 6px;
      border-radius: 99px;
      background: #ffffff;
      animation: listEqBounce 0.65s ease-in-out infinite alternate;
    }
    .live-eq-bars span:nth-child(2) { animation-delay: 0.2s; }
    .live-eq-bars span:nth-child(3) { animation-delay: 0.38s; }
    .track-meta {
      flex: 1;
      min-width: 0;
    }
    .track-title {
      margin: 0 0 3px;
      font-size: 14.5px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    :host-context(.theme-light) .track-title {
      color: #0f172a;
    }
    .track-num-prefix {
      opacity: 0.6;
      font-size: 12.5px;
      margin-right: 4px;
    }
    :host-context(.theme-light) .track-num-prefix {
      color: #475569;
      opacity: 1;
    }
    .track-sub {
      margin: 0;
      font-size: 12px;
      opacity: 0.68;
      display: flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    :host-context(.theme-light) .track-sub {
      color: #475569;
      opacity: 1;
    }
    .album-tag {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .track-right-col {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .fav-btn {
      width: 32px;
      height: 32px;
      min-width: 32px;
      min-height: 32px;
      border-radius: 50%;
      border: none;
      background: rgba(255, 255, 255, 0.08);
      color: var(--primary-accent, #a78bfa);
      display: grid;
      place-items: center;
    }
    :host-context(.theme-light) .fav-btn {
      background: #ffffff;
      color: var(--primary-accent, #7965f5);
      box-shadow: 0 4px 12px rgba(var(--primary-accent-rgb, 121, 101, 245), 0.14);
    }
    .track-row.active .fav-btn {
      background: #ffffff;
      color: var(--primary-accent, #7965f5);
    }
    .fav-btn.is-fav,
    .track-row.active .fav-btn.is-fav {
      color: #ef4444;
    }
    .track-more-btn {
      width: 34px;
      height: 34px;
      min-width: 34px;
      min-height: 34px;
      border: none;
      background: transparent;
      color: inherit;
      opacity: 0.72;
      display: grid;
      place-items: center;
    }
    :host-context(.theme-light) .track-more-btn {
      color: #475569;
      opacity: 1;
    }
    .track-row.active .track-more-btn {
      color: var(--primary-accent-text, #ffffff);
      opacity: 0.94;
    }
    @media (max-width: 380px) {
      .hide-xs { display: none; }
    }
    @keyframes listEqBounce {
      from { height: 4px; }
      to { height: 14px; }
    }
  `],
})
export class MusicTrackListComponent implements OnInit, OnChanges, OnDestroy {
  readonly musicService = inject(MusicPlayerService);
  private readonly hostRef = inject(ElementRef<HTMLElement>);

  @Input({ required: true }) set tracks(val: MusicTrack[]) {
    this.tracksSignal.set(val || []);
  }
  @Input() currentTrackId: string | null = null;
  @Input() isPlaying = false;
  @Input() selectionMode = false;
  @Input() selectedIds: Set<string> = new Set<string>();
  @Input() allowPlaylistRemove = false;
  @Input() showTrackNumber = false;

  @Output() trackClick = new EventEmitter<MusicTrack>();
  @Output() trackLongPress = new EventEmitter<MusicTrack>();
  @Output() trackSelectToggle = new EventEmitter<MusicTrack>();
  @Output() favoriteToggle = new EventEmitter<{ id: string; event: Event }>();
  @Output() menuOpen = new EventEmitter<{ track: MusicTrack; event: Event }>();
  @Output() playlistRemove = new EventEmitter<{ track: MusicTrack; event: Event }>();

  private readonly tracksSignal = signal<MusicTrack[]>([]);
  private readonly scrollTopSignal = signal<number>(0);
  private readonly viewportHeightSignal = signal<number>(720);

  private scrollParent: HTMLElement | null = null;
  private rafId: number | null = null;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private touchStartX = 0;
  private touchStartY = 0;
  private suppressedNextClick = false;

  private readonly range = computed(() => {
    const list = this.tracksSignal();
    const total = list.length;
    if (total <= VIRTUAL_THRESHOLD) {
      return { start: 0, end: total, topPx: 0, bottomPx: 0 };
    }
    const scrollTop = Math.max(0, this.scrollTopSignal());
    const vh = Math.max(360, this.viewportHeightSignal());
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX) - OVERSCAN_ROWS);
    const visibleCount = Math.ceil(vh / ROW_HEIGHT_PX) + OVERSCAN_ROWS * 2;
    const end = Math.min(total, start + visibleCount);
    return {
      start,
      end,
      topPx: start * ROW_HEIGHT_PX,
      bottomPx: Math.max(0, (total - end) * ROW_HEIGHT_PX),
    };
  });

  readonly visibleTracks = computed(() => {
    const list = this.tracksSignal();
    const r = this.range();
    return list.slice(r.start, r.end);
  });

  readonly topSpacerPx = computed(() => this.range().topPx);
  readonly bottomSpacerPx = computed(() => this.range().bottomPx);

  ngOnInit(): void {
    this.attachScrollListener();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['tracks']) {
      this.recomputeViewport();
    }
  }

  ngOnDestroy(): void {
    this.cancelLongPress();
    if (this.scrollParent) {
      this.scrollParent.removeEventListener('scroll', this.handleScroll);
      this.scrollParent = null;
    }
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private attachScrollListener(): void {
    if (typeof window === 'undefined') return;
    const el = this.hostRef.nativeElement as HTMLElement;
    const scroller = el.closest('.music-content') as HTMLElement | null;
    if (!scroller) return;
    this.scrollParent = scroller;
    this.recomputeViewport();
    scroller.addEventListener('scroll', this.handleScroll, { passive: true });
  }

  private readonly handleScroll = (): void => {
    if (this.rafId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        this.recomputeViewport();
      });
    } else {
      this.recomputeViewport();
    }
  };

  private recomputeViewport(): void {
    if (!this.scrollParent) return;
    const hostTopOffset = Math.max(0, this.hostRef.nativeElement.offsetTop || 0);
    const relScroll = Math.max(0, this.scrollParent.scrollTop - hostTopOffset);
    this.scrollTopSignal.set(relScroll);
    if (this.scrollParent.clientHeight > 0) {
      this.viewportHeightSignal.set(this.scrollParent.clientHeight);
    }
  }

  onRowClick(track: MusicTrack): void {
    if (this.suppressedNextClick) {
      this.suppressedNextClick = false;
      return;
    }
    if (this.selectionMode) {
      this.trackSelectToggle.emit(track);
      return;
    }
    this.trackClick.emit(track);
  }

  toggleSelectTrack(track: MusicTrack, event: Event): void {
    event.stopPropagation();
    this.trackSelectToggle.emit(track);
  }

  onToggleFav(id: string, event: Event): void {
    event.stopPropagation();
    this.favoriteToggle.emit({ id, event });
  }

  onOpenMenu(track: MusicTrack, event: Event): void {
    event.stopPropagation();
    this.menuOpen.emit({ track, event });
  }

  onRemovePlaylist(track: MusicTrack, event: Event): void {
    event.stopPropagation();
    this.playlistRemove.emit({ track, event });
  }

  onRowTouchStart(track: MusicTrack, event: TouchEvent): void {
    if (this.selectionMode || event.touches.length !== 1) return;
    this.touchStartX = event.touches[0].clientX;
    this.touchStartY = event.touches[0].clientY;
    this.cancelLongPress();
    this.longPressTimer = setTimeout(() => {
      this.suppressedNextClick = true;
      this.trackLongPress.emit(track);
    }, 460);
  }

  onRowTouchMove(event: TouchEvent): void {
    if (!this.longPressTimer || event.touches.length !== 1) return;
    const dx = Math.abs(event.touches[0].clientX - this.touchStartX);
    const dy = Math.abs(event.touches[0].clientY - this.touchStartY);
    if (dx > 12 || dy > 12) {
      this.cancelLongPress();
    }
  }

  cancelLongPress(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  formatDuration(seconds: number): string {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '0:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
}
