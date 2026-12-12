import { randomUUID } from 'node:crypto';
import type { FileTaskSnapshot } from '../shared/contracts';

/** Only the latest task is retained; durable recovery remains the services' responsibility. */
export class FileTask {
  private snapshot: FileTaskSnapshot | null = null;

  get(id?: string): FileTaskSnapshot | null {
    const task = this.snapshot;
    return task && (id ? task.id === id : task.running) ? structuredClone(task) : null;
  }

  async run<T extends { status: string; message: string; reportId?: string; reportError?: string }>(
    kind: FileTaskSnapshot['kind'], start: () => Promise<T>,
  ): Promise<T> {
    if (this.snapshot?.running) throw new Error('已有文件任务正在执行');
    const task: FileTaskSnapshot = { id: randomUUID(), kind, running: true, stopRequested: false };
    this.snapshot = task;
    try {
      const result = await start();
      task.outcome = {
        message: result.message, failed: ['failed', 'blocked', 'needs-attention'].includes(result.status),
        interrupted: result.status === 'stopped' || (result.status === 'rolled-back' && kind !== 'classification-recovery'),
        reportId: result.reportId, reportError: result.reportError,
      };
      return result;
    } catch (error) {
      task.outcome = { message: error instanceof Error ? error.message : String(error), failed: true };
      throw error;
    } finally {
      task.running = false;
    }
  }

  progress(progress: NonNullable<FileTaskSnapshot['progress']>): void {
    if (!this.snapshot?.running) return;
    // Carry only the validated roots forward. A later stage may have no current file.
    const scope = progress.scope ?? this.snapshot.progress?.scope;
    this.snapshot.progress = scope ? { ...progress, scope } : progress;
  }

  stopping(): void {
    if (this.snapshot?.running) this.snapshot.stopRequested = true;
  }
}
