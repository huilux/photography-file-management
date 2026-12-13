import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readFileBuffer } from './file-content';
import type { FileIdentity, ThumbnailCacheSummary } from '../../shared/contracts';

export const THUMBNAIL_BUCKETS = [256, 512, 1024, 2048] as const;
export type ThumbnailBucket = (typeof THUMBNAIL_BUCKETS)[number];

const FAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHED_IMAGE_BYTES = 16 * 1024 * 1024;
// Bump when the rendering pipeline changes so old pixels cannot mask a fix.
const RENDER_VERSION = 2;
export const THUMBNAIL_CACHE_LIMIT_BYTES = 1024 ** 3;
const CACHE_NAME = /^([a-f0-9]{32}_(?:256|512|1024|2048))\.(?:jpg|json|fail)(?:\.[a-f0-9]{32}\.tmp)?$/u;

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
  getSummary(): Promise<ThumbnailCacheSummary>;
  clear(): Promise<ThumbnailCacheSummary>;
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

export function createThumbnailCache(cacheDirectory: string, limitBytes = THUMBNAIL_CACHE_LIMIT_BYTES): ThumbnailCache {
  if (!Number.isSafeInteger(limitBytes) || limitBytes < 1) throw new Error('缓存容量上限无效');
  const entries = new Map<string, { files: Map<string, number>; usedAt: number }>();
  let bytes = 0;
  let loaded = false;
  let pending: Promise<unknown> = Promise.resolve();
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = pending.then(task);
    pending = result.catch(() => { loaded = false; });
    return result;
  }
  const ensureDir = async (): Promise<void> => {
    await fs.mkdir(cacheDirectory, { recursive: true });
    if (!(await fs.lstat(cacheDirectory)).isDirectory()) throw new Error('预览缓存目录不是普通目录');
  };

  function track(name: string, size: number, usedAt = Date.now()): void {
    const key = CACHE_NAME.exec(name)?.[1];
    if (!key) return;
    const entry = entries.get(key) ?? { files: new Map<string, number>(), usedAt };
    bytes += size - (entry.files.get(name) ?? 0);
    entry.files.set(name, size);
    entry.usedAt = Math.max(entry.usedAt, usedAt);
    entries.delete(key);
    entries.set(key, entry);
  }

  async function remove(name: string): Promise<void> {
    try { await fs.unlink(path.join(cacheDirectory, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const key = CACHE_NAME.exec(name)?.[1];
    const entry = key ? entries.get(key) : undefined;
    if (!entry) return;
    bytes -= entry.files.get(name) ?? 0;
    entry.files.delete(name);
    if (!entry.files.size) entries.delete(key!);
  }

  async function scanEntries(): Promise<void> {
    await ensureDir();
    loaded = false;
    // shortcut: after restart, recency starts from cache mtime; persist access times if cross-session eviction matters.
    const previous = new Map(entries);
    entries.clear(); bytes = 0;
    const names = (await fs.readdir(cacheDirectory)).filter(name => CACHE_NAME.test(name));
    for (let offset = 0; offset < names.length; offset += 32) {
      const observations = await Promise.allSettled(names.slice(offset, offset + 32).map(async name => {
        try {
          const stats = await fs.lstat(path.join(cacheDirectory, name));
          const key = CACHE_NAME.exec(name)![1];
          if (stats.isFile()) track(name, stats.size, Math.max(stats.mtimeMs, previous.get(key)?.usedAt ?? 0));
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }));
      const failed = observations.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    }
    const sorted = [...entries].sort((a, b) => a[1].usedAt - b[1].usedAt);
    entries.clear();
    for (const [key, entry] of sorted) entries.set(key, entry);
    loaded = true;
  }

  async function prune(): Promise<void> {
    if (bytes <= limitBytes) return;
    for (const entry of entries.values()) {
      for (const name of entry.files.keys()) await remove(name);
      if (bytes <= limitBytes) break;
    }
  }

  async function prepare(): Promise<void> {
    await ensureDir();
    if (!loaded) { await scanEntries(); await prune(); }
  }

  const summary = (): ThumbnailCacheSummary => ({
    bytes, files: [...entries.values()].reduce((count, entry) => count + entry.files.size, 0), limitBytes,
  });

  const dataPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.jpg`);
  const indexPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.json`);
  const failPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.fail`);

  async function readJson<T>(file: string): Promise<T | null> {
    try {
      const raw = await readFileBuffer(file, 65536);
      return JSON.parse(raw.toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  async function atomicWrite(file: string, data: Buffer | string): Promise<void> {
    const tmp = `${file}.${crypto.randomBytes(16).toString('hex')}.tmp`;
    try {
      await fs.writeFile(tmp, data, { flag: 'wx', mode: 0o600 });
      await fs.rename(tmp, file);
      track(path.basename(file), Buffer.byteLength(data));
    } finally {
      await fs.unlink(tmp).catch(SWALLOW);
    }
  }

  async function removeStale(key: string, bucket: ThumbnailBucket): Promise<void> {
    await Promise.all([
      remove(path.basename(dataPath(key, bucket))),
      remove(path.basename(indexPath(key, bucket))),
      remove(path.basename(failPath(key, bucket))),
    ]);
  }

  return {
    read(filePath, bucket, stats) { return serialize(async (): Promise<CacheLookup> => {
      await prepare();
      const key = keyOf(filePath);
      const entry = entries.get(`${key}_${bucket}`);
      if (entry) { entry.usedAt = Date.now(); entries.delete(`${key}_${bucket}`); entries.set(`${key}_${bucket}`, entry); }

      // 1. fail record
      const fail = await readJson<FailRecord>(failPath(key, bucket));
      if (fail) {
        const fresh = Date.now() - new Date(fail.createdAt).getTime() < FAIL_TTL_MS;
        const sameFile = sameThumbnailSource(fail, stats);
        if (fresh && sameFile && fail.renderVersion === RENDER_VERSION) return { kind: 'fail', reason: typeof fail.reason === 'string' ? fail.reason : undefined };
        await remove(path.basename(failPath(key, bucket)));
      }

      // 2. exact bucket hit
      const index = await readJson<IndexRecord>(indexPath(key, bucket));
      if (index && sameThumbnailSource(index, stats) && index.renderVersion === RENDER_VERSION) {
        try {
          const buffer = await readFileBuffer(dataPath(key, bucket), MAX_CACHED_IMAGE_BYTES);
          if (!buffer.length) throw new Error('预览缓存为空');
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
          const buffer = await readFileBuffer(dataPath(key, larger), MAX_CACHED_IMAGE_BYTES);
          if (!buffer.length) throw new Error('预览缓存为空');
          const largerEntry = entries.get(`${key}_${larger}`);
          if (largerEntry) { largerEntry.usedAt = Date.now(); entries.delete(`${key}_${larger}`); entries.set(`${key}_${larger}`, largerEntry); }
          return { kind: 'upscale-source', buffer, width: largerIndex.width, height: largerIndex.height };
        } catch {
          await removeStale(key, larger);
        }
      }

      return { kind: 'miss' };
    }).catch(() => ({ kind: 'miss' as const })); },

    write(filePath, bucket, data, stats) { return serialize(async () => {
      await prepare();
      const key = keyOf(filePath);
      const record: IndexRecord = {
        renderVersion: RENDER_VERSION,
        ...sourceIdentity(stats),
        width: data.width,
        height: data.height,
      };
      // Remove failure first so it cannot shadow a successfully rewritten preview.
      await remove(path.basename(failPath(key, bucket)));
      await atomicWrite(dataPath(key, bucket), data.buffer);
      await atomicWrite(indexPath(key, bucket), JSON.stringify(record));
      await prune();
    }).catch(SWALLOW); },

    writeFail(filePath, bucket, reason, stats) { return serialize(async () => {
      await prepare();
      const key = keyOf(filePath);
      const safeReason = reason.length > 500 ? reason.slice(0, 500) : reason;
      const record: FailRecord = {
        renderVersion: RENDER_VERSION,
        createdAt: new Date().toISOString(),
        ...sourceIdentity(stats),
        reason: safeReason,
      };
      await atomicWrite(failPath(key, bucket), JSON.stringify(record));
      await prune();
    }).catch(SWALLOW); },
    getSummary() { return serialize(async () => {
      await scanEntries();
      await prune();
      return summary();
    }); },
    clear() { return serialize(async () => {
      await scanEntries();
      for (const entry of entries.values()) {
        for (const name of entry.files.keys()) await remove(name);
      }
      return summary();
    }); },
  };
}
