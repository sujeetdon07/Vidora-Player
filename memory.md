# VidoVista (Chaupal Player) — Project Memory & Architecture Guide

> **Last Updated:** November 2026  
> **App Name:** VidoVista (formerly Vidora Player / Chaupal Player)  
> **Package Identifier:** `com.vidora.player`  
> **Current App Version:** `1.2.3` (Build `1023`)  
> **Target SDK:** Android 16 / API 36 (Baklava) | **Min SDK:** Android 10 / API 29  
> **Platform / Engine:** Angular 21 (Signals) + Capacitor 8 + Android Native (Java / AndroidX Media3 1.8.0)

---

## 1. Project Overview & Identity

**VidoVista** is a modern, high-performance Android local media hub built with hybrid web technology (Angular 21 + TypeScript) wrapped in Capacitor 8, powered by custom native Java plugins built directly on AndroidX Media3 (ExoPlayer).

The application features:
- Hardware-accelerated video playback for all common container formats (MP4, MKV, WebM, AVI, TS, FLV, MOV, HLS, DASH, RTSP) via AndroidX Media3 + `nextlib-media3ext`.
- Dedicated offline **Music Player** (`/music`) backed by `MusicPlaybackService` (`MediaSessionService`) with Songs, Folders, Albums, Artists, and Favorites, horizontal slide navigation, animated Now Playing vinyl showcase, sleep timer, playback speed, lock-screen controls, and docked mini-players on Music and Home.
- Dedicated **WhatsApp & Business Status Saver** (`/status-saver`) using Android Storage Access Framework (SAF) + MediaStore export (`Chaupal Statuses`), horizontal slide navigation across `Videos | Photos | Saved`, swipeable lightbox preview, download/share, and delete for saved items.
- Unified 3-tab bottom navigation (`Videos` | `Music` | `Status Saver`) via `<app-bottom-nav>`.
- Smart audio discovery and zero-reencoding pairing (`SmartMux`) for silent/video-only files.
- Secure, encrypted **Private Vault** protected by PBKDF2-salted PIN and Biometric authentication.
- 30-day **Recycle Bin** with auto-purging and granular restore capabilities.
- 18-language internationalization (i18n) covering global and major Indian regional languages.
- Complete gesture-driven player controls (brightness, volume, scrubbing, pinch-to-zoom, playback speed lock).
- Dynamic theming with 36 designer color palettes, adaptive dark/light/AMOLED modes, and Android 15/16 edge-to-edge system bar synchronization.
- High-efficiency AdMob Native & Banner integration using a direct `JavascriptInterface` overlay bridge (`VidoraNativeAdBridge`) with bottom-bar/mini-player viewport clipping (`setViewportBottom`).

---

## 2. Workspace Directory Structure

