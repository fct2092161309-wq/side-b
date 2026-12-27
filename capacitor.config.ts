import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.sideb.journal',
  appName: 'Side B',
  webDir: 'dist',
  android: {
    backgroundColor: '#F3ECE1',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F3ECE1',
    },
  },
};

export default config;
