import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { FileIdentity, MediaKind, ThumbnailResult } from '../../shared/contracts';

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

function requestThumbnail(key: string, path: string, size: number): Promise<ThumbnailResult> {
  const existing = pending.get(key);
  if (existing) return existing;
  const request = window.photography.getThumbnail(path, size).then((value) => {
    if (!value.dataUrl) return value;
    cache.set(key, value);
    cacheBytes += resultBytes(value);
    // Bound both base64 storage and the number of small results.
    while (cache.size > 128 || cacheBytes > 24 * 1024 * 1024) {
      const oldest = cache.keys().next().value!;
      cacheBytes -= resultBytes(cache.get(oldest)!);
      cache.delete(oldest);
    }
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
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
}: ThumbnailProps) {
  const key = JSON.stringify([path, size, identity?.dev, identity?.ino, identity?.size, identity?.mtimeMs, ctimeMs]);
  const [result, setResult] = useState<ThumbnailResult | null>(() => readCache(key) ?? null);
  const [loading, setLoading] = useState(!cache.has(key));
  const { ref: placeholderRef, inView } = useInView(lazy, root);
  const shouldLoad = !lazy || inView;

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    const cached = readCache(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setResult(null);
    setLoading(true);
    void requestThumbnail(key, path, size)
      .then((thumbnail) => {
        if (active) setResult(thumbnail);
      })
      .catch(() => {
        if (active) {
          setResult({ dataUrl: null, width: null, height: null, source: 'unavailable' });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [key, path, size, shouldLoad]);

  if (result?.dataUrl) {
    return (
      <img
        className={`thumbnail-image ${className}`}
        src={result.dataUrl}
        alt={alt}
        draggable={false}
      />
    );
  }

  const Icon = kind === 'video' ? Film : kind === 'image' || kind === 'raw' ? FileImage : File;
  return (
    <div
      ref={lazy ? placeholderRef : undefined}
      className={`thumbnail-placeholder ${className}`}
      aria-label={loading ? '正在生成缩略图' : '无预览'}
    >
      {loading ? <span className="thumbnail-loader" /> : result ? <Icon /> : <ImageOff />}
      <span>{loading ? '生成预览' : kind.toLocaleUpperCase('en-US')}</span>
    </div>
  );
}
