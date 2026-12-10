import { Injectable, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

export type StatusSource = 'whatsapp' | 'business';

export interface WhatsAppStatusItem {
  id: string;
  name: string;
  uri: string;
  type: 'video' | 'image';
  mimeType: string;
  size: number;
  lastModified: number;
  duration: number;
  thumbnailPath: string;
  previewPath: string;
  thumbnailSrc: string;
  previewSrc: string;
  source?: StatusSource;
  isSaved: boolean;
}

interface NativeStatusItem {
  id: string;
  name: string;
  uri: string;
  type: 'video' | 'image';
  mimeType: string;
  size: number;
  lastModified: number;
  duration?: number;
  thumbnailPath?: string;
  previewPath?: string;
  source?: StatusSource;
  isSaved?: boolean;
}

interface WhatsAppStatusPluginInterface {
  checkAccess(options: { source: StatusSource }): Promise<{ granted: boolean; source: StatusSource; folderLabel?: string; apiLevel?: number }>;
  requestAccess(options: { source: StatusSource }): Promise<{ granted: boolean; cancelled?: boolean; source?: StatusSource }>;
  revokeAccess(options: { source: StatusSource }): Promise<{ success: boolean }>;
  openAppSettings(): Promise<{ opened: boolean }>;
  listStatuses(options: { source: StatusSource }): Promise<{ granted: boolean; folderLabel?: string; items: NativeStatusItem[] }>;
  listSavedStatuses(): Promise<{ items: NativeStatusItem[] }>;
  getStatusThumbnail(options: { id: string; uri: string; mimeType?: string; name?: string }): Promise<{
    id: string;
    thumbnailPath?: string;
    previewPath?: string;
    duration?: number;
  }>;
  saveStatus(options: { uri: string; name: string; mimeType?: string }): Promise<{
    success: boolean;
    alreadySaved?: boolean;
    savedUri?: string;
    savedId?: string;
    name?: string;
    mimeType?: string;
  }>;
  deleteSavedStatus(options: { uri: string }): Promise<{ success: boolean }>;
  shareStatus(options: { uri?: string; previewPath?: string; mimeType?: string; title?: string }): Promise<{ success: boolean }>;
}

const WhatsAppStatusNative = registerPlugin<WhatsAppStatusPluginInterface>('WhatsAppStatus');

@Injectable({
  providedIn: 'root',
})
export class WhatsAppStatusService {
  private static readonly SOURCE_COOLDOWN_MS = 6_000;
  private static readonly SAVED_COOLDOWN_MS = 15_000;

  readonly activeSource = signal<StatusSource>('whatsapp');
  readonly hasAccess = signal<boolean>(false);
  readonly folderLabel = signal<string>('');
  readonly isLoading = signal<boolean>(false);
  readonly statuses = signal<WhatsAppStatusItem[]>([]);
  readonly savedStatuses = signal<WhatsAppStatusItem[]>([]);

  private readonly sourceCache = new Map<
    StatusSource,
    { granted: boolean; items: WhatsAppStatusItem[]; fetchedAt: number }
  >();
  private savedFetchedAt = 0;
  private refreshGeneration = 0;
  private hydrationToken = 0;

  private normalizeItem(raw: NativeStatusItem): WhatsAppStatusItem {
    const thumbPath = raw.thumbnailPath || '';
    const previewPath = raw.previewPath || thumbPath;
    return {
      id: raw.id,
      name: raw.name,
      uri: raw.uri,
      type: raw.type === 'image' ? 'image' : 'video',
      mimeType: raw.mimeType || (raw.type === 'image' ? 'image/jpeg' : 'video/mp4'),
      size: raw.size || 0,
      lastModified: raw.lastModified || 0,
      duration: raw.duration || 0,
      thumbnailPath: thumbPath,
      previewPath,
      thumbnailSrc: thumbPath ? Capacitor.convertFileSrc(thumbPath) : '',
      previewSrc: previewPath ? Capacitor.convertFileSrc(previewPath) : '',
      source: raw.source,
      isSaved: Boolean(raw.isSaved),
    };
  }

  async checkAccess(source: StatusSource = this.activeSource()): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      this.hasAccess.set(false);
      return false;
    }
    try {
      const res = await WhatsAppStatusNative.checkAccess({ source });
      this.hasAccess.set(Boolean(res?.granted));
      this.folderLabel.set(res?.folderLabel || '');
      return Boolean(res?.granted);
    } catch {
      this.hasAccess.set(false);
      return false;
    }
  }

  async requestAccess(source: StatusSource = this.activeSource()): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      const res = await WhatsAppStatusNative.requestAccess({ source });
      const granted = Boolean(res?.granted);
      this.hasAccess.set(granted);
      if (granted) {
        await this.refreshStatuses(source, true);
      }
      return granted;
    } catch {
      return false;
    }
  }

  async refreshStatuses(
    source: StatusSource = this.activeSource(),
    force = false,
    priorityTab: 'videos' | 'images' | 'saved' = 'videos'
  ): Promise<void> {
    const gen = ++this.refreshGeneration;
    this.activeSource.set(source);

    if (!Capacitor.isNativePlatform()) {
      this.hasAccess.set(false);
      this.statuses.set([]);
      this.savedStatuses.set([]);
      this.isLoading.set(false);
      return;
    }

    const cachedSource = this.sourceCache.get(source);
    const now = Date.now();
    if (cachedSource) {
      // Cache-first immediate display: zero spinner when switching tabs or returning from player
      this.hasAccess.set(cachedSource.granted);
      this.statuses.set(cachedSource.items);
      if (!force && now - cachedSource.fetchedAt < WhatsAppStatusService.SOURCE_COOLDOWN_MS) {
        this.isLoading.set(false);
        this.prioritizeThumbnails(priorityTab, source);
        return;
      }
    }

    // Only show blocking spinner if there are no cached statuses yet
    if (!cachedSource || cachedSource.items.length === 0) {
      this.isLoading.set(true);
    }

    try {
      const shouldFetchSaved =
        force || this.savedStatuses().length === 0 || now - this.savedFetchedAt > WhatsAppStatusService.SAVED_COOLDOWN_MS;

      const [liveRes, savedRes] = await Promise.all([
        WhatsAppStatusNative.listStatuses({ source }),
        shouldFetchSaved ? WhatsAppStatusNative.listSavedStatuses() : Promise.resolve(null),
      ]);

      if (gen !== this.refreshGeneration) return;

      const granted = Boolean(liveRes?.granted);
      const prevThumbById = new Map<string, WhatsAppStatusItem>();
      for (const old of cachedSource?.items || this.statuses()) {
        if (old.thumbnailSrc) {
          prevThumbById.set(old.id, old);
        }
      }

      const items = (liveRes?.items || []).map((raw) => {
        const normalized = this.normalizeItem(raw);
        if (!normalized.thumbnailSrc) {
          const prev = prevThumbById.get(normalized.id);
          if (prev) {
            normalized.thumbnailPath = prev.thumbnailPath;
            normalized.previewPath = prev.previewPath;
            normalized.thumbnailSrc = prev.thumbnailSrc;
            normalized.previewSrc = prev.previewSrc;
            if (!normalized.duration && prev.duration) {
              normalized.duration = prev.duration;
            }
          }
        }
        return normalized;
      });

      this.hasAccess.set(granted);
      this.folderLabel.set(liveRes?.folderLabel || '');
      this.statuses.set(items);
      this.sourceCache.set(source, { granted, items, fetchedAt: Date.now() });

      if (savedRes) {
        const savedPrevMap = new Map<string, WhatsAppStatusItem>();
        for (const s of this.savedStatuses()) {
          if (s.thumbnailSrc) savedPrevMap.set(s.id, s);
        }
        const savedItems = (savedRes.items || []).map((raw) => {
          const normalized = this.normalizeItem(raw);
          if (!normalized.thumbnailSrc) {
            const prev = savedPrevMap.get(normalized.id);
            if (prev) {
              normalized.thumbnailPath = prev.thumbnailPath;
              normalized.previewPath = prev.previewPath;
              normalized.thumbnailSrc = prev.thumbnailSrc;
              normalized.previewSrc = prev.previewSrc;
            }
          }
          return normalized;
        });
        this.savedStatuses.set(savedItems);
        this.savedFetchedAt = Date.now();
      }

      this.prioritizeThumbnails(priorityTab, source);
    } catch (err) {
      console.warn('WhatsAppStatusService refreshStatuses failed:', err);
    } finally {
      if (gen === this.refreshGeneration) {
        this.isLoading.set(false);
      }
    }
  }

  prioritizeThumbnails(
    tab: 'videos' | 'images' | 'saved',
    source: StatusSource = this.activeSource()
  ): void {
    if (!Capacitor.isNativePlatform()) return;
    const token = ++this.hydrationToken;
    const liveMissing = this.statuses().filter((i) => !i.thumbnailSrc);
    const savedMissing = this.savedStatuses().filter((i) => !i.thumbnailSrc);

    const ordered: Array<{ item: WhatsAppStatusItem; isSavedList: boolean }> = [];
    if (tab === 'saved') {
      for (const s of savedMissing) ordered.push({ item: s, isSavedList: true });
      for (const l of liveMissing) ordered.push({ item: l, isSavedList: false });
    } else {
      const targetType = tab === 'images' ? 'image' : 'video';
      const primary = liveMissing.filter((i) => i.type === targetType);
      const secondary = liveMissing.filter((i) => i.type !== targetType);
      for (const p of primary) ordered.push({ item: p, isSavedList: false });
      for (const s of secondary) ordered.push({ item: s, isSavedList: false });
      for (const sv of savedMissing) ordered.push({ item: sv, isSavedList: true });
    }

    if (ordered.length > 0) {
      void this.runHydrationWorkers(ordered, source, token);
    }
  }

  private async runHydrationWorkers(
    queue: Array<{ item: WhatsAppStatusItem; isSavedList: boolean }>,
    source: StatusSource,
    token: number
  ): Promise<void> {
    const liveUpdates = new Map<string, { thumbPath: string; previewPath: string; duration: number }>();
    const savedUpdates = new Map<string, { thumbPath: string; previewPath: string; duration: number }>();

    const flush = () => {
      if (token !== this.hydrationToken) return;
      if (liveUpdates.size > 0) {
        const batch = new Map(liveUpdates);
        liveUpdates.clear();
        if (this.activeSource() === source) {
          this.statuses.update((list) =>
            list.map((entry) => {
              const u = batch.get(entry.id);
              if (!u) return entry;
              return {
                ...entry,
                thumbnailPath: u.thumbPath,
                previewPath: u.previewPath,
                thumbnailSrc: Capacitor.convertFileSrc(u.thumbPath),
                previewSrc: Capacitor.convertFileSrc(u.previewPath),
                duration: u.duration > 0 ? u.duration : entry.duration,
              };
            })
          );
          const curCached = this.sourceCache.get(source);
          if (curCached) {
            this.sourceCache.set(source, { ...curCached, items: this.statuses() });
          }
        }
      }
      if (savedUpdates.size > 0) {
        const batch = new Map(savedUpdates);
        savedUpdates.clear();
        this.savedStatuses.update((list) =>
          list.map((entry) => {
            const u = batch.get(entry.id);
            if (!u) return entry;
            return {
              ...entry,
              thumbnailPath: u.thumbPath,
              previewPath: u.previewPath,
              thumbnailSrc: Capacitor.convertFileSrc(u.thumbPath),
              previewSrc: Capacitor.convertFileSrc(u.previewPath),
              duration: u.duration > 0 ? u.duration : entry.duration,
            };
          })
        );
      }
    };

    let idx = 0;
    const workerCount = Math.min(4, queue.length);
    const worker = async () => {
      while (idx < queue.length && token === this.hydrationToken) {
        const task = queue[idx++];
        try {
          const res = await WhatsAppStatusNative.getStatusThumbnail({
            id: task.item.id,
            uri: task.item.uri,
            mimeType: task.item.mimeType,
            name: task.item.name,
          });
          if (token !== this.hydrationToken) return;
          if (res?.thumbnailPath) {
            const payload = {
              thumbPath: res.thumbnailPath,
              previewPath: res.previewPath || res.thumbnailPath,
              duration: typeof res.duration === 'number' ? res.duration : 0,
            };
            if (task.isSavedList) {
              savedUpdates.set(task.item.id, payload);
            } else {
              liveUpdates.set(task.item.id, payload);
            }
            if (liveUpdates.size + savedUpdates.size >= 4) {
              flush();
            }
          }
        } catch {
          // Ignore single-item thumbnail failure
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    flush();
  }

  async saveStatus(item: WhatsAppStatusItem): Promise<{ success: boolean; alreadySaved?: boolean }> {
    if (!Capacitor.isNativePlatform()) {
      return { success: false };
    }
    const res = await WhatsAppStatusNative.saveStatus({
      uri: item.uri,
      name: item.name,
      mimeType: item.mimeType,
    });
    if (res?.success) {
      this.statuses.update((list) =>
        list.map((entry) => (entry.id === item.id || entry.name === item.name ? { ...entry, isSaved: true } : entry))
      );
      const cached = this.sourceCache.get(this.activeSource());
      if (cached) {
        this.sourceCache.set(this.activeSource(), { ...cached, items: this.statuses() });
      }
      if (!res.alreadySaved && res.savedUri) {
        const newSaved: WhatsAppStatusItem = {
          ...item,
          id: res.savedId || `saved_${item.id}`,
          uri: res.savedUri,
          name: res.name || item.name,
          mimeType: res.mimeType || item.mimeType,
          lastModified: Date.now(),
          isSaved: true,
        };
        this.savedStatuses.update((list) => [newSaved, ...list.filter((s) => s.uri !== res.savedUri)]);
      }
    }
    return { success: Boolean(res?.success), alreadySaved: res?.alreadySaved };
  }

  async deleteSaved(item: WhatsAppStatusItem): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    const res = await WhatsAppStatusNative.deleteSavedStatus({ uri: item.uri });
    if (res?.success) {
      this.savedStatuses.update((list) => list.filter((s) => s.id !== item.id && s.uri !== item.uri));
      this.statuses.update((list) =>
        list.map((s) => (s.name === item.name ? { ...s, isSaved: false } : s))
      );
    }
    return Boolean(res?.success);
  }

  async openAppSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await WhatsAppStatusNative.openAppSettings();
    } catch { }
  }

  async shareStatus(item: WhatsAppStatusItem): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    const res = await WhatsAppStatusNative.shareStatus({
      uri: item.uri,
      previewPath: item.previewPath,
      mimeType: item.mimeType,
      title: 'Share Status',
    });
    return Boolean(res?.success);
  }
}
