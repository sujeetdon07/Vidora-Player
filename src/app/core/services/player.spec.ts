import { TestBed } from '@angular/core/testing';
import { PlayerService } from './player';

describe('PlayerService', () => {
  let service: PlayerService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PlayerService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should initialize with default playback state', () => {
    expect(service.isPlaying()).toBe(false);
    expect(service.currentTime()).toBe(0);
    expect(service.volume()).toBe(1);
    expect(service.isMuted()).toBe(false);
  });

  it('should toggle mute state', async () => {
    const init = service.isMuted();
    await service.toggleMute();
    expect(service.isMuted()).toBe(!init);
  });

  it('should update volume clamped between 0 and 1', async () => {
    await service.setVolume(0.5);
    expect(service.volume()).toBe(0.5);
    await service.setVolume(2.0);
    expect(service.volume()).toBe(1.0);
    await service.setVolume(-1.0);
    expect(service.volume()).toBe(0.0);
  });

  it('should set and get playback rate', async () => {
    await service.setPlaybackRate(1.5);
    expect(service.playbackRate()).toBe(1.5);
    expect(service.getPlaybackRate()).toBe(1.5);
  });

  it('should toggle loop mode', async () => {
    expect(service.loopEnabled()).toBe(false);
    await service.setLoop(true);
    expect(service.loopEnabled()).toBe(true);
  });

  it('should support web player container connection', async () => {
    const div = document.createElement('div');
    await service.connect(div);
    expect(service.isPlaying()).toBe(false);
  });

  it('should support setting HW, HW+, and SW decoder modes', async () => {
    expect(service.currentDecoderMode()).toBe('HW');
    await service.setDecoderMode('HW+');
    expect(service.currentDecoderMode()).toBe('HW+');
    await service.setDecoderMode('SW');
    expect(service.currentDecoderMode()).toBe('SW');
    await service.setDecoderMode('HW');
    expect(service.currentDecoderMode()).toBe('HW');
  });

  it('should manage rotation lock state in PlayerService', async () => {
    expect(service.isRotationLocked()).toBe(false);
    await service.setRotationLock(true);
    expect(service.isRotationLocked()).toBe(true);
    const status = await service.getOrientationStatus();
    expect(status.locked).toBe(true);
    await service.disconnect();
    expect(service.isRotationLocked()).toBe(false);
  });
});
