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
  effect,
  NgZone
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Subscription } from 'rxjs';

import { Video, AudioTrackInfo, SubtitleTrackInfo } from '../../core/models/video';
import { PlayerService, EqualizerInfo } from '../../core/services/player';
import { LibraryService, stripVideoExtension } from '../../core/services/library';
import { VideoStateService } from '../../core/services/video-state';
import { SettingsService } from '../../core/services/settings';
import { HistoryService } from '../../core/services/history';
import { PlaylistService } from '../../core/services/playlist';
import { SubtitleService, SubtitleCue, findSubtitleCueAt } from '../../core/services/subtitle';
import { NavigationService } from '../../core/services/navigation';
import { RecycleBinService } from '../../core/services/recycle-bin';
import { ThemeService } from '../../core/services/theme';
import { Share } from '@capacitor/share';
import { TranslationService } from '../../core/services/translation';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';
import { AdMobService } from '../../core/services/admob';

const CONTROLLER_AUTO_HIDE_MS = 2000;
const GESTURE_TUTORIAL_KEY = 'vidora-gesture-tutorial-completed';

export enum GestureState {
  IDLE = 'IDLE',
  POSSIBLE_TAP = 'POSSIBLE_TAP',
  POSSIBLE_DOUBLE_TAP = 'POSSIBLE_DOUBLE_TAP',
  BRIGHTNESS = 'BRIGHTNESS',
  VOLUME = 'VOLUME',
  SEEK = 'SEEK',
  PINCH_ZOOM = 'PINCH_ZOOM',
  LONG_PRESS = 'LONG_PRESS',
  LOCKED = 'LOCKED',
}

export interface VerticalHudData {
  type: 'brightness' | 'volume';
  value: string;
  percentage: number;
}

export interface PlayerHudMessage {
  id: string;
  type: 'volume' | 'brightness' | 'seek' | 'zoom' | 'general';
  icon?: string;
  label?: string;
  value?: string | number;
  percentage?: number;
  subtext?: string;
}

