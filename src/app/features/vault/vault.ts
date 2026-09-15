import { Component, inject, computed, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { VaultService, VaultVideo } from '../../core/services/vault';
import { VideoStateService } from '../../core/services/video-state';
import { LibraryService } from '../../core/services/library';
import { NavigationService } from '../../core/services/navigation';
import { ThemeService } from '../../core/services/theme';
import { TranslationService } from '../../core/services/translation';

type PinStep = 'auth' | 'create' | 'confirm';

@Component({
  selector: 'app-vault',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './vault.html',
  styleUrl: './vault.scss',
})
export class Vault implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly vaultService = inject(VaultService);
  private readonly videoStateService = inject(VideoStateService);
  private readonly libraryService = inject(LibraryService);
  private readonly navService = inject(NavigationService);
  private readonly themeService = inject(ThemeService);
  readonly translationService = inject(TranslationService);

  t(key: string, defaultText?: string): string {
    return this.translationService.translate(key, defaultText);
  }

  readonly isLight = this.themeService.isLight;
  readonly isUnlocked = this.vaultService.isUnlocked;
  readonly hasPin = this.vaultService.hasPinConfigured;
  readonly biometricAvailable = this.vaultService.biometricAvailable;
  readonly biometricEnabled = this.vaultService.biometricEnabled;

  // PIN Keypad State
  readonly pinStep = signal<PinStep>('auth');
  readonly enteredPin = signal<string>('');
  readonly tempFirstPin = signal<string>('');
  readonly pinError = signal<string | null>(null);
  readonly isShaking = signal<boolean>(false);

  // Unlocked State
  readonly searchQuery = signal<string>('');
  readonly toastMessage = signal<string | null>(null);

  // Modals
  readonly activeDetailVideo = signal<VaultVideo | null>(null);
  readonly activeUnhideVideo = signal<VaultVideo | null>(null);
  readonly activeDeleteVideo = signal<VaultVideo | null>(null);
  readonly recoveryModalActive = signal<boolean>(false);
  readonly isProcessing = signal<boolean>(false);
  readonly activeMenuVideoId = signal<string | null>(null);

  private readonly navCleanups: (() => void)[] = [];

  readonly filteredVideos = computed(() => {
    const list = this.vaultService.vaultVideos();
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((v) => v.title.toLowerCase().includes(q));
  });

  readonly videoCount = computed(() => this.vaultService.vaultVideos().length);

  async ngOnInit(): Promise<void> {
    // Determine initial PIN step
    const pinConfigured = await this.vaultService.refreshPinStatus();
    await this.vaultService.refreshBiometricStatus();

    if (!pinConfigured) {
      this.pinStep.set('create');
    } else {
      this.pinStep.set('auth');
      // If biometric enabled, trigger biometric prompt on entry
      if (this.biometricAvailable() && this.biometricEnabled() && !this.isUnlocked()) {
        setTimeout(() => void this.tryBiometricUnlock(), 300);
      }
    }

    // Hardware back-button handler
    this.navCleanups.push(
      this.navService.registerHandler('vault-modal-handler', 50, () => {
        if (this.recoveryModalActive()) {
          this.recoveryModalActive.set(false);
          return true;
        }
        if (this.activeDetailVideo() || this.activeUnhideVideo() || this.activeDeleteVideo()) {
          this.activeDetailVideo.set(null);
          this.activeUnhideVideo.set(null);
          this.activeDeleteVideo.set(null);
          return true;
        }
        if (this.isUnlocked()) {
          this.vaultService.lock();
          this.goBack();
          return true;
        }
        this.goBack();
        return true;
      })
    );
  }

  ngOnDestroy(): void {
    this.navCleanups.forEach((fn) => fn());
    this.vaultService.checkRouteLeave(this.router.url);
  }

  goBack(): void {
    this.vaultService.checkRouteLeave('/');
    const returnTo = this.route.snapshot.queryParamMap.get('returnTo');
    if (returnTo === 'privacy') {
      this.navService.goBack('/', { open: 'privacy' });
    } else {
      this.navService.goBack('/');
    }
  }

  async forgotPin(): Promise<void> {
    if (this.biometricAvailable() && this.biometricEnabled()) {
      const ok = await this.vaultService.authenticateBiometric({
        title: 'Verify Identity to Reset PIN',
        subtitle: 'Confirm your fingerprint or face to set a new PIN',
      });
      if (ok) {
        this.pinStep.set('create');
        this.tempFirstPin.set('');
        this.enteredPin.set('');
        this.pinError.set(null);
        this.showToast('Identity verified. Please set a new 6-digit PIN.');
      } else {
        this.showToast('Biometric authentication failed');
      }
    } else {
      this.recoveryModalActive.set(true);
    }
  }

  closeRecoveryModal(): void {
    this.recoveryModalActive.set(false);
  }

  lockVault(): void {
    this.vaultService.lock();
    this.enteredPin.set('');
    this.pinError.set(null);
    this.showToast('Vault locked');
  }

  // =========================================================
  // PIN KEYPAD INTERACTIONS
  // =========================================================

  pressDigit(digit: string): void {
    if (this.enteredPin().length >= 6) return;
    this.pinError.set(null);

    const next = this.enteredPin() + digit;
    this.enteredPin.set(next);

    if (next.length === 6) {
      setTimeout(() => void this.handlePinComplete(next), 120);
    }
  }

  pressBackspace(): void {
    const curr = this.enteredPin();
    if (curr.length > 0) {
      this.enteredPin.set(curr.slice(0, -1));
      this.pinError.set(null);
    }
  }

  clearPin(): void {
    this.enteredPin.set('');
    this.pinError.set(null);
  }

  private async handlePinComplete(pin: string): Promise<void> {
    const step = this.pinStep();

    if (step === 'auth') {
      const isValid = await this.vaultService.verifyPin(pin);
      if (isValid) {
        this.enteredPin.set('');
        this.vaultService.unlock();
      } else {
        this.triggerPinError('Incorrect PIN. Please try again.');
      }
    } else if (step === 'create') {
      this.tempFirstPin.set(pin);
      this.enteredPin.set('');
      this.pinStep.set('confirm');
    } else if (step === 'confirm') {
      if (pin === this.tempFirstPin()) {
        const success = await this.vaultService.setPin(pin);
        if (success) {
          this.enteredPin.set('');
          this.tempFirstPin.set('');
          this.pinStep.set('auth');
          this.vaultService.unlock();
          this.showToast('PIN created successfully');
        } else {
          this.triggerPinError('Failed to save PIN. Please try again.');
          this.pinStep.set('create');
        }
      } else {
        this.triggerPinError('PINs do not match. Please try again.');
        this.tempFirstPin.set('');
        this.pinStep.set('create');
      }
    }
  }

  private triggerPinError(message: string): void {
    this.pinError.set(message);
    this.isShaking.set(true);
    setTimeout(() => {
      this.enteredPin.set('');
      this.isShaking.set(false);
    }, 450);
  }

  async tryBiometricUnlock(): Promise<void> {
    const success = await this.vaultService.authenticateBiometric();
    if (success) {
      this.enteredPin.set('');
      this.vaultService.unlock();
    }
  }

  // =========================================================
  // VIDEO ACTIONS (PLAY, UNHIDE, DELETE, DETAILS)
  // =========================================================

  playVideo(video: VaultVideo): void {
    if (this.vaultService.isTransferring(video.id)) return;
    const playerVideo = this.vaultService.toPlayerVideo(video);
    this.vaultService.markNavigatingToPlayer();
    this.videoStateService.setPlaybackContext(playerVideo, [playerVideo], '/vault', 'Private Vault');
    void this.router.navigate(['/player']);
  }

  openUnhideModal(video: VaultVideo): void {
    if (this.vaultService.isTransferring(video.id)) return;
    this.activeUnhideVideo.set(video);
  }

  closeUnhideModal(): void {
    this.activeUnhideVideo.set(null);
  }

  async confirmUnhide(): Promise<void> {
    const video = this.activeUnhideVideo();
    if (!video || this.isProcessing() || this.vaultService.isTransferring(video.id)) return;

    this.isProcessing.set(true);
    this.closeUnhideModal(); // Immediate transition to dedicated modern progress card
    try {
      const res = await this.vaultService.unhideVideo(video);
      if (res.success && res.restoredVideo) {
        this.libraryService.restoreVideo(res.restoredVideo, res.restoreState);
        void this.libraryService.scanDeviceVideos();
        this.showToast(`Restored "${video.title}" to public storage`);
      } else {
        this.showToast(res.error || 'Failed to unhide video');
      }
    } finally {
      this.isProcessing.set(false);
    }
  }

  openDeleteModal(video: VaultVideo): void {
    if (this.vaultService.isTransferring(video.id)) return;
    this.activeDeleteVideo.set(video);
  }

  closeDeleteModal(): void {
    this.activeDeleteVideo.set(null);
  }

  async confirmDelete(): Promise<void> {
    const video = this.activeDeleteVideo();
    if (!video || this.isProcessing() || this.vaultService.isTransferring(video.id)) return;

    this.isProcessing.set(true);
    try {
      const success = await this.vaultService.deletePermanently(video);
      if (success) {
        this.closeDeleteModal();
        this.showToast(`Permanently deleted "${video.title}"`);
      } else {
        this.showToast('Failed to delete video');
      }
    } finally {
      this.isProcessing.set(false);
    }
  }

  toggleMenu(videoId: string, event: MouseEvent): void {
    event.stopPropagation();
    if (this.activeMenuVideoId() === videoId) {
      this.activeMenuVideoId.set(null);
    } else {
      this.activeMenuVideoId.set(videoId);
    }
  }

  closeMenu(): void {
    this.activeMenuVideoId.set(null);
  }

  openMenuDetails(video: VaultVideo, event: MouseEvent): void {
    event.stopPropagation();
    this.closeMenu();
    this.openDetailModal(video);
  }

  openMenuDelete(video: VaultVideo, event: MouseEvent): void {
    event.stopPropagation();
    this.closeMenu();
    this.openDeleteModal(video);
  }

  openDetailModal(video: VaultVideo): void {
    this.activeDetailVideo.set(video);
  }

  closeDetailModal(): void {
    this.activeDetailVideo.set(null);
  }

  // =========================================================
  // UTILITIES
  // =========================================================

  formatDuration(seconds?: number): string {
    if (!seconds || seconds <= 0) return '--:--';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  formatSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return '--';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  }

  formatDate(timestamp: number): string {
    if (!timestamp) return '--';
    const d = new Date(timestamp);
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set(null);
      }
    }, 2800);
  }
}
