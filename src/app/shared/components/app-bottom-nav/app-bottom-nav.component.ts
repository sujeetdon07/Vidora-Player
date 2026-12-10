import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { AdMobService } from '../../../core/services/admob';
import { ThemeService } from '../../../core/services/theme';
import { VidoraIconComponent } from '../vidora-icon';

export type AppBottomTab = 'videos' | 'music' | 'status-saver';

@Component({
  selector: 'app-bottom-nav',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  templateUrl: './app-bottom-nav.component.html',
  styleUrl: './app-bottom-nav.component.scss',
})
export class AppBottomNavComponent {
  @Input({ required: true }) activeTab!: AppBottomTab;

  private readonly router = inject(Router);
  private readonly admobService = inject(AdMobService);
  private readonly themeService = inject(ThemeService);

  readonly isLight = this.themeService.isLight;

  navigateTo(tab: AppBottomTab): void {
    if (this.activeTab === tab) return;
    void this.admobService.detachAllNativeViews();
    if (tab === 'videos') {
      void this.router.navigate(['/']);
    } else if (tab === 'music') {
      void this.router.navigate(['/music']);
    } else {
      void this.router.navigate(['/status-saver']);
    }
  }
}
