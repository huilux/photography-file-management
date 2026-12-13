import type { CleanupProgress } from '../../shared/contracts';

export interface CleanupContext {
  signal: AbortSignal;
  report(progress: Omit<CleanupProgress, 'taskId'>): void;
}
