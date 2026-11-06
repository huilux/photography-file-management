import { expect, test } from 'vitest';
import { FileTask } from '../src/main/file-task';

test('retains one running task and its terminal summary without retaining file lists', async () => {
  const task = new FileTask();
  let finish!: (value: { status: string; message: string; files: string[] }) => void;
  const running = task.run('import', () => new Promise<{ status: string; message: string; files: string[] }>(resolve => { finish = resolve; }));
  const initial = task.get()!;
  task.progress({ phase: 'copying', completedFiles: 1, totalFiles: 2, copiedBytes: 4, totalBytes: 8 });
  task.stopping();
  expect(task.get(initial.id)).toMatchObject({ running: true, stopRequested: true, progress: { completedFiles: 1 } });
  await expect(task.run('classification', async () => ({ status: 'completed', message: '' }))).rejects.toThrow('已有文件任务');
  finish({ status: 'stopped', message: '已停止', files: Array(10000).fill('/path') });
  await running;
  expect(task.get()).toBeNull();
  expect(task.get(initial.id)).toMatchObject({ running: false, outcome: { message: '已停止', failed: false } });
  expect(JSON.stringify(task.get(initial.id))).not.toContain('files');
  await expect(task.run('undo', async () => { throw new Error('disk unavailable'); })).rejects.toThrow('disk unavailable');
  expect(task.get(initial.id)).toBeNull();
  expect(task.get()).toBeNull();
});