```
c:\Users\sujee\Desktop\Chaupal Player\
├── memory.md                           # This master architecture and project guide
├── VidoraSigning/                      # Production upload key and certificate
│   ├── vidora-upload-key-new.jks
│   └── vidora-upload-key-new.pem
├── admob-native-layout-recovery.xml    # Reference native ad layout XML backup
├── firestore.rules                     # Cloud Firestore security rules (feedback/problem reports)
├── shared-recovery-backup/             # Component backups
├── vidora-recovery-backup/             # Legacy player backups
└── chaupal-player/                     # Main Application Root
    ├── package.json                    # NPM dependencies and build scripts
    ├── angular.json                    # Angular CLI configuration
    ├── capacitor.config.ts             # Capacitor configuration (App ID, splash screen, plugins)
    ├── scripts/                        # Automation scripts
    │   ├── generate-splash.ps1         # Generates light/dark splash screens & mipmap icons
    │   └── generate-splash.mjs         # Node.js asset script
    ├── scratch/                        # Patching, translation expansion & test scripts
    ├── android/                        # Android Native Project (Gradle)
    │   ├── build.gradle                # Top-level Gradle script (Play Core resolution strategy)
    │   ├── variables.gradle            # Global dependency versions (SDK 36, Media3 1.8.0, etc.)
    │   ├── keystore.properties         # Local release signing configuration
    │   └── app/
    │       ├── build.gradle            # Module build file (Media3, AdMob, Firebase, Biometrics)
    │       └── src/main/
    │           ├── AndroidManifest.xml # Permissions, activities, intent-filters
    │           ├── java/com/vidora/player/
    │           │   ├── MainActivity.java           # BridgeActivity, EdgeToEdge, system insets
    │           │   ├── AndroidCompatibility.java   # API 29-36 compatibility guards
    │           │   ├── Media3PlayerPlugin.java     # Media3/ExoPlayer native bridge (150KB+)
    │           │   ├── MusicPlaybackService.java   # Media3 MediaSessionService for background audio
    │           │   ├── MusicPlayerPlugin.java      # Audio library scanner & playback bridge
    │           │   ├── WhatsAppStatusPlugin.java   # SAF + MediaStore WhatsApp/Business status plugin
    │           │   ├── VideoScannerPlugin.java     # Fast MediaStore video scanner (100KB+)
    │           │   ├── VideoVaultPlugin.java       # Encrypted vault with PBKDF2 & biometrics
    │           │   ├── AdMobNativePlugin.java      # Native ad overlay with direct JS interface
    │           │   ├── SystemBarPlugin.java        # System status & nav bar coloring
    │           │   ├── FeedbackPlugin.java         # Firebase Firestore user feedback submission
    │           │   ├── ProblemReportPlugin.java    # Bug & diagnostic reports to Firestore
    │           │   └── smartmux/                   # Smart audio matching & muxing
    │           │       ├── AudioCandidate.java
    │           │       ├── AudioCandidateScanner.java
    │           │       ├── SmartAudioMatcher.java
    │           │       ├── SmartAudioPairingCache.java
    │           │       ├── SmartMuxManager.java
    │           │       ├── SmartMuxState.java
    │           │       └── VideoTrackInspector.java
    │           └── res/layout/                     # Native Ad and Player layout definitions
    └── src/                            # Angular Web Frontend
        ├── main.ts                     # Angular bootstrapping
        ├── index.html                  # HTML entry point with system color meta
        ├── styles.scss                 # Global CSS variables, animations, glassmorphic styles
        └── app/
            ├── app.ts                  # Root component (safe area insets, banner listener)
            ├── app.html                # App root template + global vault transfer modal
            ├── app.routes.ts           # Lazy-loaded feature routes
            ├── core/
            │   ├── models/video.ts     # Core Video, AudioTrack, SubtitleTrack models
            │   ├── utils/folder-ads.util.ts
            │   └── services/
            │       ├── admob.ts        # AdMob lifecycle, banner & native ad management
            │       ├── app-info.ts     # App versioning and release sync
            │       ├── feedback.ts     # Feedback submission service
            │       ├── history.ts      # Watch history & playback progress
            │       ├── library.ts      # MediaStore scanning, batch video ops, file management
            │       ├── music-player.service.ts # Offline audio state, queue, Favorites & sleep timer
            │       ├── navigation.ts   # Hardware back-button priority stack
            │       ├── player.ts       # Media3 player bridge, state, tracks, equalizer
            │       ├── playlist.ts     # User playlists and favorites
            │       ├── problem-report.ts # Problem report submission service
            │       ├── recycle-bin.ts  # Soft deletion, 30-day retention & restoration
            │       ├── settings.ts     # Player & UI configuration
            │       ├── sort-layout.ts  # View modes (grid/list), sorting criteria, badges
            │       ├── subtitle.ts     # Subtitle parsing, offset sync & styling
            │       ├── theme.ts        # Themes, modes, system bar colors
            │       ├── translation.ts  # 18-language dictionary and translation engine
            │       ├── vault.ts        # Private vault operations & transfer progress
            │       ├── video-state.ts  # Active video communication bus
            │       └── whatsapp-status.service.ts # WA & WA Business status state + MediaStore save
            ├── features/
            │   ├── home/               # Primary screen: Video folders, search, mini-bar, quick modals
            │   ├── library/            # Folder drilldown: Video grid/list, sorting
            │   ├── music/              # Music Player library (Songs/Folders/Albums/Artists/Favorites) & Now Playing
            │   ├── status-saver/       # WhatsApp & Business Status Saver (Videos/Photos/Saved) + lightbox
            │   ├── player/             # Custom video playback UI with gestures
            │   ├── vault/              # Private vault PIN & video manager
            │   ├── recycle-bin/        # Deleted items recovery view
            │   ├── theme/              # Theme selector & live preview
            │   └── manual/             # User manual, gesture demos & troubleshooting
            └── shared/components/
                ├── app-bottom-nav/     # 3-tab bottom navigation (Videos | Music | Status Saver)
                ├── native-ad-card/     # AdMob native ad card placeholder
                ├── sort-layout-sheet/  # Bottom sheet for sorting & display options
                └── vidora-icon/        # Custom SVG/Material icon renderer
```

