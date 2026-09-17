import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vidora.player',
  appName: 'VidoVista',
  webDir: 'dist/vidora-player/browser',
  backgroundColor: '#070913',

  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
      splashFullScreen: true,
      splashImmersive: true,
    },
    Media: {
      androidGalleryMode: true,
    },
  },
};

export default config;