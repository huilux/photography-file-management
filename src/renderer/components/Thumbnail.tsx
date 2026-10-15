import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FileIdentity, MediaKind, ThumbnailResult } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { Button } from './Ui';

const cache = new Map<string, ThumbnailResult>();
const pending = new Map<string, Promise<ThumbnailResult>>();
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

function requestThumbnail(key: string, path: string, size: number, regenerate = false): Promise<ThumbnailResult> {
  const requestKey = `${key}:${regenerate}`;
  const existing = pending.get(`${key}:true`) ?? (!regenerate ? pending.get(requestKey) : undefined);
  if (existing) return existing;
  const operation = regenerate ? window.photography.getThumbnail(path, size, true) : window.photography.getThumbnail(path, size);
  const request = operation.then((value) => {
    if (!value.dataUrl) return value;
    forgetCache(key);
    cache.set(key, value);
    cacheBytes += resultBytes(value);
    // Bound both base64 storage and the number of small results.
    while (cache.size > 128 || cacheBytes > 24 * 1024 * 1024) {
      const oldest = cache.keys().next().value!;
      cacheBytes -= resultBytes(cache.get(oldest)!);
      cache.delete(oldest);
    }
    return value;
  }).finally(() => pending.delete(requestKey));
  pending.set(requestKey, request);
  return request;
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

function useInView(
  enabled: boolean,
  root: RefObject<Element | null> | null,
): { ref: RefObject<HTMLDivElement | null>; inView: boolean } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(!enabled);

  useEffect(() => {
    if (!enabled || inView || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { root: root?.current ?? null, threshold: 0.1 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, inView, root]);

  return { ref, inView };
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
  const [result, setResult] = useState<ThumbnailResult | null>(() => readCache(key) ?? null);
  const [loading, setLoading] = useState(!cache.has(key));
  const { ref: placeholderRef, inView } = useInView(lazy, root);
  const shouldLoad = !lazy || inView;
  const requestGeneration = useRef(0);

  const load = useCallback((regenerate = false) => {
    const generation = ++requestGeneration.current;
    const cached = regenerate ? undefined : readCache(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      return;
    }

    if (regenerate) forgetCache(key);
    else setResult(null);
    setLoading(true);
    void requestThumbnail(key, path, size, regenerate)
      .then((thumbnail) => {
        if (generation === requestGeneration.current) setResult(thumbnail);
      })
      .catch((error) => {
        if (generation === requestGeneration.current) {
          setResult({ dataUrl: null, width: null, height: null, source: 'unavailable', message: errorMessage(error) });
        }
      })
      .finally(() => {
        if (generation === requestGeneration.current) setLoading(false);
      });
  }, [key, path, size]);

  useEffect(() => {
    if (shouldLoad) load();
    return () => { requestGeneration.current += 1; };
  }, [load, shouldLoad]);

  if (result?.dataUrl) {
    return (
      <img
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
