import {
  Injectable,
  NgZone,
  signal,
} from '@angular/core';

import {
  registerPlugin,
  Capacitor
} from '@capacitor/core';

import { Subject } from 'rxjs';

interface Media3PlayerPlugin {
  load(options: { uri: string }): Promise<{ uri: string; loaded?: boolean }>;
  attachView(options: { x: number; y: number; width: number; height: number }): Promise<void>;
  updateViewBounds(options: { x: number; y: number; width: number; height: number }): Promise<void>;
  detachView(): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(options: { position: number }): Promise<void>;
  setVolume(options: { volume: number }): Promise<void>;
  setLoop(options: { enabled: boolean }): Promise<void>;
  setPlaybackRate(options: { rate: number }): Promise<void>;
  setResizeMode(options: { mode: string }): Promise<void>;
  toggleFullscreen(): Promise<{ fullscreen: boolean }>;
  togglePictureInPicture(): Promise<{ pip: boolean }>;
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
  addListener(eventName: 'state', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'error', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'ended', listenerFunc: () => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'fullscreen', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'pip', listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
  getAudioTracks(): Promise<{ tracks: { name: string; index: number; groupIndex: number; trackIndex: number; isSelected: boolean }[] }>;
  selectAudioTrack(options: { groupIndex: number; trackIndex: number }): Promise<void>;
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

  private media3StateListener: { remove: () => Promise<void> } | null = null;
  private media3ErrorListener: { remove: () => Promise<void> } | null = null;
  private media3EndedListener: { remove: () => Promise<void> } | null = null;
  private media3FullscreenListener: { remove: () => Promise<void> } | null = null;
  private media3PipListener: { remove: () => Promise<void> } | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private media3Loaded = false;

  readonly fullscreen = signal(false);
  readonly pictureInPicture = signal(false);
  readonly loopEnabled = signal(false);
  readonly playbackRate = signal(1);

  readonly isPlaying = signal(false);
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly volume = signal(1);
  readonly isMuted = signal(false);

  constructor(private readonly zone: NgZone) {}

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

    // Clean up existing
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
      }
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
      this.zone.run(() => {
        this.videoEnded$.next();
      });
    });

    this.videoEl.addEventListener('error', (e) => {
      console.error('PlayerService: HTML5 Video Error:', e);
    });

    this.container.appendChild(this.videoEl);
    this.media3Loaded = true;
  }

  // =========================================================
  // ATTACH NATIVE PLAYER VIEW
  // =========================================================

  private async attachNativePlayerView(): Promise<void> {
    if (!this.container) return;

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
    if (!this.container || this.isWeb) return;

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

    const isFull = this.fullscreen() || Math.abs(rect.width - window.innerWidth) < 5;
    const w = isFull ? Math.max(window.innerWidth, window.screen.width) : rect.width;
    const h = isFull ? Math.max(window.innerHeight, window.screen.height) : rect.height;

    return {
      x: isFull ? 0 : Math.round(rect.left * dpr),
      y: isFull ? 0 : Math.round(rect.top * dpr),
      width: Math.round(w * dpr),
      height: Math.round(h * dpr),
    };
  }

  private startResizeObserver(): void {
    this.stopResizeObserver();
    if (!this.container || typeof ResizeObserver === 'undefined') return;

    this.resizeObserver = new ResizeObserver(() => {
      void this.updateNativePlayerViewBounds();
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
    void this.updateNativePlayerViewBounds();
  };

  // =========================================================
  // LISTENERS
  // =========================================================

  private async setupMedia3Listeners(): Promise<void> {
    if (this.media3StateListener) return;

    this.media3StateListener = await Media3Player.addListener('state', (state) => {
      this.zone.run(() => {
        this.currentTime.set(Math.max(0, state.position / 1000));
        this.duration.set(Math.max(0, state.duration / 1000));
        this.isPlaying.set(state.isPlaying);

        if (typeof state.volume === 'number') {
          this.volume.set(Math.max(0, Math.min(1, state.volume)));
        }
        if (typeof state.loop === 'boolean') {
          this.loopEnabled.set(state.loop);
        }
        if (typeof state.playbackRate === 'number') {
          this.playbackRate.set(state.playbackRate);
        }
      });
    });

    this.media3ErrorListener = await Media3Player.addListener('error', (error) => {
      console.error('PlayerService: Native Media3 error:', error);
    });

    this.media3EndedListener = await Media3Player.addListener('ended', () => {
      this.zone.run(() => {
        this.isPlaying.set(false);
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
        this.pictureInPicture.set(state.pip);
      });
    });
  }

  // =========================================================
  // DISCONNECT
  // =========================================================

  async disconnect(): Promise<void> {
    this.stopResizeObserver();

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
        this.media3ErrorListener,
        this.media3EndedListener,
        this.media3FullscreenListener,
        this.media3PipListener,
      ];
      for (const listener of listeners) {
        if (listener) {
          await listener.remove();
        }
      }
      this.media3StateListener = null;
      this.media3ErrorListener = null;
      this.media3EndedListener = null;
      this.media3FullscreenListener = null;
      this.media3PipListener = null;
    }

    this.container = null;
    this.media3Loaded = false;
    this.isPlaying.set(false);
    this.currentTime.set(0);
    this.duration.set(0);
    this.fullscreen.set(false);
    this.pictureInPicture.set(false);
  }

  // =========================================================
  // LOAD SOURCE
  // =========================================================

  async loadSource(src: string, autoplay = false): Promise<void> {
    if (!src) {
      console.error('PlayerService: Empty video source.');
      return;
    }

    console.log('PlayerService: Loading source:', src);
    this.media3Loaded = false;
    this.isPlaying.set(false);
    this.currentTime.set(0);
    this.duration.set(0);

    if (this.videoEl) {
      this.videoEl.src = src;
      this.videoEl.load();
      this.media3Loaded = true;
      if (autoplay) {
        await this.play();
      }
    } else {
      try {
        const result = await Media3Player.load({ uri: src });
        console.log('PlayerService: Native Media3 loaded:', result);
        this.media3Loaded = true;
        await this.updateState();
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

  async seek(seconds: number): Promise<void> {
    if (!Number.isFinite(seconds)) return;
    const dur = this.duration();
    const nextTime = Math.max(0, Math.min(dur || seconds, seconds));

    if (this.videoEl) {
      this.videoEl.currentTime = nextTime;
      this.currentTime.set(nextTime);
    } else {
      try {
        await Media3Player.seek({ position: Math.round(nextTime * 1000) });
        this.currentTime.set(nextTime);
      } catch (error) {
        console.error('PlayerService: Native Seek failed:', error);
      }
    }
  }

  async forward(seconds = 10): Promise<void> {
    await this.seek(this.currentTime() + seconds);
  }

  async rewind(seconds = 10): Promise<void> {
    await this.seek(this.currentTime() - seconds);
  }

  async setVolume(value: number): Promise<void> {
    const nextVolume = Math.max(0, Math.min(1, value));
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
    const nextMuted = !this.isMuted();
    this.isMuted.set(nextMuted);

    if (this.videoEl) {
      this.videoEl.muted = nextMuted;
    } else {
      try {
        await Media3Player.setVolume({ volume: nextMuted ? 0 : this.volume() || 1 });
      } catch (error) {
        console.error('PlayerService: Native mute failed:', error);
      }
    }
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
      if (mode === 'crop') {
        this.videoEl.style.objectFit = 'cover';
      } else if (mode === 'stretch') {
        this.videoEl.style.objectFit = 'fill';
      } else if (mode === '100') {
        this.videoEl.style.objectFit = 'none';
      } else {
        this.videoEl.style.objectFit = 'contain';
      }
    } else {
      try {
        await Media3Player.setResizeMode({ mode });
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

  async togglePictureInPicture(): Promise<void> {
    if (this.videoEl) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
          this.pictureInPicture.set(false);
        } else {
          await this.videoEl.requestPictureInPicture();
          this.pictureInPicture.set(true);
        }
      } catch (err) {
        console.warn('PlayerService: Picture-in-Picture API toggle failed:', err);
      }
    } else {
      try {
        const result = await Media3Player.togglePictureInPicture();
        this.pictureInPicture.set(!!result.pip);
      } catch (error) {
        console.error('PlayerService: Picture-in-picture failed:', error);
      }
    }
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

  async getAudioTracks(): Promise<{ name: string; index: number; groupIndex: number; trackIndex: number; isSelected: boolean }[]> {
    if (this.isWeb) {
      return [
        { name: 'Original Track (Stereo)', index: 0, groupIndex: 0, trackIndex: 0, isSelected: true }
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
      } catch (error) {
        console.error('PlayerService: Failed to select native audio track:', error);
      }
    }
  }
}