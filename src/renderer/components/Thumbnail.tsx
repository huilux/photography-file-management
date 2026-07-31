import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { MediaKind, ThumbnailResult } from '../../shared/contracts';

const cache = new Map<string, ThumbnailResult>();

interface ThumbnailProps {
  path: string;
  kind: MediaKind;
  size?: number;
  alt?: string;
  className?: string;
  lazy?: boolean;
  root?: RefObject<Element | null> | null;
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
}: ThumbnailProps) {
  const key = `${path}:${size}`;
  const [result, setResult] = useState<ThumbnailResult | null>(() => cache.get(key) ?? null);
  const [loading, setLoading] = useState(!cache.has(key));
  const { ref: placeholderRef, inView } = useInView(lazy, root);
  const shouldLoad = !lazy || inView;

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    const cached = cache.get(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    void window.photography
      .getThumbnail(path, size)
      .then((thumbnail) => {
        cache.set(key, thumbnail);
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
