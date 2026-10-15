import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaMetadata } from '../../shared/contracts';
import { metadataReadFailure, retainMetadataOnFailure } from './metadata-read-failure';

export function useFileMetadata(filePath?: string, onRead?: (metadata: MediaMetadata) => void) {
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ path?: string; metadata: MediaMetadata | null; loading: boolean }>({ metadata: null, loading: false });
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  useEffect(() => {
    if (!filePath) return;
    let active = true;
    setState((current) => ({ path: filePath, metadata: current.path === filePath ? current.metadata : null, loading: true }));
    void window.photography.getMetadata(filePath).then((metadata) => {
      if (active) {
        setState((current) => ({ path: filePath, metadata: retainMetadataOnFailure(metadata, current.metadata), loading: false }));
        onReadRef.current?.(metadata);
      }
    }).catch((error) => {
      if (active) {
        setState((current) => ({ path: filePath, loading: false, metadata: metadataReadFailure(filePath, current.metadata, error) }));
        onReadRef.current?.(metadataReadFailure(filePath, null, error));
      }
    });
    return () => { active = false; };
  }, [filePath, attempt]);
  return {
    metadata: state.path === filePath ? state.metadata : null,
    loading: Boolean(filePath) && (state.path !== filePath || state.loading),
    retry,
  };
}