---

## 3. Technology Stack & Key Dependencies

| Domain | Technology / Library | Version | Role / Purpose |
|---|---|---|---|
| **Frontend Framework** | Angular | `^21.2.0` | Modern reactive UI using Signals and Standalone Components |
| **Mobile Runtime** | Capacitor | `^8.5.0` | Native Android wrapper and plugin ecosystem |
| **Video Engine** | AndroidX Media3 (ExoPlayer & Session) | `1.8.0` | Core video/music playback (`media3-exoplayer`, `media3-session`), HLS, DASH, RTSP |
| **Document Tree** | AndroidX DocumentFile | `1.0.1` | SAF tree parsing for WhatsApp & WA Business `.Statuses` |
| **Media Extension** | Anil Beesetti `nextlib-media3ext` | `1.8.0-0.9.0` | Extended codec & container support for Media3 |
| **Ad Platform** | Google Play Services Ads | `25.5.0` | Native Ads, Banner Ads, Interstitial Ads, UMP Consent |
| **Backend / DB** | Firebase BoM (Auth & Firestore) | `34.18.0` | User feedback collection and automated problem reports |
| **Biometrics** | AndroidX Biometric | `1.1.0` | Fingerprint and Face Unlock for Private Vault |
| **File Picker** | Capawesome File Picker | `^8.0.4` | External subtitle and audio file selection |
| **Build Tools** | Android Gradle Plugin / Gradle | `8.13.2` / `8.14.3` | Android build pipeline targeting API 36 (Android 16), R8 + Resource Shrinking |

---

## 4. Key Architectural Subsystems

### 4.1. Media3 Native Player Bridge (`Media3PlayerPlugin.java` & `player.ts`)
- **Native Surface Overlay**: `Media3PlayerPlugin` instantiates an ExoPlayer instance attached to an Android `SurfaceView`.
- **View Coordinates Synchronization**: The web UI renders transparent placement holes; the native layer tracks viewport bounds (`attachView`, `updateViewBounds`, `detachView`).
- **Full Gesture Control**:
  - Left edge vertical swipe: Hardware screen brightness adjustment via `WindowManager.LayoutParams.screenBrightness` (1% to 100%), auto-synced with device system level on touch-down via `Settings.System.SCREEN_BRIGHTNESS` (`getScreenBrightness`), and restored on exit/PiP (`resetScreenBrightness`).
  - Right edge vertical swipe: System media volume with optimistic 60fps HUD and RAF throttling.
  - Horizontal scrub: Interactive video seeking with HUD preview.
  - Pinch-to-zoom: Continuous scaling and aspect ratio manipulation (`FIT`, `FILL`, `ZOOM`, `STRETCH`).
  - Long-press: Fast-forward (2x speed) with instant indicator.
  - First-Launch Interactive Tutorial: 6-step animated overlay onboarding gesture controls (`vidora-gesture-tutorial-completed`).
- **Advanced Audio & Equalizer**: 5-band frequency equalizer + Bass Boost presets via Android's `Equalizer` and `BassBoost` audio effects.
- **Picture-in-Picture (PiP)**: Full Android PiP mode support with auto-entry on home gesture (`onUserLeaveHint`) and clean brightness restoration.
- **Decoder Modes**: Automatic hardware decoding fallback to software decoding for corrupt/incompatible streams.

### 4.2. SmartMux Audio Pairing System (`smartmux/`)
- **Problem Solved**: Downloaded videos (e.g. from YouTube/DASH streams) often contain video-only streams with separate audio files.
- **Detection**: Media3 inspects track groups. If zero audio tracks are found, `SmartMuxManager` triggers candidate scanning.
- **Matching Algorithm**: Searches the local device for audio files with identical or fuzzy-matching filenames, close durations (within ±2s), and matching creation dates.
- **Zero-Reencoding Playback**: Uses AndroidX Media3's `MergingMediaSource` to multiplex video and audio tracks in memory at runtime without writing a remuxed file.
- **Pairing Cache**: `SmartAudioPairingCache` records confirmed pairings in SQLite/SharedPreferences so subsequent playbacks load instantly.

