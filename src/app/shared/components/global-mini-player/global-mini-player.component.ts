import { Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { MusicPlayerService } from '../../../core/services/music-player.service';
import { AdMobService } from '../../../core/services/admob';
import { ThemeService } from '../../../core/services/theme';
import { VidoraIconComponent } from '../vidora-icon';

@Component({
  selector: 'app-global-mini-player',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  templateUrl: './global-mini-player.component.html',
  styleUrl: './global-mini-player.component.scss',
})
export class GlobalMiniPlayerComponent implements OnDestroy {
  readonly musicService = inject(MusicPlayerService);
  private readonly admobService = inject(AdMobService);
  private readonly themeService = inject(ThemeService);
  private readonly router = inject(Router);

  readonly isLight = this.themeService.isLight;
  readonly currentPath = signal<string>(this.normalizePath(this.router.url));

  readonly hasBottomNav = computed(() => {
    const path = this.currentPath();
    return (
      path === '/' ||
      path === '' ||
      path === '/home' ||
      path.startsWith('/music') ||
      path.startsWith('/status-saver')
    );
  });

  readonly isRouteAllowed = computed(() => {
    const path = this.currentPath();
    if (path.startsWith('/player') || path.startsWith('/vault')) {
      return false;
    }
    return true;
  });

  readonly isVisible = computed(() => {
    if (!this.isRouteAllowed()) return false;
    if (!this.musicService.currentTrack()) return false;
    if (this.musicService.isNowPlayingOpen()) return false;
    if (this.musicService.isMiniPlayerSuppressed()) return false;
    if (this.admobService.isAnyOverlayActive()) return false;
    return true;
  });

  private readonly routeSub = this.router.events
    .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
    .subscribe((event) => {
      this.currentPath.set(this.normalizePath(event.urlAfterRedirects || event.url));
    });

  constructor() {
    effect(() => {
      const visible = this.isVisible();
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty(
          '--global-mini-player-clearance',
          visible ? '74px' : '0px'
        );
        document.body?.classList.toggle('has-global-mini-player', visible);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSub.unsubscribe();
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--global-mini-player-clearance', '0px');
      document.body?.classList.remove('has-global-mini-player');
    }
  }

  private normalizePath(url: string): string {
    return (url || '/').split('?')[0].toLowerCase();
  }

  openNowPlaying(): void {
    if (!this.musicService.currentTrack()) return;
    this.musicService.triggerOpenNowPlaying();
    if (!this.currentPath().startsWith('/music')) {
      void this.router.navigate(['/music'], { queryParams: { nowPlaying: '1' } });
    }
  }
}
