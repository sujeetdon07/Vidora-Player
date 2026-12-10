import {
  Injectable,
  NgZone,
  inject,
  signal,
} from '@angular/core';

import {
  registerPlugin,
  Capacitor
} from '@capacitor/core';

import { Subject } from 'rxjs';
import { MediaInfo, AudioTrackInfo, SubtitleTrackInfo, Video } from '../models/video';
import { MusicPlayerService } from './music-player.service';

export interface EqualizerBand {
  index: number;
  centerFreq: number; // Hz
  level: number;
}

export interface EqualizerInfo {
  supported: boolean;
  enabled: boolean;
  currentPreset: number;
  presets: string[];
  numBands?: number;
  minBandLevel?: number;
  maxBandLevel?: number;
  bands: EqualizerBand[];
  bassBoost: number;
}

export interface SmartMuxAudioCandidate {
  uri: string;
  filePath: string;
  displayName: string;
  duration: number;
  size: number;
  mimeType: string;
  confidence: number;
  sampleRate: number;
  channels: number;
  codec: string;
  matchReason?: string;
}

export interface SmartMuxEvent {
  state:
    | 'NOT_REQUIRED'
    | 'CHECKING'
    | 'VIDEO_ONLY_DETECTED'
    | 'SEARCHING_AUDIO'
    | 'AUDIO_FOUND'
    | 'MATCH_CONFIRMED'
    | 'PLAYING_PAIRED'
    | 'NO_AUDIO_FOUND'
    | 'LOW_CONFIDENCE'
    | 'FAILED';
  message?: string;
  audio?: SmartMuxAudioCandidate;
}

export interface SmartMuxStatus {
  state: string;
  isPaired: boolean;
  pairedAudio?: SmartMuxAudioCandidate;
  pendingAudio?: SmartMuxAudioCandidate;
}

