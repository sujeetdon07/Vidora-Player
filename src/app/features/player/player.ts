import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  inject,
  signal,
  computed,
  effect
} from '@angular/core';

import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Subscription } from 'rxjs';

import { Video, AudioTrackInfo } from '../../core/models/video';
import { PlayerService } from '../../core/services/player';
import { LibraryService } from '../../core/services/library';
import { VideoStateService } from '../../core/services/video-state';
import { SettingsService } from '../../core/services/settings';
import { HistoryService } from '../../core/services/history';
import { PlaylistService } from '../../core/services/playlist';
import { SubtitleService, SubtitleCue } from '../../core/services/subtitle';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { TranslatePipe } from '../../core/services/translation';

@Component({
  selector: 'app-player',
  standalone: true,
  imports: [NativeAdCardComponent, TranslatePipe],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class Player implements AfterViewInit, OnDestroy {
  private readonly router = inject(Router);
  readonly playerService = inject(PlayerService);
  private readonly videoState = inject(VideoStateService);
  private readonly libraryService = inject(LibraryService);
  private readonly settingsService = inject(SettingsService);
  readonly historyService = inject(HistoryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly subtitleService = inject(SubtitleService);

  @ViewChild('videoContainer')
  videoContainer!: ElementRef<HTMLElement>;

  // Synchronized Player Signals
  readonly isPlaying = this.playerService.isPlaying;
  readonly currentTime = this.playerService.currentTime;
  readonly duration = this.playerService.duration;
  readonly volume = this.playerService.volume;
  readonly isMuted = this.playerService.isMuted;

  // Saved Settings
  readonly settings = this.settingsService.settings;

  // Component States
  readonly isWeb = Capacitor.getPlatform() === 'web';
  readonly isLocked = signal(false);
  readonly isNightMode = signal(false);
  readonly isShuffleEnabled = signal(false);
  readonly isCaptionsEnabled = signal(false);
  readonly repeatMode = signal<'off' | 'one' | 'all'>('off'); // off, one, all
  readonly playbackSpeed = signal(1.0);
  readonly screenMode = signal('fit');
  readonly brightnessLevel = signal(1.0); // 1.0 = Max, 0.1 = Min

  // Orientation State
  readonly orientationMode = signal<'auto' | 'portrait' | 'landscape'>('auto');

  // Subtitle custom styles
  readonly subtitleSize = signal<'small' | 'medium' | 'large' | 'extra'>('medium');
  readonly subtitleColor = signal<'white' | 'yellow' | 'green' | 'cyan'>('white');
  readonly subtitleBackground = signal<'none' | 'translucent' | 'solid'>('translucent');
  readonly subtitlePosition = signal<'bottom' | 'center' | 'top'>('bottom');
  readonly subtitleDelay = signal(0); // in seconds
  readonly subtitleCues = signal<SubtitleCue[]>([]);
  readonly activeSubfileName = signal('');

  // Active video info
  currentVideo: Video | null = null;
  readonly playlist = signal<Video[]>([]);
  currentIndex = 0;
  currentFolder = 'Other';
  readonly showUtilityBar = signal(true);
  readonly rotationAngle = signal(0);

  // Control Visibility
  readonly controlsVisible = signal(true);
  private controlsTimer: any = null;

  // Gestures Indicators State
  readonly gestureVisible = signal(false);
  readonly gestureType = signal<'volume' | 'brightness' | 'seek' | null>(null);
  readonly gestureValue = signal(0);
  readonly doubleTapIndicator = signal<'left' | 'right' | null>(null);
  readonly showSpeed2xIndicator = signal(false);

  // Gesture Internal variables
  private gestureStartX = 0;
  private gestureStartY = 0;
  private gestureStartVolume = 1.0;
  private gestureStartBrightness = 1.0;
  private gestureStartPosition = 0;
  private isGestureActive = false;
  private ignoreNextClick = false;

  private lastTapTime = 0;
  private tapTimer: any = null;
  private longPressTimer: any = null;
  private isLongPressActive = false;
  private savedSpeedBeforeLongPress = 1.0;

  // Swipe seek temporary position
  readonly dragSeekTime = signal(0);

  // Modal Overlays state
  readonly showResumePrompt = signal(false);
  readonly showAudioSelector = signal(false);
  readonly showSubSelector = signal(false);
  readonly showSpeedSelector = signal(false);
  readonly showAspectSelector = signal(false);
  readonly showInfoModal = signal(false);
  readonly showDecoderSelector = signal(false);
  readonly mediaInfo = this.playerService.mediaInfo;

  // Audio track native selection
  readonly realAudioTracks = signal<AudioTrackInfo[]>([]);
  readonly selectedAudioTrackName = signal<string>('Default');

  // Decoder selection (HW, SW, HW+)
  readonly selectedDecoder = signal<'HW' | 'SW' | 'HW+'>('HW');

  // Autoplay countdown timer
  readonly autoplayCountdown = signal<number | null>(null);
  private autoplayTimer: any = null;

  // RxJS subscriptions
  private endedSubscription: Subscription | null = null;
  private progressSubscription: Subscription | null = null;
  private backButtonListener: any = null;

  protected readonly Math = Math;

  // Subtitle cue calculated reactively
  readonly currentSubtitleCue = computed(() => {
    const time = this.currentTime();
    const delay = this.subtitleDelay();
    const cues = this.subtitleCues();
    if (!cues.length) return null;

    const matchTime = time + delay;
    return cues.find(c => matchTime >= c.start && matchTime <= c.end) || null;
  });

  constructor() {
    // Write progress to history periodically using effect
    effect(() => {
      const video = this.currentVideo;
      const pos = this.currentTime();
      const dur = this.duration();
      
      // Save progress to storage if playing, settings allowed, and valid progress
      if (video && pos > 0 && dur > 0 && this.isPlaying() && this.settings().resumePlayback) {
        this.historyService.saveProgress(video, pos, dur);
      }
    });
  }

  async ngAfterViewInit(): Promise<void> {
    document.documentElement.classList.add('in-player');
    document.body.classList.add('in-player');

    try {
      // 1. Connect player UI to Service container
      await this.playerService.connect(this.videoContainer.nativeElement);

      // 2. Load configurations from settings
      this.playbackSpeed.set(this.settings().defaultSpeed);
      this.screenMode.set(this.settings().defaultAspectRatio);
      this.isCaptionsEnabled.set(this.settings().autoplay); // use default caption mode
      
      this.subtitleSize.set(this.settings().subtitleSize);
      this.subtitleColor.set(this.settings().subtitleColor);
      this.subtitleBackground.set(this.settings().subtitleBackground);
      this.subtitlePosition.set(this.settings().subtitlePosition);
      this.subtitleDelay.set(this.settings().subtitleDelay);

      // Apply initial aspect ratio mode
      await this.applyScreenMode();

      // 3. Load video
      const selectedVideo = this.videoState.selectedVideo();
      if (!selectedVideo) {
        console.warn('Player: No selected video, returning to library.');
        this.router.navigate(['/library']);
        return;
      }

      this.currentVideo = selectedVideo;
      this.currentFolder = selectedVideo.folderName || 'Other';
      
      // Load current playlist
      const folderVideos = this.libraryService.getVideosByFolder(this.currentFolder);
      this.playlist.set(folderVideos.length ? folderVideos : [selectedVideo]);
      this.currentIndex = this.playlist().findIndex(v => v.id === selectedVideo.id);

      // 4. Register Listeners
      this.endedSubscription = this.playerService.videoEnded$.subscribe(() => {
        this.onVideoEnded();
      });

      this.backButtonListener = await App.addListener('backButton', () => {
        this.goBack();
      });

      // 5. Load and check resume progress
      await this.loadCurrentVideo();

    } catch (error) {
      console.error('Player: Failed to initialize:', error);
    }
  }

  ngOnDestroy(): void {
    document.documentElement.classList.remove('in-player');
    document.body.classList.remove('in-player');

    this.clearControlsTimer();
    this.clearAutoplayCountdown();

    if (this.tapTimer) clearTimeout(this.tapTimer);
    if (this.longPressTimer) clearTimeout(this.longPressTimer);

    if (this.endedSubscription) {
      this.endedSubscription.unsubscribe();
    }
    if (this.backButtonListener) {
      this.backButtonListener.remove();
    }

    // Restore orientation back to normal when leaving player
    if (this.playerService.fullscreen()) {
      void this.playerService.toggleFullscreen();
    }

    void this.playerService.disconnect();
  }

  // =========================================================
  // LOAD MEDIA
  // =========================================================

  private async loadCurrentVideo(): Promise<void> {
    const video = this.currentVideo;
    if (!video?.src) return;

    this.clearAutoplayCountdown();
    this.showResumePrompt.set(false);

    // Load embedded subtitles if any
    const embedded = this.subtitleService.loadEmbeddedSubtitles(video.src);
    this.subtitleCues.set(embedded);
    this.activeSubfileName.set(embedded.length ? 'Embedded Captions' : '');

    // Check if we have saved progress in history
    const savedPos = this.historyService.getProgress(video.id);

    const playUrl = (Capacitor.isNativePlatform() && video.nativeUri) ? video.nativeUri : video.src;

    if (savedPos > 5 && this.settings().resumePlayback) {
      // Pause first, display prompt dialog
      await this.playerService.loadSource(playUrl, false, video);
      this.showResumePrompt.set(true);
      this.showControls();
    } else {
      // Direct load with speed setting
      await this.playerService.loadSource(playUrl, this.settings().autoplay, video);
      await this.playerService.setPlaybackRate(this.playbackSpeed());
      this.startControlsTimer();
    }

    // Load real audio tracks from video file
    setTimeout(() => {
      void this.queryAudioTracks();
    }, 1200);
  }

  private async queryAudioTracks(): Promise<void> {
    try {
      const tracks = await this.playerService.getAudioTracks();
      this.realAudioTracks.set(tracks);
      const active = tracks.find(t => t.isSelected);
      if (active) {
        this.selectedAudioTrackName.set(active.name);
      }
    } catch (e) {
      console.warn('Player: Failed to query audio tracks', e);
    }
  }

  async resumeVideo(): Promise<void> {
    this.showResumePrompt.set(false);
    const savedPos = this.historyService.getProgress(this.currentVideo?.id || '');
    await this.playerService.seek(savedPos);
    await this.playerService.setPlaybackRate(this.playbackSpeed());
    await this.playerService.play();
    this.startControlsTimer();
  }

  async restartVideo(): Promise<void> {
    this.showResumePrompt.set(false);
    await this.playerService.seek(0);
    await this.playerService.setPlaybackRate(this.playbackSpeed());
    await this.playerService.play();
    this.startControlsTimer();
  }

  // =========================================================
  // CONTROLS VISIBILITY
  // =========================================================

  toggleControls(): void {
    if (this.isLocked()) {
      return;
    }

    this.controlsVisible.update(v => !v);
    if (this.controlsVisible()) {
      this.startControlsTimer();
    } else {
      this.clearControlsTimer();
    }
  }

  showControls(): void {
    if (this.isLocked()) return;
    this.controlsVisible.set(true);
    this.startControlsTimer();
  }

  private startControlsTimer(): void {
    this.clearControlsTimer();
    if (!this.isPlaying()) return;

    this.controlsTimer = setTimeout(() => {
      this.controlsVisible.set(false);
    }, 4000);
  }

  private clearControlsTimer(): void {
    if (this.controlsTimer) {
      clearTimeout(this.controlsTimer);
      this.controlsTimer = null;
    }
  }

  // =========================================================
  // PLAYBACK COMMANDS
  // =========================================================

  async togglePlay(): Promise<void> {
    await this.playerService.togglePlay();
    setTimeout(() => {
      if (this.isPlaying()) {
        this.startControlsTimer();
      } else {
        this.showControls();
      }
    }, 100);
  }

  async playNext(): Promise<void> {
    const list = this.playlist();
    if (!list.length) return;

    if (this.isShuffleEnabled()) {
      this.currentIndex = Math.floor(Math.random() * list.length);
    } else {
      this.currentIndex = (this.currentIndex + 1) % list.length;
    }

    this.currentVideo = list[this.currentIndex] || null;
    this.videoState.setSelectedVideo(this.currentVideo!);
    await this.loadCurrentVideo();
  }

  async playPrevious(): Promise<void> {
    const list = this.playlist();
    if (!list.length) return;

    this.currentIndex = this.currentIndex <= 0 ? list.length - 1 : this.currentIndex - 1;
    this.currentVideo = list[this.currentIndex] || null;
    this.videoState.setSelectedVideo(this.currentVideo!);
    await this.loadCurrentVideo();
  }

  readonly isSeeking = signal(false);

  onSeekInput(event: Event): void {
    this.showControls();
    this.isSeeking.set(true);
    const value = +(event.target as HTMLInputElement).value;
    this.playerService.currentTime.set(value);
  }

  async onSeekChange(event: Event): Promise<void> {
    const value = +(event.target as HTMLInputElement).value;
    this.isSeeking.set(false);
    await this.playerService.seek(value);
  }

  async seekSlider(event: Event): Promise<void> {
    this.showControls();
    const value = +(event.target as HTMLInputElement).value;
    await this.playerService.seek(value);
  }

  // =========================================================
  // AUTOPLAY ON COMPLETED
  // =========================================================

  private onVideoEnded(): void {
    // 1. Check loop repeat settings
    if (this.repeatMode() === 'one') {
      void this.playerService.seek(0);
      void this.playerService.play();
      return;
    }

    const hasNext = this.currentIndex < this.playlist().length - 1 || this.repeatMode() === 'all';
    
    // 2. Check autoplay settings
    if (hasNext && this.settings().autoplay) {
      this.startAutoplayCountdown();
    } else if (hasNext && this.repeatMode() === 'all') {
      void this.playNext();
    } else {
      void this.playerService.pause();
      this.showControls();
    }
  }

  private startAutoplayCountdown(): void {
    this.clearAutoplayCountdown();
    this.autoplayCountdown.set(5); // 5 seconds timer
    this.showControls();

    this.autoplayTimer = setInterval(() => {
      const remaining = this.autoplayCountdown();
      if (remaining === null) {
        this.clearAutoplayCountdown();
        return;
      }

      if (remaining <= 1) {
        this.clearAutoplayCountdown();
        void this.playNext();
      } else {
        this.autoplayCountdown.set(remaining - 1);
      }
    }, 1000);
  }

  clearAutoplayCountdown(): void {
    if (this.autoplayTimer) {
      clearInterval(this.autoplayTimer);
      this.autoplayTimer = null;
    }
    this.autoplayCountdown.set(null);
  }

  // =========================================================
  // GESTURES & DOUBLE TAPS
  // =========================================================

  handleVideoTap(event: MouseEvent): void {
    if (this.ignoreNextClick) {
      this.ignoreNextClick = false;
      return;
    }

    const element = event.currentTarget as HTMLElement;
    const rect = element.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const width = rect.width;

    const isLeft = x < width * 0.35;
    const isRight = x > width * 0.65;
    const now = Date.now();

    // Double Tap detection
    if (now - this.lastTapTime < 300) {
      if (this.tapTimer) {
        clearTimeout(this.tapTimer);
        this.tapTimer = null;
      }

      if (this.isLocked()) {
        // Unlock prompt
        return;
      }

      if (this.settings().doubleTapEnabled) {
        if (isLeft) {
          this.triggerDoubleTapSeek('left');
        } else if (isRight) {
          this.triggerDoubleTapSeek('right');
        } else {
          void this.togglePlay();
        }
      }

      this.lastTapTime = 0;
      return;
    }

    this.lastTapTime = now;
    
    // Schedule Single Tap execution
    this.tapTimer = setTimeout(() => {
      this.toggleControls();
    }, 300);
  }

  private triggerDoubleTapSeek(direction: 'left' | 'right'): void {
    const sec = this.settings().doubleTapDuration;
    
    this.doubleTapIndicator.set(direction);
    setTimeout(() => this.doubleTapIndicator.set(null), 800);

    if (direction === 'left') {
      void this.playerService.rewind(sec);
    } else {
      void this.playerService.forward(sec);
    }
  }

  handleTouchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    if (!touch) return;

    this.gestureStartX = touch.clientX;
    this.gestureStartY = touch.clientY;
    this.gestureStartVolume = this.volume();
    this.gestureStartBrightness = this.brightnessLevel();
    this.gestureStartPosition = this.currentTime();
    this.isGestureActive = false;

    // Start Long Press timer for 2x speed-up
    if (!this.isLocked() && this.isPlaying()) {
      if (this.longPressTimer) clearTimeout(this.longPressTimer);
      this.isLongPressActive = false;

      this.longPressTimer = setTimeout(() => {
        this.isLongPressActive = true;
        this.savedSpeedBeforeLongPress = this.playbackSpeed();
        this.showSpeed2xIndicator.set(true);
        void this.playerService.setPlaybackRate(2.0);
      }, 600);
    }
  }

  handleTouchMove(event: TouchEvent): void {
    const touch = event.touches[0];
    if (!touch) return;

    const deltaX = touch.clientX - this.gestureStartX;
    const deltaY = touch.clientY - this.gestureStartY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);

    // Cancel long press timer if finger moves
    if (Math.max(absX, absY) > 15) {
      if (this.longPressTimer) {
        clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
    }

    if (this.isLocked() || this.isLongPressActive) {
      return;
    }

    // Ignore small jitters
    if (!this.isGestureActive && Math.max(absX, absY) < 15) {
      return;
    }

    this.isGestureActive = true;
    this.ignoreNextClick = true;

    // 1. Horizontal Swipe (Seek Preview)
    if (absX > absY && this.settings().seekEnabled) {
      const dur = this.duration();
      if (!dur) return;

      const seekFactor = (deltaX / window.innerWidth) * dur;
      const targetTime = Math.max(0, Math.min(dur, this.gestureStartPosition + seekFactor));
      
      this.dragSeekTime.set(targetTime);
      this.gestureType.set('seek');
      this.gestureValue.set(targetTime - this.gestureStartPosition);
      this.gestureVisible.set(true);
    }
    
    // 2. Vertical Swipe
    else {
      const screenWidth = window.innerWidth;
      const isLeftSide = this.gestureStartX < screenWidth / 2;
      const sensitivity = 0.003; // Adjust gesture speed

      // Left Side: Brightness Overlay
      if (isLeftSide && this.settings().brightnessEnabled) {
        const level = Math.max(0.1, Math.min(1.0, this.gestureStartBrightness - deltaY * sensitivity * 200));
        this.brightnessLevel.set(level);
        this.gestureType.set('brightness');
        this.gestureValue.set(Math.round(level * 100));
        this.gestureVisible.set(true);
      }
      
      // Right Side: Volume
      else if (!isLeftSide && this.settings().volumeEnabled) {
        const level = Math.max(0.0, Math.min(1.0, this.gestureStartVolume - deltaY * sensitivity));
        void this.playerService.setVolume(level);
        this.gestureType.set('volume');
        this.gestureValue.set(Math.round(level * 100));
        this.gestureVisible.set(true);
      }
    }
  }

  handleTouchEnd(): void {
    // Clear long press if active
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }

    if (this.isLongPressActive) {
      this.isLongPressActive = false;
      this.showSpeed2xIndicator.set(false);
      void this.playerService.setPlaybackRate(this.savedSpeedBeforeLongPress);
      return;
    }

    if (!this.isGestureActive) {
      return;
    }

    this.isGestureActive = false;

    // Apply swipe seek on release
    if (this.gestureType() === 'seek') {
      void this.playerService.seek(this.dragSeekTime());
    }

    setTimeout(() => {
      this.gestureVisible.set(false);
      this.gestureType.set(null);
    }, 700);
  }

  // =========================================================
  // SUBTITLES MANAGEMENT
  // =========================================================

  async pickSubtitleFile(): Promise<void> {
    const result = await this.subtitleService.pickSubtitleFile();
    if (result) {
      this.subtitleCues.set(result.cues);
      this.activeSubfileName.set(result.name);
      this.isCaptionsEnabled.set(true);
      this.showSubSelector.set(false);
    }
  }

  clearLoadedSubtitles(): void {
    this.subtitleCues.set([]);
    this.activeSubfileName.set('');
    this.isCaptionsEnabled.set(false);
    this.showSubSelector.set(false);
  }

  adjustSubDelay(amount: number): void {
    this.subtitleDelay.update(d => d + amount);
  }

  // =========================================================
  // SPEED, RESIZE, LOCK & MORE OPTIONS
  // =========================================================

  toggleLock(): void {
    this.isLocked.update(v => !v);
    if (this.isLocked()) {
      this.controlsVisible.set(false);
      this.clearControlsTimer();
    } else {
      this.showControls();
    }
  }

  async selectSpeed(rate: number): Promise<void> {
    this.playbackSpeed.set(rate);
    this.showSpeedSelector.set(false);
    await this.playerService.setPlaybackRate(rate);
  }

  async selectAspectRatio(mode: string): Promise<void> {
    this.screenMode.set(mode);
    this.showAspectSelector.set(false);
    await this.applyScreenMode();
  }

  private async applyScreenMode(): Promise<void> {
    await this.playerService.setVideoResizeMode(this.screenMode());
  }

  toggleNightMode(): void {
    this.isNightMode.update(v => !v);
  }

  toggleSubSelector(): void {
    this.showSubSelector.update(v => !v);
  }

  async toggleAudioSelector(): Promise<void> {
    this.showAudioSelector.update(v => !v);
    if (this.showAudioSelector()) {
      await this.queryAudioTracks();
    }
  }

  async selectTrack(track: any): Promise<void> {
    await this.playerService.selectAudioTrack(track.groupIndex, track.trackIndex);
    this.selectedAudioTrackName.set(track.name);
    this.showAudioSelector.set(false);
    await this.queryAudioTracks();
  }

  toggleDecoderSelector(): void {
    this.showDecoderSelector.update(v => !v);
  }

  selectDecoder(mode: string): void {
    this.selectedDecoder.set(mode as 'HW' | 'SW' | 'HW+');
    this.showDecoderSelector.set(false);
  }

  toggleSettings(): void {
    this.toggleSubSelector();
  }

  toggleSpeedSelector(): void {
    this.showSpeedSelector.update(v => !v);
  }

  toggleAspectSelector(): void {
    this.showAspectSelector.update(v => !v);
  }

  async toggleInfoModal(): Promise<void> {
    const next = !this.showInfoModal();
    this.showInfoModal.set(next);
    if (next) {
      await this.playerService.fetchMediaInfo();
    }
  }

  formatFileSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return 'Unknown';
    if (bytes >= 1024 * 1024 * 1024) {
      return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    }
    return (bytes / 1024).toFixed(0) + ' KB';
  }

  toggleShuffle(): void {
    this.isShuffleEnabled.update(v => !v);
  }

  toggleRepeat(): void {
    const modes: ('off' | 'one' | 'all')[] = ['off', 'one', 'all'];
    const currentIdx = modes.indexOf(this.repeatMode());
    const nextIdx = (currentIdx + 1) % modes.length;
    this.repeatMode.set(modes[nextIdx]!);
  }

  cycleOrientation(): void {
    const modes: ('auto' | 'portrait' | 'landscape')[] = ['auto', 'portrait', 'landscape'];
    const currentIdx = modes.indexOf(this.orientationMode());
    const nextIdx = (currentIdx + 1) % modes.length;
    this.orientationMode.set(modes[nextIdx]!);
  }

  toggleRotation(): void {
    this.rotationAngle.update(angle => (angle + 90) % 360);
  }

  toggleUtilityBar(): void {
    this.showUtilityBar.update(v => !v);
  }

  // =========================================================
  // NAVIGATION & PRESENTATION
  // =========================================================

  goBack(): void {
    void this.playerService.pause();
    this.router.navigate(['/library'], { replaceUrl: true });
  }

  @HostListener('window:popstate', ['$event'])
  handleBrowserBack(event: PopStateEvent): void {
    event.preventDefault();
    this.goBack();
  }

  formatTime(seconds: number): string {
    if (!Number.isFinite(seconds)) return '00:00';
    const totalSeconds = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  formatSize(bytes?: number): string {
    if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '--';
    const units = ['B', 'KB', 'MB', 'GB'];
    const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / Math.pow(1024, exponent);
    return `${value.toFixed(1)} ${units[exponent]}`;
  }

  isFavorite(): boolean {
    return this.playlistService.isFavorite(this.currentVideo?.id || '');
  }

  toggleFavorite(): void {
    if (this.currentVideo) {
      this.playlistService.toggleFavorite(this.currentVideo);
    }
  }

  canGoPrevious(): boolean {
    return this.currentIndex > 0;
  }

  canGoNext(): boolean {
    return this.currentIndex < this.playlist().length - 1 || this.isShuffleEnabled();
  }
}