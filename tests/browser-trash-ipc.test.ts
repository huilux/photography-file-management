import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { IPC } from '../src/shared/ipc-channels';
import { registerBrowserTrash } from '../src/main/browser-trash-ipc';
import { createPreparationTasks } from '../src/main/preparation-ipc';
import { createCleanupTasks } from '../src/main/cleanup-ipc';
const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>());
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, callback: (...args: any[]) => any) => handlers.set(channel, callback) } }));
beforeEach(() => handlers.clear());
function setup() {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  const window = { isDestroyed: () => false, webContents: sender };
  const getWindow = () => window as never;
  const plan = { id: randomUUID() };
  const service = { invalidate: vi.fn(), prepare: vi.fn().mockResolvedValue(plan), execute: vi.fn().mockResolvedValue({ removedPaths: [], failures: [] }) };
  const preparations = createPreparationTasks(getWindow), cleanups = createCleanupTasks(getWindow);
  const scope = registerBrowserTrash(getWindow, service as never, preparations, cleanups, vi.fn());
  const request = { root: '/photos', taskId: randomUUID(), files: [{ path: '/photos/A.jpg', identity: { size: 10, mtimeMs: 1, ino: 1, dev: 1 }, ctimeMs: 1 }] };
  const invoke = (channel: string, raw?: unknown, origin = event) => handlers.get(channel)!(origin, raw);
  return { sender, event, service, scope, request, plan, invoke, preparations };
}

test('only the main window main frame may prepare, consume or invalidate; execution is single-use', async () => {
  const { invoke, event, plan, request, service } = setup();
  expect(() => invoke(IPC.browserTrashInvalidate, undefined, { ...event, senderFrame: {} })).toThrow('主窗口');
  await expect(invoke(IPC.browserTrashPlan, request, { ...event, senderFrame: {} })).rejects.toThrow('主窗口');
  await invoke(IPC.browserTrashPlan, request);
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id }, { ...event, senderFrame: {} })).rejects.toThrow('主窗口');
  await invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id });
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('失效');
  expect(service.execute).toHaveBeenCalledOnce();
});

test.each(['did-start-navigation', 'render-process-gone', 'destroyed', 'scope'])('%s revokes a ready plan', async eventName => {
  const { invoke, sender, scope, request, plan } = setup(); await invoke(IPC.browserTrashPlan, request);
  if (eventName === 'scope') scope.invalidate();
  else if (eventName === 'did-start-navigation') sender.emit(eventName, {}, '/reload', false, true);
  else sender.emit(eventName);
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('失效');
  expect(sender.listenerCount('destroyed')).toBe(0);
});

test('canceled or replaced preparations cannot authorize a late result', async () => {
  const { invoke, service, request, plan, preparations, event } = setup();
  let finish!: (value: unknown) => void;
  service.prepare.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = invoke(IPC.browserTrashPlan, request);
  preparations.cancel(event as never, request.taskId); finish(plan);
  await expect(pending).rejects.toThrow();
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('失效');
});

test('an executing authorization cannot be submitted twice, and reload stops its pending writer', async () => {
  const { invoke, sender, service, request, plan } = setup(); await invoke(IPC.browserTrashPlan, request);
  let finish!: (value: unknown) => void;
  service.execute.mockImplementationOnce((_id, _trash, task) => new Promise(resolve => { task.signal.addEventListener('abort', () => { finish = resolve; }); }));
  const pending = invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id });
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('失效');
  sender.emit('render-process-gone'); finish({ removedPaths: ['/photos/A.jpg'], failures: [], stopped: true });
  expect(await pending).toMatchObject({ removedPaths: ['/photos/A.jpg'], stopped: true });
});

test('renderer paths and extra deletion mode fields are rejected at the boundary', async () => {
  const { invoke, request, service } = setup();
  for (const raw of [{ ...request, files: [{ ...request.files[0], path: '../A.jpg' }] }, { ...request, deletionMode: 'permanent' }, { ...request, files: [{ ...request.files[0], ctimeMs: -1 }] }]) await expect(invoke(IPC.browserTrashPlan, raw)).rejects.toThrow();
  expect(service.prepare).not.toHaveBeenCalled();
});

test('overlapping settings saves block preparation until all finish and revoke old plans', async () => {
  const { invoke, request, plan, scope } = setup(); await invoke(IPC.browserTrashPlan, request);
  const first = scope.beginSettingsChange(), second = scope.beginSettingsChange();
  first();
  await expect(invoke(IPC.browserTrashPlan, { ...request, taskId: randomUUID() })).rejects.toThrow('正在保存');
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('正在保存');
  second();
  await expect(invoke(IPC.browserTrashExecute, { taskId: randomUUID(), planId: plan.id })).rejects.toThrow('失效');
  await expect(invoke(IPC.browserTrashPlan, { ...request, taskId: randomUUID() })).resolves.toEqual(plan);
});

test('batch observations are required, bounded and strict at the IPC boundary', async () => {
  const { invoke, request, service } = setup();
  for (const files of [[], [{ ...request.files[0], ctimeMs: -1 }], [{ ...request.files[0], deletionMode: 'permanent' }], [{ ...request.files[0], identity: { ...request.files[0].identity, extra: true } }]]) {
    await expect(invoke(IPC.browserTrashPlan, { ...request, files })).rejects.toThrow();
  }
  expect(service.prepare).not.toHaveBeenCalled();
  await invoke(IPC.browserTrashPlan, { ...request, files: [request.files[0], { ...request.files[0], path: '/photos/B.jpg' }] });
  expect(service.prepare.mock.calls[0][0].files).toHaveLength(2);
});
