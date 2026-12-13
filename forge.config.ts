import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';
import type { ForgeConfig } from '@electron-forge/shared-types';

const linuxIcon = path.join(__dirname, 'assets/icon.png');

const config: ForgeConfig = {
  hooks: {
    // Both Linux installers use the packaged LICENSE as their copyright file.
    postPackage: async (_config, { outputPaths, platform }) => {
      if (platform !== 'linux') return;
      const bundled = ['react', 'react-dom', 'scheduler', 'lucide-react', 'zod'];
      const notices = await Promise.all(bundled.map(async name =>
        name + '\n' + await readFile(path.join(__dirname, 'node_modules', name, 'LICENSE'), 'utf8')));
      const project = await readFile(path.join(__dirname, 'LICENSE'), 'utf8');
      for (const output of outputPaths) {
        const file = path.join(output, 'LICENSE');
        const electron = await readFile(file, 'utf8');
        await writeFile(file, [project, 'Electron\n' + electron, ...notices].join('\n\n'));
      }
    },
  },
  packagerConfig: {
    // Vite bundles the UI but leaves sharp external. Keep its runtime dependencies
    // and let the native loader resolve the binding and libvips beside one another.
    ignore: (file) => {
      if (!file || file === '/.vite' || file.startsWith('/.vite/')) return false;
      if (file === '/assets' || file === '/assets/icon.png') return false;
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
        icon: linuxIcon,
        categories: ['Graphics'],
        section: 'graphics',
        depends: ['libasound2t64 | libasound2', 'libcups2t64 | libcups2', 'libxkbcommon0', 'libglib2.0-bin'],
        recommends: ['exiv2', 'ffmpeg'],
      },
    }),
    new MakerRpm({
      options: {
        name: 'photography-file-management',
        productName: '摄影素材管理',
        icon: linuxIcon,
        categories: ['Graphics'],
        requires: ['alsa-lib', 'cups-libs', 'libxkbcommon', 'glib2'],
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
