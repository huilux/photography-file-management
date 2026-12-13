import { useCallback, useEffect, useRef, useState } from 'react';
import type { CleanupProgress } from '../../shared/contracts';

export function useCleanupTask() {
  const current = useRef<string | null>(null);
  const [progress, setProgress] = useState<CleanupProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  const start = useCallback(() => {
    if (current.current) return null;
    const id = crypto.randomUUID(); current.current = id;
    setProgress(null); setStopping(false); return id;
  }, []);
  const stop = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    setStopping(true);
    try { await window.photography.cancelCleanup(id); }
    catch (error) {
      if (current.current !== id) return;
      setStopping(false); throw error;
    }
  }, []);
  const finish = useCallback((id: string) => {
    if (current.current !== id) return;
    current.current = null; setProgress(null); setStopping(false);
  }, []);
  useEffect(() => {
    const unsubscribe = window.photography.onCleanupProgress?.(value => { if (value.taskId === current.current) setProgress(value); });
    return () => {
      unsubscribe?.();
      if (current.current) void window.photography.cancelCleanup?.(current.current).catch(() => undefined);
      current.current = null;
    };
  }, []);
  return { start, stop, finish, progress, stopping };
}
