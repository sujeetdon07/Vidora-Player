import { Component, effect, inject, signal, OnInit } from '@angular/core';
import { RouterOutlet, Router, NavigationEnd, NavigationStart } from '@angular/router';
import { filter } from 'rxjs/operators';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { ThemeService } from './core/services/theme';
import { VaultService, formatTransferSize } from './core/services/vault';
import { AdMobService } from './core/services/admob';
import { MusicPlayerService } from './core/services/music-player.service';

import { VidoraIconComponent } from './shared/components/vidora-icon';
import { GlobalMiniPlayerComponent } from './shared/components/global-mini-player/global-mini-player.component';

const Media3Player = registerPlugin<any>('Media3Player');

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, VidoraIconComponent, GlobalMiniPlayerComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('VidoVista');
  private readonly router = inject(Router);
  private readonly themeService = inject(ThemeService); // Initialize Theme globally
  readonly admobService = inject(AdMobService);
  readonly vaultService = inject(VaultService);
  private readonly musicPlayerService = inject(MusicPlayerService);
  readonly formatTransferSize = formatTransferSize;
  readonly isNative = Capacitor.isNativePlatform();

  constructor() {
    effect(() => {
      const route = this.musicPlayerService.pendingNotificationRoute();
      if (!route) return;
      this.musicPlayerService.clearPendingNotificationRoute();
      if (route.startsWith('/music')) {
        void this.musicPlayerService.restoreSavedSession().then(() => {
          this.musicPlayerService.triggerOpenNowPlaying();
          void this.router.navigate(['/music'], {
            queryParams: { nowPlaying: '1' },
          });
        });
      } else {
        void this.router.navigateByUrl(route);
      }
    });
  }

  ngOnInit(): void {
    // Restore saved music playback state quietly without stealing focus or auto-playing unexpectedly
    if (Capacitor.isNativePlatform()) {
      void this.musicPlayerService.checkPendingDeepLink();
      void this.musicPlayerService.restoreSavedSession();
    }
    // Safety watchdog: dismiss native splash if route fails to mount or on unexpected error
    setTimeout(() => {
      void SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
    }, 1000);

    // Initialize native safe area insets for Android 15 edge-to-edge
    void this.initSafeArea();

    // Initialize AdMob and UMP immediately without blocking UI paint
    void this.admobService.initAdMobAndUmp();

    // Detach previous route native ads and cancel stale queued loads when navigation starts
    this.router.events
      .pipe(filter((event): event is NavigationStart => event instanceof NavigationStart))
      .subscribe(() => {
        this.admobService.onRouteChange();
      });

    // Listen to route changes: bottom banner on eligible screens
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        if (Capacitor.isNativePlatform()) {
          void SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => {});
        }
        const url = event.urlAfterRedirects || event.url;
        const cleanUrl = (url || '').split('?')[0].toLowerCase();
        const isMusicNowPlaying = cleanUrl.startsWith('/music') && url.includes('nowPlaying=1');
        if (this.admobService.isRouteEligibleForBanner(url) || isMusicNowPlaying) {
          void this.admobService.showBottomBanner();
        } else {
          void this.admobService.hideBottomBanner();
        }
      });
  }

  private async initSafeArea(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await Media3Player.getSafeArea();
        if (res) {
          this.applyInsets(res.top, res.bottom, res.left, res.right);
        }
        await Media3Player.addListener('insetsChanged', (data: any) => {
          if (data) {
            this.applyInsets(data.top, data.bottom, data.left, data.right);
          }
        });
      } catch (err) {
        console.warn('App: Failed to fetch initial safe area insets:', err);
      }
    }
  }

  private applyInsets(top: number, bottom: number, left: number, right: number): void {
    const root = document.documentElement;
    if (!root) return;
    const topPx = `${top || 0}px`;
    const bottomPx = `${bottom || 0}px`;
    const leftPx = `${left || 0}px`;
    const rightPx = `${right || 0}px`;
    root.style.setProperty('--safe-area-inset-top', topPx);
    root.style.setProperty('--safe-area-inset-bottom', bottomPx);
    root.style.setProperty('--safe-area-inset-left', leftPx);
    root.style.setProperty('--safe-area-inset-right', rightPx);
    root.style.setProperty('--sat', topPx);
    root.style.setProperty('--sab', bottomPx);
    root.style.setProperty('--sal', leftPx);
    root.style.setProperty('--sar', rightPx);
    root.style.setProperty('--safe-area-bottom', bottomPx);
    root.style.setProperty('--system-nav-bar-height', bottomPx);
    root.style.setProperty('--safe-area-top', topPx);
    root.style.setProperty('--system-status-bar-height', topPx);
  }
}