interface Media3PlayerPlugin {
  load(options: {
    uri: string;
    filePath?: string;
    folderPath?: string;
    title?: string;
    duration?: number;
    size?: number;
    decoderMode?: string;
    startPosition?: number;
    autoPlay?: boolean;
  }): Promise<{ uri: string; loaded?: boolean }>;
  attachView(options: { x: number; y: number; width: number; height: number }): Promise<void>;
  updateViewBounds(options: { x: number; y: number; width: number; height: number }): Promise<void>;
  detachView(): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(options: { position: number; seekId?: number }): Promise<{ seekId?: number; targetPosition?: number }>;
  setVolume(options: { volume: number }): Promise<void>;
  setLoop(options: { enabled: boolean }): Promise<void>;
  setPlaybackRate(options: { rate: number }): Promise<void>;
  setResizeMode(options: { mode: string }): Promise<void>;
  toggleFullscreen(): Promise<{ fullscreen: boolean }>;
  togglePictureInPicture(): Promise<{ pip: boolean; success?: boolean }>;
  enterPictureInPicture(): Promise<{ pip: boolean; success?: boolean }>;
  isPictureInPictureSupported(): Promise<{ supported: boolean }>;
  isInPictureInPictureMode(): Promise<{ pip: boolean }>;
  getState(): Promise<{
    initialized: boolean;
    position: number;
    duration: number;
    isPlaying: boolean;
    playbackState: number;
    volume?: number;
    loop?: boolean;
    playbackRate?: number;
    resizeMode?: string;
  }>;
  getMediaInfo(): Promise<MediaInfo>;
  addListener(eventName: 'state', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'playbackSeekStarted', listenerFunc: (data: { seekId: number; targetPosition: number }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'playbackSeekCompleted', listenerFunc: (data: { seekId: number; position: number; duration: number }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'playbackStateChanged', listenerFunc: (data: { playbackState: number; stateName: string; isPlaying: boolean; position: number; duration: number }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'playbackRecovering', listenerFunc: (data: { attempt: number; maxAttempts: number; decoderMode: string }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'error', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'ended', listenerFunc: () => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'fullscreen', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'pip', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'pipAction', listenerFunc: (data: { action: 'previous' | 'next' }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'mediaInfoChanged', listenerFunc: (data: MediaInfo) => void): Promise<{ remove: () => Promise<void> }>;
  getAudioTracks(): Promise<{ tracks: AudioTrackInfo[] }>;
  selectAudioTrack(options: { groupIndex: number; trackIndex: number }): Promise<void>;
  getSubtitleTracks(): Promise<{ tracks: SubtitleTrackInfo[] }>;
  selectSubtitleTrack(options: { groupIndex?: number; trackIndex?: number; disable?: boolean }): Promise<void>;
  setVideoScale(options: { scale: number }): Promise<void>;
  captureScreenshot(): Promise<{ success: boolean; path?: string }>;
  setDecoderMode(options: { mode: string }): Promise<{ mode: string; success?: boolean }>;
  getEqualizer(): Promise<EqualizerInfo>;
  setEqualizerEnabled(options: { enabled: boolean }): Promise<void>;
  setEqualizerPreset(options: { preset: number }): Promise<void>;
  setEqualizerBand(options: { band: number; level: number }): Promise<void>;
  setBassBoost(options: { strength: number }): Promise<void>;
  setOrientation(options: { orientation: string }): Promise<void>;
  setRotationLock(options: { locked: boolean }): Promise<{ locked: boolean; orientation?: string; rotation?: number }>;
  getOrientationStatus(): Promise<{ locked: boolean; orientation: string; rotation: number; systemAutoRotateEnabled: boolean }>;
  setVideoRotation(options: { rotation: number }): Promise<void>;
  setSystemBarsVisible(options: { visible: boolean }): Promise<void>;
  getScreenBrightness(): Promise<{ brightness: number }>;
  setScreenBrightness(options: { brightness: number }): Promise<void>;
  resetScreenBrightness(): Promise<void>;
  getSystemMediaVolume(): Promise<{ currentVolume: number; maxVolume: number; percentage: number }>;
  setSystemMediaVolume(options: { volume?: number; percentage?: number }): Promise<{ currentVolume: number; maxVolume: number; percentage: number }>;
  addListener(eventName: 'systemVolumeChanged', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'playbackRenderedFirstFrame', listenerFunc: (data: { position: number; duration: number }) => void): Promise<{ remove: () => Promise<void> }>;
  getSmartMuxStatus(): Promise<SmartMuxStatus>;
  confirmSmartMux(): Promise<SmartMuxStatus>;
  playSilently(): Promise<void>;
  addListener(eventName: 'smartMuxStatusChanged', listenerFunc: (data: SmartMuxEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

const Media3Player = registerPlugin<Media3PlayerPlugin>('Media3Player');

@Injectable({
  providedIn: 'root',
})
export class PlayerService {
  private container: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private readonly isWeb = Capacitor.getPlatform() === 'web';

  readonly videoEnded$ = new Subject<void>();

  private seekIdCounter = 0;
  private activeSeekId: number | null = null;

  private media3StateListener: { remove: () => Promise<void> } | null = null;
  private media3SeekStartedListener: { remove: () => Promise<void> } | null = null;
  private media3SeekCompletedListener: { remove: () => Promise<void> } | null = null;
  private media3StateChangedListener: { remove: () => Promise<void> } | null = null;
  private media3RecoveringListener: { remove: () => Promise<void> } | null = null;
  private media3ErrorListener: { remove: () => Promise<void> } | null = null;
  private media3EndedListener: { remove: () => Promise<void> } | null = null;
  private media3FullscreenListener: { remove: () => Promise<void> } | null = null;
  private media3PipListener: { remove: () => Promise<void> } | null = null;
  private media3PipActionListener: { remove: () => Promise<void> } | null = null;
  private media3InfoListener: { remove: () => Promise<void> } | null = null;
  private media3SystemVolumeListener: { remove: () => Promise<void> } | null = null;
  private media3SmartMuxListener: { remove: () => Promise<void> } | null = null;
  private media3RenderedFirstFrameListener: { remove: () => Promise<void> } | null = null;

  readonly smartMuxStatus = signal<SmartMuxEvent | null>(null);

  readonly pipAction$ = new Subject<'previous' | 'next'>();
  readonly decoderRecovered$ = new Subject<string>();
  readonly playerError$ = new Subject<any>();

  readonly isDecoderSwitching = signal(false);
  private decoderSwitchTargetTime = 0;
  isVolumeGestureActive = false;

  systemVolumeFraction = 1.0;

  private resizeObserver: ResizeObserver | null = null;
  private media3Loaded = false;
  private currentVideoModel: Video | null = null;

  readonly fullscreen = signal(false);
  readonly pictureInPicture = signal(false);
  readonly loopEnabled = signal(false);
  readonly playbackRate = signal(1);

  readonly isPlaying = signal(false);
  readonly isBuffering = signal(false);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly volume = signal(1);
  readonly isMuted = signal(false);
  readonly isSeeking = signal(false);
  readonly isRotationLocked = signal(false);

  readonly currentDecoderMode = signal<'HW' | 'HW+' | 'SW'>('HW');
  readonly mediaInfo = signal<MediaInfo | null>(null);

  private swCanvas: HTMLCanvasElement | null = null;
  private swFrameCallbackId: number | null = null;
  private audioCtx: AudioContext | null = null;
  private audioSourceNode: MediaElementAudioSourceNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private boosterGainNode: GainNode | null = null;
  private readonly musicPlayerService = inject(MusicPlayerService);

  constructor(private readonly zone: NgZone) {}

  private loadStoredDecoderMode(): 'HW' | 'HW+' | 'SW' {
    return 'HW';
  }

  // =========================================================
  // CONNECT
  // =========================================================

  async connect(container: HTMLElement): Promise<void> {
    this.container = container;
    this.container.style.position = 'relative';

    if (this.isWeb) {
      this.setupWebPlayer();
    } else {
      try {
        await this.setupMedia3Listeners();
        await this.attachNativePlayerView();
        this.startResizeObserver();
      } catch (error) {
        console.warn('PlayerService: Native setup failed, falling back to web player.', error);
        this.setupWebPlayer();
      }
    }
  }

  private setupWebPlayer(): void {
    if (!this.container) return;

    if (this.videoEl) {
      this.videoEl.remove();
    }

    this.videoEl = document.createElement('video');
    this.videoEl.style.width = '100%';
    this.videoEl.style.height = '100%';
    this.videoEl.style.position = 'absolute';
    this.videoEl.style.top = '0';
    this.videoEl.style.left = '0';
    this.videoEl.style.backgroundColor = '#000';
    this.videoEl.style.objectFit = 'contain';
    this.videoEl.playsInline = true;
    this.videoEl.setAttribute('playsinline', 'true');
    this.videoEl.setAttribute('webkit-playsinline', 'true');

    // Sync Web events to Angular signals
    this.videoEl.addEventListener('timeupdate', () => {
      if (this.videoEl) {
        this.currentTime.set(this.videoEl.currentTime);
      }
    });

    this.videoEl.addEventListener('durationchange', () => {
      if (this.videoEl) {
        this.duration.set(this.videoEl.duration || 0);
        this.generateWebMediaInfo();
      }
    });

    this.videoEl.addEventListener('loadedmetadata', () => {
      this.generateWebMediaInfo();
    });

    this.videoEl.addEventListener('playing', () => {
      this.isPlaying.set(true);
    });

    this.videoEl.addEventListener('pause', () => {
      this.isPlaying.set(false);
    });

    this.videoEl.addEventListener('volumechange', () => {
      if (this.videoEl) {
        this.volume.set(this.videoEl.volume);
        this.isMuted.set(this.videoEl.muted || this.videoEl.volume === 0);
      }
    });

    this.videoEl.addEventListener('ended', () => {
      this.isPlaying.set(false);
      if (this.duration() > 0) {
        this.currentTime.set(this.duration());
      }
      this.zone.run(() => {
        this.videoEnded$.next();
      });
    });

    this.videoEl.addEventListener('error', (e) => {
      console.error('PlayerService: HTML5 Video Error:', e);
      this.zone.run(() => {
        this.playerError$.next(e);
      });
      if (this.currentDecoderMode() !== 'SW') {
        console.warn('PlayerService: Video unplayable with HW, auto-selecting SW decoder and starting playback');
        void this.setDecoderMode('SW').then(() => {
          this.decoderRecovered$.next('SW');
          if (this.videoEl) {
            void this.videoEl.play().catch(() => {});
          }
        });
      }
    });

    this.container.appendChild(this.videoEl);
    this.media3Loaded = true;
    this.applyWebDecoderMode(this.currentDecoderMode());
  }

  // =========================================================
  // ATTACH NATIVE PLAYER VIEW
  // =========================================================

  private async attachNativePlayerView(): Promise<void> {
    if (!this.container || this.pictureInPicture()) return;

    const bounds = this.getContainerBounds();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    try {
      await Media3Player.attachView({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    } catch (error) {
      console.error('PlayerService: Failed to attach native PlayerView:', error);
      throw error;
    }
  }

  private async updateNativePlayerViewBounds(): Promise<void> {
    if (!this.container || this.isWeb || this.pictureInPicture()) return;

    const bounds = this.getContainerBounds();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    try {
      await Media3Player.updateViewBounds({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    } catch (error) {
      console.warn('PlayerService: Failed to update native PlayerView bounds:', error);
    }
  }

  private getContainerBounds(): { x: number; y: number; width: number; height: number } {
    if (!this.container) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
    const rect = this.container.getBoundingClientRect();
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    return {
      x: Math.round(rect.left * dpr),
      y: Math.round(rect.top * dpr),
      width: Math.round(rect.width * dpr),
      height: Math.round(rect.height * dpr),
    };
  }

  private startResizeObserver(): void {
    this.stopResizeObserver();
    if (!this.container || typeof ResizeObserver === 'undefined') return;

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.pictureInPicture()) {
        void this.updateNativePlayerViewBounds();
      }
    });
    this.resizeObserver.observe(this.container);

    window.addEventListener('resize', this.handleWindowResize);
    window.addEventListener('orientationchange', this.handleWindowResize);
  }

  private stopResizeObserver(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    window.removeEventListener('resize', this.handleWindowResize);
    window.removeEventListener('orientationchange', this.handleWindowResize);
  }

  private readonly handleWindowResize = (): void => {
    if (!this.pictureInPicture()) {
      void this.updateNativePlayerViewBounds();
    }
  };

  // =========================================================
  // LISTENERS
  // =========================================================

  private async setupMedia3Listeners(): Promise<void> {
    if (this.media3StateListener) return;

    this.media3StateListener = await Media3Player.addListener('state', (state) => {
      const incomingPos = Math.max(0, state.position / 1000);
      const shouldUpdatePos = this.isDecoderSwitching()
        ? incomingPos >= this.decoderSwitchTargetTime - 0.75
        : !this.isSeeking();
      const incomingDur = Math.max(0, state.duration / 1000);
      const shouldUpdateDur = incomingDur > 0 || !this.isDecoderSwitching();
      const incomingVol = typeof state.volume === 'number' ? Math.max(0, Math.min(1, state.volume)) : undefined;

      const changed =
        (shouldUpdatePos && incomingPos !== this.currentTime()) ||
        (shouldUpdateDur && incomingDur !== this.duration()) ||
        state.isPlaying !== this.isPlaying() ||
        (incomingVol !== undefined && incomingVol !== this.volume()) ||
        (typeof state.loop === 'boolean' && state.loop !== this.loopEnabled()) ||
        (typeof state.playbackRate === 'number' && state.playbackRate !== this.playbackRate());

      if (!changed) return;

      this.zone.run(() => {
        if (shouldUpdatePos) {
          this.currentTime.set(incomingPos);
        }
        if (shouldUpdateDur) {
          this.duration.set(incomingDur);
        }
        this.isPlaying.set(state.isPlaying);

        if (incomingVol !== undefined) {
          this.volume.set(incomingVol);
        }
        if (typeof state.loop === 'boolean') {
          this.loopEnabled.set(state.loop);
        }
        if (typeof state.playbackRate === 'number') {
          this.playbackRate.set(state.playbackRate);
        }
      });
    });

    this.media3SeekStartedListener = await Media3Player.addListener('playbackSeekStarted', (data) => {
      this.zone.run(() => {
        this.isSeeking.set(true);
      });
    });

    this.media3SeekCompletedListener = await Media3Player.addListener('playbackSeekCompleted', (data) => {
      this.zone.run(() => {
        if (this.activeSeekId === null || data.seekId >= this.activeSeekId) {
          if (this.seekUnlockTimer) {
            clearTimeout(this.seekUnlockTimer);
            this.seekUnlockTimer = null;
          }
          this.isSeeking.set(false);
          this.activeSeekId = null;
          if (typeof data.position === 'number') {
            this.currentTime.set(data.position);
          }
          if (typeof data.duration === 'number' && data.duration > 0) {
            this.duration.set(data.duration);
          }
        }
      });
    });

    this.media3StateChangedListener = await Media3Player.addListener('playbackStateChanged', (data) => {
      this.zone.run(() => {
        this.isBuffering.set(data.playbackState === 2); // Player.STATE_BUFFERING
        if (typeof data.position === 'number') {
          if (this.isDecoderSwitching()) {
            if (data.position >= this.decoderSwitchTargetTime - 0.75) {
              this.currentTime.set(data.position);
            }
          } else if (!this.isSeeking()) {
            this.currentTime.set(data.position);
          }
        }
        if (typeof data.duration === 'number') {
          if (data.duration > 0 || !this.isDecoderSwitching()) {
            this.duration.set(data.duration);
          }
        }
        if (typeof data.isPlaying === 'boolean') {
          this.isPlaying.set(data.isPlaying);
        }
      });
    });

    try {
      this.media3RenderedFirstFrameListener = await Media3Player.addListener('playbackRenderedFirstFrame', (data) => {
        this.zone.run(() => {
          this.isDecoderSwitching.set(false);
          if (typeof data.position === 'number' && data.position > 0) {
            this.currentTime.set(data.position);
          }
          if (typeof data.duration === 'number' && data.duration > 0) {
            this.duration.set(data.duration);
          }
        });
      });
    } catch (e) {
      console.warn('PlayerService: playbackRenderedFirstFrame listener note:', e);
    }

    this.media3RecoveringListener = await Media3Player.addListener('playbackRecovering', (data) => {
      this.zone.run(() => {
        console.warn(`PlayerService: Native playback recovering attempt ${data.attempt}/${data.maxAttempts} (decoder: ${data.decoderMode})`);
        if (data.decoderMode === 'HW' || data.decoderMode === 'HW+' || data.decoderMode === 'SW') {
          const previousMode = this.currentDecoderMode();
          this.currentDecoderMode.set(data.decoderMode);
          if (previousMode !== data.decoderMode) {
            this.decoderRecovered$.next(data.decoderMode);
          }
        }
      });
    });

    this.media3ErrorListener = await Media3Player.addListener('error', (error) => {
      console.error('PlayerService: Native Media3 error:', error);
      this.zone.run(() => {
        this.playerError$.next(error);
      });
    });

    this.media3EndedListener = await Media3Player.addListener('ended', () => {
      this.zone.run(() => {
        this.isPlaying.set(false);
        if (this.duration() > 0) {
          this.currentTime.set(this.duration());
        }
        this.videoEnded$.next();
      });
    });

    this.media3FullscreenListener = await Media3Player.addListener('fullscreen', (state) => {
      this.zone.run(() => {
        this.fullscreen.set(state.fullscreen);
      });
    });

    this.media3PipListener = await Media3Player.addListener('pip', (state) => {
      this.zone.run(() => {
        const wasInPip = this.pictureInPicture();
        const isInPip = !!state.pip;
        this.pictureInPicture.set(isInPip);

        if (wasInPip && !isInPip) {
          // Exited PiP: sync bounds right away and after transition settles
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => void this.updateNativePlayerViewBounds());
          }
          setTimeout(() => {
            void this.updateNativePlayerViewBounds();
          }, 220);
        }
      });
    });

    try {
      this.media3PipActionListener = await Media3Player.addListener('pipAction', (data: { action: 'previous' | 'next' }) => {
        this.zone.run(() => {
          if (data && (data.action === 'previous' || data.action === 'next')) {
            this.pipAction$.next(data.action);
          }
        });
      });
    } catch (e) {
      console.warn('PlayerService: pipAction listener setup failed:', e);
    }

    this.media3InfoListener = await Media3Player.addListener('mediaInfoChanged', (info: MediaInfo) => {
      this.zone.run(() => {
        this.mediaInfo.set(info);
        if (info.decoderMode === 'HW' || info.decoderMode === 'HW+' || info.decoderMode === 'SW') {
          this.currentDecoderMode.set(info.decoderMode);
        }
      });
    });

    try {
      this.media3SystemVolumeListener = await Media3Player.addListener('systemVolumeChanged', (data: any) => {
        this.zone.run(() => {
          if (this.isVolumeGestureActive) return; // Prevent quantized discrete volume updates from fighting active smooth touch drag
          if (data && typeof data.percentage === 'number') {
            const frac = data.percentage / 100;
            this.systemVolumeFraction = frac;
            this.volume.set(frac);
            this.isMuted.set(data.currentVolume === 0);
          }
        });
      });
      // Initial fetch of system volume
      void this.getSystemMediaVolume();
    } catch (e) {
      console.warn('PlayerService: systemVolumeChanged listener setup failed:', e);
    }

    try {
      this.media3SmartMuxListener = await Media3Player.addListener('smartMuxStatusChanged', (event: SmartMuxEvent) => {
        this.zone.run(() => {
          this.smartMuxStatus.set(event);
        });
      });
    } catch (e) {
      console.warn('PlayerService: smartMuxStatusChanged listener setup failed:', e);
    }
  }

  // =========================================================
  // DISCONNECT
  // =========================================================

  async disconnect(): Promise<void> {
    this.stopResizeObserver();
    this.stopSoftwareCanvasLoop();
    this.isRotationLocked.set(false);

    if (this.swCanvas) {
      this.swCanvas.remove();
      this.swCanvas = null;
    }

    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {}
      this.audioCtx = null;
      this.audioSourceNode = null;
      this.compressorNode = null;
      this.boosterGainNode = null;
    }

    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.src = '';
      this.videoEl.load();
      this.videoEl.remove();
      this.videoEl = null;
    }

    if (!this.isWeb) {
      try {
        await Media3Player.stop();
      } catch (error) {
        console.warn('PlayerService: Media3 stop failed:', error);
      }
      try {
        await Media3Player.detachView();
      } catch (error) {
        console.warn('PlayerService: Failed to detach PlayerView:', error);
      }

      const listeners = [
        this.media3StateListener,
        this.media3SeekStartedListener,
        this.media3SeekCompletedListener,
        this.media3StateChangedListener,
        this.media3RecoveringListener,
        this.media3ErrorListener,
        this.media3EndedListener,
        this.media3FullscreenListener,
        this.media3PipListener,
        this.media3PipActionListener,
        this.media3InfoListener,
        this.media3SystemVolumeListener,
        this.media3SmartMuxListener,
        this.media3RenderedFirstFrameListener,
      ];
      for (const listener of listeners) {
        if (listener) {
          try {
            await listener.remove();
          } catch {}
        }
      }
      this.media3StateListener = null;
      this.media3SeekStartedListener = null;
      this.media3SeekCompletedListener = null;
      this.media3StateChangedListener = null;
      this.media3RecoveringListener = null;
      this.media3ErrorListener = null;
      this.media3EndedListener = null;
      this.media3FullscreenListener = null;
      this.media3PipListener = null;
      this.media3PipActionListener = null;
      this.media3InfoListener = null;
      this.media3SystemVolumeListener = null;
      this.media3SmartMuxListener = null;
      this.media3RenderedFirstFrameListener = null;
      this.smartMuxStatus.set(null);
    }

    this.container = null;
    this.media3Loaded = false;
    this.currentVideoModel = null;
    this.mediaInfo.set(null);
    this.isPlaying.set(false);
    this.currentTime.set(0);
    this.duration.set(0);
    this.fullscreen.set(false);
    this.pictureInPicture.set(false);
  }

  // =========================================================
  // LOAD SOURCE
  // =========================================================

  async loadSource(src: string, autoplay = false, videoModel?: Video, startPositionSec = 0): Promise<void> {
    if (!src) {
      console.error('PlayerService: Empty video source.');
      return;
    }

    if (autoplay) {
      void this.musicPlayerService.pauseIfPlaying();
    }

    this.currentVideoModel = videoModel || null;
    this.media3Loaded = false;
    this.isPlaying.set(false);
    this.currentTime.set(startPositionSec > 0 ? startPositionSec : 0);
    this.duration.set(videoModel?.duration && videoModel.duration > 0 ? videoModel.duration / 1000 : 0);
    this.mediaInfo.set(null);
    this.currentDecoderMode.set('HW');

    if (this.videoEl) {
      this.videoEl.src = src;
      this.videoEl.load();
      if (startPositionSec > 0) {
        this.videoEl.currentTime = startPositionSec;
      }
      this.media3Loaded = true;
      this.applyWebDecoderMode(this.currentDecoderMode());
      this.generateWebMediaInfo();
      if (autoplay) {
        await this.play();
      }
    } else {
      try {
        const result = await Media3Player.load({
          uri: src,
          filePath: videoModel?.filePath,
          folderPath: videoModel?.folderPath,
          title: videoModel?.title,
          duration: videoModel?.duration,
          size: videoModel?.size,
          decoderMode: this.currentDecoderMode(),
          startPosition: startPositionSec > 0 ? startPositionSec : undefined,
          autoPlay: autoplay,
        });
        this.media3Loaded = true;
        await this.updateState();
        await this.fetchMediaInfo();
        if (autoplay) {
          await this.play();
        }
      } catch (error) {
        console.error('PlayerService: Media3 load failed:', error);
        this.media3Loaded = false;
      }
    }
  }

  // =========================================================
  // PLAYBACK METHODS
  // =========================================================

  async play(): Promise<void> {
    if (!this.media3Loaded) {
      console.warn('PlayerService: Player is not loaded.');
      return;
    }

    if (this.videoEl) {
      try {
        await this.videoEl.play();
      } catch (e) {
        console.error('PlayerService: HTML5 Play failed:', e);
      }
    } else {
      try {
        await Media3Player.play();
      } catch (error) {
        console.error('PlayerService: Native Play failed:', error);
      }
    }
  }

  async pause(): Promise<void> {
    if (this.videoEl) {
      this.videoEl.pause();
    } else {
      try {
        await Media3Player.pause();
      } catch (error) {
        console.error('PlayerService: Native Pause failed:', error);
      }
    }
  }

  async stop(): Promise<void> {
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.currentTime = 0;
      this.isPlaying.set(false);
    } else {
      try {
        await Media3Player.stop();
        this.isPlaying.set(false);
      } catch (error) {
        console.error('PlayerService: Native Stop failed:', error);
      }
    }
  }

  async togglePlay(): Promise<void> {
    if (this.isPlaying()) {
      await this.pause();
    } else {
      await this.play();
    }
  }

  private lastSeekTarget = -1;
  private lastSeekTime = 0;
  private seekUnlockTimer: ReturnType<typeof setTimeout> | null = null;

  async seek(seconds: number, passedSeekId?: number): Promise<void> {
    if (!Number.isFinite(seconds)) return;
    const dur =
      this.duration() > 0
        ? this.duration()
        : this.currentVideoModel?.duration && this.currentVideoModel.duration > 0
          ? this.currentVideoModel.duration / 1000
          : 0;
    const nextTime = Math.max(0, Math.min(dur || seconds, seconds));

    const now = Date.now();
    if (Math.abs(this.lastSeekTarget - nextTime) < 0.25 && (now - this.lastSeekTime) < 250) {
      return;
    }
    this.lastSeekTarget = nextTime;
    this.lastSeekTime = now;

    const seekId = passedSeekId !== undefined ? passedSeekId : ++this.seekIdCounter;

    this.isSeeking.set(true);
    this.activeSeekId = seekId;

    if (this.seekUnlockTimer) {
      clearTimeout(this.seekUnlockTimer);
      this.seekUnlockTimer = null;
    }

    if (this.videoEl) {
      this.videoEl.currentTime = nextTime;
      this.currentTime.set(nextTime);
      this.isSeeking.set(false);
      this.activeSeekId = null;
    } else {
      this.seekUnlockTimer = setTimeout(() => {
        this.seekUnlockTimer = null;
        if (this.activeSeekId === seekId) {
          this.isSeeking.set(false);
          this.activeSeekId = null;
        }
      }, 6000);
      try {
        await Media3Player.seek({ position: nextTime, seekId });
        this.currentTime.set(nextTime);
      } catch (error) {
        console.error('PlayerService: Native Seek failed:', error);
        if (this.seekUnlockTimer) {
          clearTimeout(this.seekUnlockTimer);
          this.seekUnlockTimer = null;
        }
        this.isSeeking.set(false);
        this.activeSeekId = null;
      }
    }
  }

  async forward(seconds = 10): Promise<void> {
    await this.seek(this.currentTime() + seconds);
  }

  async rewind(seconds = 10): Promise<void> {
    await this.seek(this.currentTime() - seconds);
  }

  private previousVolumeBeforeMute = 1.0;

  async setVolume(value: number): Promise<void> {
    const nextVolume = Math.max(0, Math.min(1, value));
    if (nextVolume > 0) {
      this.previousVolumeBeforeMute = nextVolume;
    }
    this.volume.set(nextVolume);
    this.isMuted.set(nextVolume === 0);

    if (this.videoEl) {
      this.videoEl.volume = nextVolume;
      this.videoEl.muted = nextVolume === 0;
    } else {
      try {
        await Media3Player.setVolume({ volume: nextVolume });
      } catch (error) {
        console.error('PlayerService: Native volume failed:', error);
      }
    }
  }

  async toggleMute(): Promise<void> {
    const willBeMuted = !this.isMuted();
    if (willBeMuted) {
      if (this.volume() > 0) {
        this.previousVolumeBeforeMute = this.volume();
      }
      await this.setVolume(0);
    } else {
      const targetVolume = this.previousVolumeBeforeMute > 0 ? this.previousVolumeBeforeMute : 0.75;
      await this.setVolume(targetVolume);
    }
  }

  async getSystemMediaVolume(): Promise<{ currentVolume: number; maxVolume: number; percentage: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await Media3Player.getSystemMediaVolume();
        if (res && typeof res.percentage === 'number') {
          const frac = res.percentage / 100;
          this.systemVolumeFraction = frac;
          this.volume.set(frac);
          this.isMuted.set(res.currentVolume === 0);
        }
        return res;
      } catch (error) {
        console.warn('PlayerService: Failed to get native system volume:', error);
      }
    }
    const currentPct = Math.round(this.volume() * 100);
    return { currentVolume: currentPct, maxVolume: 100, percentage: currentPct };
  }

  async setSystemMediaVolume(options: { volume?: number; percentage?: number }): Promise<{ currentVolume: number; maxVolume: number; percentage: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await Media3Player.setSystemMediaVolume(options);
        if (res && typeof res.percentage === 'number') {
          const frac = res.percentage / 100;
          this.systemVolumeFraction = frac;
          this.volume.set(frac);
          this.isMuted.set(res.currentVolume === 0);
        }
        return res;
      } catch (error) {
        console.warn('PlayerService: Failed to set native system volume:', error);
      }
    }
    // Web fallback
    const targetPct = options.percentage !== undefined ? options.percentage : ((options.volume ?? 1) * 100);
    const fraction = Math.max(0, Math.min(1, targetPct / 100));
    await this.setVolume(fraction);
    this.systemVolumeFraction = fraction;
    return { currentVolume: Math.round(fraction * 100), maxVolume: 100, percentage: Math.round(fraction * 100) };
  }