### 4.3. High-Speed MediaStore Scanner (`VideoScannerPlugin.java` & `library.ts`)
- Queries Android's `MediaStore.Video.Media` with normalized projection columns (ID, title, path, duration, size, resolution, mimeType, dateAdded, dateModified).
- Handles Android 10-16 storage permissions (`READ_MEDIA_VIDEO`, `READ_MEDIA_VISUAL_USER_SELECTED`, and legacy `READ_EXTERNAL_STORAGE`).
- ContentObserver monitors `MediaStore` for external additions/deletions, triggering reactive re-scans without manual user reload.
- High-efficiency thumbnail generation via `ThumbnailUtils` / `ContentResolver.loadThumbnail`.

### 4.4. Private Vault (`VideoVaultPlugin.java` & `vault.ts`)
- **Storage Isolation**: Videos are relocated into an app-private hidden directory (`.vidora_vault`) equipped with `.nomedia` files to prevent exposure to Android gallery apps.
- **Security**: PIN authentication uses PBKDF2 with HMAC-SHA256 (10,000 iterations, 256-bit key) and cryptographically secure random salt.
- **Biometrics**: Integrated with `BiometricPrompt` for fingerprint and facial authentication.
- **Live Transfer Modal**: Large video transfers emit progressive chunk events (`vaultProgress`) informing the Angular frontend of transferred bytes, remaining bytes, and percentage.
- **Strict Privacy Isolation**: Vault videos are strictly excluded from history (`history.ts`), playlists (`playlist.ts`), and standard library scans.

### 4.5. Recycle Bin & Soft Deletion (`recycle-bin.ts` & `VideoScannerPlugin.java`)
- Videos deleted by the user can be moved to the app's internal Recycle Bin rather than permanently erased.
- **30-Day Retention**: Each trashed item has an `expiresAt` timestamp (30 days from deletion).
- **Periodic Purge**: Background worker runs every 6 hours on app startup to permanently purge expired files.
- **Full Restoration**: Videos can be restored to their original folder path with original metadata intact.

### 4.6. Ultra-Smooth AdMob Native Ads (`AdMobNativePlugin.java` & `admob.ts`)
- Rather than displaying slow, jittery web-based ads, native Android `NativeAdView` instances are inflated over placeholder elements.
- **Direct JS Interface**: A custom `@JavascriptInterface` (`VidoraNativeAdBridge.updatePosition(...)` and `VidoraNativeAdBridge.setViewportBottom(...)`) sends coordinates and bottom bar bounds straight from web scroll/effect listeners to Java, clipping native ad overlays strictly above `<app-bottom-nav>`, `.music-mini-player`, and `.home-music-mini-bar` for overlap-free 60fps scrolling.
- **Smart Placements**:
  - Home (`home_top_native`, `home_bottom_native`) with responsive bottom clearance above the Resume FAB & Home Music mini-bar.
  - Library folder feed (`insertFolderNativeAds`), Music Library (`music_top_native`, `music_bottom_native`), Status Saver (`status_top_native`, `status_bottom_native`).
  - Now Playing showcase (`music_player_native`): replaces the vinyl artwork for the first 10 seconds when opening Now Playing (with a live countdown chip) alongside a persistent bottom banner ad while Now Playing remains open.
  - Bottom banner ads displayed on eligible non-conflicting views (excluded from `/music` library and `/status-saver`; enabled dynamically while Now Playing sheet is active).

### 4.7. Priority Navigation Stack (`navigation.ts`)
- Intercepts the Android hardware back button via Capacitor `App.addListener('backButton')`.
- Maintains a priority-ordered handler registry:
  - Priority 100: Active fullscreen video player overlay controls.
  - Priority 50: Secondary dialogs / confirmation sheets / PIN modals.
  - Priority 40: Action sheets / sorting drawers.
  - Priority 10: Screen back-navigation to previous canonical routes.
- Prevents accidental application exit when dismissing dialogs or sub-menus.

### 4.8. Comprehensive Internationalization (`translation.ts`)
- Supports **18 Languages**:
  1. English (`en`)
  2. Hindi (`hi`)
  3. Punjabi (`pa`)
  4. Bengali (`bn`)
  5. Telugu (`te`)
  6. Tamil (`ta`)
  7. Marathi (`mr`)
  8. Gujarati (`gu`)
  9. Kannada (`kn`)
  10. Malayalam (`ml`)
  11. Spanish (`es`)
  12. French (`fr`)
  13. German (`de`)
  14. Japanese (`ja`)
  15. Arabic (`ar`)
  16. Russian (`ru`)
  17. Chinese (`zh`)
  18. Portuguese (`pt`)
