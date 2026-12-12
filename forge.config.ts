import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';
import type { ForgeConfig } from '@electron-forge/shared-types';

const config: ForgeConfig = {
  packagerConfig: {
    // Vite bundles the UI but leaves sharp external. Keep its runtime dependencies
    // and let the native loader resolve the binding and libvips beside one another.
    ignore: (file) => {
      if (!file || file === '/.vite' || file.startsWith('/.vite/')) return false;
      if (file === '/node_modules' || file === '/node_modules/@img') return false;
      return !/^\/node_modules\/(sharp|detect-libc|semver|@img\/(colour|sharp-[^/]+))(\/|$)/.test(file);
    },
    asar: { unpackDir: 'node_modules/@img' },
    executableName: 'photography-file-management',
  },
  rebuildConfig: {},
  makers: [
    new MakerDeb({
      options: {
        name: 'photography-file-management',
        productName: '摄影素材管理',
        categories: ['Graphics', 'Utility'],
      },
    }),
    new MakerRpm({
      options: {
        name: 'photography-file-management',
        productName: '摄影素材管理',
        categories: ['Graphics', 'Utility'],
      },
    }),
    new MakerZIP({}, ['linux']),
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'src/main.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
