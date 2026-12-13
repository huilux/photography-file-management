import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreparationProgress } from '../../shared/contracts';

export function usePreparationTask() {
  const current = useRef<string | null>(null);
  const [progress, setProgress] = useState<PreparationProgress | null>(null);
  const cancel = useCallback(async () => {
    const id = current.current;
    current.current = null; setProgress(null);
    if (id) await window.photography.cancelPreparation?.(id);
  }, []);
  const start = useCallback(() => {
    void cancel().catch(() => undefined);
    const id = crypto.randomUUID(); current.current = id; setProgress(null); return id;
  }, [cancel]);
  const isCurrent = useCallback((id: string) => current.current === id, []);
  const finish = useCallback((id: string) => {
    if (current.current !== id) return;
    current.current = null; setProgress(null);
  }, []);
  useEffect(() => {
    const unsubscribe = window.photography.onPreparationProgress?.(value => { if (value.taskId === current.current) setProgress(value); });
    return () => { unsubscribe?.(); void cancel().catch(() => undefined); };
  }, [cancel]);
  return { progress, start, isCurrent, finish, cancel };
}
