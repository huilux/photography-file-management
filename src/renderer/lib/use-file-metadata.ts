import { useCallback, useEffect, useRef, useState } from 'react';
import { requestMetadata } from './metadata-request';
import type { MediaMetadata } from '../../shared/contracts';
import { metadataReadFailure, retainMetadataOnFailure } from './metadata-read-failure';

export function useFileMetadata(filePath?: string, onRead?: (metadata: MediaMetadata) => void, revision = '') {
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const [attempt, setAttempt] = useState(0);
  const previousRead = useRef<{ key?: string; attempt: number } | null>(null);
  const key = filePath ? `${filePath}\0${revision}` : undefined;
  const [state, setState] = useState<{ key?: string; metadata: MediaMetadata | null; loading: boolean }>({ metadata: null, loading: false });
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  useEffect(() => {
    if (!filePath) return;
    let active = true;
    setState((current) => ({ key, metadata: current.key === key ? current.metadata : null, loading: true }));
    const request = requestMetadata(filePath, previousRead.current?.key === key && previousRead.current?.attempt !== attempt);
    previousRead.current = { key, attempt };
    void request.promise.then((metadata) => {
      if (active) {
        setState((current) => ({ key, metadata: retainMetadataOnFailure(metadata, current.key === key ? current.metadata : null), loading: false }));
        onReadRef.current?.(metadata);
      }
    }).catch((error) => {
      if (active) {
        setState((current) => ({ key, loading: false, metadata: metadataReadFailure(filePath, current.key === key ? current.metadata : null, error) }));
        onReadRef.current?.(metadataReadFailure(filePath, null, error));
      }
    });
    return () => { active = false; request.cancel(); };
  }, [filePath, revision, attempt]);
  return {
    metadata: state.key === key ? state.metadata : null,
    loading: Boolean(filePath) && (state.key !== key || state.loading),
    retry,
  };
}
