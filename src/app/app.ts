import { Component, inject, signal, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SplashScreen } from '@capacitor/splash-screen';
import { ThemeService } from './core/services/theme';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit {
  protected readonly title = signal('Vidora Player');
  private readonly themeService = inject(ThemeService); // Initialize Theme globally

  ngOnInit(): void {
    // Dismiss native splash screen immediately with 0 delay
    SplashScreen.hide().catch(() => {});
  }
}
