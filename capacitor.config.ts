import type { CapacitorConfig } from '@capacitor/cli';

const remoteAppUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: 'com.financelab.app',
  appName: 'FinanceLab',
  // The Vercel build emits its browser assets here. The native wrapper should
  // load the deployed HTTPS app so authenticated server functions and Neon
  // remain available; set CAPACITOR_SERVER_URL before `cap sync`.
  webDir: '.vercel/output/static',
  ...(remoteAppUrl
    ? {
        server: {
          url: remoteAppUrl,
          cleartext: false,
        },
      }
    : {}),
};

export default config;