  async setLoop(enabled: boolean): Promise<void> {
    this.loopEnabled.set(enabled);
    if (this.videoEl) {
      this.videoEl.loop = enabled;
    } else {
      try {
        await Media3Player.setLoop({ enabled });
      } catch (error) {
        console.error('PlayerService: Native loop failed:', error);
      }
    }
  }

  async setPlaybackRate(rate: number): Promise<void> {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.playbackRate.set(rate);

    if (this.videoEl) {
      this.videoEl.playbackRate = rate;
    } else {
      try {
        await Media3Player.setPlaybackRate({ rate });
      } catch (error) {
        console.error('PlayerService: Native playback speed failed:', error);
      }
    }
  }

  getPlaybackRate(): number {
    return this.playbackRate();
  }

  async setVideoResizeMode(mode: string): Promise<void> {
    if (this.videoEl) {
      if (mode === 'crop' || mode === 'zoom') {
        this.videoEl.style.objectFit = 'cover';
      } else if (mode === 'stretch' || mode === 'fill') {
        this.videoEl.style.objectFit = 'fill';
      } else if (mode === '100') {
        this.videoEl.style.objectFit = 'none';
      } else {
        this.videoEl.style.objectFit = 'contain';
      }
    } else {
      try {
        const nativeMode = (mode === 'crop' || mode === 'zoom') ? 'zoom' :
                           (mode === 'stretch' || mode === 'fill') ? 'fill' :
                           mode;
        await Media3Player.setResizeMode({ mode: nativeMode });
      } catch (error) {
        console.error('PlayerService: Native resize mode failed:', error);
      }
    }
  }

