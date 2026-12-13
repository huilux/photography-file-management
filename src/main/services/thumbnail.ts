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
import { renderThumbnail, type PreviewOrientationFallback } from './thumbnail-render';

export interface ThumbnailDeps {
  cache: ThumbnailCache;
  queue: ThumbnailQueue;
  render?: typeof renderThumbnail;
}

export interface ThumbnailService {
  getThumbnail(filePath: string, size: number, regenerate?: boolean, signal?: AbortSignal): Promise<ThumbnailResult>;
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

async function rawOrientation(filePath: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile('/usr/bin/exiv2', ['-K', 'Exif.Image.Orientation', '-K', 'Exif.PanasonicRaw.Orientation', '-Pkv', filePath],
      { encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024 }, (error, stdout) => {
        if (error) { resolve(undefined); return; }
        const values = new Map<string, number>();
        for (const line of stdout.split(/\r?\n/u)) {
          const match = line.trim().match(/^(Exif\.(?:Image|PanasonicRaw)\.Orientation)\s+([1-8])$/u);
          if (match) values.set(match[1], Number(match[2]));
        }
        resolve(values.get('Exif.Image.Orientation') ?? values.get('Exif.PanasonicRaw.Orientation'));
      });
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
  interface PendingThumbnail {
    promise: Promise<ThumbnailResult>; regenerate: boolean; controller: AbortController; consumers: number; started: boolean;
  }
  const pending = new Map<string, PendingThumbnail>();
  function subscribe(key: string, entry: PendingThumbnail, signal?: AbortSignal): Promise<ThumbnailResult> {
    entry.consumers += 1;
    return new Promise((resolve, reject) => {
      let active = true;
      const release = () => {
        if (!active) return;
        active = false; signal?.removeEventListener('abort', abort);
        entry.consumers -= 1;
        if (!entry.consumers && !entry.started) {
          entry.controller.abort();
          if (pending.get(key) === entry) pending.delete(key);
        }
      };
      const abort = () => { release(); reject(signal?.reason); };
      signal?.addEventListener('abort', abort, { once: true });
      entry.promise.then(value => { if (active) { release(); resolve(value); } }, error => { if (active) { release(); reject(error); } });
      if (signal?.aborted) abort();
    });
  }

  async function produce(
    filePath: string,
    bucket: ThumbnailBucket,
    stats: ThumbnailSourceIdentity,
    regenerate: boolean,
  ): Promise<ThumbnailResult> {
    const lookup = regenerate ? { kind: 'miss' as const } : await cache.read(filePath, bucket, stats);

    if (lookup.kind === 'fail') return { ...UNAVAILABLE, message: lookup.reason ?? UNAVAILABLE.message };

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
    let fallbackOrientation: PreviewOrientationFallback | undefined;
    let failureReason = UNAVAILABLE.message!;

    if (lookup.kind === 'upscale-source') {
      source = lookup.buffer;
    } else {
      const ext = extensionOf(path.basename(filePath));
      const kind = mediaKindForExtension(ext);

      if (kind === 'image') {
        source = filePath;
      } else if (kind === 'raw') {
        source = await embeddedRawPreview(filePath);
        fallbackOrientation = () => rawOrientation(filePath);
        semanticSource = 'embedded-preview';
        failureReason = '未能读取 RAW 内嵌预览，请确认文件和读取工具可用。';
      } else if (kind === 'video') {
        try {
          source = await ffmpegPoster(filePath, bucket);
          semanticSource = 'video-poster';
        } catch (error) {
          source = null;
          failureReason = `无法生成视频预览：${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
        }
      }
    }

    if (!source) {
      await cache.writeFail(filePath, bucket, failureReason, stats);
      return { ...UNAVAILABLE, message: failureReason };
    }

    try {
      const rendered = await render(source, bucket, fallbackOrientation);
      await cache.write(filePath, bucket, rendered, stats);
      return {
        dataUrl: `data:image/jpeg;base64,${rendered.buffer.toString('base64')}`,
        width: rendered.width,
        height: rendered.height,
        source: semanticSource,
      };
    } catch (error) {
      const message = `无法生成预览：${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
      await cache.writeFail(filePath, bucket, message, stats);
      return { ...UNAVAILABLE, message };
    }
  }

  return {
    getThumbnail(filePath, size, regenerate = false, signal) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      const bucket = bucketFor(size);
      const key = `${path.resolve(filePath)}:${bucket}`;
      const existing = pending.get(key);
      if (existing && (!regenerate || existing.regenerate)) return subscribe(key, existing, signal);
      const controller = new AbortController();
      // Separate buckets have separate cache files. Do not make a full preview
      // wait for this file's small thumbnail at the back of the folder queue.
      const run = () => queue.run(async () => {
        entry.started = true;
        const stats = await assertRealFile(filePath);
        const result = await produce(filePath, bucket, stats, regenerate);
        const after = await assertRealFile(filePath);
        return sameThumbnailSource(stats, after) ? result : {
          ...UNAVAILABLE, message: '文件在生成预览期间发生变化，请重新读取或重试。',
        };
      }, bucket === 2048 ? 2 : bucket === 1024 ? 1 : 0, controller.signal);
      // Serialize an explicit rebuild after an ordinary read so cached failures
      // cannot satisfy the retry and cache files for one bucket never race.
      const next = (existing ? existing.promise.catch(() => undefined) : Promise.resolve()).then(run);
      const settled = next.finally(() => {
        if (pending.get(key)?.promise === settled) pending.delete(key);
      });
      const entry: PendingThumbnail = { promise: settled, regenerate, controller, consumers: 0, started: false };
      pending.set(key, entry);
      return subscribe(key, entry, signal);
    },
  };
}
