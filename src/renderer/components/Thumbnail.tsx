import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FileIdentity, MediaKind, ThumbnailResult } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { Button } from './Ui';

const cache = new Map<string, ThumbnailResult>();
interface PendingThumbnailRequest { promise: Promise<ThumbnailResult>; id: string; key: string; consumers: number; settled: boolean }
const pending = new Map<string, PendingThumbnailRequest>();
let cacheBytes = 0;
const resultBytes = (result: ThumbnailResult) => (result.dataUrl?.length ?? 0) * 2;

function readCache(key: string): ThumbnailResult | undefined {
  const value = cache.get(key);
  if (value) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
}

function forgetCache(key: string): void {
  const previous = cache.get(key);
  if (previous) cacheBytes -= resultBytes(previous);
  cache.delete(key);
}

function requestThumbnail(key: string, path: string, size: number, regenerate = false) {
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

interface ThumbnailProps {
  path: string;
  kind: MediaKind;
  size?: number;
  alt?: string;
  className?: string;
  lazy?: boolean;
  root?: RefObject<Element | null> | null;
  identity?: FileIdentity;
  ctimeMs?: number;
  retryable?: boolean;
}

function useInView(enabled: boolean, root: RefObject<Element | null> | null) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [inView, setInView] = useState(!enabled);
  const ref = useCallback((node: HTMLElement | null) => { setElement(node); }, []);
  useEffect(() => {
    if (!enabled || !element) return;
    const observer = new IntersectionObserver(entries => setInView(entries.some(entry => entry.isIntersecting)),
      { root: root?.current ?? null, threshold: 0.1 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, element, root]);
  return { ref, inView: !enabled || inView };
}

export function Thumbnail({
  path,
  kind,
  size = 480,
  alt = '',
  className = '',
  lazy = false,
  root = null,
  identity,
  ctimeMs,
  retryable = false,
}: ThumbnailProps) {
  const key = JSON.stringify([path, size, identity?.dev, identity?.ino, identity?.size, identity?.mtimeMs, ctimeMs]);
  const resultKey = useRef(key);
  const [storedResult, setResult] = useState<ThumbnailResult | null>(() => readCache(key) ?? null);
  const result = resultKey.current === key ? storedResult : null;
  const lease = useRef<(() => void) | null>(null);
  const [loading, setLoading] = useState(!cache.has(key));
  const { ref: placeholderRef, inView } = useInView(lazy, root);
  const shouldLoad = !lazy || inView;
  const requestGeneration = useRef(0);

  const load = useCallback((regenerate = false) => {
    const generation = ++requestGeneration.current;
    lease.current?.(); lease.current = null;
    resultKey.current = key;
    const cached = regenerate ? undefined : readCache(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      return;
    }

    if (regenerate) forgetCache(key);
    else setResult(null);
    setLoading(true);
    const request = requestThumbnail(key, path, size, regenerate);
    lease.current = request.release;
    void request.promise
      .then((thumbnail) => {
        if (generation === requestGeneration.current) setResult(thumbnail);
      })
      .catch((error) => {
        if (generation === requestGeneration.current) {
          setResult({ dataUrl: null, width: null, height: null, source: 'unavailable', message: errorMessage(error) });
        }
      })
      .finally(() => {
        request.release();
        if (generation === requestGeneration.current) { lease.current = null; setLoading(false); }
      });
  }, [key, path, size]);

  useEffect(() => {
    if (shouldLoad && !(resultKey.current === key && result?.dataUrl)) load();
    return () => { requestGeneration.current += 1; lease.current?.(); lease.current = null; };
  }, [load, shouldLoad]);

  if (result?.dataUrl) {
    return (
      <img
        ref={lazy ? placeholderRef : undefined}
        className={`thumbnail-image ${className}`}
        src={result.dataUrl}
        alt={alt}
        draggable={false}
        onError={() => {
          requestGeneration.current += 1;
          forgetCache(key);
          setLoading(false);
          setResult({ dataUrl: null, width: null, height: null, source: 'unavailable', message: '缓存预览无法显示，请重新生成。' });
        }}
      />
    );
  }

  const Icon = kind === 'video' ? Film : kind === 'image' || kind === 'raw' ? FileImage : File;
  return (
    <div
      ref={lazy ? placeholderRef : undefined}
      className={`thumbnail-placeholder ${className}`}
      role={retryable ? 'group' : 'img'}
      aria-label={loading ? '正在生成缩略图' : '无预览'}
      title={result?.message}
    >
      {loading ? <span className="thumbnail-loader" /> : result ? <Icon /> : <ImageOff />}
      <span>{loading ? '生成预览' : kind.toLocaleUpperCase('en-US')}</span>
      {retryable && result && (kind === 'image' || kind === 'raw' || kind === 'video') ? <>
        {result.message ? <small className="thumbnail-placeholder__reason">{result.message}</small> : null}
        <Button tone="quiet" aria-label="重新生成预览" disabled={loading}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); load(true); }}>
          {loading ? '正在重新生成…' : '重新生成预览'}
        </Button>
      </> : null}
    </div>
  );
}