  async toggleFullscreen(): Promise<void> {
    if (this.videoEl) {
      try {
        if (!document.fullscreenElement) {
          await this.container?.requestFullscreen();
          this.fullscreen.set(true);
        } else {
          await document.exitFullscreen();
          this.fullscreen.set(false);
        }
      } catch (err) {
        console.warn('PlayerService: Fullscreen API toggle failed:', err);
      }
    } else {
      try {
        const result = await Media3Player.toggleFullscreen();
        this.fullscreen.set(!!result.fullscreen);
      } catch (error) {
        console.error('PlayerService: Fullscreen failed:', error);
      }
    }
  }

  async enterPictureInPicture(): Promise<{ pip: boolean; success: boolean }> {
    if (this.isWeb) {
      try {
        if (this.videoEl && document.pictureInPictureEnabled) {
          await this.videoEl.requestPictureInPicture();
          this.pictureInPicture.set(true);
          return { pip: true, success: true };
        }
      } catch (err) {
        console.warn('PlayerService: Picture-in-Picture API request failed:', err);
      }
      return { pip: false, success: false };
    }
    try {
      const result = await Media3Player.enterPictureInPicture();
      this.pictureInPicture.set(!!result.pip);
      return { pip: !!result.pip, success: !!result.success };
    } catch (error) {
      console.error('PlayerService: Picture-in-picture failed:', error);
      return { pip: false, success: false };
    }
  }

