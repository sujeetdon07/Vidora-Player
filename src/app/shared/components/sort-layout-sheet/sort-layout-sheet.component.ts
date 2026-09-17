import { Component, inject, signal, effect, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  SortLayoutService,
  ViewMode,
  LayoutMode,
  SortCriterion,
  SortDirection,
  FieldBadgesConfig,
  AdvancedSortConfig,
} from '../../../core/services/sort-layout';
import { TranslationService } from '../../../core/services/translation';
import { AdMobService } from '../../../core/services/admob';
import { VidoraIconComponent } from '../vidora-icon';

@Component({
  selector: 'app-sort-layout-sheet',
  standalone: true,
  imports: [CommonModule, VidoraIconComponent],
  templateUrl: './sort-layout-sheet.component.html',
  styleUrl: './sort-layout-sheet.component.scss',
})
export class SortLayoutSheetComponent implements OnDestroy {
  readonly sortLayout = inject(SortLayoutService);
  private readonly translationService = inject(TranslationService);
  private readonly admobService = inject(AdMobService);

  t(key: string, defaultText?: string): string {
    return this.translationService.translate(key, defaultText);
  }

  // Accordion Expand/Collapse States
  readonly fieldsExpanded = signal(true);
  readonly advancedExpanded = signal(false);

  // Local working copy (allows Cancel or Done)
  readonly tempViewMode = signal<ViewMode>('all-folders');
  readonly tempLayoutMode = signal<LayoutMode>('list');
  readonly tempSortBy = signal<SortCriterion>('date');
  readonly tempSortDirection = signal<SortDirection>('desc');
  readonly tempFields = signal<FieldBadgesConfig>({
    duration: true,
    fileSize: true,
    resolution: true,
    subtitleTag: true,
    newAlertBadge: true,
    frameRate: true,
    format: true,
    folderPath: false,
    progressBar: true,
  });
  readonly tempAdvanced = signal<AdvancedSortConfig>({
    naturalSort: true,
    caseInsensitive: true,
    foldersOnTop: true,
    showHidden: false,
    thumbnailPreviews: true,
  });

  constructor() {
    effect(() => {
      const open = this.sortLayout.isModalOpen();
      this.admobService.setOverlayActive('sort-layout-sheet', open);
      if (open) {
        this.resetFromService();
      }
    }, { allowSignalWrites: true });
  }

  ngOnDestroy(): void {
    this.admobService.setOverlayActive('sort-layout-sheet', false);
  }

  resetFromService(): void {
    const cfg = this.sortLayout.config();
    this.tempViewMode.set(cfg.viewMode);
    this.tempLayoutMode.set(cfg.layoutMode);
    this.tempSortBy.set(cfg.sortBy);
    this.tempSortDirection.set(cfg.sortDirection);
    this.tempFields.set({ ...cfg.fields });
    this.tempAdvanced.set({ ...cfg.advanced });
  }

  toggleFieldsSection(): void {
    this.fieldsExpanded.update((v) => !v);
  }

  toggleAdvancedSection(): void {
    this.advancedExpanded.update((v) => !v);
  }

  setViewMode(mode: ViewMode): void {
    this.tempViewMode.set(mode);
  }

  setLayoutMode(layout: LayoutMode): void {
    this.tempLayoutMode.set(layout);
  }

  setSortBy(sort: SortCriterion): void {
    this.tempSortBy.set(sort);
  }

  setSortDirection(dir: SortDirection): void {
    this.tempSortDirection.set(dir);
  }

  toggleField(field: keyof FieldBadgesConfig): void {
    this.tempFields.update((f) => ({
      ...f,
      [field]: !f[field],
    }));
  }

  toggleAdvanced(key: keyof AdvancedSortConfig): void {
    this.tempAdvanced.update((a) => ({
      ...a,
      [key]: !a[key],
    }));
  }

  onCancel(): void {
    this.resetFromService();
    this.sortLayout.closeModal();
  }

  onDone(): void {
    this.sortLayout.updateConfig({
      viewMode: this.tempViewMode(),
      layoutMode: this.tempLayoutMode(),
      sortBy: this.tempSortBy(),
      sortDirection: this.tempSortDirection(),
      fields: this.tempFields(),
      advanced: this.tempAdvanced(),
    });
    this.sortLayout.closeModal();
  }
}
