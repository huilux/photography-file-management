import { useEffect, useState } from 'react';
import type { FileTaskSnapshot } from '../../shared/contracts';

export function useRecoveryProgress(active: boolean, kind: 'import-recovery' | 'classification-recovery') {
  const [progress, setProgress] = useState<FileTaskSnapshot['progress']>();
  useEffect(() => {
    setProgress(undefined);
    if (!active) return;
    let current = true;
    let taskId: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const task = await window.photography.getFileTask(taskId);
        if (!current) return;
        if (task?.kind === kind) { taskId = task.id; setProgress(task.progress); }
      } catch {
        if (current) setProgress(undefined);
      }
      if (current) timer = setTimeout(() => void refresh(), 500);
    }
    void refresh();
    return () => { current = false; clearTimeout(timer); };
  }, [active, kind]);
  return progress;
}