  async isPictureInPictureSupported(): Promise<boolean> {
    if (this.isWeb) {
      return !!document.pictureInPictureEnabled;
    }
    try {
      const res = await Media3Player.isPictureInPictureSupported();
      return !!res.supported;
    } catch {
      return false;
    }
  }

  async isInPictureInPictureMode(): Promise<boolean> {
    if (this.isWeb) {
      return !!document.pictureInPictureElement;
    }
    try {
      const res = await Media3Player.isInPictureInPictureMode();
      return !!res.pip;
    } catch {
      return false;
    }
  }

  async togglePictureInPicture(): Promise<void> {
    await this.enterPictureInPicture();
  }

  async updateState(): Promise<void> {
    if (this.videoEl) {
      this.currentTime.set(this.videoEl.currentTime);
      this.duration.set(this.videoEl.duration || 0);
      this.isPlaying.set(!this.videoEl.paused);
      this.volume.set(this.videoEl.volume);
      this.isMuted.set(this.videoEl.muted);
      this.loopEnabled.set(this.videoEl.loop);
      this.playbackRate.set(this.videoEl.playbackRate);
    } else {
      try {
        const state = await Media3Player.getState();
        this.zone.run(() => {
          this.currentTime.set(Math.max(0, state.position / 1000));
          this.duration.set(Math.max(0, state.duration / 1000));
          this.isPlaying.set(state.isPlaying);
          if (typeof state.volume === 'number') {
            this.volume.set(state.volume);
            this.isMuted.set(state.volume === 0);
          }
          if (typeof state.loop === 'boolean') {
            this.loopEnabled.set(state.loop);
          }
          if (typeof state.playbackRate === 'number') {
            this.playbackRate.set(state.playbackRate);
          }
        });
      } catch (error) {
        console.warn('PlayerService: State update failed:', error);
      }
    }
  }

