import { Injectable, inject } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { App } from '@capacitor/app';
import { filter } from 'rxjs/operators';
import { AdMobService } from './admob';

export interface BackHandler {
  id: string;
  priority: number; // Higher number executed first
  fn: () => boolean | Promise<boolean>; // Return true if handled, false to delegate to next handler
}

@Injectable({
  providedIn: 'root',
})
export class NavigationService {
  private readonly router = inject(Router);
  private readonly admobService = inject(AdMobService);

  private readonly handlers: BackHandler[] = [];
  private backListenerRegistered = false;

  // Canonical navigation stack representing genuine user route transitions
  private navigationStack: string[] = ['/'];
  private isBackNavigating = false;

  constructor() {
    this.initHistoryTracking();
    this.initHardwareBackListener();
  }

  private initHistoryTracking(): void {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        const rawUrl = event.urlAfterRedirects || event.url || '/';
        const url = rawUrl.startsWith('/') ? rawUrl : '/' + rawUrl;
        const basePath = url.split('?')[0];

        // If this NavigationEnd was triggered by an intentional goBack() call,
        // we do not push to the stack — the stack was already popped.
        if (this.isBackNavigating) {
          this.isBackNavigating = false;
          if (basePath === '/' || basePath === '') {
            this.navigationStack = ['/'];
          }
          return;
        }

        const currentTop = this.navigationStack[this.navigationStack.length - 1];

        // Do not add consecutive duplicate routes
        if (currentTop === url) {
          return;
        }

        // If the user navigates directly to root home, reset the stack to ['/']
        if (basePath === '/' || basePath === '') {
          this.navigationStack = ['/'];
          return;
        }

        // If navigating to an existing URL earlier in the stack, unwind to it
        const existingIndex = this.navigationStack.lastIndexOf(url);
        if (existingIndex !== -1 && existingIndex < this.navigationStack.length - 1) {
          this.navigationStack = this.navigationStack.slice(0, existingIndex + 1);
          return;
        }

        // Forward navigation: push onto stack
        this.navigationStack.push(url);
        if (this.navigationStack.length > 50) {
          this.navigationStack.shift();
        }
      });
  }

  private async initHardwareBackListener(): Promise<void> {
    if (this.backListenerRegistered) return;
    this.backListenerRegistered = true;

    try {
      await App.addListener('backButton', async () => {
        await this.handleBack();
      });
    } catch {
      // Non-native / Web environment fallback
    }
  }

  /**
   * Register a layer/modal/drawer/overlay dismiss handler with a priority.
   * When back is triggered, the highest priority handler is executed first.
   */
  registerHandler(id: string, priority: number, fn: () => boolean | Promise<boolean>): () => void {
    this.unregisterHandler(id);
    this.handlers.push({ id, priority, fn });
    this.handlers.sort((a, b) => b.priority - a.priority);

    return () => this.unregisterHandler(id);
  }

  unregisterHandler(id: string): void {
    const idx = this.handlers.findIndex((h) => h.id === id);
    if (idx !== -1) {
      this.handlers.splice(idx, 1);
    }
  }

  /**
   * Universal one-step back handler.
   * 1. Checks registered modal/sheet/drawer handlers first.
   * 2. If none handle it, executes single-step hierarchical back navigation.
   * 3. If on root Home ('/') with no open layers, minimizes/exits app.
   */
  async handleBack(): Promise<void> {
    // 1. Check registered dismissable layer handlers (highest priority first)
    for (const handler of [...this.handlers]) {
      try {
        const handled = await handler.fn();
        if (handled) {
          return;
        }
      } catch (err) {
        console.warn('NavigationService: Error executing back handler', handler.id, err);
      }
    }

    // 2. Check current URL
    const currentUrl = this.router.url.split('?')[0];

    // If on root Home ('/' or '') and stack has 1 entry or empty, exit app
    if ((currentUrl === '/' || currentUrl === '') && this.navigationStack.length <= 1) {
      try {
        await this.admobService.showExitInterstitial();
      } catch (err) {
        console.warn('NavigationService: Error showing exit interstitial:', err);
      }
      try {
        await App.exitApp();
      } catch {
        // Web fallback
      }
      return;
    }

    // Otherwise, navigate exactly one step backward
    this.goBack('/');
  }

  /**
   * Safely navigate exactly one step backward in the application.
   */
  goBack(fallbackUrl = '/', queryParams?: Record<string, any>): void {
    this.isBackNavigating = true;

    if (this.navigationStack.length > 1) {
      this.navigationStack.pop(); // Pop current screen
      const previous = this.navigationStack[this.navigationStack.length - 1] || fallbackUrl;
      const targetBase = previous.split('?')[0] || fallbackUrl;

      // If returning to Home, ensure the stack is anchored at ['/']
      if (targetBase === '/' || targetBase === '') {
        this.navigationStack = ['/'];
      }

      if (queryParams && Object.keys(queryParams).length > 0) {
        void this.router.navigate([targetBase], { queryParams });
      } else {
        void this.router.navigateByUrl(previous);
      }
      return;
    }

    // Already at root or empty stack: ensure we are at fallbackUrl
    this.navigationStack = ['/'];
    const targetBase = fallbackUrl.split('?')[0] || '/';
    if (queryParams && Object.keys(queryParams).length > 0) {
      void this.router.navigate([targetBase], { queryParams });
    } else if (this.router.url !== '/' && this.router.url !== '') {
      void this.router.navigateByUrl(fallbackUrl);
    }
  }

  /**
   * Explicitly set the base of navigation to Home (e.g. before navigating into a folder from Home)
   */
  ensureHomeBase(): void {
    this.navigationStack = ['/'];
  }

  /**
   * Reset navigation stack directly to root Home
   */
  resetToHome(): void {
    this.navigationStack = ['/'];
    this.isBackNavigating = true;
    void this.router.navigateByUrl('/');
  }

  /**
   * Get current stack depth for testing and diagnostics
   */
  getStack(): string[] {
    return [...this.navigationStack];
  }
}
