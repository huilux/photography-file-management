import type { PreparationProgress } from '../../shared/contracts';

export interface PreparationContext {
  signal: AbortSignal;
  report(progress: Omit<PreparationProgress, 'taskId'>): void;
}
