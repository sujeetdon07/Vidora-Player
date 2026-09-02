import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vidora.player',
  appName: 'Vidora Player',
  webDir: 'dist/chaupal-player/browser',
  backgroundColor: '#000000',

  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: '#000000',
      showSpinner: false,
    },
    Media: {
      androidGalleryMode: true,
    },
  },
};

export default config;