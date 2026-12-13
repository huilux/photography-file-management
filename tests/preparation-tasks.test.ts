import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { createPreparationTasks } from '../src/main/preparation-ipc';
import type { PreparationContext } from '../src/main/services/preparation';

function setup() {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const window = { webContents: sender, isDestroyed: () => false };
  const event = { sender, senderFrame: sender.mainFrame };
  return { sender, event, tasks: createPreparationTasks(() => window as never) };
}
const id = '11111111-1111-4111-8111-111111111111';

test('preparation cancellation stops the owner task, suppresses late progress and removes lifecycle listeners', async () => {
  const { tasks, event, sender } = setup(); let release!: () => void, context!: PreparationContext;
  const result = tasks.run(event as never, id, async value => {
    context = value!; await new Promise<void>(resolve => { release = resolve; });
    context.report({ stage: 'checking', completed: 1, total: 2 }); return 'late';
  });
  await expect(tasks.run(event as never, id, async () => 'duplicate')).rejects.toThrow('使用');
  tasks.cancel(event as never, id);
  expect(context.signal.aborted).toBe(true);
  release(); await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(sender.send).not.toHaveBeenCalled();
  expect(sender.eventNames()).toEqual([]);
});

test('foreign frames cannot start or cancel work; only main-frame navigation cancels the current job', async () => {
  const { tasks, event, sender } = setup(); let release!: () => void, context!: PreparationContext;
  const action = vi.fn(async () => 'foreign');
  await expect(tasks.run({ ...event, senderFrame: {} } as never, id, action)).rejects.toThrow('主窗口');
  expect(action).not.toHaveBeenCalled();
  const running = tasks.run(event as never, id, async value => { context = value!; await new Promise<void>(resolve => { release = resolve; }); return 'result'; });
  expect(() => tasks.cancel({ ...event, senderFrame: {} } as never, id)).toThrow('主窗口');
  sender.emit('did-start-navigation', {}, 'file://page', false, false);
  sender.emit('did-start-navigation', {}, 'file://page#section', true, true);
  expect(context.signal.aborted).toBe(false);
  sender.emit('did-start-navigation', {}, 'file://reload', false, true);
  expect(context.signal.aborted).toBe(true);
  release(); await expect(running).rejects.toMatchObject({ name: 'AbortError' });
});

test.each(['destroyed', 'render-process-gone'])('%s cancels preparation without permitting a late success', async eventName => {
  const { tasks, event, sender } = setup(); let release!: () => void;
  const pending = tasks.run(event as never, id, async () => { await new Promise<void>(resolve => { release = resolve; }); return 'result'; });
  sender.emit(eventName); release();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});

test('a failed task aborts its remaining asynchronous reads before releasing ownership', async () => {
  const { tasks, event } = setup(); let context!: PreparationContext;
  await expect(tasks.run(event as never, id, async value => { context = value!; throw new Error('read failed'); })).rejects.toThrow('read failed');
  expect(context.signal.aborted).toBe(true);
});

test('many concurrent image consumers share one lifecycle listener per window', async () => {
  const { tasks, event, sender } = setup(); let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = Array.from({ length: 32 }, () => tasks.run(event as never, randomUUID(), async () => { await gate; return 'image'; }));
  expect(sender.listenerCount('destroyed')).toBe(1); expect(sender.listenerCount('did-start-navigation')).toBe(1);
  sender.emit('destroyed'); release();
  const results = await Promise.allSettled(pending);
  expect(results.every(result => result.status === 'rejected' && result.reason.name === 'AbortError')).toBe(true);
  expect(sender.eventNames()).toEqual([]);
});