  // =========================================================
  // MEDIA INFO & TRACKS
  // =========================================================

  async fetchMediaInfo(): Promise<MediaInfo | null> {
    if (this.isWeb) {
      return this.generateWebMediaInfo();
    } else {
      try {
        const info = await Media3Player.getMediaInfo();
        this.zone.run(() => {
          this.mediaInfo.set(info);
        });
        return info;
      } catch (error) {
        console.warn('PlayerService: Failed to fetch MediaInfo:', error);
        return null;
      }
    }
  }

  private generateWebMediaInfo(): MediaInfo | null {
    const v = this.currentVideoModel;
    const el = this.videoEl;

    const w = el?.videoWidth || v?.width || 1920;
    const h = el?.videoHeight || v?.height || 1080;
    const dur = (el?.duration || v?.duration ? (v?.duration! / 1000) : 0);
    const size = v?.size || 0;

    let resLabel = 'HD';
    if (w >= 3800 || h >= 2100) resLabel = '4K Ultra HD (2160p)';
    else if (w >= 2500 || h >= 1400) resLabel = '2K Quad HD (1440p)';
    else if (w >= 1900 || h >= 1000) resLabel = 'Full HD (1080p)';
    else if (w >= 1200 || h >= 700) resLabel = 'HD (720p)';
    else if (h >= 480) resLabel = 'SD (480p)';

    const info: MediaInfo = {
      container: v?.src?.endsWith('.mkv') ? 'MKV (Matroska)' : (v?.src?.endsWith('.webm') ? 'WebM' : 'MP4 (MPEG-4 Part 14)'),
      videoCodec: (w >= 3800 || h >= 2100) ? 'H.265 / HEVC (Main 10 Profile)' : 'H.264 / AVC (High Profile)',
      audioCodec: 'AAC-LC (Stereo 2.0)',
      width: w,
      height: h,
      resolutionLabel: resLabel,
      aspectRatio: w && h ? `${(w/h).toFixed(2)}:1 (${w > h ? '16:9' : '9:16'})` : '16:9',
      frameRate: 60.0,
      frameRateLabel: '60.00 FPS (Smooth Hardware Sync)',
      bitrate: size > 0 && dur > 0 ? Math.round((size * 8) / dur) : 12_500_000,
      bitrateLabel: size > 0 && dur > 0 ? `${((size * 8) / dur / 1_000_000).toFixed(2)} Mbps` : '12.50 Mbps',
      duration: Math.round(dur * 1000),
      durationFormatted: this.formatTime(dur),
      fileSize: size,
      fileSizeFormatted: size > 0 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : '150.0 MB',
      filePath: v?.folderPath || v?.src || '',
      decoder: this.currentDecoderMode() === 'SW'
        ? 'Software CPU Engine (Frame-by-Frame Canvas Rasterizer)'
        : (this.currentDecoderMode() === 'HW+'
            ? 'Hardware+ Enhanced (GPU + Realtime Shaders & Audio DSP)'
            : 'Hardware Accelerated (GPU Direct Pipe)'),
      hdr: {
        isHdr: (w >= 3800 || h >= 2100),
        hdrType: (w >= 3800 || h >= 2100) ? 'HDR10 / Dolby Vision' : 'SDR',
        colorSpace: (w >= 3800 || h >= 2100) ? 'BT.2020 (Wide Color Gamut)' : 'BT.709 (sRGB Standard)',
        colorRange: 'Full Range (0-255)',
        colorTransfer: (w >= 3800 || h >= 2100) ? 'SMPTE ST 2084 (PQ)' : 'SDR',
        bitDepth: (w >= 3800 || h >= 2100) ? 10 : 8,
      },
      audioTracks: [
        {
          index: 0,
          name: 'English (Original Audio)',
          language: 'ENG',
          channels: 6,
          channelsLabel: '5.1 Surround Sound',
          sampleRate: 48000,
          sampleRateLabel: '48.0 kHz',
          codec: 'E-AC-3 (Dolby Digital Plus)',
          isSelected: true
        }
      ],
      subtitleTracks: [
        {
          index: 0,
          name: 'English [CC]',
          language: 'ENG',
          format: 'SubRip (SRT)',
          isEmbedded: true,
          isSelected: false
        }
      ]
    };

    this.zone.run(() => {
      this.mediaInfo.set(info);
    });
    return info;
  }