- Reactive language switching updates UI text immediately without app reload via `TranslatePipe` and `TranslationService`.

### 4.9. Background Music Player (`MusicPlaybackService.java`, `MusicPlayerPlugin.java`, `music.ts`)
- **Media3 Foreground Service**: `MusicPlaybackService` extends `MediaSessionService` with `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, audio focus handling, noisy headphone auto-pause, and integrated `Equalizer` + `BassBoost` effects bound to the live audio session ID.
- **Library & Organization**: Scans MediaStore audio (`READ_MEDIA_AUDIO`) with embedded album artwork extraction (`getAlbumArt`), grouped into 5 horizontally swipeable tabs (`Songs | Folders | Albums | Artists | Favorites`).
- **Player & Conflict Guard**: Features an animated vinyl disc with tonearm, live equalizer bars, interactive Audio Equalizer modal (presets, 5-band sliders, Bass Boost), queue management, speed controls, sleep timer, and a docked mini-bar on both `/music` and `/`. Automatically pauses music playback in `PlayerService.loadSource()` when starting video playback.

### 4.10. WhatsApp Status Saver (`WhatsAppStatusPlugin.java`, `whatsapp-status.service.ts`, `status-saver.ts`)
- **SAF + Legacy Support**: Uses `ACTION_OPEN_DOCUMENT_TREE` persisted URI permissions for Android 11+ WhatsApp and WhatsApp Business `.Statuses` folders (with legacy filesystem fallback on API 29).
- **Slide UI & Export**: Compact 3-column cards styled with Material 3 tokens, horizontal swipe navigation across `Videos | Photos | Saved` tabs plus swipeable lightbox photo viewer, and MediaStore export to the user's `Pictures/Chaupal Statuses` & `Movies/Chaupal Statuses` collections (`saveStatus`, `shareStatus`, `deleteSavedStatus`).

### 4.11. Unified 3-Tab Bottom Navigation (`app-bottom-nav.component.ts`)
- Fixed 3-tab bottom bar (`Videos` -> `/`, `Music` -> `/music`, `Status Saver` -> `/status-saver`) shared across the three primary hubs, hidden during multi-select actions and fullscreen modals.

---

## 5. Android 15 & 16 Compatibility Mandates

The project includes specialized patches to fulfill Google Play requirements for Android 15 (Vanilla Ice Cream) and Android 16 (Baklava):

1. **Edge-to-Edge Execution**:
   - `MainActivity.java` avoids `EdgeToEdge.enable(this)` (preventing Play Console Android 15 edge-to-edge deprecated API warnings) and configures `WindowCompat.setDecorFitsSystemWindows(window, false)`, `setStatusBarContrastEnforced(false)`, `setNavigationBarContrastEnforced(true)` (API 29+), and `applyDisplayCutoutMode(window)`.
2. **Play Core Deprecation Fix (`build.gradle`)**:
   - Monolithic `com.google.android.play:core` is blocked via Gradle resolution strategy and replaced with `com.google.android.play:app-update:2.1.0` and `review:2.0.2` to eliminate the deprecated `HsdpShimActivity` cutout mode warning.
3. **Safe Area Inset Transmission**:
   - Insets from `WindowInsetsCompat.Type.systemBars()` and `displayCutout()` are queried and piped into CSS root custom variables (`--safe-area-inset-top`, `--safe-area-inset-bottom`, `--sat`, `--sab`, etc.).
4. **R8 Full Optimization & Resource Shrinking**:
   - `minifyEnabled true` and `shrinkResources true` enabled in `android/app/build.gradle` for production releases.
   - Configured with `proguard-android-optimize.txt` for aggressive inlining, class merging, and dead-code removal.
   - Protected against aggressive resource pruning via `android/app/src/main/res/raw/keep.xml` (`tools:shrinkMode="safe"`).

---

## 6. Build, Test & Release Workflows

### Common Scripts (`package.json`)
```bash
# Start local Angular development server
npm start

# Compile production web bundle (outputs to dist/vidora-player/browser)
npm run build

# Synchronize web assets to native Android project
npm run android:sync

# Open Android Studio project
npm run android:open

# Run on connected Android device/emulator
npm run android:run

# Build debug APK directly via command line
npm run android:build

