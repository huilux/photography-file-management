import { expect, test } from 'vitest';
import { FileTask } from '../src/main/file-task';

test('retains one running task and its terminal summary without retaining file lists', async () => {
  const task = new FileTask();
  let finish!: (value: { status: string; message: string; files: string[] }) => void;
  const running = task.run('import', () => new Promise<{ status: string; message: string; files: string[] }>(resolve => { finish = resolve; }));
  const initial = task.get()!;
  const scope = { sourceRoot: '/card', destinationRoot: '/local/batch' };
  task.progress({ phase: 'validating', scope, completedFiles: 0, totalFiles: 2, copiedBytes: 0, totalBytes: 8 });
  task.progress({ phase: 'copying', completedFiles: 1, totalFiles: 2, copiedBytes: 4, totalBytes: 8 });
  task.stopping();
  expect(task.get(initial.id)).toMatchObject({ running: true, stopRequested: true, progress: { scope, completedFiles: 1 } });
  await expect(task.run('classification', async () => ({ status: 'completed', message: '' }))).rejects.toThrow('已有文件任务');
  finish({ status: 'stopped', message: '已停止', files: Array(10000).fill('/path') });
  await running;
  expect(task.get()).toBeNull();
  expect(task.get(initial.id)).toMatchObject({ running: false, outcome: { message: '已停止', failed: false, interrupted: true } });
  expect(JSON.stringify(task.get(initial.id))).not.toContain('files');
  await expect(task.run('undo', async () => { throw new Error('disk unavailable'); })).rejects.toThrow('disk unavailable');
  expect(task.get(initial.id)).toBeNull();
  expect(task.get()).toBeNull();
});

test('接回范围只属于当前任务，正常恢复回滚不标记为用户中止', async () => {
  const task = new FileTask();
  await task.run('classification', async () => {
    task.progress({ operation: 'classify', phase: 'validating', scope: { root: '/batch/a' }, completed: 0, total: 2 });
    task.progress({ operation: 'classify', phase: 'complete', completed: 2, total: 2 });
    expect(task.get()?.progress?.scope).toEqual({ root: '/batch/a' });
    return { status: 'completed', message: '已完成' };
  });
  let id = '';
  await task.run('classification-recovery', async () => {
    id = task.get()!.id;
    task.progress({ operation: 'recovery', phase: 'checking', completed: 0, total: null });
    expect(task.get()?.progress?.scope).toBeUndefined();
    return { status: 'rolled-back', message: '已完成恢复' };
  });
  expect(task.get(id)?.outcome).toMatchObject({ failed: false, interrupted: false });
});
