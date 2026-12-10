import { Component, inject, computed, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { RecycleBinService, TrashedVideo, TrashedAudio, TrashedFolder } from '../../core/services/recycle-bin';
import { NavigationService } from '../../core/services/navigation';
import { SettingsService } from '../../core/services/settings';
import { ThemeService } from '../../core/services/theme';
import { TranslationService } from '../../core/services/translation';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';

@Component({
  selector: 'app-recycle-bin',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  templateUrl: './recycle-bin.html',
  styleUrl: './recycle-bin.scss',
})
export class RecycleBin implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly recycleBinService = inject(RecycleBinService);
  private readonly navService = inject(NavigationService);
  private readonly settingsService = inject(SettingsService);
  private readonly themeService = inject(ThemeService);
  readonly translationService = inject(TranslationService);

  t(key: string, defaultText?: string): string {
    return this.translationService.translate(key, defaultText);
  }

  readonly activeTab = signal<'videos' | 'music' | 'folders'>('videos');

  readonly trashedVideos = this.recycleBinService.trashedVideos;
  readonly trashedCount = this.recycleBinService.trashedCount;
  readonly trashedAudios = this.recycleBinService.trashedAudios;
  readonly trashedAudioCount = this.recycleBinService.trashedAudioCount;
  readonly totalCount = this.recycleBinService.totalTrashedCount;
  readonly trashedFolders = this.recycleBinService.trashedFolders;
  readonly trashedFolderCount = computed(() => this.trashedFolders().length);
  readonly isLight = this.themeService.isLight;

  readonly toastMessage = signal<string | null>(null);

  // Modals for confirmation inside Recycle Bin
  readonly activePermanentDeleteVideo = signal<TrashedVideo | null>(null);
  readonly activePermanentDeleteAudio = signal<TrashedAudio | null>(null);
  readonly activePermanentDeleteFolder = signal<TrashedFolder | null>(null);
  readonly showEmptyBinModal = signal(false);

  private readonly navCleanups: (() => void)[] = [];

  ngOnInit(): void {
    const tabParam = this.route.snapshot.queryParams['tab'];
    if (tabParam === 'music' || (this.trashedCount() === 0 && this.trashedAudioCount() > 0)) {
      this.activeTab.set('music');
    }

    this.navCleanups.push(
      this.navService.registerHandler('recycle-bin-confirm-modal', 40, () => {
        if (
          this.activePermanentDeleteVideo() ||
          this.activePermanentDeleteAudio() ||
          this.activePermanentDeleteFolder() ||
          this.showEmptyBinModal()
        ) {
          this.activePermanentDeleteVideo.set(null);
          this.activePermanentDeleteAudio.set(null);
          this.activePermanentDeleteFolder.set(null);
          this.showEmptyBinModal.set(false);
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('recycle-bin-page', 10, () => {
        this.goBack();
        return true;
      })
    );
  }

  ngOnDestroy(): void {
    this.navCleanups.forEach((fn) => fn());
  }

  goBack(): void {
    const from = this.route.snapshot.queryParams['from'];
    const scroll = this.route.snapshot.queryParams['scroll'];
    if (from === 'settings') {
      this.navService.goBack('/', { settings: 'open', scroll: scroll || undefined });
    } else {
      this.navService.goBack('/');
    }
  }

  getDaysRemaining(item: { expiresAt: number }): number {
    return this.recycleBinService.getDaysRemaining(item);
  }

  getResolution(video: TrashedVideo): string {
    const v = video.video;
    if (v.mediaInfo?.resolutionLabel) return v.mediaInfo.resolutionLabel;
    if (v.height) {
      if (v.height >= 2160) return '4K';
      if (v.height >= 1440) return '2K';
      if (v.height >= 1080) return '1080p';
      if (v.height >= 720) return '720p';
      if (v.height >= 480) return '480p';
      return `${v.height}p`;
    }
    return '1080p';
  }

  formatSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return '--';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
  }

  formatDuration(seconds?: number): string {
    if (!seconds || seconds <= 0) return '--:--';
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  async restore(video: TrashedVideo): Promise<void> {
    const res = await this.recycleBinService.restoreVideo(video.id);
    if (res) {
      this.showToast(`Restored "${video.video.title}" to Library`);
    }
  }

  async restoreAll(): Promise<void> {
    const count = await this.recycleBinService.restoreAll();
    if (count > 0) {
      this.showToast(`Restored all ${count} videos to Library`);
    }
  }

  openPermanentDeleteModal(video: TrashedVideo): void {
    this.activePermanentDeleteVideo.set(video);
  }

  closePermanentDeleteModal(): void {
    this.activePermanentDeleteVideo.set(null);
  }

  async confirmPermanentDelete(): Promise<void> {
    const item = this.activePermanentDeleteVideo();
    if (!item) return;
    this.closePermanentDeleteModal();
    const ok = await this.recycleBinService.permanentlyDelete(item.id);
    if (ok) {
      this.showToast(`Permanently deleted from device`);
    } else {
      this.showToast(`Could not delete video. Storage permission may be required.`);
    }
  }

  async restoreAudio(audio: TrashedAudio): Promise<void> {
    const res = await this.recycleBinService.restoreAudio(audio.id);
    if (res) {
      this.showToast(`Restored "${audio.track.title}" to Music`);
    } else {
      this.showToast(`Could not restore track.`);
    }
  }

  openPermanentDeleteAudioModal(audio: TrashedAudio): void {
    this.activePermanentDeleteAudio.set(audio);
  }

  closePermanentDeleteAudioModal(): void {
    this.activePermanentDeleteAudio.set(null);
  }

  async confirmPermanentDeleteAudio(): Promise<void> {
    const item = this.activePermanentDeleteAudio();
    if (!item) return;
    this.closePermanentDeleteAudioModal();
    const ok = await this.recycleBinService.permanentlyDeleteAudio(item.id);
    if (ok) {
      this.showToast(`Permanently deleted audio from device`);
    } else {
      this.showToast(`Could not delete audio. Storage permission may be required.`);
    }
  }

  async restoreFolder(folder: TrashedFolder): Promise<void> {
    const count = await this.recycleBinService.restoreFolder(folder.name);
    if (count > 0) {
      this.showToast(`Restored folder "${folder.name}" (${count} videos) to Library`);
    }
  }

  openPermanentDeleteFolderModal(folder: TrashedFolder): void {
    this.activePermanentDeleteFolder.set(folder);
  }

  closePermanentDeleteFolderModal(): void {
    this.activePermanentDeleteFolder.set(null);
  }

  async confirmPermanentDeleteFolder(): Promise<void> {
    const folder = this.activePermanentDeleteFolder();
    if (!folder) return;
    this.closePermanentDeleteFolderModal();
    const count = await this.recycleBinService.permanentlyDeleteFolder(folder.name);
    if (count > 0) {
      this.showToast(`Permanently deleted folder "${folder.name}" (${count} videos) from device`);
    } else {
      this.showToast(`Could not delete folder. Storage permission may be required.`);
    }
  }

  openEmptyBinModal(): void {
    this.showEmptyBinModal.set(true);
  }

  closeEmptyBinModal(): void {
    this.showEmptyBinModal.set(false);
  }

  async confirmEmptyBin(): Promise<void> {
    this.closeEmptyBinModal();
    const count = await this.recycleBinService.emptyRecycleBin();
    if (count > 0) {
      this.showToast(`Permanently emptied ${count} items from device`);
    } else {
      this.showToast(`Could not empty Recycle Bin. Storage permission may be required.`);
    }
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set(null);
      }
    }, 2800);
  }
}