# Build production signed release APK
cd android && .\gradlew.bat :app:assembleRelease

# Build production signed Google Play Android App Bundle (.aab)
cd android && .\gradlew.bat :app:bundleRelease

# Execute unit tests with Vitest
npm test
```

### Release Signing & Keystore
- **Keystore File:** `VidoraSigning/vidora-upload-key-new.jks`
- **Configuration File:** `chaupal-player/android/keystore.properties`
- **Key Alias:** `vidora-upload-key`
- **Store / Key Password:** Configured in `keystore.properties` (never commit raw credentials to public remotes).

### Splash & Icon Generation
A custom PowerShell utility generates all Android splash images and adaptive mipmap icons:
```powershell
cd chaupal-player
powershell -ExecutionPolicy Bypass -File scripts\generate-splash.ps1
```

---

## 7. Crucial Rules & Gotchas for Future Development

1. **Vault Video Leak Prevention**:
   - Never log, save to history, or pass vault videos (`vault_*`, `.vidora_vault`, `.vsafe`) to standard media services.
   - Check `video.id.startsWith('vault_')` or `video.filePath.includes('.vidora_vault')` when adding media handling features.
2. **Direct JS Interface Integrity**:
   - Do not remove or alter `VidoraNativeAdBridge.updatePosition` or `VidoraNativeAdBridge.setViewportBottom` calls inside `NativeAdCardComponent`; this provides 60fps native ad alignment over web scroll and clips ads above bottom bars/mini-players.
3. **Hardware Back Button**:
   - Always register any new overlay, bottom sheet, or modal with `NavigationService.registerHandler(id, priority, fn)` and unregister it in `ngOnDestroy`.
4. **Android Insets**:
   - Always style top bars and bottom navigation bars using `var(--safe-area-inset-top)` and `var(--safe-area-inset-bottom)` to guarantee notch and gesture bar clearance across all phone manufacturers.
5. **No Direct `cd` Commands**:
   - When running CLI tasks in tooling, always specify working directory (`Cwd`) explicitly rather than using shell `cd`.
6. **Android Gradle Plugin 9.0 Compatibility Guard**:
   - Do not prematurely force AGP 9.0+ on Capacitor 8 projects. Third-party Capacitor plugins (`@capacitor-community/admob`, etc.) currently rely on `kotlin-android` which conflicts with AGP 9.0's Built-in Kotlin DSL. The project baseline is pinned to the verified stable AGP `8.13.2` + Gradle `8.14.3` stack.
7. **Player Auto-Rotation & Large Video Seeking**:
   - Device auto-rotation during playback utilizes `ActivityInfo.SCREEN_ORIENTATION_SENSOR` combined with an active `OrientationEventListener` so tilting rotates the video even if global phone auto-rotate is toggled off. Unlocked on player enter, locked with the in-player "Rot Lock" toggle, and reset to `SCREEN_ORIENTATION_UNSPECIFIED` on exit.
   - Large video file seeking utilizes low latency `DefaultLoadControl` thresholds (`minBufferMs: 2500`, `bufferForPlaybackAfterRebufferMs: 500`) and a 2.5s stall recovery watchdog, combined with debounced seek commitment (`commitSeek`) to prevent loader pipeline deadlocks during large file scrubbing.
8. **R8 Optimized Resource Shrinking & Memory Optimization (Play Console)**:
   - Configured `android.r8.optimizedResourceShrinking=true` and `android.enableR8.fullMode=true` in `gradle.properties` to satisfy Google Play's R8 optimization advisory.
   - Resource shrinker is set to `tools:shrinkMode="strict"` with whitelist keep rules in `keep.xml` for all visual drawables and layouts, drastically reducing DEX size and runtime memory consumption.
9. **Picture-in-Picture (PiP) Aspect Ratio & Alignment**:
   - `getClampedVideoAspectRatio()` accounts for `pixelWidthHeightRatio` (anamorphic videos), `unappliedRotationDegrees` / `Format.rotationDegrees` (vertical/portrait phone videos), and clamps within Android's `[100/239, 239/100]` range.
   - Entering PiP forces `MATCH_PARENT` centered `Gravity.CENTER`, `RESIZE_MODE_FIT`, `rotation=0`, `scale=1`, and prevents `handleOnConfigurationChanged` from overwriting PiP layout with mid-transition pixel dimensions; exiting PiP restores live post-transition bounds, scale, rotation, and resize mode.

