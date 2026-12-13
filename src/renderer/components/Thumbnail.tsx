import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FileIdentity, MediaKind, ThumbnailResult } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { Button } from './Ui';
import { cachedThumbnail, forgetCache, interimFrame, readCache, requestThumbnail, thumbnailRevision } from '../lib/thumbnail-store';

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
  progressive?: boolean;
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
  progressive = false,
}: ThumbnailProps) {
  const revision = thumbnailRevision(path, identity, ctimeMs);
  const key = revision + size;
  const resultKey = useRef(key);
  const [storedResult, setResult] = useState<ThumbnailResult | null>(() => readCache(key) ?? null);
  const changed = resultKey.current !== key;
  const result = changed ? cachedThumbnail(key) ?? null : storedResult;
  const lease = useRef<(() => void) | null>(null);
  const [loading, setLoading] = useState(!cachedThumbnail(key));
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
    // Capture the result from this render before the decoder releases its lease.
    if (shouldLoad && result) {
      if (resultKey.current !== key) {
        resultKey.current = key;
        setResult(result);
        setLoading(false);
      }
    } else if (shouldLoad) load();
    return () => { requestGeneration.current += 1; lease.current?.(); lease.current = null; };
  }, [load, shouldLoad]);

  const interim = !result && progressive && identity && ctimeMs !== undefined && (changed || loading)
    ? interimFrame(revision) : undefined;
  const src = result?.dataUrl ?? interim?.result.dataUrl;
  if (src) {
    return (
      <img
        ref={lazy ? placeholderRef : undefined}
        className={`thumbnail-image ${className}`}
        src={src}
        aria-busy={Boolean(interim) || undefined}
        alt={alt}
        draggable={false}
        onError={() => {
          if (interim) {
            forgetCache(interim.key);
            return;
          }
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
