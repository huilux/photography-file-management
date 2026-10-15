import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ThumbnailResult } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension } from '../../shared/media-formats';
import { assertRealFile } from './filesystem';
import {
  bucketFor,
  sameThumbnailSource,
  type ThumbnailBucket,
  type ThumbnailCache,
  type ThumbnailSourceIdentity,
} from './thumbnail-cache';
import type { ThumbnailQueue } from './thumbnail-queue';
import { renderThumbnail, type RenderedThumbnail } from './thumbnail-render';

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

async function embeddedRawPreview(filePath: string): Promise<Buffer | null> {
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
    // Read the largest preview into memory so the temporary directory can be
    // cleaned up safely below — returning a path would leak the dir per request.
    return await fs.readFile(previews[0].path);
  } catch {
    return null;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export function createThumbnailService(deps: ThumbnailDeps): ThumbnailService {
  const { cache, queue } = deps;
  const render = deps.render ?? renderThumbnail;
  const pending = new Map<string, Promise<ThumbnailResult>>();

  async function produce(
    filePath: string,
    bucket: ThumbnailBucket,
    stats: ThumbnailSourceIdentity,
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

    // miss or upscale-source: produce the target bucket by rendering, then
    // cache and return the result for THIS bucket.
    //   - miss → source is the original file / embedded preview / video poster
    //   - upscale-source → source is the larger bucket's buffer; render shrinks
    //     it DOWN to the target bucket (sharp uses withoutEnlargement), so small
    //     cards get a small data URL and the bucket is cached for next time —
    //     never return the oversized buffer directly.
    let source: string | Buffer | null = null;
    let semanticSource: ThumbnailResult['source'] = 'cache';

    if (lookup.kind === 'upscale-source') {
      source = lookup.buffer;
    } else {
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
      const bucket = bucketFor(size);
      const key = `${path.resolve(filePath)}:${bucket}`;
      const existing = pending.get(key);
      if (existing) return existing;
      // Separate buckets have separate cache files. Do not make a full preview
      // wait for this file's small thumbnail at the back of the folder queue.
      const next = queue.run(async () => {
        const stats = await assertRealFile(filePath);
        const result = await produce(filePath, bucket, stats);
        const after = await assertRealFile(filePath);
        return sameThumbnailSource(stats, after) ? result : {
          ...UNAVAILABLE, message: '文件在生成预览期间发生变化，请重新读取或重试。',
        };
      }, bucket === 2048 ? 2 : bucket === 1024 ? 1 : 0);
      const settled = next.finally(() => {
        if (pending.get(key) === settled) pending.delete(key);
      });
      pending.set(key, settled);
      return settled;
    },
  };
}
