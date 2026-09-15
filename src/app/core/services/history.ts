import { Injectable, signal } from '@angular/core';
import { Video } from '../models/video';
import { stripVideoExtension } from './library';

export interface HistoryItem {
  videoId: string;
  title: string;
  src: string;
  thumbnail?: string;
  duration: number;
  size?: number;
  folderName?: string;
  lastPosition: number;
  watchedPercentage: number;
  remainingTime: number;
  timestamp: number;
  finished: boolean;
}

const HISTORY_STORAGE_KEY = 'vidora-player-history';
const LEGACY_HISTORY_STORAGE_KEY = 'chaupal-player-history';

@Injectable({
  providedIn: 'root',
})
export class HistoryService {
  private readonly historySignal = signal<HistoryItem[]>(this.loadHistory());

  readonly history = this.historySignal.asReadonly();

  saveProgress(video: Video, position: number, duration: number): void {
    if (
      !video ||
      !video.id ||
      duration <= 0 ||
      video.id.startsWith('vault_') ||
      video.id.startsWith('vault-') ||
      video.folderName === 'Private Vault' ||
      (video.filePath && video.filePath.includes('.vidora_vault'))
    ) {
      return;
    }

    const videoId = video.id;
    const lastPosition = Math.max(0, position);
    const watchedPercentage = Math.min(100, Math.round((lastPosition / duration) * 100));
    const remainingTime = Math.max(0, duration - lastPosition);
    const finished = watchedPercentage > 95 || remainingTime < 10; // mark finished if >95% or <10s left

    this.historySignal.update((current) => {
      // Remove existing entry
      const filtered = current.filter((item) => item.videoId !== videoId);
      
      const newItem: HistoryItem = {
        videoId,
        title: stripVideoExtension(video.title),
        src: video.src,
        thumbnail: video.thumbnail,
        duration,
        size: video.size,
        folderName: video.folderName,
        lastPosition,
        watchedPercentage,
        remainingTime,
        timestamp: Date.now(),
        finished,
      };

      const updated = [newItem, ...filtered];
      this.persist(updated);
      return updated;
    });
  }

  getProgress(videoId: string): number {
    const found = this.historySignal().find((item) => item.videoId === videoId);
    if (found && !found.finished) {
      return found.lastPosition;
    }
    return 0;
  }

  getHistoryItem(videoId: string): HistoryItem | undefined {
    return this.historySignal().find((item) => item.videoId === videoId);
  }

  removeHistoryItem(videoId: string): void {
    this.historySignal.update((current) => {
      const updated = current.filter((item) => item.videoId !== videoId);
      this.persist(updated);
      return updated;
    });
  }

  clearHistory(): void {
    this.historySignal.set([]);
    this.persist([]);
  }

  private persist(history: HistoryItem[]): void {
    try {
      if (typeof localStorage === 'undefined') {
        return;
      }
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch (e) {
      console.warn('HistoryService: Failed to save watch history.', e);
    }
  }

  private getVaultExcludedIds(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      const stored = localStorage.getItem('vidora-vault-excluded-ids');
      if (!stored) return new Set();
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return new Set();
      return new Set<string>(parsed);
    } catch {
      return new Set();
    }
  }

  private loadHistory(): HistoryItem[] {
    try {
      if (typeof localStorage === 'undefined') {
        return [];
      }
      const stored = localStorage.getItem(HISTORY_STORAGE_KEY) || localStorage.getItem(LEGACY_HISTORY_STORAGE_KEY);
      if (!stored) {
        return [];
      }
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) {
        return [];
      }
      const excludedIds = this.getVaultExcludedIds();
      return parsed
        .filter((item: HistoryItem) => {
          if (!item?.videoId) return false;
          if (item.videoId.startsWith('vault_') || item.folderName === 'Private Vault') return false;
          if (excludedIds.has(item.videoId) || (item.src && excludedIds.has(item.src))) return false;
          return true;
        })
        .map((item: HistoryItem) => ({
          ...item,
          title: stripVideoExtension(item.title)
        }));
    } catch (e) {
      console.warn('HistoryService: Failed to load watch history.', e);
      return [];
    }
  }
}
