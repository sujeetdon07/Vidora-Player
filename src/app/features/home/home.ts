import { Component, computed, effect, inject, signal, OnInit, OnDestroy, ViewChild, ElementRef, AfterViewInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { LibraryService, stripVideoExtension } from '../../core/services/library';
import { PlayerService } from '../../core/services/player';
import { VideoStateService } from '../../core/services/video-state';
import { NavigationService } from '../../core/services/navigation';
import { HistoryService, HistoryItem } from '../../core/services/history';
import { PlaylistService, Playlist, FAVORITES_PLAYLIST_ID } from '../../core/services/playlist';
import { SettingsService, PlayerSettings } from '../../core/services/settings';
import { ThemeService } from '../../core/services/theme';
import { SortLayoutService } from '../../core/services/sort-layout';
import { TranslationService, SUPPORTED_LANGUAGES, SupportedLanguage } from '../../core/services/translation';
import { Video } from '../../core/models/video';
import { SortLayoutSheetComponent } from '../../shared/components/sort-layout-sheet/sort-layout-sheet.component';
import { VidoraIconComponent } from '../../shared/components/vidora-icon';
import { NativeAdCardComponent } from '../../shared/components/native-ad-card/native-ad-card.component';
import { AppBottomNavComponent } from '../../shared/components/app-bottom-nav/app-bottom-nav.component';
import { AdMobService } from '../../core/services/admob';
import { RecycleBinService } from '../../core/services/recycle-bin';
import { VaultService } from '../../core/services/vault';
import { FeedbackService } from '../../core/services/feedback';
import { ProblemReportService } from '../../core/services/problem-report';
import { AppInfoService } from '../../core/services/app-info';
import { MusicPlayerService } from '../../core/services/music-player.service';

export interface AppLanguageItem {
  code: string;
  name: string;
  nativeName: string;
  flag: string;
}

export const APP_MODAL_LANGUAGES: AppLanguageItem[] = SUPPORTED_LANGUAGES;

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, FormsModule, SortLayoutSheetComponent, VidoraIconComponent, NativeAdCardComponent, AppBottomNavComponent],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnInit, OnDestroy, AfterViewInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly libraryService = inject(LibraryService);
  private readonly playerService = inject(PlayerService);
  private readonly videoState = inject(VideoStateService);
  private readonly navService = inject(NavigationService);
  private readonly historyService = inject(HistoryService);
  private readonly playlistService = inject(PlaylistService);
  private readonly settingsService = inject(SettingsService);
  private readonly feedbackService = inject(FeedbackService);
  private readonly problemReportService = inject(ProblemReportService);
  readonly appInfoService = inject(AppInfoService);
  readonly themeService = inject(ThemeService);
  readonly sortLayout = inject(SortLayoutService);
  readonly translationService = inject(TranslationService);
  readonly admobService = inject(AdMobService);
  readonly musicService = inject(MusicPlayerService);

  private readonly navCleanups: (() => void)[] = [];

  readonly videos = this.libraryService.libraryVideos;
  readonly history = this.historyService.history;
  readonly playlists = this.playlistService.playlists;
  readonly favorites = this.playlistService.favorites;
  readonly settings = this.settingsService.settings;
  readonly isCurrentlyPlaying = this.playerService.isPlaying;

  // View state signals
  readonly searchActive = signal(false);
  readonly searchQuery = signal('');
  readonly settingsActive = signal(false);
  readonly playlistsActive = signal(false);
  readonly selectedFolder = signal<string | null>(null);
  readonly sortDropdownOpen = signal(false);

  // View references for scroll restoration
  @ViewChild('settingsScrollContent') settingsScrollContent?: ElementRef<HTMLDivElement>;
  @ViewChild('contentPanel') contentPanel?: ElementRef<HTMLElement>;

  private savedSettingsScrollTop = 0;
  private savedPrivacyScrollTop = 0;
  private modalParent: string | null = null;

  // Modals inside drawer state
  readonly activeSettingModal = signal<string | null>(null);
  readonly toastMessage = signal<string | null>(null);

  // Preferences toggles state
  readonly notifLockScreen = signal(true);
  readonly notifScanAlerts = signal(true);
  readonly notifBackground = signal(true);
  readonly notifResumeReminders = signal(true);
  readonly notifHeadset = signal(false);
  readonly notifRecommendations = signal(false);

  // Privacy State
  readonly privacyIncognito = signal(false);
  readonly privacyDiagnostics = signal(true);
  readonly privacyAutoPurge = signal(false);

  // Vault State
  readonly vaultService = inject(VaultService);
  readonly changePinModalActive = signal(false);
  readonly changePinOld = signal('');
  readonly changePinNew = signal('');
  readonly changePinConfirm = signal('');
  readonly changePinError = signal<string | null>(null);
  readonly isChangingPin = signal(false);

  // Recycle Bin State
  readonly recycleBinService = inject(RecycleBinService);
  readonly recycleBinVideos = computed(() => this.recycleBinService.trashedVideos().map((t) => t.video));
  readonly recycleBinCount = this.recycleBinService.totalTrashedCount;

  // Active Playlist Drilldown & Video Selection State
  readonly activePlaylist = signal<Playlist | null>(null);
  readonly currentPlaylistVideos = computed<Video[]>(() => {
    const pl = this.activePlaylist();
    if (!pl) return [];
    if (pl.id === FAVORITES_PLAYLIST_ID) {
      return this.favorites();
    }
    const live = this.playlists().find((p) => p.id === pl.id);
    return live ? live.videos : pl.videos;
  });
  readonly isFavoritesPlaylistActive = computed(() => this.activePlaylist()?.id === FAVORITES_PLAYLIST_ID);

  readonly playlistSelectionMode = signal(false);
  readonly selectedPlaylistVideoIds = signal<Set<string>>(new Set());
  readonly playlistSelectionMenuOpen = signal(false);
  readonly selectedPlaylistVideos = computed<Video[]>(() => {
    const ids = this.selectedPlaylistVideoIds();
    return this.currentPlaylistVideos().filter((v) => ids.has(v.id));
  });
  readonly selectedPlaylistCount = computed(() => this.selectedPlaylistVideoIds().size);
  readonly isAllPlaylistSelected = computed(() => {
    const total = this.currentPlaylistVideos().length;
    return total > 0 && this.selectedPlaylistVideoIds().size === total;
  });

  private playlistLongPressTimer: any = null;
  private playlistTouchStartX = 0;
  private playlistTouchStartY = 0;
  private lastPlaylistLongPressTimestamp = 0;

  readonly playlistContextMenuVideo = signal<Video | null>(null);
  readonly playlistInfoVideo = signal<Video | null>(null);
  readonly playlistRenameVideo = signal<Video | null>(null);
  readonly playlistRenameInput = signal('');
  readonly playlistDeleteVideo = signal<Video | null>(null);
  readonly playlistBatchDelete = signal(false);
  readonly playlistDeleteStep = signal<'options' | 'confirm'>('options');
  readonly playlistDeleteMode = signal<'recycle' | 'permanent'>('recycle');

  // =========================================================
  // FOLDER MULTI-SELECT & BOTTOM TOOLS STATE
  // =========================================================
  readonly folderSelectionMode = signal(false);
  readonly selectedFolderNames = signal<Set<string>>(new Set());
  readonly selectedFolderCount = computed(() => this.selectedFolderNames().size);
  readonly isAllFoldersSelected = computed(() => {
    const total = this.folders().length;
    return total > 0 && this.selectedFolderCount() === total;
  });
  readonly selectedFolderVideos = computed<Video[]>(() => {
    const names = this.selectedFolderNames();
    return this.videos().filter((v) => names.has(v.folderName || 'Other'));
  });
  readonly selectedFolderVideosCount = computed(() => this.selectedFolderVideos().length);
  readonly selectedFolderTotalSize = computed(() => {
    return this.selectedFolderVideos().reduce((acc, v) => acc + (v.size || 0), 0);
  });

  // Available target folders for Move & Copy (excluding currently selected folders)
  readonly availableTargetFolders = computed<string[]>(() => {
    const selected = this.selectedFolderNames();
    return this.folders()
      .map((f) => f.name)
      .filter((name) => !selected.has(name));
  });

  private folderTouchStartX = 0;
  private folderTouchStartY = 0;
  private folderLongPressTimer: any = null;
  private lastFolderLongPressTimestamp = 0;

  // Folder Quick Tool Modals State
  readonly folderMoveModalOpen = signal(false);
  readonly folderCopyModalOpen = signal(false);
  readonly folderPlaylistModalOpen = signal(false);
  readonly folderRenameModalOpen = signal(false);
  readonly folderRenameInput = signal('');
  readonly folderDeleteModalOpen = signal(false);
  readonly folderDeleteStep = signal<'options' | 'confirm'>('options');
  readonly folderDeleteMode = signal<'recycle' | 'permanent'>('recycle');
  readonly showNewFolderInput = signal(false);
  readonly newFolderInputName = signal('');
  readonly folderPlaylistNewName = signal('');
  readonly showNewPlaylistPrompt = signal(false);

  // Synchronize all overlay states with AdMobService to immediately hide native ads behind modals / drawers
  readonly isAnyHomeOverlayOpen = computed(() => {
    return (
      this.searchActive() ||
      this.playlistsActive() ||
      this.settingsActive() ||
      this.sortLayout.isModalOpen() ||
      this.changePinModalActive() ||
      this.folderMoveModalOpen() ||
      this.folderCopyModalOpen() ||
      this.folderPlaylistModalOpen() ||
      this.folderRenameModalOpen() ||
      this.folderDeleteModalOpen() ||
      this.showNewFolderInput() ||
      this.showNewPlaylistPrompt() ||
      this.activeSettingModal() !== null ||
      this.playlistContextMenuVideo() !== null ||
      this.playlistInfoVideo() !== null ||
      this.playlistRenameVideo() !== null ||
      this.playlistDeleteVideo() !== null ||
      this.playlistSelectionMenuOpen()
    );
  });

  constructor() {
    effect(() => {
      const isOverlayOpen = this.isAnyHomeOverlayOpen();
      this.admobService.setOverlayActive('home-overlays', isOverlayOpen);
    }, { allowSignalWrites: true });

    effect(() => {
      this.musicService.setMiniPlayerSuppressed('home-folder-select', this.folderSelectionMode());
    });
  }

  // FAQ State (Screenshot Spec)
  readonly faqSearchQuery = signal<string>('');
  readonly expandedFaqId = signal<string | null>(null);
  readonly faqList = [
    {
      id: 'formats',
      question: 'Which video formats are supported?',
      answer: 'VidoVista supports all major media formats including MP4, MKV, AVI, MOV, FLV, WebM, TS, 3GP, and WMV. Supported audio codecs include AAC, AC3 (Dolby Digital), EAC3, DTS, MP3, FLAC, and Opus with hardware acceleration.'
    },
    {
      id: 'unable_to_play',
      question: 'What does "Unable to play this video" mean?',
      answer: 'This usually occurs if the video file is corrupted, the codec is unsupported by your device hardware chip, or storage permission was revoked. Try switching decoder between Hardware (HW) and Software (SW) in playback settings.'
    },
    {
      id: 'subtitles',
      question: 'How do I customize subtitles?',
      answer: 'During playback, tap the Subtitles icon in the player controls. You can select embedded tracks, load external (.srt, .vtt, .ass) files, and customize font size, text color, background, and timing offset sync.'
    },
    {
      id: 'gestures',
      question: 'How do gesture controls work?',
      answer: 'Swipe up/down on the left side to adjust screen brightness; swipe up/down on the right side for volume; pinch outward/inward to zoom up to 400%; drag horizontally to seek; double-tap left/right to skip 10s; and long-press for 2.0x quick fast-forward.'
    },
    {
      id: 'pip',
      question: 'How does Picture-in-Picture (PiP) work?',
      answer: 'While playing a video, tap the PiP icon in the top bar or press the Home button on your device. The video will shrink into a floating overlay window, allowing you to multitask while watching.'
    },
    {
      id: 'server_upload',
      question: 'Are my personal videos uploaded to any server?',
      answer: 'VidoVista operates as a local-first media player. Your personal videos, audio files, media library, and playback history remain strictly on your local device storage and are never uploaded to or hosted on any external server.'
    },
    {
      id: 'vault',
      question: 'How does the Secure Video Vault work?',
      answer: 'The Secure Video Vault isolates sensitive media in a hidden protected directory (.vidora_vault) behind device biometric authentication (fingerprint) or your custom 4-digit PIN. Vault files are hidden from external media scanners and galleries.'
    },
    {
      id: 'background_play',
      question: 'Can I listen to video audio in the background?',
      answer: 'Yes. VidoVista supports background audio playback. When enabled in Player Settings or quick tools, audio continues playing seamlessly when you lock your phone or switch to other applications.'
    },
    {
      id: 'audio_sync',
      question: 'How do I fix audio out of sync with video?',
      answer: 'Tap the Audio settings icon during playback and use the "Audio Sync Delay" adjustment slider (+/- milliseconds) to bring audio and dialogue back into perfect synchronization with video.'
    },
    {
      id: 'music_player',
      question: 'How does the offline Music Player work?',
      answer: 'Tap Music in the bottom navigation bar to browse Songs, Folders, Albums, Artists, and Favorites with horizontal swipe navigation. Music continues playing in the background with notification controls, sleep timer, playback speed, and a mini-player bar across Music and Home.'
    },
    {
      id: 'status_saver',
      question: 'How do I save WhatsApp & Business statuses?',
      answer: 'Tap Status Saver in the bottom navigation bar, choose WA or Business, and tap Allow Folder Access to pick the ".Statuses" directory (tap the 3-dots menu -> Show hidden files if hidden). Swipe between Videos, Photos, and Saved tabs and tap Download to export to Chaupal Statuses.'
    }
  ];

  readonly filteredFaqs = computed(() => {
    const q = this.faqSearchQuery().toLowerCase().trim();
    if (!q) return this.faqList;
    return this.faqList.filter(f =>
      f.question.toLowerCase().includes(q) ||
      f.answer.toLowerCase().includes(q)
    );
  });

  // Open Source Licenses State (Interactive Metadata Drawer)
  readonly licenseSearchQuery = signal<string>('');
  readonly expandedLicenseId = signal<string | null>('media3');
  readonly openSourceLicenses = [
    {
      id: 'media3',
      name: 'AndroidX Media3 (ExoPlayer)',
      license: 'Apache 2.0 License • v1.8.0',
      description: 'High-performance hardware-accelerated media playback engine, container extractors, and HLS/DASH/RTSP streaming core.',
      drawerText: 'Licensed under the Apache 2.0 License. ExoPlayer core, extractors, UI components, and media datasources maintained by the Android Open Source Project:',
      url: 'https://github.com/androidx/media'
    },
    {
      id: 'capacitor',
      name: 'Capacitor Core & Android',
      license: 'MIT License • v8.5.0',
      description: 'Cross-platform native bridge runtime interfacing web application logic with native Android Java APIs.',
      drawerText: 'Licensed under the MIT License by Ionic Team. Full bridge architecture and native plugin system available at:',
      url: 'https://github.com/ionic-team/capacitor'
    },
    {
      id: 'angular',
      name: 'Angular Framework',
      license: 'MIT License • v21.2.0',
      description: 'Standalone component architecture, reactive signals, zoneless change detection, and high-performance UI rendering.',
      drawerText: 'Licensed under the MIT License by Google LLC. Full source code, reactive signals, and compiler implementation at:',
      url: 'https://github.com/angular/angular'
    },
    {
      id: 'ionic',
      name: 'Ionic Angular Components',
      license: 'MIT License • v9.0.0',
      description: 'Mobile application interface primitives, layout utilities, and platform gesture helpers.',
      drawerText: 'Licensed under the MIT License by Ionic Team. Official Angular components for mobile cross-platform applications:',
      url: 'https://github.com/ionic-team/ionic-framework'
    },
    {
      id: 'rxjs',
      name: 'RxJS (Reactive Extensions)',
      license: 'Apache 2.0 License • v7.8.0',
      description: 'Reactive asynchronous event streaming library powering observable pipelines and reactive state management.',
      drawerText: 'Licensed under the Apache 2.0 License. Asynchronous programming observables and stream operators available at:',
      url: 'https://github.com/ReactiveX/rxjs'
    },
    {
      id: 'fonts',
      name: 'Google Fonts (Roboto Typography)',
      license: 'SIL Open Font License 1.1 • v3.0',
      description: 'Clean, modern geometric sans-serif typeface designed for optimal readability across mobile screen densities.',
      drawerText: 'Typography font files licensed under the SIL Open Font License, Version 1.1 by Google LLC:',
      url: 'https://github.com/googlefonts/roboto'
    },
    {
      id: 'filepicker',
      name: 'CapAwesome File Picker',
      license: 'MIT License • v8.0.4',
      description: 'Native storage and document picker plugin enabling secure local Android file selection.',
      drawerText: 'Licensed under the MIT License. Secure local Android storage access and document picker bindings by CapAwesome Team:',
      url: 'https://github.com/capawesome-team/capacitor-plugins'
    },
    {
      id: 'admob',
      name: 'Capacitor Community AdMob',
      license: 'MIT License • v8.1.0',
      description: 'Google Play Services AdMob integration bridge for native ad cards, banners, and consent management.',
      drawerText: 'Licensed under the MIT License. Official Capacitor Community plugin repository available at:',
      url: 'https://github.com/capacitor-community/admob'
    },
    {
      id: 'biometric',
      name: 'AndroidX Biometric Security',
      license: 'Apache 2.0 License • v1.1.0',
      description: 'Android biometric authentication prompt library powering fingerprint and device credential verification for Secure Video Vault.',
      drawerText: 'Licensed under the Apache 2.0 License by Google LLC. Part of the Android Jetpack security library suite:',
      url: 'https://developer.android.com/jetpack/androidx/releases/biometric'
    },
    {
      id: 'cap-filesystem',
      name: 'Capacitor Filesystem Plugin',
      license: 'MIT License • v8.1.3',
      description: 'Cross-platform file system API powering local file operations, directory traversal, and safe Recycle Bin staging.',
      drawerText: 'Licensed under the MIT License by Ionic Team. Native file system operations for mobile applications:',
      url: 'https://github.com/ionic-team/capacitor-plugins'
    },
    {
      id: 'cap-share',
      name: 'Capacitor Share Plugin',
      license: 'MIT License • v8.0.1',
      description: 'Native Android sharing intent bridge supporting secure media sharing via Android FileProvider.',
      drawerText: 'Licensed under the MIT License by Ionic Team. Cross-platform sharing capabilities for mobile platforms:',
      url: 'https://github.com/ionic-team/capacitor-plugins'
    },
    {
      id: 'cap-app',
      name: 'Capacitor App Plugin',
      license: 'MIT License • v8.1.1',
      description: 'Native application lifecycle manager handling hardware back buttons, state preservation, and pause/resume events.',
      drawerText: 'Licensed under the MIT License by Ionic Team. Core application lifecycle management library:',
      url: 'https://github.com/ionic-team/capacitor-plugins'
    },
    {
      id: 'cap-media',
      name: 'Capacitor Community Media',
      license: 'MIT License • v9.1.0',
      description: 'Native Android MediaStore discovery and photo/video album queries across device storage volumes.',
      drawerText: 'Licensed under the MIT License. Capacitor Community media discovery plugin available at:',
      url: 'https://github.com/capacitor-community/media'
    },
    {
      id: 'firebase',
      name: 'Google Firebase Android SDKs',
      license: 'Apache 2.0 License • v34.18.0',
      description: 'Firebase Authentication and Cloud Firestore client libraries for encrypted user feedback and anonymous problem reporting.',
      drawerText: 'Licensed under the Apache 2.0 License by Google LLC. Official Firebase Android SDK repository:',
      url: 'https://github.com/firebase/firebase-android-sdk'
    }
  ];

  readonly filteredLicenses = computed(() => {
    const q = this.licenseSearchQuery().toLowerCase().trim();
    if (!q) return this.openSourceLicenses;
    return this.openSourceLicenses.filter(item =>
      item.name.toLowerCase().includes(q) ||
      item.license.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
    );
  });

  toggleLicenseDrawer(id: string): void {
    this.expandedLicenseId.update(curr => curr === id ? null : id);
  }

  // Feedback State
  readonly feedbackRating = signal(5);
  readonly feedbackReaction = signal<'love' | 'good' | 'okay' | 'needs_work'>('love');
  readonly feedbackCategory = signal('✨ Feature Request');
  readonly feedbackText = signal('');
  readonly isSubmittingFeedback = signal(false);

  // Report Problem State (Screenshot Spec)
  readonly problemTypes = [
    { id: 'video', icon: '🎬', label: 'Video not playing' },
    { id: 'audio', icon: '🎧', label: 'Audio problem' },
    { id: 'subtitle', icon: '💬', label: 'Subtitle problem' },
    { id: 'crash', icon: '⚠️', label: 'App crash / closes' },
    { id: 'perf', icon: '⚡', label: 'Performance / lag' },
    { id: 'ui', icon: '📱', label: 'UI problem' },
    { id: 'other', icon: '💡', label: 'Other' }
  ];
  readonly selectedProblemType = signal<string>('');
  readonly problemTypeDropdownOpen = signal<boolean>(false);
  readonly problemDescription = signal<string>('');
  readonly includeAnonymousLogs = signal<boolean>(true);
  readonly isSubmittingProblemReport = signal(false);

  // Rating State
  readonly userStarRating = signal(5);

  // App Language Modal State
  readonly appLanguages = SUPPORTED_LANGUAGES;
  readonly selectedLanguageCode = signal<SupportedLanguage>(this.translationService.currentLanguage() || 'en');

  t(key: string, defaultText?: string): string {
    return this.translationService.translate(key, defaultText);
  }

  // Playlists Panel State
  readonly newPlaylistName = signal('');

  private backListener: any = null;

  // Continue Watching list (not finished)
  readonly continueWatching = computed(() => {
    return this.history().filter(item => !item.finished).slice(0, 5);
  });

  readonly continueWatchingSingle = computed(() => {
    const list = this.history().filter(item => !item.finished);
    return list.length ? list[0] : null;
  });

  // Last played video left unfinished (for Continue Watch Floating Action Button)
  readonly lastPlayedUnfinishedVideo = computed(() => {
    const item = this.continueWatchingSingle();
    if (item && item.lastPosition > 0) {
      return item;
    }
    // Also check any unfinished history item with positive position
    const anyUnfinished = this.history().find(h => !h.finished && h.lastPosition > 0);
    if (anyUnfinished) {
      return anyUnfinished;
    }
    // Fallback: check session storage from videoState in case user watched without finishing
    const session = this.videoState.restoreSession();
    if (session && session.video) {
      const hist = this.history().find(h => h.videoId === session.video.id);
      if (!hist || !hist.finished) {
        return {
          videoId: session.video.id,
          title: session.video.title,
          src: session.video.src,
          thumbnail: session.video.thumbnail,
          duration: session.video.duration || 0,
          size: session.video.size,
          folderName: session.video.folderName,
          lastPosition: session.lastSavedPosition || 0,
          watchedPercentage: 0,
          remainingTime: 0,
          timestamp: session.timestamp,
          finished: false
        } as HistoryItem;
      }
    }
    return null;
  });

  readonly lastPlayedResumeVideo = computed(() => {
    const item = this.lastPlayedUnfinishedVideo();
    if (!item) return null;
    const found = this.videos().find(v => v.id === item.videoId);
    if (found) return found;
    return {
      id: item.videoId,
      title: item.title,
      src: item.src,
      thumbnail: item.thumbnail,
      duration: item.duration,
      size: item.size,
      folderName: item.folderName
    } as Video;
  });

  // Recently Added (last 6 scanned videos)
  readonly recentlyAdded = computed(() => {
    return this.videos().slice(0, 6);
  });

  // Theme Service proxy signals
  readonly themeMode = this.themeService.mode;
  readonly isLight = this.themeService.isLight;
  readonly activeThemeColor = this.themeService.activeClassicColor;
  readonly supportedLanguages = SUPPORTED_LANGUAGES;

  // Sort and layout proxies
  readonly layoutMode = this.sortLayout.layoutMode;
  readonly viewMode = this.sortLayout.viewMode;
  readonly fields = this.sortLayout.fields;

  readonly currentLanguageLabel = computed(() => {
    const code = this.translationService.currentLanguage();
    const found = SUPPORTED_LANGUAGES.find(l => l.code === code);
    if (!found) return 'EN • English';
    return found.nativeName && found.nativeName !== found.name
      ? `${code.toUpperCase()} • ${found.name} (${found.nativeName})`
      : `${code.toUpperCase()} • ${found.name}`;
  });

  // Folders calculated dynamically from video metadata, watch history, and sort preferences
  readonly folders = computed(() => {
    const map = new Map<string, { total: number; unwatched: number; latestDate: number; size: number }>();
    const watchedIds = new Set(this.history().map(h => h.videoId));

    for (const video of this.videos()) {
      const folder = video.folderName || 'Other';
      const entry = map.get(folder) || { total: 0, unwatched: 0, latestDate: 0, size: 0 };
      entry.total += 1;
      entry.size += video.size || 0;
      if (!watchedIds.has(video.id)) {
        entry.unwatched += 1;
      }
      map.set(folder, entry);
    }

    // Filter out empty folders
    const list = Array.from(map.entries())
      .filter(([_, data]) => data.total > 0)
      .map(([name, data]) => ({
        name,
        count: data.total,
        unwatchedCount: data.unwatched,
        size: data.size,
      }));

    // Home folders are ALWAYS strictly alphabetical A-Z (case-insensitive, natural numeric sort).
    // Completely independent of Library sort preferences.
    list.sort((a, b) => Home.folderCollator.compare(a.name, b.name));

    return list;
  });


  // Search results
  readonly searchResults = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return [];
    return this.videos().filter(
      video =>
        video.title.toLowerCase().includes(q) ||
        (video.folderName || '').toLowerCase().includes(q)
    );
  });

  openSortModal(): void {
    this.sortLayout.openModal();
  }

  toggleLayout(): void {
    const next = this.layoutMode() === 'list' ? 'grid' : 'list';
    this.sortLayout.setLayoutMode(next);
  }

  openSettings(): void {
    this.settingsActive.set(true);
    this.admobService.setOverlayActive('settings', true);
    void this.admobService.showBottomBanner();
    setTimeout(() => {
      if (this.settingsScrollContent?.nativeElement) {
        this.settingsScrollContent.nativeElement.scrollTop = 0;
      }
    }, 0);
  }

  closeSettings(): void {
    this.settingsActive.set(false);
    this.activeSettingModal.set(null);
    this.savedSettingsScrollTop = 0;
    this.savedPrivacyScrollTop = 0;
    this.modalParent = null;
    void this.admobService.hideBottomBanner();
    this.admobService.setOverlayActive('settings', false);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {},
      replaceUrl: true,
    });
  }

  isFloatingModal(modalName: string | null): boolean {
    if (!modalName) return false;
    return [
      'storage', 'privacy', 'notifications', 'language', 'share', 'feedback', 'rate', 'privacy-policy',
      'help', 'faq', 'report', 'about', 'licenses', 'terms'
    ].includes(modalName);
  }

  openSettingModal(modalName: string): void {
    if (modalName === 'language') {
      this.selectedLanguageCode.set(this.translationService.currentLanguage() || 'en');
    }

    // Save parent scroll position before opening child content (Issue 3)
    if (this.activeSettingModal() === 'privacy' && modalName === 'privacy-policy') {
      this.modalParent = 'privacy';
      const privacyBody = document.querySelector('.privacy-dialog .dialog-body') as HTMLElement;
      if (privacyBody) {
        this.savedPrivacyScrollTop = privacyBody.scrollTop;
      }
    } else {
      this.modalParent = 'settings';
      if (this.settingsScrollContent?.nativeElement) {
        this.savedSettingsScrollTop = this.settingsScrollContent.nativeElement.scrollTop;
      }
    }

    this.activeSettingModal.set(modalName);

    // Ensure newly opened subpage or modal starts at the top (Issue 2)
    setTimeout(() => {
      if (this.settingsScrollContent?.nativeElement && !this.isFloatingModal(modalName)) {
        this.settingsScrollContent.nativeElement.scrollTop = 0;
      }
      const dialogCard = document.querySelector('.app-dialog-card') as HTMLElement;
      if (dialogCard) {
        dialogCard.scrollTop = 0;
      }
      const dialogBody = document.querySelector('.dialog-body') as HTMLElement;
      if (dialogBody) {
        dialogBody.scrollTop = 0;
      }
    }, 0);
  }

  closeSettingModal(): void {
    if (this.activeSettingModal() === 'privacy-policy' && this.modalParent === 'privacy') {
      this.activeSettingModal.set('privacy');
      this.modalParent = 'settings';
      setTimeout(() => {
        const privacyBody = document.querySelector('.privacy-dialog .dialog-body') as HTMLElement;
        if (privacyBody) {
          privacyBody.scrollTop = this.savedPrivacyScrollTop;
        }
      }, 0);
      return;
    }

    this.activeSettingModal.set(null);
    this.modalParent = null;

    // Restore parent settings page scroll position (Issue 3)
    setTimeout(() => {
      if (this.settingsScrollContent?.nativeElement) {
        this.settingsScrollContent.nativeElement.scrollTop = this.savedSettingsScrollTop;
      }
    }, 0);
  }

  onSettingsHeaderClose(): void {
    if (this.activeSettingModal()) {
      // If any setting modal is open, close it back to the settings page
      this.closeSettingModal();
    } else {
      // If on root settings page, close settings drawer
      this.closeSettings();
    }
  }

  closePolicyModal(): void {
    this.closeSettingModal();
  }

  showToast(text: string): void {
    this.toastMessage.set(text);
    setTimeout(() => this.toastMessage.set(null), 3000);
  }

  selectLanguage(code: string): void {
    const lang = code as SupportedLanguage;
    this.selectedLanguageCode.set(lang);
    this.translationService.setLanguage(lang);
  }

  confirmLanguage(): void {
    const code = this.selectedLanguageCode() as SupportedLanguage;
    this.translationService.setLanguage(code);
    const lang = this.appLanguages.find(l => l.code === code);
    this.showToast(`${this.t('language.applied', 'Language set to')} ${lang?.name || 'English'}`);
    this.closeSettingModal();
  }

  shareViaWhatsApp(): void {
    const text = encodeURIComponent('Check out VidoVista Pro - Ultra-Fast 4K/8K Media3 Local Video Player: https://vidoraplayer.app/download');
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  }

  shareViaTelegram(): void {
    const url = encodeURIComponent('https://vidoraplayer.app/download');
    const text = encodeURIComponent('VidoVista Pro - Ultra-Fast 4K/8K Media3 Local Video Player');
    window.open(`https://t.me/share/url?url=${url}&text=${text}`, '_blank');
  }

  shareViaMoreApps(): void {
    this.shareApp();
  }

  async copyShareLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText('https://vidoraplayer.app/download');
      this.showToast('Download link copied to clipboard!');
    } catch {
      this.showToast('Link: https://vidoraplayer.app/download');
    }
  }

  changeLanguage(code: SupportedLanguage): void {
    this.translationService.setLanguage(code);
    this.showToast('Language updated to ' + code.toUpperCase());
    this.closeSettingModal();
  }

  toggleFaq(id: string): void {
    this.expandedFaqId.update(cur => cur === id ? null : id);
  }

  async submitFeedback(): Promise<void> {
    if (this.isSubmittingFeedback()) return;

    const comment = this.feedbackText().trim();
    if (!comment) {
      this.showToast('Please enter your comments or thoughts before submitting.');
      return;
    }

    if (comment.length > 5000) {
      this.showToast('Comments cannot exceed 5000 characters.');
      return;
    }

    this.isSubmittingFeedback.set(true);

    try {
      const result = await this.feedbackService.submitFeedback({
        rating: this.feedbackReaction() || 'love',
        category: this.feedbackCategory(),
        comment: comment,
      });

      if (result.success) {
        this.showToast('Feedback submitted successfully. Thank you!');
        this.feedbackText.set('');
        this.closeSettingModal();
      } else {
        this.showToast(result.error || 'Failed to submit feedback. Please try again.');
      }
    } catch (err: any) {
      this.showToast(err?.message || 'Failed to submit feedback. Please try again.');
    } finally {
      this.isSubmittingFeedback.set(false);
    }
  }

  toggleProblemDropdown(): void {
    this.problemTypeDropdownOpen.update(v => !v);
  }

  selectProblemType(label: string): void {
    this.selectedProblemType.set(label);
    this.problemTypeDropdownOpen.set(false);
  }

  getSelectedProblemIcon(): string {
    const found = this.problemTypes.find(t => t.label === this.selectedProblemType());
    return found ? found.icon : '';
  }

  async submitProblemReport(): Promise<void> {
    if (this.isSubmittingProblemReport()) return;

    const problemType = this.selectedProblemType().trim();
    if (!problemType) {
      this.showToast('Please select a problem type.');
      return;
    }

    const description = this.problemDescription().trim();
    if (!description) {
      this.showToast('Please describe the problem before submitting.');
      return;
    }

    if (description.length > 5000) {
      this.showToast('Description cannot exceed 5000 characters.');
      return;
    }

    this.isSubmittingProblemReport.set(true);

    try {
      const result = await this.problemReportService.submitProblemReport({
        problemType,
        description,
      });

      if (result.success) {
        this.showToast('Problem reported successfully. Thank you!');
        this.problemDescription.set('');
        this.selectedProblemType.set('');
        this.problemTypeDropdownOpen.set(false);
        this.closeSettingModal();
      } else {
        this.showToast(result.error || 'Failed to submit problem report. Please try again.');
        // User's description is preserved for retry
      }
    } catch (err: any) {
      this.showToast(err?.message || 'Failed to submit problem report. Please try again.');
    } finally {
      this.isSubmittingProblemReport.set(false);
    }
  }

  submitRating(stars?: number): void {
    if (stars) this.userStarRating.set(stars);
    window.open('https://play.google.com/store/apps/details?id=com.vidora.player', '_blank');
    this.showToast('Thank you for rating VidoVista!');
    this.closeSettingModal();
  }

  openVault(): void {
    this.closeSettingModal();
    this.settingsActive.set(false);
    void this.router.navigate(['/vault'], { queryParams: { returnTo: 'privacy' } });
  }

  async toggleVaultBiometric(): Promise<void> {
    const current = this.vaultService.biometricEnabled();
    const next = !current;
    const ok = await this.vaultService.setBiometricEnabled(next);
    if (ok) {
      this.showToast(next ? 'Biometric unlock enabled' : 'Biometric unlock disabled');
    }
  }

  openChangePinModal(): void {
    this.changePinOld.set('');
    this.changePinNew.set('');
    this.changePinConfirm.set('');
    this.changePinError.set(null);
    this.changePinModalActive.set(true);
  }

  closeChangePinModal(): void {
    this.changePinModalActive.set(false);
  }

  async submitChangePin(): Promise<void> {
    const oldPin = this.changePinOld().trim();
    const newPin = this.changePinNew().trim();
    const confirmPin = this.changePinConfirm().trim();

    if (oldPin.length < 4) {
      this.changePinError.set('Please enter your current PIN');
      return;
    }
    if (newPin.length !== 6) {
      this.changePinError.set('New PIN must be 6 digits');
      return;
    }
    if (newPin !== confirmPin) {
      this.changePinError.set('New PINs do not match');
      return;
    }

    this.isChangingPin.set(true);
    this.changePinError.set(null);
    try {
      const ok = await this.vaultService.changePin(oldPin, newPin);
      if (ok) {
        this.closeChangePinModal();
        this.showToast('Vault PIN changed successfully');
      } else {
        this.changePinError.set('Current PIN is incorrect');
      }
    } catch {
      this.changePinError.set('Failed to update PIN');
    } finally {
      this.isChangingPin.set(false);
    }
  }

  async shareApp(): Promise<void> {
    const shareData = {
      title: 'VidoVista',
      text: 'Check out VidoVista - The ultimate 4K HDR hardware-accelerated video player with gesture controls and custom themes!',
      url: 'https://play.google.com/store/apps/details?id=com.vidora.player'
    };
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share(shareData);
        this.showToast('Thank you for sharing!');
      } catch {
        // User dismissed
      }
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
        this.showToast('Link copied to clipboard! Share with friends.');
      } catch {
        this.showToast('Download VidoVista on Google Play!');
      }
    } else {
      this.showToast('Download VidoVista on Google Play!');
    }
  }

  resetAllSettings(): void {
    this.settingsService.resetSettings();
    this.showToast('All settings reset to default values');
  }

  openRecycleBinPage(): void {
    if (this.settingsScrollContent?.nativeElement) {
      this.savedSettingsScrollTop = this.settingsScrollContent.nativeElement.scrollTop;
    }
    this.settingsActive.set(false);
    this.router.navigate(['/recycle-bin'], { queryParams: { from: 'settings', scroll: this.savedSettingsScrollTop } });
  }

  clearWatchHistory(): void {
    this.historyService.clearHistory();
    this.showToast('Watch history cleared successfully');
  }

  clearSearchHistory(): void {
    this.searchQuery.set('');
    try {
      localStorage.removeItem('vidora_search_history');
      sessionStorage.removeItem('vidora_search_history');
    } catch {}
    this.showToast('Search history cleared');
  }

  getNewVideosCount(folderName: string): number {
    const folderVideos = this.videos().filter(v => (v.folderName || 'Other') === folderName);
    const watchedIds = new Set(this.history().map(h => h.videoId));
    return folderVideos.filter(v => !watchedIds.has(v.id)).length;
  }

  async ngOnInit(): Promise<void> {
    void this.appInfoService.syncNativeAppInfo();
    this.selectedLanguageCode.set(this.translationService.currentLanguage() || 'en');
    this.route.queryParams.subscribe(params => {
      if (params['settings'] === 'open') {
        this.settingsActive.set(true);
        if (params['subpage']) {
          this.activeSettingModal.set(params['subpage']);
        }
        const scroll = params['scroll'] ? parseInt(params['scroll'], 10) : (this.savedSettingsScrollTop || 0);
        if (scroll > 0) {
          this.savedSettingsScrollTop = scroll;
          setTimeout(() => {
            if (this.settingsScrollContent?.nativeElement) {
              this.settingsScrollContent.nativeElement.scrollTop = scroll;
            }
          }, 50);
        }
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { settings: null, scroll: null, subpage: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
      if (params['open'] === 'privacy') {
        this.settingsActive.set(true);
        this.openSettingModal('privacy');
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { open: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });

    // Register prioritized dismissable back handlers
    this.navCleanups.push(
      this.navService.registerHandler('home-change-pin-modal', 70, () => {
        if (this.changePinModalActive()) {
          this.closeChangePinModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-sort-modal', 60, () => {
        if (this.sortLayout.isModalOpen()) {
          this.sortLayout.closeModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-submodal', 50, () => {
        if (this.activeSettingModal()) {
          this.closeSettingModal();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-search', 40, () => {
        if (this.searchActive()) {
          this.toggleSearch();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-settings-drawer', 30, () => {
        if (this.settingsActive()) {
          this.closeSettings();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-folder-modals', 26, () => {
        if (
          this.folderMoveModalOpen() ||
          this.folderCopyModalOpen() ||
          this.folderPlaylistModalOpen() ||
          this.folderRenameModalOpen() ||
          this.folderDeleteModalOpen()
        ) {
          this.closeAllFolderModals();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-folder-selection', 25, () => {
        if (this.folderSelectionMode()) {
          this.exitFolderSelectionMode();
          return true;
        }
        return false;
      }),
      this.navService.registerHandler('home-playlists-drawer', 20, () => {
        if (this.playlistContextMenuVideo()) {
          this.closePlaylistContextMenu();
          return true;
        }
        if (this.playlistDeleteVideo() || this.playlistBatchDelete()) {
          this.closePlaylistDeleteModal();
          return true;
        }
        if (this.playlistRenameVideo()) {
          this.closePlaylistRenameModal();
          return true;
        }
        if (this.playlistInfoVideo()) {
          this.closePlaylistInfoModal();
          return true;
        }
        if (this.playlistSelectionMode()) {
          this.exitPlaylistSelectionMode();
          return true;
        }
        if (this.activePlaylist()) {
          this.closeActivePlaylist();
          return true;
        }
        if (this.playlistsActive()) {
          this.playlistsActive.set(false);
          return true;
        }
        return false;
      })
    );

    // Defer background MediaStore synchronization until after initial UI paint
    setTimeout(() => {
      void this.libraryService.scanDeviceVideos().catch((err) => {
        console.warn('Home: Background media scan warning:', err);
      });
    }, 300);
  }

  ngAfterViewInit(): void {
    const savedHomeScroll = this.videoState.getHomeScroll();
    if (savedHomeScroll > 0) {
      setTimeout(() => {
        if (this.contentPanel?.nativeElement) {
          this.contentPanel.nativeElement.scrollTop = savedHomeScroll;
        }
      }, 0);
    }

    // Dismiss the native VidoVista splash screen once Home view is initialized
    if (Capacitor.isNativePlatform()) {
      void SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => {});
    }
  }

  private static readonly folderCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  private searchDebounceTimer: any = null;

  ngOnDestroy(): void {
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    this.admobService.setOverlayActive('home-overlays', false);
    if (this.contentPanel?.nativeElement) {
      this.videoState.setHomeScroll(this.contentPanel.nativeElement.scrollTop);
    }
    for (const cleanup of this.navCleanups) {
      cleanup();
    }
  }

  resumeHistoryVideo(item: HistoryItem, autoResume = false): void {
    const video = this.videos().find(v => v.id === item.videoId);
    if (video) {
      this.openVideo(video, autoResume);
    } else {
      // Fallback if video isn't in scanned library anymore (e.g. mock/loaded manually)
      const fallbackVideo: Video = {
        id: item.videoId,
        title: item.title,
        src: item.src,
        thumbnail: item.thumbnail,
        duration: item.duration,
        size: item.size,
        folderName: item.folderName
      };
      this.openVideo(fallbackVideo, autoResume);
    }
  }

  async playLastPlayedVideo(): Promise<void> {
    if (this.isCurrentlyPlaying()) {
      await this.playerService.pause();
      return;
    }
    const item = this.lastPlayedUnfinishedVideo();
    if (item) {
      this.resumeHistoryVideo(item, true);
    } else if (this.videos().length > 0) {
      this.openVideo(this.videos()[0]);
    }
  }

  openVideo(video: Video, autoResume = false, customPlaylist?: Video[]): void {
    if (!video?.src) return;
    if (this.contentPanel?.nativeElement) {
      this.videoState.setHomeScroll(this.contentPanel.nativeElement.scrollTop);
    }
    const isSearch = this.searchActive() && this.searchResults().length > 0;
    const playlist = customPlaylist || (isSearch ? this.searchResults() : this.videos());
    const folderName = customPlaylist ? (this.activePlaylist()?.name || 'Playlist') : (video.folderName || 'Other');
    this.videoState.setPlaybackContext(video, playlist, '/', folderName);
    if (autoResume) {
      this.router.navigate(['/player'], { queryParams: { resume: 'true' } });
    } else {
      this.router.navigate(['/player']);
    }
  }

  openFolder(folderName: string): void {
    if (this.contentPanel?.nativeElement) {
      this.videoState.setHomeScroll(this.contentPanel.nativeElement.scrollTop);
    }
    this.videoState.setCurrentFolder(folderName);
    this.navService.ensureHomeBase();
    this.router.navigate(['/library'], { queryParams: { folder: folderName } });
  }

  openLibrary(): void {
    if (this.contentPanel?.nativeElement) {
      this.videoState.setHomeScroll(this.contentPanel.nativeElement.scrollTop);
    }
    this.videoState.clearCurrentFolder();
    this.navService.ensureHomeBase();
    this.router.navigate(['/library']);
  }

  // =========================================================
  // SEARCH ACTIONS
  // =========================================================

  toggleSearch(): void {
    this.searchActive.update(v => !v);
    if (!this.searchActive()) {
      if (this.searchDebounceTimer) {
        clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = null;
      }
      this.searchQuery.set('');
    }
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    if (!value) {
      this.searchQuery.set('');
      return;
    }
    this.searchDebounceTimer = setTimeout(() => {
      this.searchDebounceTimer = null;
      this.searchQuery.set(value);
    }, 120);
  }

  // =========================================================
  // SETTINGS ACTIONS
  // =========================================================

  toggleSettings(): void {
    this.settingsActive.update(v => !v);
  }

  openThemePage(): void {
    if (this.settingsScrollContent?.nativeElement) {
      this.savedSettingsScrollTop = this.settingsScrollContent.nativeElement.scrollTop;
    }
    this.settingsActive.set(false);
    this.router.navigate(['/theme'], { queryParams: { from: 'settings', scroll: this.savedSettingsScrollTop } });
  }

  openManualPage(): void {
    if (this.settingsScrollContent?.nativeElement) {
      this.savedSettingsScrollTop = this.settingsScrollContent.nativeElement.scrollTop;
    }
    const currentModal = this.activeSettingModal();
    this.settingsActive.set(false);
    this.activeSettingModal.set(null);
    this.router.navigate(['/manual'], { queryParams: { from: 'settings', scroll: this.savedSettingsScrollTop, subpage: currentModal || undefined } });
  }

  openMusicNowPlaying(): void {
    void this.admobService.detachAllNativeViews();
    void this.router.navigate(['/music'], { queryParams: { nowPlaying: '1' } });
  }

  updateSetting(key: keyof PlayerSettings, value: any): void {
    this.settingsService.updateSettings({ [key]: value });
  }

  resetSettings(): void {
    this.resetAllSettings();
  }

  // =========================================================
  // PLAYLIST ACTIONS
  // =========================================================
  // PLAYLIST ACTIONS & DRILLDOWN
  // =========================================================

  togglePlaylists(): void {
    if (this.playlistsActive()) {
      this.playlistsActive.set(false);
      this.activePlaylist.set(null);
      this.exitPlaylistSelectionMode();
      this.closePlaylistContextMenu();
    } else {
      this.playlistsActive.set(true);
    }
  }

  createPlaylist(nameInput: HTMLInputElement): void {
    const name = nameInput.value.trim();
    if (name) {
      this.playlistService.createPlaylist(name);
      nameInput.value = '';
    }
  }

  deletePlaylist(event: Event, id: string): void {
    event.stopPropagation();
    if (id === FAVORITES_PLAYLIST_ID) {
      if (confirm('Clear all favorite videos?')) {
        this.playlistService.deletePlaylist(id);
        this.showToast('Cleared all favorites');
      }
      return;
    }
    this.playlistService.deletePlaylist(id);
  }

  openPlaylist(playlist: Playlist): void {
    this.activePlaylist.set(playlist);
    this.exitPlaylistSelectionMode();
    this.closePlaylistContextMenu();
  }

  closeActivePlaylist(): void {
    this.activePlaylist.set(null);
    this.exitPlaylistSelectionMode();
    this.closePlaylistContextMenu();
  }

  playAllPlaylist(): void {
    const vids = this.currentPlaylistVideos();
    if (!vids.length) {
      this.showToast('Playlist is empty');
      return;
    }
    this.openVideo(vids[0], false, vids);
  }

  playPlaylistVideo(video: Video): void {
    this.closePlaylistContextMenu();
    const vids = this.currentPlaylistVideos();
    this.openVideo(video, false, vids.length ? vids : [video]);
  }

  playSelectedPlaylistQueue(): void {
    const list = this.selectedPlaylistVideos();
    if (!list.length) return;
    this.exitPlaylistSelectionMode();
    this.openVideo(list[0], false, list);
  }

  // Touch & Selection Handling for Playlist Videos
  onPlaylistTouchStart(event: TouchEvent, video: Video): void {
    if (this.playlistSelectionMode()) return;
    const touch = event.touches[0];
    this.playlistTouchStartX = touch.clientX;
    this.playlistTouchStartY = touch.clientY;
    this.playlistLongPressTimer = setTimeout(() => {
      this.handlePlaylistLongPress(video);
    }, 500);
  }

  onPlaylistTouchEnd(): void {
    if (this.playlistLongPressTimer) {
      clearTimeout(this.playlistLongPressTimer);
      this.playlistLongPressTimer = null;
    }
  }

  onPlaylistTouchMove(event: TouchEvent): void {
    if (!this.playlistLongPressTimer) return;
    const touch = event.touches[0];
    const dist = Math.hypot(touch.clientX - this.playlistTouchStartX, touch.clientY - this.playlistTouchStartY);
    if (dist > 10) {
      clearTimeout(this.playlistLongPressTimer);
      this.playlistLongPressTimer = null;
    }
  }

  handlePlaylistLongPress(video: Video): void {
    this.lastPlaylistLongPressTimestamp = Date.now();
    this.enterPlaylistSelectionMode(video.id);
  }

  handlePlaylistVideoClick(event: MouseEvent, video: Video): void {
    event.stopPropagation();
    const elapsed = Date.now() - this.lastPlaylistLongPressTimestamp;
    if (elapsed < 600) return;

    if (this.playlistSelectionMode()) {
      this.togglePlaylistVideoSelection(video.id);
      return;
    }
    this.playPlaylistVideo(video);
  }

  enterPlaylistSelectionMode(videoId?: string): void {
    this.playlistSelectionMode.set(true);
    if (videoId) {
      this.selectedPlaylistVideoIds.set(new Set([videoId]));
    }
    this.closePlaylistContextMenu();
  }

  exitPlaylistSelectionMode(): void {
    this.playlistSelectionMode.set(false);
    this.selectedPlaylistVideoIds.set(new Set());
    this.playlistSelectionMenuOpen.set(false);
  }

  togglePlaylistVideoSelection(videoId: string): void {
    this.selectedPlaylistVideoIds.update((current) => {
      const next = new Set(current);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      if (next.size === 0) {
        this.playlistSelectionMode.set(false);
      }
      return next;
    });
  }

  togglePlaylistSelectAll(): void {
    if (this.isAllPlaylistSelected()) {
      this.exitPlaylistSelectionMode();
    } else {
      const allIds = this.currentPlaylistVideos().map((v) => v.id);
      this.selectedPlaylistVideoIds.set(new Set(allIds));
    }
  }

  // 3-Dot Context Menu & Operations
  openPlaylistContextMenu(event: MouseEvent, video: Video): void {
    event.stopPropagation();
    this.playlistContextMenuVideo.set(video);
  }

  closePlaylistContextMenu(): void {
    this.playlistContextMenuVideo.set(null);
  }

  removeFromActivePlaylist(video: Video): void {
    this.closePlaylistContextMenu();
    const pl = this.activePlaylist();
    if (!pl) return;

    if (pl.id === FAVORITES_PLAYLIST_ID) {
      this.playlistService.removeFromFavorites(video.id);
      this.showToast(`Removed "${video.title}" from Favorites`);
    } else {
      this.playlistService.removeVideoFromPlaylist(pl.id, video.id);
      this.showToast(`Removed "${video.title}" from playlist`);
    }
  }

  removeSelectedFromPlaylist(): void {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (!list.length) return;

    const pl = this.activePlaylist();
    if (!pl) return;

    if (pl.id === FAVORITES_PLAYLIST_ID) {
      list.forEach((v) => this.playlistService.removeFromFavorites(v.id));
      this.showToast(`Removed ${list.length} video(s) from Favorites`);
    } else {
      list.forEach((v) => this.playlistService.removeVideoFromPlaylist(pl.id, v.id));
      this.showToast(`Removed ${list.length} video(s) from playlist`);
    }
    this.exitPlaylistSelectionMode();
  }

  async sharePlaylistVideo(video: Video): Promise<void> {
    this.closePlaylistContextMenu();
    try {
      await this.libraryService.shareVideo(video);
    } catch {
      this.showToast(`Shared: ${video.title}`);
    }
  }

  async shareSelectedPlaylistVideos(): Promise<void> {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (!list.length) return;
    try {
      await this.libraryService.shareVideos(list);
    } catch {
      this.showToast(`Shared ${list.length} video(s)`);
    }
    this.exitPlaylistSelectionMode();
  }

  openPlaylistRename(video: Video): void {
    this.closePlaylistContextMenu();
    this.playlistRenameVideo.set(video);
    this.playlistRenameInput.set(video.title);
  }

  closePlaylistRenameModal(): void {
    this.playlistRenameVideo.set(null);
    this.playlistRenameInput.set('');
  }

  onPlaylistRenameInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.playlistRenameInput.set(input?.value ?? '');
  }

  async savePlaylistRename(): Promise<void> {
    const video = this.playlistRenameVideo();
    const newName = this.playlistRenameInput().trim();
    if (!video || !newName) return;

    const cleanTitle = stripVideoExtension(newName);
    video.title = cleanTitle;
    this.closePlaylistRenameModal();
    const renamed = await this.libraryService.renameVideo(video.id, cleanTitle);
    this.playlistService.updateVideoTitle(video.id, cleanTitle);
    this.showToast(renamed ? 'Video renamed on device storage' : 'Video renamed successfully');
  }

  async renameSelectedPlaylist(): Promise<void> {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (!list.length) return;

    if (list.length === 1) {
      this.openPlaylistRename(list[0]);
    } else {
      const prefix = prompt('Batch Rename: Enter new title prefix:', 'Video');
      if (prefix && prefix.trim()) {
        for (let idx = 0; idx < list.length; idx++) {
          const v = list[idx];
          const clean = stripVideoExtension(`${prefix.trim()} ${idx + 1}`);
          v.title = clean;
          await this.libraryService.renameVideo(v.id, clean);
          this.playlistService.updateVideoTitle(v.id, clean);
        }
        this.showToast(`Renamed ${list.length} videos on device storage`);
      }
      this.exitPlaylistSelectionMode();
    }
  }

  openPlaylistInfo(video: Video): void {
    this.closePlaylistContextMenu();
    this.playlistInfoVideo.set(video);
  }

  closePlaylistInfoModal(): void {
    this.playlistInfoVideo.set(null);
  }

  showSelectedPlaylistInfo(): void {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (list.length === 1) {
      this.openPlaylistInfo(list[0]);
    } else if (list.length > 1) {
      const totalDuration = list.reduce((acc, v) => acc + (v.duration || 0), 0);
      const totalSize = list.reduce((acc, v) => acc + (v.size || 0), 0);
      alert(`Selected ${list.length} videos\nTotal Duration: ${this.formatDuration(totalDuration)}\nTotal Size: ${this.formatSize(totalSize)}`);
    }
  }

  openPlaylistDelete(video: Video): void {
    this.closePlaylistContextMenu();
    this.playlistDeleteVideo.set(video);
    this.playlistBatchDelete.set(false);
    this.playlistDeleteStep.set('options');
  }

  deleteSelectedPlaylistVideos(): void {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (!list.length) return;
    this.playlistBatchDelete.set(true);
    this.playlistDeleteVideo.set(null);
    this.playlistDeleteStep.set('options');
  }

  selectPlaylistDeleteOption(mode: 'recycle' | 'permanent'): void {
    this.playlistDeleteMode.set(mode);
    this.playlistDeleteStep.set('confirm');
  }

  closePlaylistDeleteModal(): void {
    this.playlistDeleteVideo.set(null);
    this.playlistBatchDelete.set(false);
    this.playlistDeleteStep.set('options');
  }

  async confirmPlaylistDelete(): Promise<void> {
    const isPermanent = this.playlistDeleteMode() === 'permanent';

    if (this.playlistBatchDelete()) {
      const list = this.selectedPlaylistVideos();
      this.closePlaylistDeleteModal();
      if (list.length) {
        if (isPermanent) {
          const count = await this.recycleBinService.permanentlyDeleteBatch(list);
          if (count > 0) {
            this.showToast(`Permanently deleted ${count} videos from device`);
            this.exitPlaylistSelectionMode();
          } else {
            this.showToast('Could not delete videos. Storage permission may be required.');
          }
        } else {
          const count = await this.recycleBinService.moveBatchToRecycleBin(list);
          if (count > 0) {
            this.showToast(`Moved ${count} videos to Recycle Bin (kept for 30 days) 🗑️`);
            this.exitPlaylistSelectionMode();
          } else {
            this.showToast('Could not move videos to Recycle Bin. Storage permission may be required.');
          }
        }
      }
    } else {
      const video = this.playlistDeleteVideo();
      this.closePlaylistDeleteModal();
      if (video) {
        if (isPermanent) {
          const ok = await this.recycleBinService.permanentlyDelete(video.id);
          if (ok) {
            this.showToast('Permanently deleted from device');
          } else {
            this.showToast('Could not delete video. Storage permission may be required.');
          }
        } else {
          const ok = await this.recycleBinService.moveToRecycleBin(video);
          if (ok) {
            this.showToast('Moved to Recycle Bin (kept for 30 days) 🗑️');
          } else {
            this.showToast('Could not move video to Recycle Bin. Storage permission may be required.');
          }
        }
      }
    }
  }

  async hidePlaylistVideo(video: Video): Promise<void> {
    this.closePlaylistContextMenu();
    if (!video || this.vaultService.isTransferring(video.id)) return;

    if (confirm(`Move "${video.title}" to Private Vault?\nIt will be hidden from Gallery, MediaStore, and normal Library.`)) {
      try {
        const res = await this.vaultService.hideVideo(video);
        if (res.success) {
          this.libraryService.removeVideo(video.id);
          this.playlistService.removeVideoFromAll(video.id);
          this.showToast(`Moved "${video.title}" to Private Vault`);
        } else {
          this.showToast(res.error || 'Failed to hide video');
        }
      } catch (err: any) {
        this.showToast(err?.message || 'Failed to hide video');
      }
    }
  }

  async hideSelectedPlaylistVideos(): Promise<void> {
    this.playlistSelectionMenuOpen.set(false);
    const list = this.selectedPlaylistVideos();
    if (!list.length || this.vaultService.isTransferring()) return;

    if (confirm(`Move ${list.length} selected video(s) to Private Vault?\nThey will be hidden from Gallery, MediaStore, and normal Library.`)) {
      let successCount = 0;
      for (const v of list) {
        try {
          const res = await this.vaultService.hideVideo(v);
          if (res.success) {
            this.libraryService.removeVideo(v.id);
            this.playlistService.removeVideoFromAll(v.id);
            successCount++;
          }
        } catch (e) {
          console.error('Failed to hide video', v.title, e);
        }
      }
      this.showToast(`Moved ${successCount} video(s) to Private Vault`);
      this.exitPlaylistSelectionMode();
    }
  }

  // =========================================================
  // FOLDER SELECTION & QUICK TOOLS ACTIONS
  // =========================================================

  onFolderPointerDown(event: PointerEvent | TouchEvent, folderName: string): void {
    const clientX = 'touches' in event && event.touches.length ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event && event.touches.length ? event.touches[0].clientY : (event as PointerEvent).clientY;
    this.folderTouchStartX = clientX;
    this.folderTouchStartY = clientY;

    if (this.folderLongPressTimer) {
      clearTimeout(this.folderLongPressTimer);
    }

    this.folderLongPressTimer = setTimeout(() => {
      this.lastFolderLongPressTimestamp = Date.now();
      try {
        if (navigator.vibrate) {
          navigator.vibrate(50);
        }
      } catch {}
      this.handleFolderLongPress(folderName);
    }, 500);
  }

  onFolderPointerMove(event: PointerEvent | TouchEvent): void {
    if (!this.folderLongPressTimer) return;
    const clientX = 'touches' in event && event.touches.length ? event.touches[0].clientX : (event as PointerEvent).clientX;
    const clientY = 'touches' in event && event.touches.length ? event.touches[0].clientY : (event as PointerEvent).clientY;
    const dist = Math.hypot(clientX - this.folderTouchStartX, clientY - this.folderTouchStartY);
    if (dist > 10) {
      clearTimeout(this.folderLongPressTimer);
      this.folderLongPressTimer = null;
    }
  }

  onFolderPointerUp(): void {
    if (this.folderLongPressTimer) {
      clearTimeout(this.folderLongPressTimer);
      this.folderLongPressTimer = null;
    }
  }

  onFolderPointerCancel(): void {
    if (this.folderLongPressTimer) {
      clearTimeout(this.folderLongPressTimer);
      this.folderLongPressTimer = null;
    }
  }

  onFolderContextMenu(event: MouseEvent, folderName: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.handleFolderLongPress(folderName);
  }

  handleFolderLongPress(folderName: string): void {
    this.lastFolderLongPressTimestamp = Date.now();
    if (!this.folderSelectionMode()) {
      this.enterFolderSelectionMode(folderName);
    } else {
      this.selectedFolderNames.update((curr) => {
        const next = new Set(curr);
        next.add(folderName);
        return next;
      });
    }
  }

  onFolderClick(event: MouseEvent, folderName: string): void {
    event.stopPropagation();
    const elapsed = Date.now() - this.lastFolderLongPressTimestamp;
    if (elapsed < 600) {
      return;
    }
    if (this.folderSelectionMode()) {
      this.toggleFolderSelection(folderName);
      return;
    }
    this.openFolder(folderName);
  }

  enterFolderSelectionMode(folderName?: string): void {
    this.folderSelectionMode.set(true);
    if (folderName) {
      this.selectedFolderNames.set(new Set([folderName]));
    }
  }

  exitFolderSelectionMode(): void {
    this.folderSelectionMode.set(false);
    this.selectedFolderNames.set(new Set());
    this.closeAllFolderModals();
  }

  toggleFolderSelection(folderName: string): void {
    this.selectedFolderNames.update((curr) => {
      const next = new Set(curr);
      if (next.has(folderName)) {
        next.delete(folderName);
      } else {
        next.add(folderName);
      }
      return next;
    });
    if (this.selectedFolderNames().size === 0) {
      this.exitFolderSelectionMode();
    }
  }

  toggleSelectAllFolders(): void {
    if (this.isAllFoldersSelected()) {
      this.selectedFolderNames.set(new Set());
      this.exitFolderSelectionMode();
    } else {
      const allNames = this.folders().map((f) => f.name);
      this.selectedFolderNames.set(new Set(allNames));
    }
  }

  closeAllFolderModals(): void {
    this.folderMoveModalOpen.set(false);
    this.folderCopyModalOpen.set(false);
    this.folderPlaylistModalOpen.set(false);
    this.folderRenameModalOpen.set(false);
    this.folderDeleteModalOpen.set(false);
    this.showNewFolderInput.set(false);
    this.newFolderInputName.set('');
    this.showNewPlaylistPrompt.set(false);
    this.folderPlaylistNewName.set('');
  }

  // Move Selected Folders' Videos
  openFolderMoveModal(): void {
    this.showNewFolderInput.set(false);
    this.newFolderInputName.set('');
    this.folderMoveModalOpen.set(true);
  }

  async confirmMoveToFolder(targetFolder: string): Promise<void> {
    const cleanTarget = targetFolder.trim();
    if (!cleanTarget) return;
    const vIds = this.selectedFolderVideos().map((v) => v.id);
    if (!vIds.length) {
      this.closeAllFolderModals();
      return;
    }
    await this.libraryService.moveVideosToFolder(vIds, cleanTarget);
    this.showToast(`Moved ${vIds.length} video(s) to "${cleanTarget}"`);
    this.exitFolderSelectionMode();
  }

  // Copy Selected Folders' Videos
  openFolderCopyModal(): void {
    this.showNewFolderInput.set(false);
    this.newFolderInputName.set('');
    this.folderCopyModalOpen.set(true);
  }

  async confirmCopyToFolder(targetFolder: string): Promise<void> {
    const cleanTarget = targetFolder.trim();
    if (!cleanTarget) return;
    const vIds = this.selectedFolderVideos().map((v) => v.id);
    if (!vIds.length) {
      this.closeAllFolderModals();
      return;
    }
    await this.libraryService.copyVideosToFolder(vIds, cleanTarget);
    this.showToast(`Copied ${vIds.length} video(s) to "${cleanTarget}"`);
    this.exitFolderSelectionMode();
  }

  // Add to Playlist
  openFolderPlaylistModal(): void {
    this.showNewPlaylistPrompt.set(false);
    this.folderPlaylistNewName.set('');
    this.folderPlaylistModalOpen.set(true);
  }

  confirmAddFolderToPlaylist(playlistId: string): void {
    const videos = this.selectedFolderVideos();
    if (!videos.length) {
      this.closeAllFolderModals();
      return;
    }
    const pl = this.playlists().find((p) => p.id === playlistId);
    videos.forEach((v) => this.playlistService.addVideoToPlaylist(playlistId, v));
    this.showToast(`Added ${videos.length} video(s) to "${pl?.name || 'Playlist'}"`);
    this.exitFolderSelectionMode();
  }

  createAndAddFolderToPlaylist(name: string): void {
    const cleanName = name.trim();
    if (!cleanName) return;
    const pl = this.playlistService.createPlaylist(cleanName);
    if (pl) {
      this.confirmAddFolderToPlaylist(pl.id);
    }
  }

  // Rename Single Folder
  openFolderRenameModal(): void {
    if (this.selectedFolderCount() !== 1) return;
    const singleFolder = Array.from(this.selectedFolderNames())[0];
    this.folderRenameInput.set(singleFolder);
    this.folderRenameModalOpen.set(true);
  }

  async confirmRenameFolder(): Promise<void> {
    const singleFolder = Array.from(this.selectedFolderNames())[0];
    const newName = this.folderRenameInput().trim();
    if (!newName || newName === singleFolder) {
      this.folderRenameModalOpen.set(false);
      return;
    }
    const ok = await this.libraryService.renameFolder(singleFolder, newName);
    if (ok) {
      this.showToast(`Folder renamed to "${newName}"`);
    }
    this.exitFolderSelectionMode();
  }

  // Delete
  openFolderDeleteModal(): void {
    this.folderDeleteStep.set('options');
    this.folderDeleteMode.set('recycle');
    this.folderDeleteModalOpen.set(true);
  }

  selectFolderDeleteOption(mode: 'recycle' | 'permanent'): void {
    this.folderDeleteMode.set(mode);
    this.folderDeleteStep.set('confirm');
  }

  closeFolderDeleteModal(): void {
    this.folderDeleteModalOpen.set(false);
  }

  async confirmDeleteFolderAction(): Promise<void> {
    const foldersToDelete = Array.from(this.selectedFolderNames());
    const mode = this.folderDeleteMode();
    this.folderDeleteModalOpen.set(false);

    if (mode === 'recycle') {
      let totalMoved = 0;
      for (const name of foldersToDelete) {
        totalMoved += await this.recycleBinService.moveFolderToRecycleBin(name);
      }
      if (totalMoved > 0) {
        this.showToast(`Moved to Recycle Bin. Items will be permanently deleted after 30 days.`);
        this.exitFolderSelectionMode();
      } else {
        this.showToast('Could not move folder to Recycle Bin. Storage permission may be required.');
      }
    } else {
      const vids = this.selectedFolderVideos();
      const count = await this.recycleBinService.permanentlyDeleteBatch(vids, foldersToDelete);
      if (count > 0) {
        this.showToast(`Permanently deleted from device.`);
        this.exitFolderSelectionMode();
      } else {
        this.showToast('Could not delete folder. Storage permission may be required.');
      }
    }
  }

  // =========================================================
  // UTILITIES
  // =========================================================

  getFolderIcon(folderName: string): string {
    const value = folderName.toLowerCase();
    if (value.includes('camera') || value.includes('dcim')) return '📷';
    if (value === 'whatsapp business' || value.includes('whatsapp business')) return '💼';
    if (value === 'whatsapp' || value.includes('whatsapp')) return '💬';
    if (value.includes('download')) return '⬇️';
    if (value.includes('telegram')) return '✈️';
    if (value.includes('movie')) return '🎬';
    if (value.includes('screen')) return '📱';
    return '📁';
  }

  formatDuration(seconds?: number): string {
    if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
      return '--:--';
    }
    const totalSeconds = Math.floor(seconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainingSeconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
  }

  formatRemaining(item: HistoryItem): string {
    const remaining = Math.max(0, item.duration - item.lastPosition);
    return this.formatDuration(remaining);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  formatSize(bytes?: number): string {
    if (!bytes) return '';
    const mb = bytes / (1024 * 1024);
    if (mb < 1000) return `${mb.toFixed(1)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  readonly videoPermissionState = this.libraryService.videoPermissionState;
  readonly videoPermPermanentlyDenied = this.libraryService.videoPermPermanentlyDenied;
  readonly partialPermBannerDismissed = signal(false);

  dismissPartialPermBanner(): void {
    this.partialPermBannerDismissed.set(true);
  }

  async manageVideoAccess(openSettings = false): Promise<void> {
    await this.libraryService.manageVideoPermission(openSettings);
  }

  rescanMediaFolders(): void {
    void this.libraryService.scanDeviceVideos(true);
    this.showToast('Rescanning device video folders...');
  }

  clearAppCache(): void {
    try {
      sessionStorage.clear();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('thumb_') || key.startsWith('cache_'))) {
          localStorage.removeItem(key);
        }
      }
    } catch {}
    this.showToast('Temporary thumbnail & playback cache cleared');
  }
}
