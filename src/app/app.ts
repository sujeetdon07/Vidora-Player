import { Component, inject, signal, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { ThemeService } from './core/services/theme';
import { AdMobService } from './core/services/admob';

const Media3Player = registerPlugin<any>('Media3Player');

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('Vidora Player');
  private readonly themeService = inject(ThemeService); // Initialize Theme globally
  private readonly admobService = inject(AdMobService);

  ngOnInit(): void {
    // Dismiss native splash screen immediately with 0 delay
    SplashScreen.hide().catch(() => {});

    // Initialize native safe area insets for Android 15 edge-to-edge
    void this.initSafeArea();

    // Initialize AdMob and UMP in the background
    void this.admobService.initAdMobAndUmp();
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
  }
}

