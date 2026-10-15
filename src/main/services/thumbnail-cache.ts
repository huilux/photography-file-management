import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FileIdentity } from '../../shared/contracts';

export const THUMBNAIL_BUCKETS = [256, 512, 1024, 2048] as const;
export type ThumbnailBucket = (typeof THUMBNAIL_BUCKETS)[number];

const FAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Bump when the rendering pipeline changes so old pixels cannot mask a fix.
const RENDER_VERSION = 2;

export function bucketFor(size: number): ThumbnailBucket {
  for (const bucket of THUMBNAIL_BUCKETS) {
    if (size <= bucket) return bucket;
  }
  return THUMBNAIL_BUCKETS[THUMBNAIL_BUCKETS.length - 1];
}

export type CacheLookup =
  | { kind: 'hit'; dataUrl: string; width: number; height: number }
  | { kind: 'upscale-source'; buffer: Buffer; width: number; height: number }
  | { kind: 'fail'; reason?: string }
  | { kind: 'miss' };

export interface ThumbnailSourceIdentity extends FileIdentity {
  ctimeMs: number;
}

interface IndexRecord extends ThumbnailSourceIdentity {
  renderVersion: number;
  width: number;
  height: number;
}

interface FailRecord extends ThumbnailSourceIdentity {
  renderVersion: number;
  createdAt: string;
  reason: string;
}

export interface ThumbnailCache {
  read(filePath: string, bucket: ThumbnailBucket, stats: ThumbnailSourceIdentity): Promise<CacheLookup>;
  write(filePath: string, bucket: ThumbnailBucket, data: { buffer: Buffer; width: number; height: number }, stats: ThumbnailSourceIdentity): Promise<void>;
  writeFail(filePath: string, bucket: ThumbnailBucket, reason: string, stats: ThumbnailSourceIdentity): Promise<void>;
}

function sourceIdentity(stats: ThumbnailSourceIdentity): ThumbnailSourceIdentity {
  return { size: stats.size, mtimeMs: stats.mtimeMs, dev: stats.dev, ino: stats.ino, ctimeMs: stats.ctimeMs };
}

export function sameThumbnailSource(record: Partial<ThumbnailSourceIdentity>, stats: ThumbnailSourceIdentity): boolean {
  return record.mtimeMs === stats.mtimeMs && record.size === stats.size
    && record.dev === stats.dev && record.ino === stats.ino && record.ctimeMs === stats.ctimeMs;
}

const SWALLOW = (): void => {};

function keyOf(filePath: string): string {
  return crypto.createHash('md5').update(path.resolve(filePath)).digest('hex');
}

function largerBuckets(bucket: ThumbnailBucket): ThumbnailBucket[] {
  return THUMBNAIL_BUCKETS.filter((value) => value > bucket);
}

export function createThumbnailCache(cacheDirectory: string): ThumbnailCache {
  const ensureDir = async (): Promise<void> => {
    await fs.mkdir(cacheDirectory, { recursive: true }).catch(SWALLOW);
  };

  const dataPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.jpg`);
  const indexPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.json`);
  const failPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.fail`);

  async function readJson<T>(file: string): Promise<T | null> {
    try {
      const { size } = await fs.stat(file);
      if (size > 65536) return null;
      const raw = await fs.readFile(file, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async function atomicWrite(file: string, data: Buffer | string): Promise<void> {
    await ensureDir();
    const tmp = `${file}.${crypto.randomBytes(16).toString('hex')}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }

  async function removeStale(key: string, bucket: ThumbnailBucket): Promise<void> {
    await Promise.all([
      fs.unlink(dataPath(key, bucket)).catch(SWALLOW),
      fs.unlink(indexPath(key, bucket)).catch(SWALLOW),
      fs.unlink(failPath(key, bucket)).catch(SWALLOW),
    ]);
  }

  return {
    async read(filePath, bucket, stats) {
      await ensureDir();
      const key = keyOf(filePath);

      // 1. fail record
      const fail = await readJson<FailRecord>(failPath(key, bucket));
      if (fail) {
        const fresh = Date.now() - new Date(fail.createdAt).getTime() < FAIL_TTL_MS;
        const sameFile = sameThumbnailSource(fail, stats);
        if (fresh && sameFile && fail.renderVersion === RENDER_VERSION) return { kind: 'fail', reason: typeof fail.reason === 'string' ? fail.reason : undefined };
        await fs.unlink(failPath(key, bucket)).catch(SWALLOW);
      }

      // 2. exact bucket hit
      const index = await readJson<IndexRecord>(indexPath(key, bucket));
      if (index && sameThumbnailSource(index, stats) && index.renderVersion === RENDER_VERSION) {
        try {
          const buffer = await fs.readFile(dataPath(key, bucket));
          return {
            kind: 'hit',
            dataUrl: `data:image/jpeg;base64,${buffer.toString('base64')}`,
            width: index.width,
            height: index.height,
          };
        } catch {
          await removeStale(key, bucket);
        }
      } else if (index) {
        await removeStale(key, bucket);
      }

      // 3. upscale-source: smallest larger bucket that is fresh
      for (const larger of largerBuckets(bucket)) {
        const largerIndex = await readJson<IndexRecord>(indexPath(key, larger));
        if (!largerIndex || !sameThumbnailSource(largerIndex, stats) || largerIndex.renderVersion !== RENDER_VERSION) continue;
        try {
          const buffer = await fs.readFile(dataPath(key, larger));
          return { kind: 'upscale-source', buffer, width: largerIndex.width, height: largerIndex.height };
        } catch {
          await removeStale(key, larger);
        }
      }

      return { kind: 'miss' };
    },

    async write(filePath, bucket, data, stats) {
      const key = keyOf(filePath);
      const record: IndexRecord = {
        renderVersion: RENDER_VERSION,
        ...sourceIdentity(stats),
        width: data.width,
        height: data.height,
      };
      try {
        // remove fail first so a crash between writing the new cache and
        // deleting the fail record cannot leave a stale fail shadowing it
        await fs.unlink(failPath(key, bucket)).catch(SWALLOW);
        await atomicWrite(dataPath(key, bucket), data.buffer);
        await atomicWrite(indexPath(key, bucket), JSON.stringify(record));
      } catch {
        SWALLOW();
      }
    },

    async writeFail(filePath, bucket, reason, stats) {
      const key = keyOf(filePath);
      const safeReason = reason.length > 500 ? reason.slice(0, 500) : reason;
      const record: FailRecord = {
        renderVersion: RENDER_VERSION,
        createdAt: new Date().toISOString(),
        ...sourceIdentity(stats),
        reason: safeReason,
      };
      try {
        await atomicWrite(failPath(key, bucket), JSON.stringify(record));
      } catch {
        SWALLOW();
      }
    },
  };
}
