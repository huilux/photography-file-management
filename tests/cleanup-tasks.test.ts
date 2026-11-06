import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import { createCleanupTasks } from '../src/main/cleanup-ipc';
import { IPC } from '../src/shared/ipc-channels';
const id = '11111111-1111-4111-8111-111111111111';
function setup() {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  return { sender, event, tasks: createCleanupTasks(() => ({ webContents: sender, isDestroyed: () => false }) as never) };
}

test.each(['cancel', 'destroyed', 'render-process-gone', 'navigation'])('%s preserves the writer result, aborts future groups and releases lifecycle listeners', async kind => {
  const { sender, event, tasks } = setup(); let release!: () => void;
  const result = tasks.run(event as never, id, async task => {
    task!.report({ stage: 'cleaning', completed: 0, total: 2 });
    await new Promise<void>(resolve => { release = resolve; });
    expect(task!.signal.aborted).toBe(true);
    task!.report({ stage: 'cleaning', completed: 1, total: 2 });
    return { stopped: true, deletedPaths: ['/completed'], failures: [] };
  });
  await expect(tasks.run(event as never, id, async () => null)).rejects.toThrow('使用');
  if (kind === 'cancel') tasks.cancel(event as never, id);
  else if (kind === 'navigation') sender.emit('did-start-navigation', {}, 'file://reload', false, true);
  else sender.emit(kind);
  release();
  await expect(result).resolves.toEqual({ stopped: true, deletedPaths: ['/completed'], failures: [] });
  expect(sender.send).toHaveBeenCalledOnce(); expect(sender.send).toHaveBeenCalledWith(IPC.cleanupProgress, expect.objectContaining({ taskId: id }));
  expect(sender.eventNames()).toEqual([]);
});

test('foreign frames cannot start or cancel cleanup; errors still release resources', async () => {
  const { sender, event, tasks } = setup();
  await expect(tasks.run({ ...event, senderFrame: {} } as never, id, vi.fn())).rejects.toThrow('主窗口');
  expect(() => tasks.cancel({ ...event, senderFrame: {} } as never, id)).toThrow('主窗口');
  await expect(tasks.run(event as never, id, async () => { throw new Error('failed'); })).rejects.toThrow('failed');
  expect(sender.eventNames()).toEqual([]);
});
