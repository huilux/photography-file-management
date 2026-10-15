import { useCallback, useEffect, useState } from 'react';
import type { MediaMetadata } from '../../shared/contracts';
import { errorMessage } from './format';

export function useFileMetadata(filePath?: string) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ path?: string; metadata: MediaMetadata | null; loading: boolean }>({ metadata: null, loading: false });
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  useEffect(() => {
    if (!filePath) return;
    let active = true;
    setState((current) => ({ path: filePath, metadata: current.path === filePath ? current.metadata : null, loading: true }));
    void window.photography.getMetadata(filePath).then((metadata) => {
      if (active) setState({ path: filePath, metadata, loading: false });
    }).catch((error) => {
      if (active) setState({ path: filePath, loading: false, metadata: {
        path: filePath, summary: [], fields: [], source: 'filesystem', warning: errorMessage(error),
      } });
    });
    return () => { active = false; };
  }, [filePath, attempt]);
  return {
    metadata: state.path === filePath ? state.metadata : null,
    loading: Boolean(filePath) && (state.path !== filePath || state.loading),
    retry,
  };
}