@Component({
  selector: 'app-player',
  standalone: true,
  imports: [CommonModule, FormsModule, VidoraIconComponent],
  templateUrl: './player.html',
  styleUrl: './player.scss',
})
export class Player implements AfterViewInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly playerService = inject(PlayerService);
  private readonly videoState = inject(VideoStateService);
  private readonly libraryService = inject(LibraryService);
  readonly isNativePlatform = signal(Capacitor.isNativePlatform());
  private readonly navService = inject(NavigationService);
  private readonly zone = inject(NgZone);
  private readonly settingsService = inject(SettingsService);
  readonly historyService = inject(HistoryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly subtitleService = inject(SubtitleService);
  private readonly recycleBinService = inject(RecycleBinService);
  readonly themeService = inject(ThemeService);
  readonly translationService = inject(TranslationService);
  readonly admobService = inject(AdMobService);
  readonly isLight = this.themeService.isLight;
  readonly activeClassicColor = this.themeService.activeClassicColor;

  t(key: string, defaultText?: string): string {
    return this.translationService.t(key, defaultText);
  }

  private readonly navCleanups: (() => void)[] = [];

  @ViewChild('videoContainer')
  videoContainer!: ElementRef<HTMLElement>;

  // Synchronized Player Signals from PlayerService
  readonly isPlaying = this.playerService.isPlaying;
  readonly currentTime = this.playerService.currentTime;
  readonly duration = this.playerService.duration;
  readonly volume = this.playerService.volume;
  readonly isMuted = this.playerService.isMuted;
  readonly mediaInfo = this.playerService.mediaInfo;

  // Application Settings
  readonly settings = this.settingsService.settings;

  // Platform & Lock
  readonly isWeb = Capacitor.getPlatform() === 'web';
  readonly isLocked = signal(false);
  readonly showUnlockButton = signal(false);
  readonly showLockedMessage = signal(false);
  readonly lockPillMode = signal<'locked' | 'unlock'>('locked');
  readonly isUnlocking = signal(false);
  private unlockOverlayTimer: any = null;

  // Quick Tools Strip (Page 1 or Page 2 in portrait)
  readonly toolsStripPage = signal<1 | 2>(1);
  readonly isToolsExpanded = signal(false);

  // Playback Features
  readonly isNightMode = signal(false);
  readonly isShuffleEnabled = signal(false);
  readonly isCaptionsEnabled = signal(false);
  readonly repeatMode = signal<'off' | 'one' | 'all'>('off');
  readonly playbackSpeed = signal(1.0);
  readonly screenMode = signal<'fit' | 'fill' | 'crop' | '100' | 'stretch' | '16:9' | '4:3' | 'original'>('fit');
  readonly brightnessLevel = signal(1.0); // 0.1 min to 1.0 max
  // Presentation orientation: false = portrait, true = landscape (90° CW)
  readonly isLandscapePresentation = signal(false);
  readonly isRotationLocked = signal(false);
  readonly zoomScale = signal(1.0);
  readonly videoScaling = signal<'fit' | 'center' | 'crop' | 'zoom' | 'stretch'>('fit');

  // ── Coordinate helpers ────────────────────────────────────────────────────
  //
  // When isLandscapePresentation=true the .player-page element is CSS-rotated
  // 90° CW.  Pointer events still arrive in viewport space.  These helpers
  // convert viewport coords to the player’s logical (element) coordinate space.
  //
  // Derivation (proven from transform matrix):
  //   Forward:  element(ex, ey) → viewport(ey, H − ex)
  //   Inverse:  viewport(vx, vy) → element(H − vy, vx)
  //   where H = window.innerHeight (portrait screen height = logical player width)
  private toLogicalCoord(clientX: number, clientY: number): { x: number; y: number } {
    if (!this.isLandscapePresentation()) return { x: clientX, y: clientY };
    const H = window.innerHeight;
    return { x: H - clientY, y: clientX };
  }

  // Width of the player’s logical coordinate space (used for zone classification).
  private logicalWidth(): number {
    return this.isLandscapePresentation() ? window.innerHeight : window.innerWidth;
  }

  // Active Video & Context
  currentVideo: Video | null = null;
  readonly currentVideoSignal = signal<Video | null>(null);
  readonly playlist = signal<Video[]>([]);
  currentIndex = 0;
  currentFolder = 'Other';

  // Subtitles
  readonly subtitleSize = signal<'small' | 'medium' | 'large' | 'extra'>('medium');
  readonly subtitleColor = signal<'white' | 'yellow' | 'green' | 'cyan' | 'magenta' | 'orange'>('white');
  readonly subtitleBackground = signal<'none' | 'translucent' | 'solid' | 'outline'>('translucent');
  readonly subtitlePosition = signal<'bottom' | 'center' | 'top'>('bottom');
  readonly subtitleDelay = signal(0);
  readonly subtitleCues = signal<SubtitleCue[]>([]);
  readonly activeSubfileName = signal('');

  // Controller Visibility & Inactivity Timer
  readonly controlsVisible = signal(true);
  private controlsTimer: any = null;

  // Gesture State & Feedback
  readonly activeVerticalHud = signal<VerticalHudData | null>(null);
  private verticalHudTimer: any = null;
  readonly dragSeekTime = signal(0);
  readonly doubleTapIndicator = signal<'left' | 'right' | null>(null);
  readonly showSpeed2xIndicator = signal(false);

  // Unified Pointer Engine State Machine
  private activePointers = new Map<number, { x: number; y: number; startX: number; startY: number }>();
  private gestureState: GestureState = GestureState.IDLE;

  // Single Pointer Coordinates & Initial Levels
  private gestureStartX = 0;
  private gestureStartY = 0;
  private gestureStartTime = 0;
  private gestureStartVolume = 1.0;
  private gestureStartBrightness = 1.0;
  private gestureStartPosition = 0;

  // Multi-touch Pinch Tracking
  private initialPinchDist = 0;
  private initialPinchScale = 1.0;

  // Deterministic Tap Arbitration
  private singleTapTimer: any = null;
  private lastTapTime = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  // Long Press Tracking
  private longPressTimer: any = null;
  private isLongPressActive = false;
  private savedSpeedBeforeLongPress = 1.0;

  // ── Gesture Tutorial ────────────────────────────────────────────────────────
  readonly showGestureTutorial = signal(false);
  readonly tutorialStep = signal(0);
  readonly TUTORIAL_TOTAL_STEPS = 6;

  // Modals & Drawers
  readonly showResumePrompt = signal(false);
  readonly showAudioSelector = signal(false);
  readonly showSubSelector = signal(false);
  readonly showSpeedSelector = signal(false);
  readonly showAspectSelector = signal(false);
  readonly showDecoderSelector = signal(false);
  readonly showEqualizerModal = signal(false);
  readonly showMoreMenu = signal(false);
  readonly moreMenuCategory = signal<'grid' | 'playback' | 'audio' | 'subtitles' | 'display'>('grid');
  readonly showInfoModal = signal(false);
  readonly showSleepTimerModal = signal(false);

  // Quick Action Dialog Modals State
  readonly showPlayerRenameModal = signal(false);
  readonly renameInputTitle = signal('');
  readonly showPlayerDeleteModal = signal(false);
  readonly playerDeleteModalStep = signal<'options' | 'confirm'>('options');
  readonly playerDeleteTargetMode = signal<'recycle' | 'permanent'>('recycle');
  readonly showPlayerPlaylistModal = signal(false);
  readonly newPlaylistName = signal('');
  readonly showCreatePlaylistInput = signal(false);
  readonly playlists = this.playlistService.playlists;

  readonly isCurrentFavorite = computed(() => {
    const v = this.currentVideoSignal();
    return v ? this.playlistService.isFavorite(v.id) : false;
  });

  // Video Player Pause State
  readonly isPausedByUser = signal(false);
  readonly userDismissedPauseAd = signal(false);

  dismissPauseAd(): void {
    this.userDismissedPauseAd.set(true);
    void this.admobService.hidePlayerPauseBanner();
  }

  readonly shouldShowPauseAd = computed(() => {
    return (
      this.isPausedByUser() &&
      !this.isPlaying() &&
      !this.playerService.pictureInPicture() &&
      !this.userDismissedPauseAd() &&
      !this.isAnyMenuOpen() &&
      !this.isLocked()
    );
  });

  // Audio Delay & Equalizer State
  readonly audioDelayMs = signal(0);
  readonly surround3D = signal(0);
  readonly activeEqPreset = signal<'Flat' | 'Classical' | 'Dance' | 'Bass' | 'Treble'>('Flat');
  readonly sleepTimerEndVideo = signal(false);

  // Real Audio Tracks & Native Decoder
  readonly realAudioTracks = signal<AudioTrackInfo[]>([]);
  readonly realSubtitleTracks = signal<SubtitleTrackInfo[]>([]);
  readonly selectedAudioTrackName = signal<string>('Hindi');
  readonly selectedAudioTrackIndex = signal<number | null>(null);
  readonly isAudioDisabled = signal(false);
  readonly useSwAudioDecoder = signal(false);
  readonly selectedDecoder = signal<'HW' | 'SW' | 'HW+'>(this.playerService.currentDecoderMode());

  isAudioTrackSelected(track: AudioTrackInfo): boolean {
    if (this.isAudioDisabled()) return false;
    const selIdx = this.selectedAudioTrackIndex();
    if (selIdx !== null && selIdx !== undefined) {
      return track.index === selIdx;
    }
    if (track.isSelected) return true;
    return this.selectedAudioTrackName() === track.name;
  }

  readonly displayedAudioTracks = computed(() => {
    const tracks = this.realAudioTracks();
    if (tracks.length > 0) return tracks;
    return [
      {
        index: 0,
        name: 'Hindi',
        language: 'Hindi',
        isSelected: !this.isAudioDisabled() && (this.selectedAudioTrackIndex() === 0 || this.selectedAudioTrackName() === 'Hindi'),
        isDefault: true
      },
      {
        index: 1,
        name: 'Telugu',
        language: 'Telugu',
        isSelected: !this.isAudioDisabled() && (this.selectedAudioTrackIndex() === 1 || this.selectedAudioTrackName() === 'Telugu'),
        isDefault: false
      }
    ] as AudioTrackInfo[];
  });

  // Real Equalizer State
  readonly equalizerData = signal<EqualizerInfo | null>(null);

  // A-B Repeat & Sleep Timer
  readonly abPointA = signal<number | null>(null);
  readonly abPointB = signal<number | null>(null);
  readonly sleepTimerSeconds = signal<number | null>(null);
  private sleepInterval: any = null;

  // Unified HUD state (replaces scattered toasts & ensures one active message)
  readonly activeHud = signal<PlayerHudMessage | null>(null);
  private hudTimer: any = null;
  private lastHapticTime = 0;

  // Legacy Toast Banner fallback
  readonly toastMessage = signal<string | null>(null);
  private toastTimer: any = null;

  // Autoplay Next
  readonly autoplayCountdown = signal<number | null>(null);
  readonly upNextVideo = signal<Video | null>(null);
  private autoplayTimer: any = null;

  // Smart Mux state
  readonly smartMuxStatus = this.playerService.smartMuxStatus;
  readonly showSmartMuxBanner = signal(false);
  private smartMuxBannerTimer: any = null;

  // Seeking visual tracking
  readonly isSliderDragging = signal(false);
  readonly sliderValue = signal(0);
  private lastHistoryPersistTime = 0;

  // Subscriptions
  private endedSubscription: Subscription | null = null;
  private pipActionSubscription: Subscription | null = null;
  private decoderRecoveredSubscription: Subscription | null = null;
  private playerErrorSubscription: Subscription | null = null;

  // Throttled gesture dispatch state
  private pendingVolumeTargetPct: number | null = null;
  private volumeRafId: number | null = null;
  private pendingBrightnessLevel: number | null = null;
  private brightnessRafId: number | null = null;

  protected readonly Math = Math;

  // Subtitle cue calculated reactively via O(log N) binary search over start times
  readonly currentSubtitleCue = computed(() => {
    const time = this.currentTime();
    const delay = this.subtitleDelay();
    const cues = this.subtitleCues();
    if (!cues.length) return null;

    return findSubtitleCueAt(cues, time + delay);
  });

  constructor() {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('in-player');
      document.body.classList.add('in-player');
    }
    void this.admobService.hidePlayerPauseBanner();

    // Keep selectedDecoder synchronized with PlayerService
    effect(() => {
      const mode = this.playerService.currentDecoderMode();
      this.selectedDecoder.set(mode);
    });

    // Smart Mux banner auto-trigger
    effect(() => {
      const sm = this.smartMuxStatus();
      if (sm && (sm.state === 'PLAYING_PAIRED' || sm.state === 'AUDIO_FOUND' || sm.state === 'NO_AUDIO_FOUND')) {
        this.showSmartMuxBanner.set(true);
        if (this.smartMuxBannerTimer) {
          clearTimeout(this.smartMuxBannerTimer);
          this.smartMuxBannerTimer = null;
        }
        if (sm.state === 'PLAYING_PAIRED' || sm.state === 'NO_AUDIO_FOUND') {
          this.smartMuxBannerTimer = setTimeout(() => {
            this.showSmartMuxBanner.set(false);
          }, 4500);
        }
      } else if (sm?.state === 'NOT_REQUIRED' || sm?.state === 'FAILED' || !sm) {
        this.showSmartMuxBanner.set(false);
      }
    });

    // Save history progress & enforce A-B loop
    effect(() => {
      const video = this.currentVideo;
      const pos = this.currentTime();
      const dur = this.duration();

      // Enforce A-B Repeat loop
      const a = this.abPointA();
      const b = this.abPointB();
      if (a !== null && b !== null && b > a && pos >= b) {
        void this.playerService.seek(a);
      }

      // Sync slider value when not dragging
      if (!this.isSliderDragging() && !this.playerService.isSeeking()) {
        if (dur > 0 && pos >= dur - 0.25) {
          this.sliderValue.set(dur);
        } else {
          this.sliderValue.set(pos);
        }
      }

      // Save progress to storage if playing (throttled to reduce main-thread JSON serialization)
      if (video && pos > 0 && dur > 0 && this.isPlaying() && !this.isSliderDragging()) {
        const now = Date.now();
        if (now - this.lastHistoryPersistTime >= 2000) {
          this.lastHistoryPersistTime = now;
          if (this.settings().resumePlayback) {
            this.historyService.saveProgress(video, pos, dur);
          }
          this.videoState.updateSessionPosition(pos);
        }
      }
    });

    // Auto-hide controller coordination with play/pause state
    effect(() => {
      const playing = this.isPlaying();
      if (playing) {
        this.startControlsTimer();
        this.isPausedByUser.set(false);
      } else {
        // Paused: controls remain visible
        this.clearControlsTimer();
        this.controlsVisible.set(true);
      }
    });

    // Reset user pause state on buffering (Part C)
    effect(() => {
      if (this.playerService.isBuffering()) {
        this.isPausedByUser.set(false);
      }
    });

    // Reset user pause state on seeking / recovery (Part C)
    effect(() => {
      if (this.playerService.isSeeking()) {
        this.isPausedByUser.set(false);
      }
    });

    // Reset user pause state on decoder switching (Part C)
    effect(() => {
      if (this.playerService.isDecoderSwitching()) {
        this.isPausedByUser.set(false);
      }
    });

    // Keep PiP transitions crisp: hide overlays when entering PiP, restore controls briefly on expand
    let prevInPip = this.playerService.pictureInPicture();
    effect(() => {
      const inPip = this.playerService.pictureInPicture();
      if (inPip && !prevInPip) {
        this.closeAllMenus();
        this.isPausedByUser.set(false);
        this.isSliderDragging.set(false);
        this.clearLongPressTimer();
        void this.admobService.hidePlayerPauseBanner();
      } else if (!inPip && prevInPip) {
        this.showControls();
      }
      prevInPip = inPip;
    });

    // System bars (status bar) visibility coordination with player controls
    effect(() => {
      if (this.playerService.pictureInPicture()) return;
      const visible = this.controlsVisible();
      const locked = this.isLocked();
      const shouldShowSystemBars = visible && !locked;
      void this.playerService.setSystemBarsVisible(shouldShowSystemBars);
    });

    // Synchronize Center Pause Banner Ad with shouldShowPauseAd state
    effect(() => {
      const show = this.shouldShowPauseAd();
      if (show) {
        void this.admobService.showPlayerPauseBanner();
      } else {
        void this.admobService.hidePlayerPauseBanner();
      }
    });

    // Reset userDismissedPauseAd and hide banner when video resumes playing
    effect(() => {
      if (this.isPlaying()) {
        this.userDismissedPauseAd.set(false);
        this.isPausedByUser.set(false);
        void this.admobService.hidePlayerPauseBanner();
      }
    });
  }

  async ngAfterViewInit(): Promise<void> {
    document.documentElement.classList.add('in-player');
    document.body.classList.add('in-player');
    this.themeService.setPlayerCinemaBars();
    void this.admobService.hidePlayerPauseBanner();
    void this.playerService.setOrientation('sensor');
    this.isRotationLocked.set(false);

    try {
      // 1. Connect player UI to Service container
      await this.playerService.connect(this.videoContainer.nativeElement);

      // 2. Load configurations from settings
      this.playbackSpeed.set(this.settings().defaultSpeed || 1.0);
      this.screenMode.set((this.settings().defaultAspectRatio as any) || 'fit');
      this.isCaptionsEnabled.set(this.settings().autoplay);

      this.subtitleSize.set(this.settings().subtitleSize);
      this.subtitleColor.set(this.settings().subtitleColor);
      this.subtitleBackground.set(this.settings().subtitleBackground);
      this.subtitlePosition.set(this.settings().subtitlePosition);
      this.subtitleDelay.set(this.settings().subtitleDelay);

      await this.applyScreenMode();

      // 3. Load selected video and active playlist context
      let selectedVideo = this.videoState.selectedVideo();
      if (!selectedVideo) {
        const restored = this.videoState.restoreSession();
        if (restored) {
          selectedVideo = restored.video;
        }
      }

      if (!selectedVideo) {
        console.warn('Player: No selected video, returning to library.');
        this.goBack();
        return;
      }

      this.currentVideo = selectedVideo;
      this.currentVideoSignal.set(selectedVideo);
      this.currentFolder = this.videoState.currentFolder() || selectedVideo.folderName || 'Other';

      // Load playlist context
      const contextPlaylist = this.videoState.playlist();
      if (contextPlaylist && contextPlaylist.length > 0) {
        this.playlist.set(contextPlaylist);
      } else {
        const folderVideos = this.libraryService.getVideosByFolder(this.currentFolder);
        this.playlist.set(folderVideos.length ? folderVideos : [selectedVideo]);
      }
      this.currentIndex = this.playlist().findIndex((v) => v.id === selectedVideo.id);
      if (this.currentIndex === -1) this.currentIndex = 0;

      // 4. Register video ended and PiP action listeners
      this.endedSubscription = this.playerService.videoEnded$.subscribe(() => {
        this.onVideoEnded();
      });
      this.pipActionSubscription = this.playerService.pipAction$.subscribe((action) => {
        if (action === 'previous') {
          if (this.currentTime() > 3) {
            void this.playerService.seek(0);
          } else {
            void this.playPrevious();
          }
        } else if (action === 'next') {
          void this.playNext();
        }
      });
      this.decoderRecoveredSubscription = this.playerService.decoderRecovered$.subscribe((mode) => {
        this.isPausedByUser.set(false);
        this.showToast(`Hardware decoding unsupported. Switched to ${mode} decoder`);
      });
      this.playerErrorSubscription = this.playerService.playerError$.subscribe(() => {
        this.isPausedByUser.set(false);
      });

      // 5. Register layered back handlers (dismiss open dialogs before exiting player)
      this.navCleanups.push(
        this.navService.registerHandler('player-lock-guard', 90, () => {
          if (this.isLocked()) {
            this.handleVideoTap({} as any);
            return true;
          }
          return false;
        }),
        this.navService.registerHandler('player-dialogs', 60, () => {
          if (this.autoplayCountdown() !== null) {
            this.clearAutoplayCountdown();
            return true;
          }
          if (this.showPlayerDeleteModal()) {
            if (this.playerDeleteModalStep() === 'confirm') {
              this.playerDeleteModalStep.set('options');
              return true;
            }
            this.closePlayerDeleteModal();
            return true;
          }
          if (this.isAnyMenuOpen()) {
            this.closeAllMenus();
            this.onUserInteraction();
            return true;
          }
          return false;
        }),
        this.navService.registerHandler('player-exit', 10, () => {
          this.goBack();
          return true;
        })
      );

      // 6. Load video source
      await this.loadCurrentVideo();

      // Sync initial hardware screen brightness from device
      if (!this.isWeb) {
        void this.playerService.getScreenBrightness().then((b) => {
          if (typeof b === 'number' && b > 0) {
            this.brightnessLevel.set(b);
          }
        });
      }

      // 7. Show gesture tutorial on first launch (after video loads)
      this.checkAndShowGestureTutorial();

      // 8. Lifecycle interruption & backgrounding listeners (Part C)
      void App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          this.isPausedByUser.set(false);
        }
      }).then((handle) => {
        this.navCleanups.push(() => {
          void handle.remove();
        });
      });

      const onVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.hidden) {
          this.isPausedByUser.set(false);
        }
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
        this.navCleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange));
      }
    } catch (error) {
      console.error('Player: Failed to initialize:', error);
    }
  }

  ngOnDestroy(): void {
    this.isPausedByUser.set(false);
    this.userDismissedPauseAd.set(false);
    void this.admobService.hidePlayerPauseBanner();
    if (this.currentVideo) {
      const pos = this.currentTime();
      const dur = this.duration();
      if (pos > 0 && dur > 0) {
        this.historyService.saveProgress(this.currentVideo, pos, dur);
        this.videoState.updateSessionPosition(pos);
      }
    }

    document.documentElement.classList.remove('in-player');
    document.body.classList.remove('in-player');
    this.themeService.restoreThemeBars();

    for (const cleanup of this.navCleanups) {
      cleanup();
    }

    this.clearControlsTimer();
    this.clearAutoplayCountdown();
    this.cancelSleepTimer();

    this.clearTapTimers();
    this.clearLongPressTimer();
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.hudTimer) clearTimeout(this.hudTimer);
    if (this.verticalHudTimer) clearTimeout(this.verticalHudTimer);
    if (this.unlockOverlayTimer) clearTimeout(this.unlockOverlayTimer);
    if (this.smartMuxBannerTimer) clearTimeout(this.smartMuxBannerTimer);

    if (this.volumeRafId) {
      cancelAnimationFrame(this.volumeRafId);
      this.volumeRafId = null;
    }
    if (this.brightnessRafId) {
      cancelAnimationFrame(this.brightnessRafId);
      this.brightnessRafId = null;
    }

    if (this.endedSubscription) {
      this.endedSubscription.unsubscribe();
    }
    if (this.pipActionSubscription) {
      this.pipActionSubscription.unsubscribe();
      this.pipActionSubscription = null;
    }
    if (this.decoderRecoveredSubscription) {
      this.decoderRecoveredSubscription.unsubscribe();
      this.decoderRecoveredSubscription = null;
    }
    if (this.playerErrorSubscription) {
      this.playerErrorSubscription.unsubscribe();
      this.playerErrorSubscription = null;
    }

    if (this.playerService.fullscreen()) {
      void this.playerService.toggleFullscreen();
    }

    void this.playerService.resetScreenBrightness();
    void this.playerService.setSystemBarsVisible(true);
    // Reset native video presentation rotation and restore unconstrained orientation
    void this.playerService.setVideoRotation(0);
    void this.playerService.setOrientation('unspecified');
    void this.playerService.setRotationLock(false);
    this.isRotationLocked.set(false);
    this.isLandscapePresentation.set(false);
    void this.playerService.disconnect();
  }

  // =========================================================
  // LOAD MEDIA
  // =========================================================

  private async loadCurrentVideo(): Promise<void> {
    this.isPausedByUser.set(false);
    const video = this.currentVideo;
    if (!video?.src) return;

    this.clearAutoplayCountdown();
    this.showResumePrompt.set(false);
    this.closeAllMenus();

    // Embedded subtitles check
    const embedded = this.subtitleService.loadEmbeddedSubtitles(video.src);
    this.subtitleCues.set(embedded);
    this.activeSubfileName.set(embedded.length ? 'Embedded Captions' : '');

    // Check resume position in history
    const savedPos = this.historyService.getProgress(video.id);
    const playUrl = Capacitor.isNativePlatform() && video.nativeUri ? video.nativeUri : video.src;
    const isDirectResume = this.route.snapshot.queryParams['resume'] === 'true';

    if (this.playerService.pictureInPicture()) {
      // In PiP mode: bypass modal, restore saved position if applicable, and automatically play
      const resumePos = savedPos > 3 && this.settings().resumePlayback ? savedPos : 0;
      await this.playerService.loadSource(playUrl, true, video, resumePos);
      await this.playerService.setPlaybackRate(this.playbackSpeed());
      this.startControlsTimer();
    } else if (isDirectResume && savedPos > 0) {
      // Direct Continue Watching from Home FAB button: open directly at savedPos and play
      this.sliderValue.set(savedPos);
      await this.playerService.loadSource(playUrl, true, video, savedPos);
      await this.playerService.setPlaybackRate(this.playbackSpeed());
      this.startControlsTimer();
    } else if (savedPos > 5 && this.settings().resumePlayback) {
      await this.playerService.loadSource(playUrl, false, video);
      this.showResumePrompt.set(true);
      this.showControls();
    } else {
      await this.playerService.loadSource(playUrl, this.settings().autoplay, video);
      await this.playerService.setPlaybackRate(this.playbackSpeed());
      this.startControlsTimer();
    }

    // Query real audio & subtitle tracks after player loads
    setTimeout(() => {
      void this.queryTracks();
    }, 1000);
  }

  private async queryTracks(): Promise<void> {
    try {
      const audioTracks = await this.playerService.getAudioTracks();
      this.realAudioTracks.set(audioTracks);
      const activeAudio = audioTracks.find((t) => t.isSelected);
      if (activeAudio) {
        this.selectedAudioTrackIndex.set(activeAudio.index);
        this.selectedAudioTrackName.set(activeAudio.name);
      } else if (audioTracks.length > 0) {
        if (this.selectedAudioTrackIndex() === null) {
          this.selectedAudioTrackIndex.set(audioTracks[0].index);
          this.selectedAudioTrackName.set(audioTracks[0].name);
        }
      }

      const subTracks = await this.playerService.getSubtitleTracks();
      this.realSubtitleTracks.set(subTracks);
    } catch (e) {
      console.warn('Player: Failed to query tracks', e);
    }
  }

  async resumeVideo(): Promise<void> {
    this.isPausedByUser.set(false);
    this.showResumePrompt.set(false);
    const savedPos = this.historyService.getProgress(this.currentVideo?.id || '');
    if (savedPos > 0) {
      this.sliderValue.set(savedPos);
      await this.playerService.seek(savedPos);
    }
    await this.playerService.setPlaybackRate(this.playbackSpeed());
    await this.playerService.play();
    this.startControlsTimer();
  }

  async restartVideo(): Promise<void> {
    this.isPausedByUser.set(false);
    this.showResumePrompt.set(false);
    await this.playerService.seek(0);
    await this.playerService.setPlaybackRate(this.playbackSpeed());
    await this.playerService.play();
    this.startControlsTimer();
  }

  // =========================================================
  // CONTROLS VISIBILITY & AUTO-HIDE (~2 SECONDS)
  // =========================================================

  collapseAllTools(): void {
    this.isToolsExpanded.set(false);
    this.toolsStripPage.set(1);
  }

  hideControls(): void {
    this.controlsVisible.set(false);
    this.clearControlsTimer();
    this.collapseAllTools(); // Controls hidden = tools collapsed
  }

  toggleControls(): void {
    if (this.isLocked()) {
      this.onLockedScreenInteraction();
      return;
    }

    if (this.isAnyMenuOpen()) {
      this.closeAllMenus();
      return;
    }

    if (this.controlsVisible()) {
      this.hideControls();
    } else {
      this.showControls();
    }
  }

  showControls(): void {
    if (this.isLocked()) return;
    this.controlsVisible.set(true);
    this.collapseAllTools(); // Always start from normal collapsed toolbar state
    this.startControlsTimer();
  }

  onUserInteraction(): void {
    if (this.isLocked()) return;
    this.showControls();
  }

  private startControlsTimer(): void {
    this.clearControlsTimer();

    // Controls must remain visible if:
    // - paused
    // - dragging seek slider
    // - any menu or dialog is open
    if (!this.isPlaying() || this.isSliderDragging() || this.isAnyMenuOpen()) {
      return;
    }

    this.controlsTimer = setTimeout(() => {
      // Re-verify conditions before hiding
      if (this.isPlaying() && !this.isSliderDragging() && !this.isAnyMenuOpen() && this.gestureState === GestureState.IDLE) {
        this.hideControls(); // Automatically hides controls AND collapses all tools
      }
    }, CONTROLLER_AUTO_HIDE_MS);
  }

  private clearControlsTimer(): void {
    if (this.controlsTimer) {
      clearTimeout(this.controlsTimer);
      this.controlsTimer = null;
    }
  }

  isAnyMenuOpen(): boolean {
    return (
      this.showAudioSelector() ||
      this.showSubSelector() ||
      this.showSpeedSelector() ||
      this.showAspectSelector() ||
      this.showDecoderSelector() ||
      this.showEqualizerModal() ||
      this.showMoreMenu() ||
      this.showInfoModal() ||
      this.showSleepTimerModal() ||
      this.showPlayerRenameModal() ||
      this.showPlayerDeleteModal() ||
      this.showPlayerPlaylistModal() ||
      this.showResumePrompt() ||
      this.autoplayCountdown() !== null
    );
  }

  closeAllMenus(): void {
    this.showAudioSelector.set(false);
    this.showSubSelector.set(false);
    this.showSpeedSelector.set(false);
    this.showAspectSelector.set(false);
    this.showDecoderSelector.set(false);
    this.showEqualizerModal.set(false);
    this.showMoreMenu.set(false);
    this.showInfoModal.set(false);
    this.showSleepTimerModal.set(false);
    this.showPlayerRenameModal.set(false);
    this.showPlayerDeleteModal.set(false);
    this.showPlayerPlaylistModal.set(false);
    this.showResumePrompt.set(false);
    this.clearAutoplayCountdown();
  }

  // =========================================================
  // PLAYBACK ACTIONS
  // =========================================================

  async togglePlay(): Promise<void> {
    this.onUserInteraction();
    const wasPlaying = this.isPlaying();
    if (wasPlaying) {
      // User explicitly paused playback while playing
      this.isPausedByUser.set(true);
      this.userDismissedPauseAd.set(false);
    } else {
      // User explicitly resumed playback
      this.isPausedByUser.set(false);
      this.userDismissedPauseAd.set(false);
      void this.admobService.hidePlayerPauseBanner();
    }
    await this.playerService.togglePlay();
  }

  async playNext(): Promise<void> {
    this.isPausedByUser.set(false);
    this.onUserInteraction();
    const list = this.playlist();
    if (!list.length) return;

    if (this.isShuffleEnabled()) {
      this.currentIndex = Math.floor(Math.random() * list.length);
    } else if (this.currentIndex < list.length - 1) {
      this.currentIndex++;
    } else if (this.repeatMode() === 'all') {
      this.currentIndex = 0;
    } else {
      return;
    }

    const nextVideo = list[this.currentIndex];
    if (nextVideo) {
      this.currentVideo = nextVideo;
      this.currentVideoSignal.set(nextVideo);
      this.videoState.setSelectedVideo(nextVideo);
      await this.loadCurrentVideo();
    }
  }

  async playPrevious(): Promise<void> {
    this.isPausedByUser.set(false);
    this.onUserInteraction();
    const list = this.playlist();
    if (!list.length) return;

    if (this.currentIndex > 0) {
      this.currentIndex--;
    } else if (this.repeatMode() === 'all') {
      this.currentIndex = list.length - 1;
    } else {
      return;
    }

    const prevVideo = list[this.currentIndex];
    if (prevVideo) {
      this.currentVideo = prevVideo;
      this.currentVideoSignal.set(prevVideo);
      this.videoState.setSelectedVideo(prevVideo);
      await this.loadCurrentVideo();
    }
  }

  async seekForward(seconds = 10): Promise<void> {
    this.isPausedByUser.set(false);
    this.onUserInteraction();
    await this.playerService.forward(seconds);
    this.triggerDoubleTapSeek('right');
  }

  async seekRewind(seconds = 10): Promise<void> {
    this.isPausedByUser.set(false);
    this.onUserInteraction();
    await this.playerService.rewind(seconds);
    this.triggerDoubleTapSeek('left');
  }

  private lastCommittedSeekValue = -1;
  private lastCommittedSeekTime = 0;

  onSeekInput(event: Event): void {
    this.isPausedByUser.set(false);
    this.isSliderDragging.set(true);
    this.clearControlsTimer();
    const target = event.target as HTMLInputElement;
    let value = +target.value;
    const dur = this.duration();
    if (dur > 0) {
      if (value >= Math.max(0, dur - 0.5)) {
        value = dur;
      } else if (value <= 0.25) {
        value = 0;
      }
    }
    this.sliderValue.set(value);
  }

  private async commitSeek(value: number): Promise<void> {
    const wasDragging = this.isSliderDragging();
    this.isSliderDragging.set(false);
    this.isPausedByUser.set(false);

    const dur = this.duration();
    let clampedValue = value;
    if (dur > 0) {
      if (clampedValue >= Math.max(0, dur - 0.5)) {
        // Keep slightly inside EOF on large files unless already at end, avoiding accidental EOF stalls
        clampedValue = Math.max(0, dur - 0.25);
      } else if (clampedValue <= 0.25) {
        clampedValue = 0;
      }
    }

    const now = Date.now();
    // Deduplicate back-to-back pointerup / touchend / change events from the same drag release
    if (!wasDragging && Math.abs(clampedValue - this.lastCommittedSeekValue) < 0.5 && (now - this.lastCommittedSeekTime) < 600) {
      return;
    }
    if (Math.abs(clampedValue - this.lastCommittedSeekValue) < 0.15 && (now - this.lastCommittedSeekTime) < 350) {
      return;
    }
    this.lastCommittedSeekValue = clampedValue;
    this.lastCommittedSeekTime = now;
    this.sliderValue.set(clampedValue);

    try {
      await this.playerService.seek(clampedValue);
    } finally {
      this.startControlsTimer();
    }
  }

  async onSeekChange(event: Event): Promise<void> {
    const target = event.target as HTMLInputElement;
    await this.commitSeek(+target.value);
  }

  async onSeekEnd(event: Event): Promise<void> {
    const target = event.target as HTMLInputElement;
    await this.commitSeek(+target.value);
  }

  // =========================================================
  // UNIFIED POINTER ENGINE & GESTURE STATE MACHINE
  // =========================================================

  showVerticalHud(type: 'brightness' | 'volume', value: string, percentage: number): void {
    if (this.isLocked()) return;
    if (this.verticalHudTimer) {
      clearTimeout(this.verticalHudTimer);
      this.verticalHudTimer = null;
    }
    this.zone.run(() => {
      this.activeVerticalHud.set({ type, value, percentage });
    });
  }

  dismissVerticalHud(delayMs = 900): void {
    if (this.verticalHudTimer) {
      clearTimeout(this.verticalHudTimer);
    }
    this.verticalHudTimer = setTimeout(() => {
      this.zone.run(() => {
        this.activeVerticalHud.set(null);
      });
      this.verticalHudTimer = null;
    }, delayMs);
  }

  private clearTapTimers(): void {
    if (this.singleTapTimer) {
      clearTimeout(this.singleTapTimer);
      this.singleTapTimer = null;
    }
  }

  private clearLongPressTimer(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private triggerDoubleTapSeek(direction: 'left' | 'right'): void {
    this.zone.run(() => {
      this.doubleTapIndicator.set(direction);
    });
    setTimeout(() => {
      this.zone.run(() => {
        this.doubleTapIndicator.set(null);
      });
    }, 700);
  }

  executeSingleTap(): void {
    this.zone.run(() => {
      if (this.isLocked()) {
        this.onLockedScreenInteraction();
        return;
      }

      if (this.isAnyMenuOpen()) {
        this.closeAllMenus();
        return;
      }

      if (this.controlsVisible()) {
        // Tap once -> hide controls and collapse tools
        this.hideControls();
      } else {
        // Tap once -> show controls (tools start collapsed)
        this.showControls();
      }
    });
  }

  executeDoubleTap(clientX: number, clientY: number = 0): void {
    this.zone.run(() => {
      if (this.isLocked()) {
        this.onLockedScreenInteraction();
        return;
      }

      const width = this.logicalWidth();
      const logical = this.toLogicalCoord(clientX, clientY);
      const isLeft = logical.x < width * 0.35;
      const isRight = logical.x > width * 0.65;

      if (isLeft) {
        this.isPausedByUser.set(false);
        this.triggerDoubleTapSeek('left');
        void this.playerService.rewind(this.settings().doubleTapDuration);
      } else if (isRight) {
        this.isPausedByUser.set(false);
        this.triggerDoubleTapSeek('right');
        void this.playerService.forward(this.settings().doubleTapDuration);
      } else {
        void this.togglePlay();
      }
    });
  }

  onPointerDown(event: PointerEvent): void {
    if (this.isLocked()) {
      this.onLockedScreenInteraction();
      return;
    }

    // Capture pointer
    try {
      (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    } catch {}

    const now = Date.now();
    this.activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
    });

    // Multi-touch pinch detection (2 or more pointers)
    if (this.activePointers.size >= 2) {
      this.clearTapTimers();
      this.clearLongPressTimer();

      // Cancel any ongoing single-finger gesture
      if (this.gestureState === GestureState.SEEK) {
        this.activeHud.set(null);
      } else if (this.gestureState === GestureState.BRIGHTNESS || this.gestureState === GestureState.VOLUME) {
        this.dismissVerticalHud(0);
      }

      this.gestureState = GestureState.PINCH_ZOOM;
      const pts = Array.from(this.activePointers.values());
      this.initialPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.initialPinchScale = this.zoomScale();
      return;
    }

    // Single pointer sequence (first pointer down)
    if (this.activePointers.size === 1) {
      // Remap viewport coords into player logical space (identity in portrait;
      // inverse-90°CW in landscape presentation).
      const logical = this.toLogicalCoord(event.clientX, event.clientY);
      this.gestureStartX = logical.x;
      this.gestureStartY = logical.y;
      this.gestureStartTime = now;
      this.gestureStartVolume = this.playerService.systemVolumeFraction;
      this.gestureStartBrightness = this.brightnessLevel();
      this.gestureStartPosition = this.currentTime();

      if (this.gestureStartX > this.logicalWidth() * 0.45) {
        void this.playerService.getSystemMediaVolume().then((res) => {
          if (this.gestureState !== GestureState.VOLUME && res && typeof res.percentage === 'number') {
            this.gestureStartVolume = res.percentage / 100;
          }
        });
      } else if (this.gestureStartX <= this.logicalWidth() * 0.55 && !this.isWeb) {
        void this.playerService.getScreenBrightness().then((b) => {
          if (this.gestureState !== GestureState.BRIGHTNESS && typeof b === 'number' && b > 0) {
            this.gestureStartBrightness = b;
            this.brightnessLevel.set(b);
          }
        });
      }

      // Check if we are within double-tap window
      if (this.singleTapTimer) {
        // Pending single tap exists -> potential double tap!
        this.gestureState = GestureState.POSSIBLE_DOUBLE_TAP;
        this.clearLongPressTimer();
      } else {
        this.gestureState = GestureState.POSSIBLE_TAP;

        // Long press for 2x playback speed (only when playing and not locked)
        if (this.isPlaying()) {
          this.clearLongPressTimer();
          this.longPressTimer = setTimeout(() => {
            if (this.gestureState === GestureState.POSSIBLE_TAP && this.activePointers.size === 1) {
              this.gestureState = GestureState.LONG_PRESS;
              this.isLongPressActive = true;
              this.savedSpeedBeforeLongPress = this.playbackSpeed();
              this.showSpeed2xIndicator.set(true);
              void this.playerService.setPlaybackRate(2.0);
            }
          }, 550);
        }
      }
    }
  }

  onPointerMove(event: PointerEvent): void {
    if (this.isLocked()) return;

    const pointer = this.activePointers.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    // PINCH ZOOM HANDLING
    if (this.gestureState === GestureState.PINCH_ZOOM) {
      if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        const currentDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.initialPinchDist > 0) {
          const factor = currentDist / this.initialPinchDist;
          const targetScale = Math.max(1.0, Math.min(4.0, this.initialPinchScale * factor));
          const roundedScale = Math.round(targetScale * 100) / 100;
          this.zoomScale.set(roundedScale);
          void this.playerService.setVideoScale(roundedScale);

          const percent = Math.round(roundedScale * 100);
          this.showHud({
            id: 'gesture-zoom',
            type: 'zoom',
            value: `${percent}%`,
          }, 800);
        }
      }
      return;
    }

    // Only process single pointer for gestures
    if (this.activePointers.size !== 1) return;

    // Remap current pointer position into player logical space.
    const logicalCurrent = this.toLogicalCoord(event.clientX, event.clientY);
    const deltaX = logicalCurrent.x - this.gestureStartX;
    const deltaY = logicalCurrent.y - this.gestureStartY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);

    // Cancel long press when finger moves beyond dead zone
    if (Math.max(absX, absY) > 12) {
      this.clearLongPressTimer();
    }

    // CLASSIFICATION: Check if movement exceeds gesture threshold (14px)
    if (this.gestureState === GestureState.POSSIBLE_TAP || this.gestureState === GestureState.POSSIBLE_DOUBLE_TAP) {
      if (Math.max(absX, absY) < 14) {
        return; // Dead zone before classification
      }

      // Movement confirmed: this is a gesture, NOT a tap!
      this.clearTapTimers();
      this.clearLongPressTimer();

      const screenWidth = this.logicalWidth();
      const startX = this.gestureStartX;

      // Vertical vs Horizontal classification (dominance ratio 1.15)
      if (absY >= absX * 1.15) {
        // Vertical swipe: Left = Brightness (0-45%), Right = Volume (55-100%)
        if (startX < screenWidth * 0.45 && this.settings().brightnessEnabled) {
          this.gestureState = GestureState.BRIGHTNESS;
        } else if (startX > screenWidth * 0.55 && this.settings().volumeEnabled) {
          this.gestureState = GestureState.VOLUME;
        } else {
          // Center dead zone (45% - 55%): divide down the middle at 50%
          if (startX <= screenWidth * 0.5 && this.settings().brightnessEnabled) {
            this.gestureState = GestureState.BRIGHTNESS;
          } else if (this.settings().volumeEnabled) {
            this.gestureState = GestureState.VOLUME;
          } else {
            this.gestureState = GestureState.SEEK;
          }
        }
      } else if (absX >= absY * 1.15 && this.settings().seekEnabled) {
        this.gestureState = GestureState.SEEK;
      } else {
        // Diagonal/undecided movement: wait for next move event
        return;
      }
    }

    // EXECUTE CLASSIFIED GESTURE (OWNERSHIP LOCKED)
    if (this.gestureState === GestureState.BRIGHTNESS) {
      // Calibrated travel distance: natural thumb swipe (~130px in landscape, ~200px in portrait)
      const travelDistance = Math.min(Math.max(window.innerHeight * 0.32, 130), 210);
      const sensitivity = 1.0 / travelDistance;
      const level = Math.max(0.01, Math.min(1.0, this.gestureStartBrightness - deltaY * sensitivity));
      this.brightnessLevel.set(level);

      const percent = Math.round(level * 100);
      this.showVerticalHud('brightness', `${percent}%`, percent);

      // Throttled native screen brightness dispatch via RAF
      this.pendingBrightnessLevel = level;
      if (!this.brightnessRafId) {
        this.brightnessRafId = requestAnimationFrame(() => {
          this.brightnessRafId = null;
          if (this.pendingBrightnessLevel !== null) {
            const bToSend = this.pendingBrightnessLevel;
            this.pendingBrightnessLevel = null;
            void this.playerService.setScreenBrightness(bToSend);
          }
        });
      }
    } else if (this.gestureState === GestureState.VOLUME) {
      this.playerService.isVolumeGestureActive = true;
      // Calibrated travel distance: natural thumb swipe (~130px in landscape, ~200px in portrait)
      const travelDistance = Math.min(Math.max(window.innerHeight * 0.32, 130), 210);
      const sensitivity = 1.0 / travelDistance;
      const level = Math.max(0.0, Math.min(1.0, this.gestureStartVolume - deltaY * sensitivity));
      const targetPct = Math.round(level * 100);

      // Optimistic HUD update for immediate, buttery smooth 60fps feedback
      this.showVerticalHud('volume', `${targetPct}%`, targetPct);

      // Throttled native audio stream dispatch via RAF (prevents bridge queuing and audio hiccups)
      this.pendingVolumeTargetPct = targetPct;
      if (!this.volumeRafId) {
        this.volumeRafId = requestAnimationFrame(() => {
          this.volumeRafId = null;
          if (this.pendingVolumeTargetPct !== null) {
            const pctToSend = this.pendingVolumeTargetPct;
            this.pendingVolumeTargetPct = null;
            void this.playerService.setSystemMediaVolume({ percentage: pctToSend });
          }
        });
      }
    } else if (this.gestureState === GestureState.SEEK) {
      this.isPausedByUser.set(false);
      const dur = this.duration();
      if (!dur) return;

      const seekFactor = (deltaX / window.innerWidth) * Math.min(dur, 120);
      const targetTime = Math.max(0, Math.min(dur, this.gestureStartPosition + seekFactor));
      const diff = targetTime - this.gestureStartPosition;
      const sign = diff >= 0 ? '+' : '';

      this.dragSeekTime.set(targetTime);
      this.showHud({
        id: 'gesture-seek',
        type: 'seek',
        icon: diff < 0 ? 'fast_rewind' : 'fast_forward',
        label: 'Seek',
        value: `${sign}${Math.round(diff)}s`,
        subtext: `${this.formatTime(this.gestureStartPosition)} ➔ ${this.formatTime(targetTime)}`,
      }, 800);
    }
  }

  onPointerUp(event: PointerEvent): void {
    if (this.isLocked()) {
      this.activePointers.clear();
      this.gestureState = GestureState.IDLE;
      return;
    }

    this.activePointers.delete(event.pointerId);

    // Release pointer capture
    try {
      (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    } catch {}

    // PINCH ZOOM RELEASE
    if (this.gestureState === GestureState.PINCH_ZOOM) {
      if (this.activePointers.size === 0) {
        this.gestureState = GestureState.IDLE;
        setTimeout(() => this.activeHud.set(null), 700);
      }
      return;
    }

    this.clearLongPressTimer();

    // LONG PRESS RELEASE
    if (this.gestureState === GestureState.LONG_PRESS) {
      this.isLongPressActive = false;
      this.showSpeed2xIndicator.set(false);
      void this.playerService.setPlaybackRate(this.savedSpeedBeforeLongPress);
      this.gestureState = GestureState.IDLE;
      return;
    }

    // BRIGHTNESS GESTURE END
    if (this.gestureState === GestureState.BRIGHTNESS) {
      if (this.brightnessRafId) {
        cancelAnimationFrame(this.brightnessRafId);
        this.brightnessRafId = null;
      }
      if (this.pendingBrightnessLevel !== null) {
        const finalB = this.pendingBrightnessLevel;
        this.pendingBrightnessLevel = null;
        void this.playerService.setScreenBrightness(finalB);
      }
      this.dismissVerticalHud(900);
      this.gestureState = GestureState.IDLE;
      this.startControlsTimer();
      return;
    }

    // VOLUME GESTURE END
    if (this.gestureState === GestureState.VOLUME) {
      if (this.volumeRafId) {
        cancelAnimationFrame(this.volumeRafId);
        this.volumeRafId = null;
      }
      if (this.pendingVolumeTargetPct !== null) {
        const finalPct = this.pendingVolumeTargetPct;
        this.pendingVolumeTargetPct = null;
        void this.playerService.setSystemMediaVolume({ percentage: finalPct });
      }
      this.playerService.isVolumeGestureActive = false;
      this.dismissVerticalHud(900);
      this.gestureState = GestureState.IDLE;
      this.startControlsTimer();
      return;
    }

    // SEEK GESTURE END
    if (this.gestureState === GestureState.SEEK) {
      void this.playerService.seek(this.dragSeekTime());
      setTimeout(() => this.activeHud.set(null), 700);
      this.gestureState = GestureState.IDLE;
      this.startControlsTimer();
      return;
    }

    // DOUBLE TAP CONFIRMED (2nd tap released)
    if (this.gestureState === GestureState.POSSIBLE_DOUBLE_TAP) {
      this.clearTapTimers();
      this.gestureState = GestureState.IDLE;
      this.executeDoubleTap(event.clientX, event.clientY);
      return;
    }

    // POSSIBLE SINGLE TAP (1st tap released)
    if (this.gestureState === GestureState.POSSIBLE_TAP) {
      const now = Date.now();
      const clientX = event.clientX;
      const clientY = event.clientY;

      if (!this.settings().doubleTapEnabled) {
        // Double tap disabled: execute single tap immediately
        this.gestureState = GestureState.IDLE;
        this.executeSingleTap();
        return;
      }

      // Check if this tap qualifies as double tap with a previously recorded tap
      if (now - this.lastTapTime < 280 && Math.hypot(clientX - this.lastTapX, clientY - this.lastTapY) < 45) {
        // Double tap occurred!
        this.clearTapTimers();
        this.lastTapTime = 0;
        this.gestureState = GestureState.IDLE;
        this.executeDoubleTap(clientX, clientY);
        return;
      }

      // First tap of a potential double tap sequence:
      this.lastTapTime = now;
      this.lastTapX = clientX;
      this.lastTapY = clientY;

      // Start short recognition window (250ms)
      this.singleTapTimer = setTimeout(() => {
        // Double tap did NOT happen: confirm single tap!
        this.singleTapTimer = null;
        this.lastTapTime = 0;
        this.gestureState = GestureState.IDLE;
        this.executeSingleTap();
      }, 250);
    }
  }

  onPointerCancel(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId);
    this.clearLongPressTimer();
    this.clearTapTimers();

    if (this.gestureState === GestureState.LONG_PRESS) {
      this.isLongPressActive = false;
      this.showSpeed2xIndicator.set(false);
      void this.playerService.setPlaybackRate(this.savedSpeedBeforeLongPress);
    }

    if (this.gestureState === GestureState.BRIGHTNESS || this.gestureState === GestureState.VOLUME) {
      if (this.brightnessRafId) {
        cancelAnimationFrame(this.brightnessRafId);
        this.brightnessRafId = null;
      }
      if (this.volumeRafId) {
        cancelAnimationFrame(this.volumeRafId);
        this.volumeRafId = null;
      }
      if (this.pendingVolumeTargetPct !== null) {
        void this.playerService.setSystemMediaVolume({ percentage: this.pendingVolumeTargetPct });
        this.pendingVolumeTargetPct = null;
      }
      if (this.pendingBrightnessLevel !== null) {
        void this.playerService.setScreenBrightness(this.pendingBrightnessLevel);
        this.pendingBrightnessLevel = null;
      }
      this.playerService.isVolumeGestureActive = false;
      this.dismissVerticalHud(200);
    }

    this.gestureState = GestureState.IDLE;
  }

  onPointerLeave(event: PointerEvent): void {
    if (this.gestureState === GestureState.BRIGHTNESS || this.gestureState === GestureState.VOLUME) {
      this.onPointerUp(event);
    }
  }

  handleVideoTap(event: MouseEvent): void {
    // Forwarded for backward compatibility
    this.executeSingleTap();
  }

  // =========================================================
  // LOCK / UNLOCK (EXACT SPECIFICATION)
  // =========================================================

  toggleLock(): void {
    if (!this.isLocked()) {
      // User tapped lock button -> Lock screen & show "Screen Locked" in upper-center pill
      this.isLocked.set(true);
      this.hideControls();
      this.closeAllMenus();
      this.activeHud.set(null);
      this.lockPillMode.set('locked');
      this.isUnlocking.set(false);
      this.showUnlockButton.set(true);
      this.triggerHapticFeedback();

      if (this.unlockOverlayTimer) clearTimeout(this.unlockOverlayTimer);
      this.unlockOverlayTimer = setTimeout(() => {
        this.showUnlockButton.set(false);
      }, 2000);
    } else {
      this.requestUnlock();
    }
  }

  onLockedScreenInteraction(): void {
    if (!this.isLocked()) return;
    this.triggerHapticFeedback();
    this.lockPillMode.set('unlock');
    this.isUnlocking.set(false);
    this.showUnlockButton.set(true);

    if (this.unlockOverlayTimer) clearTimeout(this.unlockOverlayTimer);
    this.unlockOverlayTimer = setTimeout(() => {
      this.showUnlockButton.set(false);
    }, 2400);
  }

  requestUnlock(): void {
    if (!this.isLocked() || this.isUnlocking()) return;
    // Temporary red highlight feedback during unlock interaction
    this.isUnlocking.set(true);
    this.triggerHapticFeedback();

    if (this.unlockOverlayTimer) {
      clearTimeout(this.unlockOverlayTimer);
      this.unlockOverlayTimer = null;
    }

    setTimeout(() => {
      this.unlockScreen();
      this.isUnlocking.set(false);
    }, 320);
  }

  unlockScreen(): void {
    this.isLocked.set(false);
    this.showUnlockButton.set(false);
    this.isUnlocking.set(false);
    if (this.unlockOverlayTimer) {
      clearTimeout(this.unlockOverlayTimer);
      this.unlockOverlayTimer = null;
    }
    this.showControls();
    this.collapseAllTools();
  }

  // Quick Tools Strip helpers
  toggleToolsExpanded(): void {
    this.zone.run(() => {
      this.isToolsExpanded.update((v) => !v);
      this.toolsStripPage.set(this.isToolsExpanded() ? 2 : 1);
      this.startControlsTimer();
    });
  }

  toggleToolsStripPage(): void {
    this.toggleToolsExpanded();
  }

  cycleSpeed(): void {
    const speeds = [1.0, 1.25, 1.5, 1.75, 2.0, 0.5, 0.75];
    const current = this.playbackSpeed();
    const idx = speeds.indexOf(current);
    const next = idx !== -1 ? speeds[(idx + 1) % speeds.length]! : 1.0;
    void this.selectSpeed(next);
  }

  cycleScreenMode(): void {
    const modes: ('fit' | 'crop' | '100' | 'stretch')[] = ['fit', 'crop', '100', 'stretch'];
    const currentIdx = modes.indexOf(this.screenMode() as any);
    const nextIdx = (currentIdx + 1) % modes.length;
    const nextMode = modes[nextIdx]!;
    void this.selectAspectRatio(nextMode);
  }

  // =========================================================
  // AUDIO TRACKS & SUBTITLES
  // =========================================================

  async toggleAudioSelector(): Promise<void> {
    const next = !this.showAudioSelector();
    this.closeAllMenus();
    this.showAudioSelector.set(next);
    if (next) {
      this.clearControlsTimer();
      await this.queryTracks();
    } else {
      this.startControlsTimer();
    }
  }

  async selectTrack(track: AudioTrackInfo): Promise<void> {
    this.isAudioDisabled.set(false);
    this.selectedAudioTrackIndex.set(track.index);
    if (track.groupIndex !== undefined && track.trackIndex !== undefined) {
      await this.playerService.selectAudioTrack(track.groupIndex, track.trackIndex);
    }
    this.selectedAudioTrackName.set(track.name);
    this.showAudioSelector.set(false);
    const fullLabel = this.getAudioTrackFullLabel(track);
    this.showToast(`🎵 Audio switched to: ${fullLabel}`);
    await this.queryTracks();
    this.startControlsTimer();
  }

  resolveLanguageName(codeOrLabel?: string): string {
    if (!codeOrLabel || codeOrLabel.trim() === '' || codeOrLabel.toLowerCase() === 'und') {
      return '';
    }
    const clean = codeOrLabel.trim().toLowerCase();
    const map: Record<string, string> = {
      hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi',
      ta: 'Tamil', tam: 'Tamil', tamil: 'Tamil',
      te: 'Telugu', tel: 'Telugu', telugu: 'Telugu',
      en: 'English', eng: 'English', english: 'English',
      ml: 'Malayalam', mal: 'Malayalam', malayalam: 'Malayalam',
      kn: 'Kannada', kan: 'Kannada', kannada: 'Kannada',
      bn: 'Bengali', ben: 'Bengali', bengali: 'Bengali',
      mr: 'Marathi', mar: 'Marathi', marathi: 'Marathi',
      pa: 'Punjabi', pan: 'Punjabi', punjabi: 'Punjabi',
      gu: 'Gujarati', guj: 'Gujarati', gujarati: 'Gujarati',
      ur: 'Urdu', urd: 'Urdu', urdu: 'Urdu',
      bho: 'Bhojpuri', bhojpuri: 'Bhojpuri',
      or: 'Odia', ori: 'Odia', odia: 'Odia',
      as: 'Assamese', asm: 'Assamese', assamese: 'Assamese',
      sa: 'Sanskrit', san: 'Sanskrit', sanskrit: 'Sanskrit',
      ne: 'Nepali', nep: 'Nepali', nepali: 'Nepali',
      si: 'Sinhala', sin: 'Sinhala', sinhala: 'Sinhala',
      es: 'Spanish', spa: 'Spanish', spanish: 'Spanish',
      fr: 'French', fre: 'French', fra: 'French', french: 'French',
      de: 'German', ger: 'German', deu: 'German', german: 'German',
      it: 'Italian', ita: 'Italian', italian: 'Italian',
      pt: 'Portuguese', por: 'Portuguese', portuguese: 'Portuguese',
      ru: 'Russian', rus: 'Russian', russian: 'Russian',
      ja: 'Japanese', jpn: 'Japanese', japanese: 'Japanese',
      ko: 'Korean', kor: 'Korean', korean: 'Korean',
      zh: 'Chinese', chi: 'Chinese', zho: 'Chinese', chinese: 'Chinese',
      ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic',
      fa: 'Persian', per: 'Persian', fas: 'Persian', persian: 'Persian',
      tr: 'Turkish', tur: 'Turkish', turkish: 'Turkish',
      vi: 'Vietnamese', vie: 'Vietnamese', vietnamese: 'Vietnamese',
      th: 'Thai', tha: 'Thai', thai: 'Thai',
      id: 'Indonesian', ind: 'Indonesian', indonesian: 'Indonesian',
      ms: 'Malay', may: 'Malay', msa: 'Malay', malay: 'Malay',
      sv: 'Swedish', swe: 'Swedish',
      nl: 'Dutch', nld: 'Dutch',
      pl: 'Polish', pol: 'Polish',
      el: 'Greek', ell: 'Greek',
      he: 'Hebrew', heb: 'Hebrew',
      uk: 'Ukrainian', ukr: 'Ukrainian'
    };

    if (map[clean]) {
      return map[clean];
    }

    try {
      const intlName = new Intl.DisplayNames(['en'], { type: 'language' }).of(clean);
      if (intlName && intlName.toLowerCase() !== clean) {
        return intlName.charAt(0).toUpperCase() + intlName.slice(1);
      }
    } catch {}

    for (const [key, value] of Object.entries(map)) {
      if (key.length >= 4 && clean.includes(key)) {
        return value;
      }
    }

    return clean.length <= 3 ? clean.toUpperCase() : clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  private isWebSpamTrackName(name: string): boolean {
    if (!name) return false;
    const lower = name.toLowerCase();
    return /\b[a-z0-9_-]+\.(ag|com|net|org|in|me|cc|to|is|xyz|site|vip|pro|tv|co|info|biz|top|club|link|live|fun|guru|download|film|movie|press|zone)\b/i.test(lower)
      || lower.includes('www.') || lower.includes('http://') || lower.includes('https://')
      || lower.includes('hdhub4u') || lower.includes('vegamovies') || lower.includes('bolly4u')
      || lower.includes('tamilrockers') || lower.includes('1xbet') || lower.includes('katmoviehd')
      || lower.includes('moviesflix') || lower.includes('cinemavilla') || lower.includes('pagalworld');
  }

  private cleanTrackLabel(raw: string): string {
    if (!raw) return '';
    return raw
      .replace(/https?:\/\/\S+|www\.\S+/gi, '')
      .replace(/\b[a-z0-9_-]+\.(ag|com|net|org|in|me|cc|to|is|xyz|site|vip|pro|tv|co|info|biz|top|club|link|live|fun|guru|download|film|movie|press|zone)\b/gi, '')
      .replace(/\[[^\]]*\]|\([^\)]*\)/g, ' ')
      .replace(/[_.-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  getAudioTrackDisplayName(track: AudioTrackInfo): string {
    const rawName = (track.name || '').trim();
    const lang = this.resolveLanguageName(track.language);
    const isSpam = this.isWebSpamTrackName(rawName);

    // If label contains website watermark / promotional spam, ALWAYS prefer clean language name
    if (isSpam) {
      if (lang) return lang;
      const cleaned = this.cleanTrackLabel(rawName);
      if (cleaned && !this.isWebSpamTrackName(cleaned)) return cleaned;
      return `Audio Track ${track.index + 1}`;
    }

    if (!rawName || /^audio\s*\d*$/i.test(rawName) || /^track\s*\d*$/i.test(rawName) || (track.language && rawName.toLowerCase() === track.language.toLowerCase())) {
      return lang || rawName || `Audio Track ${track.index + 1}`;
    }

    if (lang && rawName.toLowerCase().includes(lang.toLowerCase())) {
      return lang;
    }

    return rawName;
  }

  getAudioTrackLanguageBadge(track: AudioTrackInfo): string {
    const lang = this.resolveLanguageName(track.language);
    const displayName = this.getAudioTrackDisplayName(track);
    
    if (!lang) return '';
    if (displayName.toLowerCase() === lang.toLowerCase() || displayName.toLowerCase().includes(lang.toLowerCase())) {
      return '';
    }
    return lang;
  }

  getAudioTrackFullLabel(track: AudioTrackInfo): string {
    const name = this.getAudioTrackDisplayName(track);
    const badge = this.getAudioTrackLanguageBadge(track);
    return badge ? `${name} (${badge})` : name;
  }

  async selectAudioTrack(track: AudioTrackInfo): Promise<void> {
    await this.selectTrack(track);
  }

  toggleDisableAudio(): void {
    const nextState = !this.isAudioDisabled();
    this.isAudioDisabled.set(nextState);
    if (nextState) {
      void this.playerService.setVolume(0);
      this.showToast('Audio track disabled (muted)');
    } else {
      void this.playerService.setVolume(this.playerService.volume() || 1);
      this.showToast('Audio track enabled');
    }
    this.showAudioSelector.set(false);
    this.startControlsTimer();
  }

  toggleSwAudioDecoder(): void {
    this.useSwAudioDecoder.update((v) => !v);
    this.showToast(this.useSwAudioDecoder() ? 'Enabled SW audio decoder' : 'Using hardware audio decoding');
    this.showAudioSelector.set(false);
    this.startControlsTimer();
  }

  toggleSubSelector(): void {
    const next = !this.showSubSelector();
    this.closeAllMenus();
    this.showSubSelector.set(next);
    if (next) {
      this.clearControlsTimer();
    } else {
      this.startControlsTimer();
    }
  }

  async pickSubtitleFile(): Promise<void> {
    const result = await this.subtitleService.pickSubtitleFile();
    if (result) {
      this.subtitleCues.set(result.cues);
      this.activeSubfileName.set(result.name);
      this.isCaptionsEnabled.set(true);
      this.showSubSelector.set(false);
      this.showToast(`📝 Subtitles loaded: ${result.name}`);
    }
  }

  clearLoadedSubtitles(): void {
    this.subtitleCues.set([]);
    this.activeSubfileName.set('');
    this.isCaptionsEnabled.set(false);
    this.showSubSelector.set(false);
    this.showToast('Subtitles turned off');
  }

  adjustSubDelay(amount: number): void {
    this.subtitleDelay.update((d) => Math.round((d + amount) * 10) / 10);
  }

  // =========================================================
  // DECODER SELECTION (HW, HW+, SW)
  // =========================================================

  toggleDecoderSelector(): void {
    const next = !this.showDecoderSelector();
    this.closeAllMenus();
    this.showDecoderSelector.set(next);
    if (next) {
      this.clearControlsTimer();
    } else {
      this.startControlsTimer();
    }
  }

  async selectDecoder(mode: string): Promise<void> {
    const dec = (mode === 'HW+' || mode === 'SW') ? mode : 'HW';
    this.selectedDecoder.set(dec);
    this.showDecoderSelector.set(false);
    await this.playerService.setDecoderMode(dec);
    this.showToast(`Decoder switched to ${dec}`);
    this.startControlsTimer();
  }

  // =========================================================
  // PLAYBACK SPEED
  // =========================================================

  toggleSpeedSelector(): void {
    const next = !this.showSpeedSelector();
    this.closeAllMenus();
    this.showSpeedSelector.set(next);
    if (next) {
      this.clearControlsTimer();
    } else {
      this.startControlsTimer();
    }
  }

  async selectSpeed(rate: number): Promise<void> {
    this.playbackSpeed.set(rate);
    this.showSpeedSelector.set(false);
    await this.playerService.setPlaybackRate(rate);
    this.showToast(`⚡ Playback speed: ${rate}x`);
    this.startControlsTimer();
  }

  // =========================================================
  // SCREEN SIZE / FIT MODES
  // =========================================================

  toggleAspectSelector(): void {
    const next = !this.showAspectSelector();
    this.closeAllMenus();
    this.showAspectSelector.set(next);
    if (next) {
      this.clearControlsTimer();
    } else {
      this.startControlsTimer();
    }
  }

  async selectAspectRatio(mode: 'fit' | 'fill' | 'crop' | '100' | 'stretch' | '16:9' | '4:3' | 'original'): Promise<void> {
    const normalizedMode = mode === 'original' ? '100' : mode;
    this.screenMode.set(normalizedMode);
    this.showAspectSelector.set(false);
    await this.applyScreenMode();

    const modeLabels: Record<string, string> = {
      fit: 'Fit',
      fill: 'Fill',
      crop: 'Zoom',
      stretch: 'Stretch',
      '100': '100% Original',
      original: '100% Original',
      '16:9': '16:9',
      '4:3': '4:3'
    };
    const label = modeLabels[mode] || mode.toUpperCase();
    this.showToast(`Screen Mode: ${label}`, 'aspect');
    this.startControlsTimer();
  }

  private async applyScreenMode(): Promise<void> {
    const mode = this.screenMode();
    await this.playerService.setVideoResizeMode(mode === 'original' ? '100' : mode);
  }

  // =========================================================
  // EQUALIZER & AUDIO ENHANCEMENTS
  // =========================================================

  getDefaultEqualizer(): EqualizerInfo {
    return {
      supported: true,
      enabled: false,
      currentPreset: 0,
      presets: ['Flat', 'Classical', 'Dance', 'Bass', 'Treble'],
      bands: [
        { index: 0, centerFreq: 60, level: 0 },
        { index: 1, centerFreq: 230, level: 0 },
        { index: 2, centerFreq: 910, level: 0 },
        { index: 3, centerFreq: 3600, level: 0 },
        { index: 4, centerFreq: 14000, level: 0 },
      ],
      bassBoost: 0,
    };
  }

  async initEqualizerIfNeeded(): Promise<void> {
    if (!this.equalizerData()) {
      try {
        const eq = await this.playerService.getEqualizer();
        if (eq && eq.bands && eq.bands.length > 0) {
          this.equalizerData.set(eq);
        } else {
          this.equalizerData.set(this.getDefaultEqualizer());
        }
      } catch {
        this.equalizerData.set(this.getDefaultEqualizer());
      }
    }
  }

  async toggleEqualizerModal(): Promise<void> {
    const next = !this.showEqualizerModal();
    this.closeAllMenus();
    this.showEqualizerModal.set(next);
    if (next) {
      this.clearControlsTimer();
      await this.initEqualizerIfNeeded();
    } else {
      this.startControlsTimer();
    }
  }

  async toggleEqualizerEnabled(): Promise<void> {
    const cur = this.equalizerData() || this.getDefaultEqualizer();
    const next = !cur.enabled;
    this.equalizerData.set({ ...cur, enabled: next });
    await this.playerService.setEqualizerEnabled(next);
    this.showToast(next ? '🎚️ Equalizer enabled' : '🎚️ Equalizer disabled');
  }

  async selectEqualizerPreset(presetIndex: number): Promise<void> {
    await this.playerService.setEqualizerPreset(presetIndex);
    this.equalizerData.update((data) => (data ? { ...data, currentPreset: presetIndex } : null));
    const eq = this.equalizerData();
    const presetName = eq?.presets[presetIndex] || 'Preset ' + presetIndex;
    this.showToast(`🎚️ Preset: ${presetName}`);
  }

  async selectEqPresetByName(presetName: 'Flat' | 'Classical' | 'Dance' | 'Bass' | 'Treble'): Promise<void> {
    this.activeEqPreset.set(presetName);
    const presetBands: Record<string, number[]> = {
      Flat: [0, 0, 0, 0, 0],
      Classical: [400, 300, -200, 300, 400],
      Dance: [600, 300, 200, 400, 500],
      Bass: [800, 500, 100, -100, -200],
      Treble: [-300, -100, 200, 600, 800],
    };
    const targetLevels = presetBands[presetName] || [0, 0, 0, 0, 0];
    const cur = this.equalizerData() || this.getDefaultEqualizer();
    const updatedBands = cur.bands.map((band, idx) => ({
      ...band,
      level: targetLevels[idx] !== undefined ? targetLevels[idx] : 0
    }));
    this.equalizerData.set({
      ...cur,
      enabled: true,
      bands: updatedBands,
    });
    void this.playerService.setEqualizerEnabled(true);
    for (let i = 0; i < updatedBands.length; i++) {
      void this.playerService.setEqualizerBand(i, updatedBands[i].level);
    }
    this.showToast(`🎚️ Preset: ${presetName}`);
  }

  getBandDb(bandIndex: number): string {
    const eq = this.equalizerData();
    if (!eq || !eq.bands || !eq.bands[bandIndex]) return '0 dB';
    const mb = eq.bands[bandIndex].level;
    const db = Math.round(mb / 100);
    return db > 0 ? `+${db} dB` : `${db} dB`;
  }

  getBandSliderValue(bandIndex: number): number {
    const eq = this.equalizerData();
    if (!eq || !eq.bands || !eq.bands[bandIndex]) return 0;
    return Math.round(eq.bands[bandIndex].level / 100);
  }

  async onBandSliderInput(bandIndex: number, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const dbValue = parseFloat(input.value);
    const mBValue = Math.round(dbValue * 100);
    const cur = this.equalizerData() || this.getDefaultEqualizer();
    const updatedBands = [...cur.bands];
    if (updatedBands[bandIndex]) {
      updatedBands[bandIndex] = { ...updatedBands[bandIndex], level: mBValue };
    }
    this.equalizerData.set({
      ...cur,
      enabled: true,
      bands: updatedBands
    });
    void this.playerService.setEqualizerEnabled(true);
    void this.playerService.setEqualizerBand(bandIndex, mBValue);
  }

  async onBandChange(bandIndex: number, level: number): Promise<void> {
    await this.playerService.setEqualizerBand(bandIndex, level);
    this.equalizerData.update((data) => {
      if (!data) return null;
      const bands = [...data.bands];
      bands[bandIndex] = { ...bands[bandIndex], level };
      return { ...data, bands };
    });
  }

  async onBassBoostSlider(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const percent = parseInt(input.value, 10);
    const cur = this.equalizerData() || this.getDefaultEqualizer();
    this.equalizerData.set({
      ...cur,
      bassBoost: percent,
    });
    void this.playerService.setBassBoost(percent * 10);
  }

  onSurround3DSlider(event: Event): void {
    const input = event.target as HTMLInputElement;
    const percent = parseInt(input.value, 10);
    this.surround3D.set(percent);
  }

  async resetEqualizer(): Promise<void> {
    const cur = this.equalizerData() || this.getDefaultEqualizer();
    const resetBands = cur.bands.map(b => ({ ...b, level: 0 }));
    this.equalizerData.set({
      ...cur,
      enabled: false,
      currentPreset: 0,
      bands: resetBands,
      bassBoost: 0,
    });
    this.activeEqPreset.set('Flat');
    this.surround3D.set(0);
    void this.playerService.setEqualizerEnabled(false);
    for (let i = 0; i < resetBands.length; i++) {
      void this.playerService.setEqualizerBand(i, 0);
    }
    void this.playerService.setBassBoost(0);
    this.showToast('🎚️ Equalizer reset');
  }

  adjustAudioDelay(deltaMs: number): void {
    this.audioDelayMs.update(d => d + deltaMs);
    const cur = this.audioDelayMs();
    this.showToast(`Audio Delay: ${cur >= 0 ? '+' : ''}${cur}ms`);
  }

  resetAudioDelay(): void {
    this.audioDelayMs.set(0);
    this.showToast('Audio Delay reset to 0ms');
  }

  async onBassBoostChange(event: Event): Promise<void> {
    const strength = +(event.target as HTMLInputElement).value;
    await this.playerService.setBassBoost(strength);
    this.equalizerData.update((data) => (data ? { ...data, bassBoost: strength } : null));
  }

  // =========================================================
  // MORE OPTIONS / SETTINGS MENU & GRID ACTIONS
  // =========================================================

  async toggleMoreMenu(): Promise<void> {
    const next = !this.showMoreMenu();
    this.closeAllMenus();
    this.showMoreMenu.set(next);
    if (next) {
      this.moreMenuCategory.set('grid');
      this.clearControlsTimer();
      await this.initEqualizerIfNeeded();
    } else {
      this.startControlsTimer();
    }
  }

  setMoreMenuCategory(cat: 'grid' | 'playback' | 'audio' | 'subtitles' | 'display'): void {
    this.moreMenuCategory.set(cat);
  }

  toggleCurrentFavorite(): void {
    const video = this.currentVideo;
    if (!video) return;
    const wasFav = this.isCurrentFavorite();
    this.playlistService.toggleFavorite(video);
    this.currentVideoSignal.set({ ...video });
    this.showToast(wasFav ? 'Removed from favorites' : 'Added to favorites ⭐');
  }

  async shareCurrentVideo(): Promise<void> {
    const video = this.currentVideo;
    if (!video) return;

    this.showMoreMenu.set(false);
    try {
      await this.libraryService.shareVideo(video);
    } catch {
      this.showToast(`Shared: ${video.title}`);
    }
  }

  openPlayerRenameModal(): void {
    this.showMoreMenu.set(false);
    this.renameInputTitle.set(this.currentVideo?.title || '');
    this.showPlayerRenameModal.set(true);
  }

  closePlayerRenameModal(): void {
    this.showPlayerRenameModal.set(false);
    this.renameInputTitle.set('');
  }

  onRenameInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.renameInputTitle.set(input?.value ?? '');
  }

  async savePlayerRename(): Promise<void> {
    const video = this.currentVideo;
    const newName = this.renameInputTitle().trim();
    if (!video || !newName) return;

    const cleanTitle = stripVideoExtension(newName);
    video.title = cleanTitle;
    this.currentVideoSignal.set({ ...video });
    this.closePlayerRenameModal();
    const renamed = await this.libraryService.renameVideo(video.id, cleanTitle);
    this.playlistService.updateVideoTitle(video.id, cleanTitle);
    this.showToast(renamed ? 'Video renamed on device storage' : 'Video renamed successfully');
  }

  openPlayerDeleteModal(): void {
    this.showMoreMenu.set(false);
    this.playerDeleteModalStep.set('options');
    this.showPlayerDeleteModal.set(true);
  }

  selectPlayerDeleteOption(mode: 'recycle' | 'permanent'): void {
    this.playerDeleteTargetMode.set(mode);
    this.playerDeleteModalStep.set('confirm');
  }

  closePlayerDeleteModal(): void {
    this.showPlayerDeleteModal.set(false);
    this.playerDeleteModalStep.set('options');
  }

  async confirmPlayerDelete(): Promise<void> {
    const video = this.currentVideo;
    if (!video) return;

    const isPermanent = this.playerDeleteTargetMode() === 'permanent';
    this.closePlayerDeleteModal();

    let success = false;
    if (isPermanent) {
      success = await this.recycleBinService.permanentlyDelete(video.id);
      if (success) {
        this.showToast('Permanently deleted from device');
      } else {
        this.showToast('Could not delete video. Storage permission may be required.');
      }
    } else {
      success = await this.recycleBinService.moveToRecycleBin(video);
      if (success) {
        this.showToast('Moved to Recycle Bin (kept for 30 days) 🗑️');
      } else {
        this.showToast('Could not move video to Recycle Bin. Storage permission may be required.');
      }
    }

    if (!success) return;

    // Remove from active playlist in player
    const currentList = this.playlist();
    const updated = currentList.filter((v) => v.id !== video.id);
    this.playlist.set(updated);

    if (updated.length > 0) {
      const nextIdx = Math.min(this.currentIndex, updated.length - 1);
      const nextVid = updated[nextIdx];
      this.currentIndex = nextIdx;
      this.currentVideo = nextVid;
      this.currentVideoSignal.set(nextVid);
      await this.loadCurrentVideo();
    } else {
      this.router.navigate(['/library']);
    }
  }

  formatSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return '--';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  }

  formatDuration(seconds?: number): string {
    if (!seconds || seconds <= 0) return '--:--';
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  getVideoResolution(video?: Video | null): string {
    if (!video) return '1080p';
    if (video.mediaInfo?.resolutionLabel) return video.mediaInfo.resolutionLabel;
    if (video.height) {
      if (video.height >= 2160) return '4K';
      if (video.height >= 1440) return '2K';
      if (video.height >= 1080) return '1080p';
      if (video.height >= 720) return '720p';
      if (video.height >= 480) return '480p';
      return `${video.height}p`;
    }
    return '1080p';
  }

  openPlayerPlaylistModal(): void {
    this.showMoreMenu.set(false);
    this.showCreatePlaylistInput.set(false);
    this.newPlaylistName.set('');
    this.showPlayerPlaylistModal.set(true);
  }

  closePlayerPlaylistModal(): void {
    this.showPlayerPlaylistModal.set(false);
    this.showCreatePlaylistInput.set(false);
    this.newPlaylistName.set('');
  }

  addCurrentToPlaylist(playlistId: string): void {
    const video = this.currentVideo;
    if (!video) return;
    this.playlistService.addVideoToPlaylist(playlistId, video);
    this.closePlayerPlaylistModal();
    this.showToast('Added to Playlist 🎵');
  }

  createAndAddToPlaylist(): void {
    const name = this.newPlaylistName().trim();
    if (!name) return;
    const created = this.playlistService.createPlaylist(name);
    if (created && this.currentVideo) {
      this.playlistService.addVideoToPlaylist(created.id, this.currentVideo);
      this.closePlayerPlaylistModal();
      this.showToast(`Added to "${name}" 🎵`);
    }
  }

  openInfoModalFromGrid(): void {
    this.showMoreMenu.set(false);
    this.showInfoModal.set(true);
  }

  openSleepTimerFromGrid(): void {
    this.showMoreMenu.set(false);
    this.showSleepTimerModal.set(true);
  }

  togglePiPFromGrid(): void {
    this.showMoreMenu.set(false);
    void this.togglePiP();
  }

  // =========================================================
  // ROTATION & ORIENTATION
  // =========================================================

  /**
   * Toggle between Automatic Rotation (Unlocked) and Fixed Orientation (Locked).
   * - Unlocked (default): Device orientation sensor automatically rotates the player.
   * - Locked: Freezes current orientation (portrait or landscape); ignores further tilt.
   */
  async toggleRotationLock(): Promise<void> {
    const nextLocked = !this.isRotationLocked();
    const actualLocked = await this.playerService.setRotationLock(nextLocked);
    this.isRotationLocked.set(actualLocked);

    if (actualLocked) {
      this.showToast(this.t('player.orientationLocked', '🔒 Orientation Locked'));
    } else {
      this.showToast(this.t('player.autoRotateEnabled', '🔄 Auto-Rotate Enabled'));
    }
  }

  // Aliases kept for template and backwards compatibility
  toggleRotation(): void { void this.toggleRotationLock(); }
  toggleOrientation(): void { void this.toggleRotationLock(); }
  cycleOrientation(): void { void this.toggleRotationLock(); }

  // =========================================================
  // NIGHT MODE, REPEAT, SHUFFLE, MUTE
  // =========================================================

  toggleNightMode(): void {
    this.isNightMode.update((v) => !v);
    this.showToast(this.isNightMode() ? '🌙 Night Mode ON' : '☀️ Night Mode OFF');
  }

  toggleRepeat(): void {
    const nextMode: 'off' | 'one' | 'all' =
      this.repeatMode() === 'off' ? 'one' :
      this.repeatMode() === 'one' ? 'all' : 'off';

    this.repeatMode.set(nextMode);
    void this.playerService.setLoop(nextMode === 'one');

    if (nextMode === 'one') {
      this.showHudMessage('Repeat Mode', 'repeat-one', 'Repeat One');
    } else if (nextMode === 'all') {
      this.showHudMessage('Repeat Mode', 'repeat-all', 'Repeat All');
    } else {
      this.showHudMessage('Repeat Mode', 'repeat-off', 'Off');
    }
  }

  toggleShuffle(): void {
    this.isShuffleEnabled.update((v) => !v);
    this.showToast(this.isShuffleEnabled() ? '🔀 Shuffle Folder: ON' : '➡️ Shuffle Folder: OFF');
  }

  async toggleMute(): Promise<void> {
    await this.playerService.toggleMute();
    this.showToast(this.isMuted() ? '🔇 Muted' : '🔊 Unmuted');
  }

  // =========================================================
  // SCREENSHOT, ZOOM, A-B, SLEEP TIMER, PIP
  // =========================================================

  resetZoom(): void {
    this.zoomScale.set(1.0);
    void this.playerService.setVideoScale(1.0);
    this.showToast('🔍 Zoom reset to 100%');
  }

  async takeScreenshot(): Promise<void> {
    // If pause ad is showing, dismiss it first so the screenshot is clean
    if (this.shouldShowPauseAd()) {
      this.dismissPauseAd();
      await new Promise(r => setTimeout(r, 60));
    }
    try {
      const res = await this.playerService.captureScreenshot();
      if (res && res.success) {
        this.showToast('📸 Screenshot saved to Gallery');
      } else {
        this.showToast('📸 Screenshot captured');
      }
    } catch {
      this.showToast('⚠️ Screenshot failed');
    }
  }

  async togglePiP(): Promise<void> {
    if (!this.videoState.selectedVideo()) return;
    this.closeAllMenus();
    const result = await this.playerService.enterPictureInPicture();
    if (!result.success && !result.pip) {
      this.showToast('⚠️ Picture-in-Picture unavailable');
    }
  }

  toggleABRepeat(): void {
    const cur = this.currentTime();
    if (this.abPointA() === null) {
      this.abPointA.set(cur);
      this.showToast(`🔁 Point A set at ${this.formatTime(cur)}`);
    } else if (this.abPointB() === null) {
      if (cur > this.abPointA()!) {
        this.abPointB.set(cur);
        this.showToast(`🔁 A-B Loop Active (${this.formatTime(this.abPointA()!)} ➔ ${this.formatTime(cur)})`);
      } else {
        this.showToast('⚠️ Point B must be after Point A');
      }
    } else {
      this.clearABRepeat();
    }
  }

  clearABRepeat(): void {
    this.abPointA.set(null);
    this.abPointB.set(null);
    this.showToast('🔁 A-B Repeat cleared');
  }

  toggleSleepTimerModal(): void {
    const next = !this.showSleepTimerModal();
    this.closeAllMenus();
    this.showSleepTimerModal.set(next);
    if (next) {
      this.clearControlsTimer();
    } else {
      this.startControlsTimer();
    }
  }

  setSleepTimer(minutes: number): void {
    this.cancelSleepTimer();
    const totalSec = minutes * 60;
    this.sleepTimerSeconds.set(totalSec);
    this.showSleepTimerModal.set(false);
    this.showToast(`⏱️ Sleep timer set for ${minutes} minutes`);

    this.sleepInterval = setInterval(() => {
      const remaining = this.sleepTimerSeconds();
      if (remaining === null || remaining <= 1) {
        this.cancelSleepTimer();
        this.isPausedByUser.set(false);
        void this.playerService.pause();
        this.showControls();
        this.showToast('💤 Sleep timer expired. Playback paused.');
      } else {
        this.sleepTimerSeconds.set(remaining - 1);
      }
    }, 1000);
  }

  cancelSleepTimer(): void {
    if (this.sleepInterval) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    this.sleepTimerSeconds.set(null);
    this.sleepTimerEndVideo.set(false);
  }

  setSleepTimerEndVideo(): void {
    this.cancelSleepTimer();
    this.sleepTimerEndVideo.set(true);
    this.showToast('⏱️ Sleep Timer: Stop at end of video');
  }

  async adjustSpeed(delta: number): Promise<void> {
    const cur = this.playbackSpeed();
    const next = Math.max(0.25, Math.min(4.0, Math.round((cur + delta) * 100) / 100));
    await this.selectSpeed(next);
  }

  setRepeatMode(mode: 'off' | 'one' | 'all'): void {
    this.repeatMode.set(mode);
    if (mode === 'off') {
      this.isShuffleEnabled.set(false);
      void this.playerService.setLoop(false);
      this.showHudMessage('Repeat Mode', 'repeat-off', 'Off');
    } else if (mode === 'one') {
      this.isShuffleEnabled.set(false);
      void this.playerService.setLoop(true);
      this.showHudMessage('Repeat Mode', 'repeat-one', 'Repeat One');
    } else if (mode === 'all') {
      this.isShuffleEnabled.set(false);
      void this.playerService.setLoop(false);
      this.showHudMessage('Repeat Mode', 'repeat-all', 'Repeat All');
    }
  }

  setPointA(): void {
    const pos = this.currentTime();
    this.abPointA.set(pos);
    if (this.abPointB() !== null && this.abPointB()! <= pos) {
      this.abPointB.set(null);
    }
    this.showToast(`🔁 Point A set at ${this.formatTime(pos)}`);
  }

  setPointB(): void {
    const pos = this.currentTime();
    const a = this.abPointA();
    if (a === null) {
      this.abPointA.set(0);
      this.abPointB.set(pos);
      this.showToast(`🔁 Point B set at ${this.formatTime(pos)}`);
    } else if (pos <= a) {
      this.showToast('⚠️ Point B must be greater than Point A');
    } else {
      this.abPointB.set(pos);
      this.showToast(`🔁 Loop Active: ${this.formatTime(a)} ➔ ${this.formatTime(pos)}`);
    }
  }

  adjustSubtitleDelay(deltaSec: number): void {
    this.subtitleDelay.update(d => Math.round((d + deltaSec) * 10) / 10);
  }

  resetSubtitleDelay(): void {
    this.subtitleDelay.set(0);
    this.showToast('Subtitle delay reset to 0.0s');
  }

  toggleCaptions(enabled?: boolean): void {
    const next = enabled !== undefined ? enabled : !this.isCaptionsEnabled();
    this.isCaptionsEnabled.set(next);
    this.showToast(next ? '💬 Subtitles enabled' : '💬 Subtitles disabled');
  }

  setSubtitleSize(size: 'small' | 'medium' | 'large' | 'extra'): void {
    this.subtitleSize.set(size);
    this.showToast(`Subtitle Size: ${size.toUpperCase()}`);
  }

  setSubtitleColor(color: 'white' | 'yellow' | 'green' | 'cyan' | 'magenta' | 'orange'): void {
    this.subtitleColor.set(color);
    this.showToast(`Subtitle Color: ${color.toUpperCase()}`);
  }

  setSubtitleBackground(bg: 'none' | 'translucent' | 'solid' | 'outline'): void {
    this.subtitleBackground.set(bg);
    this.showToast(`Subtitle Background: ${bg.toUpperCase()}`);
  }

  setSubtitlePosition(pos: 'bottom' | 'center' | 'top'): void {
    this.subtitlePosition.set(pos);
    this.showToast(`Subtitle Position: ${pos.toUpperCase()}`);
  }

  async setVideoScaling(mode: 'fit' | 'center' | 'crop' | 'zoom' | 'stretch'): Promise<void> {
    this.videoScaling.set(mode);
    if (mode === 'fit' || mode === 'center') {
      this.zoomScale.set(1.0);
      await this.playerService.setVideoScale(1.0);
      await this.playerService.setVideoResizeMode('contain');
    } else if (mode === 'crop') {
      this.zoomScale.set(1.25);
      await this.playerService.setVideoScale(1.25);
      await this.playerService.setVideoResizeMode('crop');
    } else if (mode === 'zoom') {
      this.zoomScale.set(1.5);
      await this.playerService.setVideoScale(1.5);
      await this.playerService.setVideoResizeMode('zoom');
    } else if (mode === 'stretch') {
      this.zoomScale.set(1.0);
      await this.playerService.setVideoScale(1.0);
      await this.playerService.setVideoResizeMode('stretch');
    }
    this.showToast(`Video Scaling: ${mode.toUpperCase()}`);
  }

  // setScreenOrientation removed: Auto Rotation feature removed.
  // Manual rotation is controlled exclusively via toggleRotation() / cycleOrientation().

  lockPlayer(): void {
    this.showMoreMenu.set(false);
    this.isLocked.set(true);
    this.showUnlockButton.set(true);
    this.lockPillMode.set('locked');
    this.showToast('🔒 Screen Locked');
  }

  async toggleInfoModal(): Promise<void> {
    const next = !this.showInfoModal();
    this.closeAllMenus();
    this.showInfoModal.set(next);
    if (next) {
      this.clearControlsTimer();
      await this.playerService.fetchMediaInfo();
    } else {
      this.startControlsTimer();
    }
  }

  // =========================================================
  // AUTOPLAY ON COMPLETED
  // =========================================================

  getUpcomingVideo(): Video | null {
    const list = this.playlist();
    if (list.length > 0) {
      if (this.isShuffleEnabled() && list.length > 1) {
        const others = list.filter((_, i) => i !== this.currentIndex);
        if (others.length) {
          return others[Math.floor(Math.random() * others.length)];
        }
      }
      if (this.currentIndex < list.length - 1) {
        return list[this.currentIndex + 1];
      }
      if (this.repeatMode() === 'all') {
        return list[0];
      }
    }
    const lib = this.libraryService.libraryVideos();
    if (lib.length > 1) {
      const currentId = this.currentVideo?.id;
      const idx = lib.findIndex(v => v.id === currentId);
      if (idx !== -1 && idx < lib.length - 1) {
        return lib[idx + 1];
      }
      return lib[0];
    }
    return null;
  }

  private onVideoEnded(): void {
    this.isPausedByUser.set(false);
    const dur = this.duration();
    if (dur > 0) {
      this.sliderValue.set(dur);
    }

    if (this.sleepTimerEndVideo()) {
      this.cancelSleepTimer();
      void this.playerService.pause();
      this.showControls();
      this.showToast('💤 Sleep timer: Video ended. Playback stopped.');
      return;
    }

    if (this.repeatMode() === 'one') {
      void this.playerService.seek(0);
      void this.playerService.play();
      return;
    }

    if (this.repeatMode() === 'all') {
      void this.playNext();
      return;
    }

    const upcoming = this.getUpcomingVideo();
    const hasNext = !!upcoming;

    if (hasNext && this.settings().autoplay) {
      this.startAutoplayCountdown();
    } else if (hasNext) {
      void this.playNext();
    } else {
      void this.playerService.pause();
      this.showControls();
    }
  }

  startAutoplayCountdown(): void {
    this.clearAutoplayCountdown();
    const upcoming = this.getUpcomingVideo();
    this.upNextVideo.set(upcoming);
    this.autoplayCountdown.set(5);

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
    this.upNextVideo.set(null);
  }

  playNowNext(): void {
    this.clearAutoplayCountdown();
    void this.playNext();
  }

  getCountdownDashoffset(): number {
    const remaining = this.autoplayCountdown() ?? 0;
    const total = 5;
    const circumference = 175.93; // 2 * Math.PI * 28
    const progress = Math.max(0, Math.min(1, remaining / total));
    return circumference * (1 - progress);
  }

  // =========================================================
  // NAVIGATION & HELPERS
  // =========================================================

  goBack(): void {
    this.isPausedByUser.set(false);
    if (this.currentVideo) {
      const pos = this.currentTime();
      const dur = this.duration();
      if (pos > 0 && dur > 0) {
        this.historyService.saveProgress(this.currentVideo, pos, dur);
        this.videoState.updateSessionPosition(pos);
      }
    }
    void this.playerService.pause();
    const returnUrl = this.videoState.returnUrl() || '/';
    this.navService.goBack(returnUrl);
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

  canGoPrevious(): boolean {
    return this.currentIndex > 0 || this.repeatMode() === 'all';
  }

  canGoNext(): boolean {
    return this.currentIndex < this.playlist().length - 1 || this.repeatMode() === 'all' || this.isShuffleEnabled();
  }

  showHud(hud: PlayerHudMessage, duration = 1600): void {
    if (this.isLocked()) return; // Never show normal HUD notifications while screen is locked

    this.activeHud.set(hud);
    if (this.hudTimer) {
      clearTimeout(this.hudTimer);
    }
    this.hudTimer = setTimeout(() => {
      this.activeHud.set(null);
      this.hudTimer = null;
    }, duration);
  }

  showHudMessage(label: string, icon = 'info', value = '', duration = 1800): void {
    this.showHud({
      id: 'general-' + Date.now(),
      type: 'general',
      icon,
      label,
      value
    }, duration);
  }

  showToast(message: string, customIcon?: string): void {
    let text = message.trim();
    let icon = customIcon || '';

    // Auto-detect & strip emoji prefixes to give a clean, modern look
    const emojiMatch = text.match(/^([\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA70}-\u{1FAFF}\u{FE00}-\u{FE0F}\u{1F000}-\u{1F02F}🔄🌙☀️🔀➡️🔇🔊🔍📸⚠️🔁🔂⏱️🎵📝⚡📺🎚️]+)\s*/u);
    if (emojiMatch) {
      const emoji = emojiMatch[1] || '';
      text = text.substring(emojiMatch[0].length).trim();
      if (!icon) {
        if (emoji.includes('🔄')) icon = 'rotate';
        else if (emoji.includes('🌙')) icon = 'night';
        else if (emoji.includes('☀️')) icon = 'sun';
        else if (emoji.includes('🔀')) icon = 'shuffle';
        else if (emoji.includes('🔇')) icon = 'mute';
        else if (emoji.includes('🔊')) icon = 'volume';
        else if (emoji.includes('🔍')) icon = 'zoom';
        else if (emoji.includes('📸')) icon = 'screenshot';
        else if (emoji.includes('⚠️')) icon = 'warning';
        else if (emoji.includes('🔂')) icon = 'repeat-one';
        else if (emoji.includes('🔁')) icon = 'repeat';
        else if (emoji.includes('⏱️')) icon = 'timer';
        else if (emoji.includes('🎵')) icon = 'audio';
        else if (emoji.includes('📝')) icon = 'subtitle';
        else if (emoji.includes('⚡')) icon = 'speed';
        else if (emoji.includes('📺')) icon = 'aspect';
        else if (emoji.includes('🎚️')) icon = 'equalizer';
      }
    }

    // Keyword detection if icon is still empty
    const lower = text.toLowerCase();
    if (!icon) {
      if (lower.includes('orientation') || lower.includes('rotate')) icon = 'rotate';
      else if (lower.includes('night mode on')) icon = 'night';
      else if (lower.includes('night mode off')) icon = 'sun';
      else if (lower.includes('shuffle')) icon = 'shuffle';
      else if (lower.includes('muted')) icon = 'mute';
      else if (lower.includes('unmuted')) icon = 'volume';
      else if (lower.includes('zoom')) icon = 'zoom';
      else if (lower.includes('screenshot')) icon = lower.includes('fail') ? 'warning' : 'screenshot';
      else if (lower.includes('repeat') || lower.includes('loop') || lower.includes('point a') || lower.includes('point b')) icon = 'repeat';
      else if (lower.includes('timer')) icon = 'timer';
      else if (lower.includes('audio')) icon = 'audio';
      else if (lower.includes('subtitle')) icon = 'subtitle';
      else if (lower.includes('decoder')) icon = 'decoder';
      else if (lower.includes('speed')) icon = 'speed';
      else if (lower.includes('screen mode') || lower.includes('aspect')) icon = 'aspect';
      else if (lower.includes('equalizer') || lower.includes('preset')) icon = 'equalizer';
      else icon = 'info';
    }

    // Parse into structured label and value if appropriate
    const cleanText = text.replace(/^⚡\s*/, '').trim();
    let label = cleanText;
    let value = '';

    if (cleanText.includes(':')) {
      const parts = cleanText.split(':');
      label = parts[0]?.trim() || cleanText;
      value = parts.slice(1).join(':').trim();
    } else if (cleanText.startsWith('Decoder switched to ')) {
      label = 'Decoder';
      value = cleanText.replace('Decoder switched to ', '').trim();
    } else if (cleanText.toLowerCase().includes('hardware decoding unsupported')) {
      label = 'Hardware Unsupported';
      const switchPart = cleanText.match(/switched to\s+([a-z0-9+]+)\s*decoder/i);
      value = switchPart ? `Switched to ${switchPart[1]} decoder` : 'Switched to SW decoder';
    } else if (cleanText.startsWith('Night Mode ')) {
      label = 'Night Mode';
      value = cleanText.replace('Night Mode ', '').trim();
    }

    this.showHudMessage(label, icon, value, 1800);
  }

  private triggerHapticFeedback(): void {
    const now = Date.now();
    if (now - this.lastHapticTime < 350) return; // Prevent duplicate vibration across pointer/touch/mouse
    this.lastHapticTime = now;
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(28);
      }
    } catch {}
  }

  confirmSmartMux(): void {
    void this.playerService.confirmSmartMux();
    this.showSmartMuxBanner.set(false);
  }

  playSilently(): void {
    void this.playerService.playSilently();
    this.showSmartMuxBanner.set(false);
  }

  // =========================================================
  // GESTURE TUTORIAL
  // =========================================================

  private checkAndShowGestureTutorial(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const completed = localStorage.getItem(GESTURE_TUTORIAL_KEY);
      if (!completed) {
        // Slight delay so the video can start rendering before overlay appears
        setTimeout(() => {
          this.zone.run(() => {
            this.tutorialStep.set(0);
            this.showGestureTutorial.set(true);
          });
        }, 800);
      }
    } catch {}
  }

  openGestureTutorial(): void {
    this.tutorialStep.set(0);
    this.showGestureTutorial.set(true);
  }

  closeTutorial(completed: boolean): void {
    this.showGestureTutorial.set(false);
    this.tutorialStep.set(0);
    // Reset gesture state machine — ensure no stuck pointers or pending timers
    this.activePointers.clear();
    this.gestureState = GestureState.IDLE;
    this.clearTapTimers();
    this.clearLongPressTimer();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(GESTURE_TUTORIAL_KEY, completed ? 'completed' : 'skipped');
      }
    } catch {}
  }

  tutorialNext(): void {
    const next = this.tutorialStep() + 1;
    if (next >= this.TUTORIAL_TOTAL_STEPS) {
      this.closeTutorial(true);
    } else {
      this.tutorialStep.set(next);
    }
  }

  tutorialBack(): void {
    const prev = this.tutorialStep() - 1;
    if (prev >= 0) {
      this.tutorialStep.set(prev);
    }
  }

  static resetGestureTutorialPref(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(GESTURE_TUTORIAL_KEY);
      }
    } catch {}
  }
}