import { Injectable, signal, computed } from '@angular/core';

export type ViewMode = 'all-folders' | 'files' | 'folders';
export type LayoutMode = 'list' | 'grid';
export type SortCriterion =
  | 'title'
  | 'date'
  | 'playedTime'
  | 'status'
  | 'length'
  | 'size'
  | 'resolution'
  | 'path'
  | 'frameRate'
  | 'type';
export type SortDirection = 'asc' | 'desc';

export interface FieldBadgesConfig {
  duration: boolean;
  fileSize: boolean;
  resolution: boolean;
  subtitleTag: boolean;
  newAlertBadge: boolean;
  frameRate: boolean;
  format: boolean;
  folderPath: boolean;
  progressBar: boolean;
}

export interface AdvancedSortConfig {
  naturalSort: boolean;
  caseInsensitive: boolean;
  foldersOnTop: boolean;
  showHidden: boolean;
  thumbnailPreviews: boolean;
}

export interface SortLayoutConfig {
  viewMode: ViewMode;
  layoutMode: LayoutMode;
  sortBy: SortCriterion;
  sortDirection: SortDirection;
  fields: FieldBadgesConfig;
  advanced: AdvancedSortConfig;
}

const STORAGE_KEY = 'vidora-sort-layout-config-v2';
const LEGACY_STORAGE_KEY = 'vidora-sort-layout-config-v1';

const DEFAULT_CONFIG: SortLayoutConfig = {
  viewMode: 'all-folders',
  layoutMode: 'list',
  sortBy: 'date',
  sortDirection: 'desc',
  fields: {
    duration: true,
    fileSize: true,
    resolution: true,
    subtitleTag: true,
    newAlertBadge: true,
    frameRate: true,
    format: true,
    folderPath: false,
    progressBar: true,
  },
  advanced: {
    naturalSort: true,
    caseInsensitive: true,
    foldersOnTop: true,
    showHidden: false,
    thumbnailPreviews: true,
  },
};

@Injectable({
  providedIn: 'root',
})
export class SortLayoutService {
  private readonly configSignal = signal<SortLayoutConfig>(this.loadConfig());

  readonly config = this.configSignal.asReadonly();
  readonly viewMode = computed(() => this.configSignal().viewMode);
  readonly layoutMode = computed(() => this.configSignal().layoutMode);
  readonly sortBy = computed(() => this.configSignal().sortBy);
  readonly sortDirection = computed(() => this.configSignal().sortDirection);
  readonly fields = computed(() => this.configSignal().fields);
  readonly advanced = computed(() => this.configSignal().advanced);

  // Modal Open State
  readonly isModalOpen = signal(false);

  openModal(): void {
    this.isModalOpen.set(true);
  }

  closeModal(): void {
    this.isModalOpen.set(false);
  }

  updateConfig(updates: Partial<SortLayoutConfig>): void {
    this.configSignal.update((current) => {
      const next: SortLayoutConfig = {
        ...current,
        ...updates,
        fields: {
          ...current.fields,
          ...(updates.fields || {}),
        },
        advanced: {
          ...current.advanced,
          ...(updates.advanced || {}),
        },
      };
      this.saveConfig(next);
      return next;
    });
  }

  setViewMode(mode: ViewMode): void {
    this.updateConfig({ viewMode: mode });
  }

  setLayoutMode(layout: LayoutMode): void {
    this.updateConfig({ layoutMode: layout });
  }

  setSortBy(sort: SortCriterion): void {
    this.updateConfig({ sortBy: sort });
  }

  setSortDirection(dir: SortDirection): void {
    this.updateConfig({ sortDirection: dir });
  }

  toggleField(fieldKey: keyof FieldBadgesConfig): void {
    const curr = this.configSignal().fields;
    this.updateConfig({
      fields: {
        ...curr,
        [fieldKey]: !curr[fieldKey],
      },
    });
  }

  toggleAdvanced(advancedKey: keyof AdvancedSortConfig): void {
    const curr = this.configSignal().advanced;
    this.updateConfig({
      advanced: {
        ...curr,
        [advancedKey]: !curr[advancedKey],
      },
    });
  }

  private loadConfig(): SortLayoutConfig {
    try {
      if (typeof localStorage === 'undefined') return DEFAULT_CONFIG;
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          ...DEFAULT_CONFIG,
          ...parsed,
          fields: { ...DEFAULT_CONFIG.fields, ...(parsed.fields || {}) },
          advanced: { ...DEFAULT_CONFIG.advanced, ...(parsed.advanced || {}) },
        };
      }

      // Seamless migration from v1 if present
      const legacyStored = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyStored) {
        try {
          const legacy = JSON.parse(legacyStored);
          const migrated: SortLayoutConfig = {
            ...DEFAULT_CONFIG,
            viewMode: legacy.viewMode || DEFAULT_CONFIG.viewMode,
            layoutMode: legacy.layoutMode || DEFAULT_CONFIG.layoutMode,
            // If legacy had the old default ('title' asc), adopt new default ('date' desc); keep custom non-default sorts
            sortBy: legacy.sortBy === 'title' && legacy.sortDirection === 'asc' ? 'date' : (legacy.sortBy || 'date'),
            sortDirection: legacy.sortBy === 'title' && legacy.sortDirection === 'asc' ? 'desc' : (legacy.sortDirection || 'desc'),
            fields: { ...DEFAULT_CONFIG.fields, ...(legacy.fields || {}) },
            advanced: { ...DEFAULT_CONFIG.advanced, ...(legacy.advanced || {}) },
          };
          this.saveConfig(migrated);
          return migrated;
        } catch {
          // Ignore legacy parse error
        }
      }

      return DEFAULT_CONFIG;
    } catch {
      return DEFAULT_CONFIG;
    }
  }

  private saveConfig(config: SortLayoutConfig): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (e) {
      console.warn('Failed to save sort/layout preferences', e);
    }
  }
}
