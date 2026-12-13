import { errorMessage } from './format';
import type { FileDescriptor, FileIdentity, ThumbnailResult } from '../../shared/contracts';

export function thumbnailRevision(path: string, identity?: FileIdentity, ctimeMs?: number) {
  return JSON.stringify([path, identity?.dev, identity?.ino, identity?.size, identity?.mtimeMs, ctimeMs]) + '\0';
}

// Failed results live for just the render that consumes a prepared frame.
// They are never put into the LRU, so a later explicit visit can retry.
const handoffs = new Map<string, ThumbnailResult>();

export function cachedThumbnail(key: string) {
  return cache.get(key) ?? handoffs.get(key);
}

const cache = new Map<string, ThumbnailResult>();
interface PendingThumbnailRequest { promise: Promise<ThumbnailResult>; id: string; key: string; consumers: number; settled: boolean }
const pending = new Map<string, PendingThumbnailRequest>();
let cacheBytes = 0;
const resultBytes = (result: ThumbnailResult) => (result.dataUrl?.length ?? 0) * 2;

export function readCache(key: string): ThumbnailResult | undefined {
  const value = cache.get(key);
  if (value) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value ?? handoffs.get(key);
}

export function forgetCache(key: string): void {
  const previous = cache.get(key);
  if (previous) cacheBytes -= resultBytes(previous);
  cache.delete(key);
}

/** Reuse an already rendered observation at another size while the requested image loads.
 * This never reads a neighbour from disk, and a same-path replacement cannot reuse old pixels. */
export function interimFrame(revision: string) {
  let best: { key: string; size: number; result: ThumbnailResult } | undefined;
  for (const [key, result] of cache) {
    if (!key.startsWith(revision) || !result.dataUrl) continue;
    const size = Math.max(result.width ?? 0, result.height ?? 0);
    if (!best || size > best.size) best = { key, size, result };
  }
  return best;
}

export function requestThumbnail(key: string, path: string, size: number, regenerate = false) {
  const requestKey = `${key}:${regenerate}`;
  let entry = pending.get(`${key}:true`) ?? (!regenerate ? pending.get(requestKey) : undefined);
  if (!entry) {
    const id = crypto.randomUUID();
    let operation: Promise<ThumbnailResult>;
    try { operation = window.photography.getThumbnail(path, size, regenerate, id); }
    catch (error) { operation = Promise.reject(error); }
    const created: PendingThumbnailRequest = { id, key: requestKey, consumers: 0, settled: false, promise: operation.then(value => {
      if (!value.dataUrl || !created.consumers) return value;
      forgetCache(key);
      cache.set(key, value); cacheBytes += resultBytes(value);
      while (cache.size > 128 || cacheBytes > 24 * 1024 * 1024) {
        const oldest = cache.keys().next().value!;
        cacheBytes -= resultBytes(cache.get(oldest)!); cache.delete(oldest);
      }
      return value;
    }).finally(() => {
      created.settled = true;
      if (pending.get(requestKey) === created) pending.delete(requestKey);
    }) };
    pending.set(requestKey, created); entry = created;
  }
  entry.consumers += 1;
  const shared = entry;
  let released = false;
  return { promise: shared.promise, release: () => {
    if (released) return;
    released = true; shared.consumers -= 1;
    if (!shared.consumers && !shared.settled) {
      if (pending.get(shared.key) === shared) pending.delete(shared.key);
      void window.photography.cancelThumbnail?.(shared.id).catch(() => undefined);
    }
  } };
}

/**
 * Decode only the requested observation. Prefer a cached contact sheet frame.
 * If cold, the single 2048 request populates the same cache the viewer consumes.
 * No original grant, playback session, or speculative neighbour reads are involved.
 */
export function preparePreview(file: FileDescriptor, size: number) {
  const revision = thumbnailRevision(file.path, file.identity, file.ctimeMs);
  const key = revision + size;
  const cached = readCache(key);
  const interim = !cached && file.ctimeMs !== undefined ? interimFrame(revision) : undefined;
  const request = cached || interim ? null : requestThumbnail(key, file.path, size);
  const image = new Image();
  let disposed = false;
  let handoff: ThumbnailResult | undefined;
  const decoded = (request?.promise ?? Promise.resolve(cached ?? interim?.result)).then(async result => {
    if (disposed || !result) return;
    if (!result.dataUrl) {
      handoff = result;
      handoffs.set(key, handoff);
      return;
    }
    image.src = result.dataUrl;
    await image.decode();
  }).catch(error => {
    if (disposed) return;
    if (interim) {
      forgetCache(interim.key);
      return; // The full-size request can still succeed.
    }
    forgetCache(key);
    handoff = { dataUrl: null, width: null, height: null, source: 'unavailable',
      message: image.hasAttribute('src') ? '缓存预览无法显示，请重新生成。' : errorMessage(error) };
    handoffs.set(key, handoff);
  });
  return {
    decoded,
    release() {
      disposed = true;
      if (handoff && handoffs.get(key) === handoff) handoffs.delete(key);
      request?.release();
      image.removeAttribute('src');
    },
  };
}
