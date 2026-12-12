import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { fileReadKey } from './metadata-file-info';
import { preparePreview } from './thumbnail-store';

type Presentation = {
  file: FileDescriptor | undefined;
  metadata: MediaMetadata | null;
};

function drawable(file?: FileDescriptor) {
  return file && (file.kind === 'image' || file.kind === 'raw' || file.kind === 'video');
}

/**
 * Advance the image, caption and inspector together. During decoding the previous
 * frame is read-only. Discard it on replacement, suspension or a new directory.
 */
export function usePreviewFrame<T extends Presentation>(target: T, size: number | null, scope?: unknown) {
  const last = useRef<{ frame: T; scope: unknown } | null>(null);
  const file = target.file;
  const key = fileReadKey(file);
  // A→B→A must never reuse a completion from the first visit to A.
  const visit = useMemo(() => ({ key }), [key, size, scope]);
  const [ready, setReady] = useState<typeof visit>();
  const [delayed, setDelayed] = useState<typeof visit>();
  const previous = last.current;
  const waiting = Boolean(size && previous && previous.scope === scope
    && previous.frame.file && drawable(file) && previous.frame.file.path !== file?.path
    && typeof HTMLImageElement.prototype.decode === 'function'
    && (ready !== visit || (!target.metadata && delayed !== visit)));

  useLayoutEffect(() => {
    if (!waiting) last.current = size ? { frame: target, scope } : null;
  });

  useLayoutEffect(() => {
    if (!waiting || !file || !size) return;
    let active = true;
    const request = preparePreview(file, size);
    // A slow metadata tool must not hold up a decoded picture.
    const timer = window.setTimeout(() => { if (active) setDelayed(visit); }, 120);
    const finish = () => { if (active) setReady(visit); };
    void request.decoded.then(finish, finish);
    return () => {
      active = false;
      window.clearTimeout(timer);
      request.release();
    };
    // A metadata refresh can replace the display copy without changing the read key.
  }, [visit, size, waiting]);

  return {
    frame: waiting && previous ? previous.frame : target,
    waiting,
    showProgress: waiting && delayed === visit,
  };
}
