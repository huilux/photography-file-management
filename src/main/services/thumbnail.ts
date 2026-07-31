import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ThumbnailResult } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension } from '../../shared/media-formats';
import { assertRealFile } from './filesystem';
import {
  bucketFor,
  type ThumbnailBucket,
  type ThumbnailCache,
} from './thumbnail-cache';
import type { ThumbnailQueue } from './thumbnail-queue';
import { renderThumbnail, type RenderedThumbnail } from './thumbnail-render';

const execFileAsync = promisify(execFile);

export interface ThumbnailDeps {
  cache: ThumbnailCache;
  queue: ThumbnailQueue;
  render?: (source: string | Buffer, bucket: number) => Promise<RenderedThumbnail>;
}

export interface ThumbnailService {
  getThumbnail(filePath: string, size: number): Promise<ThumbnailResult>;
}

const UNAVAILABLE: ThumbnailResult = {
  dataUrl: null,
  width: null,
  height: null,
  source: 'unavailable',
  message: '此格式没有可用的缩略图',
};

function ffmpegPoster(filePath: string, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/ffmpeg',
      [
        '-v', 'error', '-ss', '0', '-i', filePath, '-frames:v', '1',
        '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease`,
        '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 30_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

async function embeddedRawPreview(filePath: string): Promise<string | null> {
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
    return previews[0].path;
  } catch {
    return null;
  }
}

export function createThumbnailService(deps: ThumbnailDeps): ThumbnailService {
  const { cache, queue } = deps;
  const render = deps.render ?? renderThumbnail;
  const chains = new Map<string, Promise<unknown>>();

  async function produce(
    filePath: string,
    bucket: ThumbnailBucket,
    stats: { mtimeMs: number; size: number },
  ): Promise<ThumbnailResult> {
    const lookup = await cache.read(filePath, bucket, stats);

    if (lookup.kind === 'fail') return UNAVAILABLE;

    if (lookup.kind === 'hit') {
      return {
        dataUrl: lookup.dataUrl,
        width: lookup.width,
        height: lookup.height,
        source: 'cache',
      };
    }

    // upscale-source: reuse the larger bucket's buffer directly — no re-render,
    // no re-read of the original. Front-end scales visually.
    if (lookup.kind === 'upscale-source') {
      return {
        dataUrl: `data:image/jpeg;base64,${lookup.buffer.toString('base64')}`,
        width: lookup.width,
        height: lookup.height,
        source: 'cache',
      };
    }

    // miss: generate
    let source: string | Buffer | null = null;
    let semanticSource: ThumbnailResult['source'] = 'cache';
    const ext = extensionOf(path.basename(filePath));
    const kind = mediaKindForExtension(ext);

    if (kind === 'image') {
      source = filePath;
    } else if (kind === 'raw') {
      source = await embeddedRawPreview(filePath);
      semanticSource = 'embedded-preview';
    } else if (kind === 'video') {
      try {
        source = await ffmpegPoster(filePath, bucket);
        semanticSource = 'video-poster';
      } catch {
        source = null;
      }
    }

    if (!source) {
      await cache.writeFail(filePath, bucket, 'no source', stats);
      return UNAVAILABLE;
    }

    try {
      const rendered = await render(source, bucket);
      await cache.write(filePath, bucket, rendered, stats);
      return {
        dataUrl: `data:image/jpeg;base64,${rendered.buffer.toString('base64')}`,
        width: rendered.width,
        height: rendered.height,
        source: semanticSource,
      };
    } catch (error) {
      await cache.writeFail(
        filePath,
        bucket,
        error instanceof Error ? error.message : String(error),
        stats,
      );
      return UNAVAILABLE;
    }
  }

  return {
    getThumbnail(filePath, size) {
      const key = path.resolve(filePath);
      const prev = chains.get(key) ?? Promise.resolve();
      // A previous rejection (e.g. missing file) must NOT cascade into the next
      // request for the same path — swallow the prior rejection before chaining.
      const next = prev
        .catch(() => undefined)
        .then(() =>
          queue.run(async () => {
            const stats = await assertRealFile(filePath);
            const bucket = bucketFor(size);
            return produce(filePath, bucket, stats);
          }),
        );
      const settled = next.finally(() => {
        if (chains.get(key) === settled) chains.delete(key);
      });
      chains.set(key, settled);
      return settled;
    },
  };
}
