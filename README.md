# VidoVista (Chaupal Player)

Local-first Android media suite powered by **Angular 21**, **Capacitor 8**, and **AndroidX Media3 1.8.0** (`com.vidora.player`).

## Core Features

- **4K/8K Video Player**: Hardware-accelerated Media3 ExoPlayer with gesture brightness/volume/scrubbing controls, pinch-to-zoom, Picture-in-Picture (PiP), subtitle styling, equalizer, SmartMux audio pairing, and Resume Video FAB.
- **Offline Music Player (`/music`)**: Dedicated background music player backed by `MusicPlaybackService` (`MediaSessionService`), supporting Songs, Folders, Albums, Artists, and Favorites with horizontal slide navigation, animated vinyl disc artwork, sleep timer, playback speed, lock-screen controls, and a Home mini-player bar.
- **WhatsApp Status Saver (`/status-saver`)**: Browse, preview, download to gallery (`Chaupal Statuses`), delete, and share photos/videos from WhatsApp & WA Business via Android Storage Access Framework (SAF), with horizontal slide navigation across `Videos | Photos | Saved` and swipeable lightbox preview.
- **Privacy & Library Management**: Biometric/PIN Private Vault (`.vidora_vault`), 30-day Recycle Bin (`.vidora_trash`), 36 themes, and 18 languages.

## Development & Verification

```bash
# Run Vitest unit tests
npm test

# Build web assets & sync Android project
npm run android:sync

# Build Android debug APK (inside android/)
.\gradlew.bat :app:assembleDebug

# Build signed production AAB (inside android/)
.\gradlew.bat :app:bundleRelease
```

See [memory.md](./memory.md) for detailed architecture, plugin contracts, and Android 15/16 compatibility notes.