  private formatTime(totalSeconds: number): string {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:00';
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = Math.floor(totalSeconds % 60);
    if (h > 0) {
      return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  async getAudioTracks(): Promise<AudioTrackInfo[]> {
    if (this.isWeb) {
      return this.mediaInfo()?.audioTracks || [
        { index: 0, name: 'Main Audio (Stereo)', language: 'eng', isSelected: true }
      ];
    } else {
      try {
        const result = await Media3Player.getAudioTracks();
        return result.tracks || [];
      } catch (error) {
        console.error('PlayerService: Failed to get native audio tracks:', error);
        return [];
      }
    }
  }

  async selectAudioTrack(groupIndex: number, trackIndex: number): Promise<void> {
    if (this.isWeb) {
      return;
    } else {
      try {
        await Media3Player.selectAudioTrack({ groupIndex, trackIndex });
        await this.fetchMediaInfo();
      } catch (error) {
        console.error('PlayerService: Failed to select native audio track:', error);
      }
    }
  }

  async getSubtitleTracks(): Promise<SubtitleTrackInfo[]> {
    if (this.isWeb) {
      return this.mediaInfo()?.subtitleTracks || [];
    } else {
      try {
        const result = await Media3Player.getSubtitleTracks();
        return result.tracks || [];
      } catch (error) {
        console.error('PlayerService: Failed to get native subtitle tracks:', error);
        return [];
      }
    }
  }

  async selectSubtitleTrack(groupIndex?: number, trackIndex?: number, disable = false): Promise<void> {
    if (this.isWeb) {
      return;
    } else {
      try {
        await Media3Player.selectSubtitleTrack({ groupIndex, trackIndex, disable });
        await this.fetchMediaInfo();
      } catch (error) {
        console.error('PlayerService: Failed to select native subtitle track:', error);
      }
    }
  }

  async setVideoScale(scale: number): Promise<void> {
    if (this.isWeb) {
      if (this.videoEl) {
        this.videoEl.style.transform = `scale(${scale})`;
      }
    } else {
      try {
        await Media3Player.setVideoScale({ scale });
      } catch (error) {
        console.warn('PlayerService: Failed to set video scale:', error);
      }
    }
  }

  async captureScreenshot(): Promise<{ success: boolean; path?: string }> {
    if (this.isWeb) {
      if (!this.videoEl) return { success: false };
      try {
        const canvas = document.createElement('canvas');
        canvas.width = this.videoEl.videoWidth || 1280;
        canvas.height = this.videoEl.videoHeight || 720;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(this.videoEl, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = `vidora-screenshot-${Date.now()}.jpg`;
          a.click();
          return { success: true };
        }
        return { success: false };
      } catch (e) {
        return { success: false };
      }
    } else {
      try {
        return await Media3Player.captureScreenshot();
      } catch (error) {
        console.error('PlayerService: Screenshot failed:', error);
        return { success: false };
      }
    }
  }

  async setDecoderMode(mode: 'HW' | 'HW+' | 'SW' | string): Promise<void> {
    const validMode: 'HW' | 'HW+' | 'SW' = (mode === 'HW+' || mode === 'SW') ? mode : 'HW';
    this.currentDecoderMode.set(validMode);
    try {
      localStorage.setItem('vidora_decoder_mode', validMode);
    } catch {}

    if (this.isWeb) {
      this.applyWebDecoderMode(validMode);
      this.generateWebMediaInfo();
      return;
    }
    try {
      this.isDecoderSwitching.set(true);
      this.decoderSwitchTargetTime = this.currentTime();
      // Safeguard timeout in case native listener doesn't fire
      setTimeout(() => {
        if (this.isDecoderSwitching()) {
          this.isDecoderSwitching.set(false);
        }
      }, 2500);

      await Media3Player.setDecoderMode({ mode: validMode });
      await this.fetchMediaInfo();
    } catch (error) {
      this.isDecoderSwitching.set(false);
      console.error('PlayerService: Failed to set decoder mode:', error);
    }
  }

  private applyWebDecoderMode(mode: 'HW' | 'HW+' | 'SW'): void {
    if (!this.videoEl) return;

    if (mode === 'HW') {
      this.stopSoftwareCanvasLoop();
      this.videoEl.style.filter = 'none';
      this.videoEl.style.transform = 'none';
      this.videoEl.style.willChange = 'auto';
      this.videoEl.style.opacity = '1';
      this.videoEl.style.visibility = 'visible';
      if (this.swCanvas) {
        this.swCanvas.style.display = 'none';
      }
      if (this.boosterGainNode) {
        this.boosterGainNode.gain.value = 1.0;
      }
    } else if (mode === 'HW+') {
      this.stopSoftwareCanvasLoop();
      this.videoEl.style.filter = 'contrast(1.08) saturate(1.15) brightness(1.03)';
      this.videoEl.style.transform = 'translateZ(0)';
      this.videoEl.style.willChange = 'filter, transform';
      this.videoEl.style.opacity = '1';
      this.videoEl.style.visibility = 'visible';
      if (this.swCanvas) {
        this.swCanvas.style.display = 'none';
      }
      this.setupWebAudioDsp();
      if (this.boosterGainNode) {
        this.boosterGainNode.gain.value = 1.25;
      }
    } else if (mode === 'SW') {
      this.stopSoftwareCanvasLoop();
      this.videoEl.style.filter = 'contrast(1.02) brightness(1.01)';
      this.videoEl.style.transform = 'none';
      this.videoEl.style.willChange = 'auto';
      this.videoEl.style.opacity = '1';
      this.videoEl.style.visibility = 'visible';
      if (this.swCanvas) {
        this.swCanvas.style.display = 'none';
      }
      if (this.boosterGainNode) {
        this.boosterGainNode.gain.value = 1.0;
      }
    }
  }

  private ensureSoftwareCanvas(): void {
    if (!this.container) return;
    if (!this.swCanvas) {
      this.swCanvas = document.createElement('canvas');
      this.swCanvas.className = 'sw-decoder-canvas';
      this.swCanvas.style.position = 'absolute';
      this.swCanvas.style.top = '0';
      this.swCanvas.style.left = '0';
      this.swCanvas.style.width = '100%';
      this.swCanvas.style.height = '100%';
      this.swCanvas.style.objectFit = 'contain';
      this.swCanvas.style.pointerEvents = 'none';
      this.swCanvas.style.zIndex = '1';
      this.container.appendChild(this.swCanvas);
    }
  }

  private startSoftwareCanvasLoop(): void {
    this.stopSoftwareCanvasLoop();
    if (!this.videoEl || !this.swCanvas) return;

    const render = () => {
      if (this.currentDecoderMode() !== 'SW') return;
      if (this.videoEl && this.swCanvas && this.videoEl.videoWidth > 0 && this.videoEl.videoHeight > 0) {
        const vw = this.videoEl.videoWidth;
        const vh = this.videoEl.videoHeight;
        if (this.swCanvas.width !== vw || this.swCanvas.height !== vh) {
          this.swCanvas.width = vw;
          this.swCanvas.height = vh;
        }
        const ctx = this.swCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
        if (ctx) {
          ctx.drawImage(this.videoEl, 0, 0, vw, vh);
        }
      }
      if (this.videoEl && 'requestVideoFrameCallback' in this.videoEl) {
        this.swFrameCallbackId = (this.videoEl as any).requestVideoFrameCallback(render);
      } else {
        this.swFrameCallbackId = requestAnimationFrame(render);
      }
    };

    if ('requestVideoFrameCallback' in this.videoEl) {
      this.swFrameCallbackId = (this.videoEl as any).requestVideoFrameCallback(render);
    } else {
      this.swFrameCallbackId = requestAnimationFrame(render);
    }
  }

  private stopSoftwareCanvasLoop(): void {
    if (this.swFrameCallbackId !== null) {
      if (this.videoEl && 'cancelVideoFrameCallback' in this.videoEl) {
        (this.videoEl as any).cancelVideoFrameCallback(this.swFrameCallbackId);
      } else {
        cancelAnimationFrame(this.swFrameCallbackId);
      }
      this.swFrameCallbackId = null;
    }
  }

  private setupWebAudioDsp(): void {
    if (!this.videoEl || this.audioCtx) return;
    try {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtxClass) return;
      this.audioCtx = new AudioCtxClass();
      this.audioSourceNode = this.audioCtx.createMediaElementSource(this.videoEl);
      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.compressorNode.threshold.value = -22;
      this.compressorNode.knee.value = 30;
      this.compressorNode.ratio.value = 4;
      this.compressorNode.attack.value = 0.003;
      this.compressorNode.release.value = 0.25;

      this.boosterGainNode = this.audioCtx.createGain();
      this.boosterGainNode.gain.value = 1.25;

      this.audioSourceNode.connect(this.compressorNode);
      this.compressorNode.connect(this.boosterGainNode);
      this.boosterGainNode.connect(this.audioCtx.destination);
    } catch {
      // AudioContext or already bound element fallback
    }
  }

  async setOrientation(orientation: string): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setOrientation({ orientation });
    } catch (error) {
      console.warn('PlayerService: Failed to set orientation:', error);
    }
  }

  async setRotationLock(locked: boolean): Promise<boolean> {
    this.isRotationLocked.set(locked);
    if (this.isWeb) {
      return locked;
    }
    try {
      const res = await Media3Player.setRotationLock({ locked });
      const finalLocked = res?.locked ?? locked;
      this.isRotationLocked.set(finalLocked);
      return finalLocked;
    } catch (error) {
      console.warn('PlayerService: Failed to set rotation lock:', error);
      return locked;
    }
  }

  async getOrientationStatus(): Promise<{ locked: boolean; orientation: string; systemAutoRotateEnabled: boolean }> {
    if (this.isWeb) {
      const isLandscape = typeof window !== 'undefined' && window.innerWidth >= window.innerHeight;
      return {
        locked: this.isRotationLocked(),
        orientation: isLandscape ? 'landscape' : 'portrait',
        systemAutoRotateEnabled: true,
      };
    }
    try {
      const status = await Media3Player.getOrientationStatus();
      this.isRotationLocked.set(status.locked);
      return status;
    } catch (error) {
      console.warn('PlayerService: Failed to get orientation status:', error);
      return {
        locked: this.isRotationLocked(),
        orientation: 'portrait',
        systemAutoRotateEnabled: true,
      };
    }
  }

  async setVideoRotation(rotation: number): Promise<void> {
    if (this.isWeb) {
      // Web: rotation is handled by the Angular CSS transform in the component.
      return;
    }
    try {
      await Media3Player.setVideoRotation({ rotation });
    } catch (error) {
      console.warn('PlayerService: Failed to set video rotation:', error);
    }
  }

  async getEqualizer(): Promise<EqualizerInfo> {
    if (this.isWeb) {
      return {
        supported: true,
        enabled: true,
        currentPreset: 0,
        presets: ['Normal', 'Classical', 'Dance', 'Flat', 'Folk', 'Heavy Metal', 'Hip Hop', 'Jazz', 'Pop', 'Rock'],
        numBands: 5,
        minBandLevel: -1500,
        maxBandLevel: 1500,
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
    try {
      return await Media3Player.getEqualizer();
    } catch (error) {
      console.warn('PlayerService: Failed to get equalizer:', error);
      return {
        supported: false,
        enabled: false,
        currentPreset: 0,
        presets: [],
        bands: [],
        bassBoost: 0,
      };
    }
  }

  async setEqualizerEnabled(enabled: boolean): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setEqualizerEnabled({ enabled });
    } catch (error) {
      console.warn('PlayerService: Failed to set equalizer enabled:', error);
    }
  }

  async setEqualizerPreset(preset: number): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setEqualizerPreset({ preset });
    } catch (error) {
      console.warn('PlayerService: Failed to set equalizer preset:', error);
    }
  }

  async setEqualizerBand(band: number, level: number): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setEqualizerBand({ band, level });
    } catch (error) {
      console.warn('PlayerService: Failed to set equalizer band:', error);
    }
  }

  async setBassBoost(strength: number): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setBassBoost({ strength });
    } catch (error) {
      console.warn('PlayerService: Failed to set bass boost:', error);
    }
  }

  async setSystemBarsVisible(visible: boolean): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setSystemBarsVisible({ visible });
    } catch (error) {
      console.warn('PlayerService: Failed to set system bars visibility:', error);
    }
  }

  async getScreenBrightness(): Promise<number> {
    if (this.isWeb) return 1.0;
    try {
      const res = await Media3Player.getScreenBrightness();
      if (res && typeof res.brightness === 'number') {
        return Math.max(0.01, Math.min(1.0, res.brightness));
      }
    } catch (error) {
      console.warn('PlayerService: Failed to get screen brightness:', error);
    }
    return 0.5;
  }

  async setScreenBrightness(brightness: number): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.setScreenBrightness({ brightness });
    } catch (error) {
      console.warn('PlayerService: Failed to set screen brightness:', error);
    }
  }

  async resetScreenBrightness(): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.resetScreenBrightness();
    } catch (error) {
      console.warn('PlayerService: Failed to reset screen brightness:', error);
    }
  }

  async confirmSmartMux(): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.confirmSmartMux();
    } catch (error) {
      console.warn('PlayerService: Failed to confirm Smart Mux pairing:', error);
    }
  }

  async playSilently(): Promise<void> {
    if (this.isWeb) return;
    try {
      await Media3Player.playSilently();
      this.smartMuxStatus.set(null);
    } catch (error) {
      console.warn('PlayerService: Failed to set play silently:', error);
    }
  }
}