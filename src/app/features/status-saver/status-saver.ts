import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import {
  StatusSource,
  WhatsAppStatusItem,
  WhatsAppStatusService,
} from '../../core/services/whatsapp-status.service';
import { MusicPlayerService } from '../../core/services/music-player.service';
import { VideoStateService } from '../../core/services/video-state';
import { NavigationService } from '../../core/services/navigation';
import { ThemeService } from '../../core/services/theme';
import { AdMobService } from '../../core/services/admob';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { AppBottomNavComponent } from '../../shared/components/app-bottom-nav/app-bottom-nav.component';
import { Video } from '../../core/models/video';

type StatusTab = 'videos' | 'images' | 'saved';
const STATUS_TABS_ORDER: StatusTab[] = ['videos', 'images', 'saved'];

@Component({
  selector: 'app-status-saver',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent, NativeAdCardComponent, AppBottomNavComponent],
  templateUrl: './status-saver.html',
  styleUrl: './status-saver.scss',
})
export class StatusSaver implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly navService = inject(NavigationService);
  private readonly themeService = inject(ThemeService);
  private readonly videoState = inject(VideoStateService);
  private readonly musicService = inject(MusicPlayerService);
  readonly admobService = inject(AdMobService);
  readonly statusService = inject(WhatsAppStatusService);

  readonly isLight = this.themeService.isLight;
  readonly activeTab = signal<StatusTab>('videos');
  readonly slideDirection = signal<'left' | 'right' | 'none'>('none');
  readonly activeSource = this.statusService.activeSource;
  readonly hasAccess = this.statusService.hasAccess;
  readonly isLoading = this.statusService.isLoading;

  readonly previewImage = signal<WhatsAppStatusItem | null>(null);
  readonly savingId = signal<string | null>(null);
  readonly toastMessage = signal<string | null>(null);

  private toastTimer: any = null;
  private backCleanup: (() => void) | null = null;
  private appStateHandle: { remove: () => Promise<void> } | null = null;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeTracking = false;
  private lightboxSwipeStartX = 0;
  private lightboxSwipeStartY = 0;
  private lightboxSwipeTracking = false;

  constructor() {
    effect(() => {
      this.admobService.setOverlayActive('status-overlays', this.previewImage() !== null);
    });
  }

  readonly videoStatuses = computed(() =>
    this.statusService.statuses().filter((item) => item.type === 'video')
  );

  readonly imageStatuses = computed(() =>
    this.statusService.statuses().filter((item) => item.type === 'image')
  );

  readonly savedStatuses = this.statusService.savedStatuses;

  readonly visibleItems = computed(() => {
    const tab = this.activeTab();
    if (tab === 'videos') return this.videoStatuses();
    if (tab === 'images') return this.imageStatuses();
    return this.savedStatuses();
  });

  async ngOnInit(): Promise<void> {
    this.backCleanup = this.navService.registerHandler('status-saver-handler', 45, () => {
      if (this.previewImage()) {
        this.previewImage.set(null);
        return true;
      }
      this.goBack();
      return true;
    });

    await this.statusService.refreshStatuses(this.activeSource(), false, this.activeTab());

    if (Capacitor.isNativePlatform()) {
      try {
        this.appStateHandle = await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            void this.statusService.refreshStatuses(this.activeSource(), true, this.activeTab());
          }
        });
      } catch {}
    }
  }

  ngOnDestroy(): void {
    this.backCleanup?.();
    void this.appStateHandle?.remove();
    this.appStateHandle = null;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.admobService.setOverlayActive('status-overlays', false);
  }

  goBack(): void {
    this.navService.goBack('/');
  }

  switchTab(tab: StatusTab, direction?: 'left' | 'right'): void {
    const prevIdx = STATUS_TABS_ORDER.indexOf(this.activeTab());
    const nextIdx = STATUS_TABS_ORDER.indexOf(tab);
    if (prevIdx !== nextIdx) {
      this.slideDirection.set(direction ?? (nextIdx > prevIdx ? 'left' : 'right'));
    }
    this.activeTab.set(tab);
    this.statusService.prioritizeThumbnails(tab, this.activeSource());
  }

  onContentTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1 || this.previewImage()) return;
    this.swipeStartX = event.touches[0].clientX;
    this.swipeStartY = event.touches[0].clientY;
    this.swipeTracking = true;
  }

  onContentTouchEnd(event: TouchEvent): void {
    if (!this.swipeTracking || event.changedTouches.length !== 1) return;
    this.swipeTracking = false;

    const dx = event.changedTouches[0].clientX - this.swipeStartX;
    const dy = event.changedTouches[0].clientY - this.swipeStartY;
    if (Math.abs(dx) < 52 || Math.abs(dx) < Math.abs(dy) * 1.35) {
      return;
    }

    const currentIdx = STATUS_TABS_ORDER.indexOf(this.activeTab());
    if (dx < 0 && currentIdx < STATUS_TABS_ORDER.length - 1) {
      this.switchTab(STATUS_TABS_ORDER[currentIdx + 1], 'left');
    } else if (dx > 0 && currentIdx > 0) {
      this.switchTab(STATUS_TABS_ORDER[currentIdx - 1], 'right');
    }
  }

  onLightboxTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    this.lightboxSwipeStartX = event.touches[0].clientX;
    this.lightboxSwipeStartY = event.touches[0].clientY;
    this.lightboxSwipeTracking = true;
  }

  onLightboxTouchEnd(event: TouchEvent): void {
    if (!this.lightboxSwipeTracking || event.changedTouches.length !== 1) return;
    this.lightboxSwipeTracking = false;

    const dx = event.changedTouches[0].clientX - this.lightboxSwipeStartX;
    const dy = event.changedTouches[0].clientY - this.lightboxSwipeStartY;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.3) {
      return;
    }
    this.stepPreview(dx < 0 ? 1 : -1);
  }

  async switchSource(source: StatusSource): Promise<void> {
    if (this.activeSource() === source) return;
    await this.statusService.refreshStatuses(source, false, this.activeTab());
  }

  async grantAccess(): Promise<void> {
    const granted = await this.statusService.requestAccess(this.activeSource());
    if (granted) {
      this.showToast('Status folder connected');
    } else {
      this.showToast('Folder access not granted');
    }
  }

  async openAppSettings(): Promise<void> {
    await this.statusService.openAppSettings();
  }

  async refresh(): Promise<void> {
    await this.statusService.refreshStatuses(this.activeSource(), true, this.activeTab());
    this.showToast('Statuses refreshed');
  }

  openItem(item: WhatsAppStatusItem): void {
    if (item.type === 'video') {
      void this.playStatusVideo(item);
    } else {
      this.previewImage.set(item);
    }
  }

  private async playStatusVideo(item: WhatsAppStatusItem): Promise<void> {
    await this.musicService.pauseIfPlaying();

    const sourceList = this.visibleItems().filter((v) => v.type === 'video');
    const mappedList: Video[] = sourceList.map((entry) => this.toVideoModel(entry));
    const target = mappedList.find((v) => v.id === `wa_${item.id}`) || this.toVideoModel(item);

    this.videoState.setPlaybackContext(
      target,
      mappedList.length ? mappedList : [target],
      '/status-saver',
      'WhatsApp Statuses'
    );
    await this.router.navigate(['/player']);
  }

  private toVideoModel(item: WhatsAppStatusItem): Video {
    return {
      id: `wa_${item.id}`,
      title: item.name.replace(/\.[^.]+$/, ''),
      src: item.uri,
      nativeUri: item.uri,
      thumbnail: item.thumbnailSrc || undefined,
      duration: item.duration ? Math.round(item.duration * 1000) : 0,
      size: item.size || 0,
      mimeType: item.mimeType || 'video/mp4',
      folderName: 'WhatsApp Statuses',
      category: 'WhatsApp Statuses',
      dateModified: item.lastModified,
    };
  }

  async downloadItem(item: WhatsAppStatusItem, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.savingId()) return;
    this.savingId.set(item.id);
    try {
      const res = await this.statusService.saveStatus(item);
      if (res.success) {
        this.showToast(res.alreadySaved ? 'Already saved in Chaupal Statuses' : 'Saved to Gallery & Chaupal Statuses');
        if (this.previewImage()?.id === item.id) {
          this.previewImage.set({ ...item, isSaved: true });
        }
      } else {
        this.showToast('Could not save status');
      }
    } catch {
      this.showToast('Failed to save status');
    } finally {
      this.savingId.set(null);
    }
  }

  async shareItem(item: WhatsAppStatusItem, event?: Event): Promise<void> {
    event?.stopPropagation();
    try {
      await this.statusService.shareStatus(item);
    } catch {
      this.showToast('Unable to share this status');
    }
  }

  async deleteSavedItem(item: WhatsAppStatusItem, event?: Event): Promise<void> {
    event?.stopPropagation();
    const ok = await this.statusService.deleteSaved(item);
    if (ok) {
      this.showToast('Removed from Saved Statuses');
      if (this.previewImage()?.id === item.id) {
        this.previewImage.set(null);
      }
    }
  }

  stepPreview(delta: -1 | 1): void {
    const current = this.previewImage();
    if (!current) return;
    const images = this.visibleItems().filter((i) => i.type === 'image');
    const idx = images.findIndex((i) => i.id === current.id);
    if (idx === -1 || images.length <= 1) return;
    const nextIdx = (idx + delta + images.length) % images.length;
    this.previewImage.set(images[nextIdx]);
  }

  formatDuration(sec: number): string {
    if (!sec || sec <= 0) return '0:00';
    const total = Math.round(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  formatSize(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMessage.set(null);
    }, 2600);
  }
}
