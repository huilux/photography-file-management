import type { PhotographyApi } from './contracts';

declare global {
  const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
  const MAIN_WINDOW_VITE_NAME: string;

  interface Window {
    photography: PhotographyApi;
  }
}

export {};
