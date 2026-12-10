import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GlobalMiniPlayerComponent } from './global-mini-player.component';
import { AdMobService } from '../../../core/services/admob';
import { ThemeService } from '../../../core/services/theme';
import { MusicTrack } from '../../../core/services/music-player.service';

const makeTrack = (id: string): MusicTrack => ({
  id,
  title: `Track ${id}`,
  artist: 'Artist',
  album: 'Album',
  albumId: 1,
  duration: 180,
  size: 2048,
  mimeType: 'audio/mpeg',
  uri: `content://audio/${id}`,
  path: `/music/${id}.mp3`,
  folderName: 'Music',
  folderPath: '/music',
  dateAdded: Date.now(),
});

describe('GlobalMiniPlayerComponent & AMOLED Theme (Phase 3)', () => {
  let fixture: ComponentFixture<GlobalMiniPlayerComponent>;
  let component: GlobalMiniPlayerComponent;
  let admob: AdMobService;
  let theme: ThemeService;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [GlobalMiniPlayerComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(GlobalMiniPlayerComponent);
    component = fixture.componentInstance;
    admob = TestBed.inject(AdMobService);
    theme = TestBed.inject(ThemeService);
    fixture.detectChanges();
  });

  it('should hide mini player when no track is loaded, on /player, on /vault, or when Now Playing / overlay lock is active', () => {
    expect(component.isVisible()).toBe(false);

    component.musicService.currentTrack.set(makeTrack('1'));
    component.currentPath.set('/');
    expect(component.isVisible()).toBe(true);
    expect(component.hasBottomNav()).toBe(true);

    component.currentPath.set('/status-saver');
    expect(component.isVisible()).toBe(true);
    expect(component.hasBottomNav()).toBe(true);

    component.currentPath.set('/theme');
    expect(component.isVisible()).toBe(true);
    expect(component.hasBottomNav()).toBe(false);

    // Forbidden on fullscreen video player & vault
    component.currentPath.set('/player');
    expect(component.isVisible()).toBe(false);

    component.currentPath.set('/vault');
    expect(component.isVisible()).toBe(false);

    // Hidden when Now Playing is open or AdMob overlay lock is active
    component.currentPath.set('/music');
    expect(component.isVisible()).toBe(true);
    component.musicService.isNowPlayingOpen.set(true);
    expect(component.isVisible()).toBe(false);
    component.musicService.isNowPlayingOpen.set(false);

    admob.setOverlayActive('test-modal', true);
    expect(component.isVisible()).toBe(false);
    admob.setOverlayActive('test-modal', false);
    expect(component.isVisible()).toBe(true);
  });

  it('should switch cleanly to AMOLED pure black mode without changing isLight false semantics', () => {
    theme.setThemeMode('amoled');
    expect(theme.isAmoledMode()).toBe(true);
    expect(theme.isLightMode()).toBe(false);

    theme.setThemeMode('dark');
    expect(theme.isAmoledMode()).toBe(false);
    expect(theme.isLightMode()).toBe(false);

    theme.setThemeMode('light');
    expect(theme.isAmoledMode()).toBe(false);
    expect(theme.isLightMode()).toBe(true);
  });
});
