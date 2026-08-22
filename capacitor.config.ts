import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chaupal.player',
  appName: 'Vidora Player',
  webDir: 'dist/chaupal-player/browser',
  backgroundColor: '#000000',

  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: true,
      launchFadeOutDuration: 0,
      backgroundColor: '#000000',
      showSpinner: false,
    },
    Media: {
      androidGalleryMode: true,
    },
  },
};

export default config;