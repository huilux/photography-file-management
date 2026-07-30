import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { nativeImage } from 'electron';
import type { ThumbnailResult } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension } from '../../shared/media-formats';
import { assertRealFile } from './filesystem';

async function nativeThumbnail(filePath: string, size: number): Promise<ThumbnailResult | null> {
  try {
    const image = await nativeImage.createThumbnailFromPath(filePath, {
      width: size,
      height: size,
    });
    if (image.isEmpty()) return null;
    const dimensions = image.getSize();
    return {
      dataUrl: image.toDataURL(),
      width: dimensions.width,
      height: dimensions.height,
      source: 'native',
    };
  } catch {
    return null;
  }
}

function ffmpegPoster(filePath: string, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        '0',
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        `scale=${size}:${size}:force_original_aspect_ratio=decrease`,
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        'pipe:1',
      ],
      {
        encoding: 'buffer',
        maxBuffer: 32 * 1024 * 1024,
        timeout: 30_000,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
        } else {
          resolve(stdout);
        }
      },
    );
  });
}

async function embeddedRawPreview(
  filePath: string,
  size: number,
): Promise<ThumbnailResult | null> {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-manager-preview-'));
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        '/usr/bin/exiv2',
        ['-ep', '-l', temporaryDirectory, filePath],
        { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const entries = await fs.readdir(temporaryDirectory);
    const previews = await Promise.all(
      entries.map(async (name) => {
        const previewPath = path.join(temporaryDirectory, name);
        return { path: previewPath, stats: await fs.stat(previewPath) };
      }),
    );
    previews.sort((a, b) => b.stats.size - a.stats.size);
    if (previews.length === 0) return null;
    const result = await nativeThumbnail(previews[0].path, size);
    return result ? { ...result, source: 'embedded-preview' } : null;
  } catch {
    return null;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function getThumbnail(
  filePath: string,
  size: number,
): Promise<ThumbnailResult> {
  await assertRealFile(filePath);
  const kind = mediaKindForExtension(extensionOf(path.basename(filePath)));

  if (kind === 'image') {
    const thumbnail = await nativeThumbnail(filePath, size);
    if (thumbnail) return thumbnail;
  }
  if (kind === 'raw') {
    const preview = await embeddedRawPreview(filePath, size);
    if (preview) return preview;
  }
  if (kind === 'video') {
    try {
      const buffer = await ffmpegPoster(filePath, size);
      const image = nativeImage.createFromBuffer(buffer);
      if (!image.isEmpty()) {
        const dimensions = image.getSize();
        return {
          dataUrl: image.toDataURL(),
          width: dimensions.width,
          height: dimensions.height,
          source: 'video-poster',
        };
      }
    } catch {
      // The common fallback below explains that no preview is available.
    }
  }

  return {
    dataUrl: null,
    width: null,
    height: null,
    source: 'unavailable',
    message: '此格式没有可用的缩略图',
  };
}

