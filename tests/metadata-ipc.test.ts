import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';
const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>());
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, handler: any) => handlers.set(name, handler) }, dialog: {}, clipboard: {}, shell: {} }));

test.each(['cancel', 'navigation', 'render-process-gone'])('metadata %s cancels its lease and rejects late results', async kind => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame }; let signal!: AbortSignal, finish!: () => void;
  const get = vi.fn(async (_file, current) => { signal = current; await new Promise<void>(resolve => { finish = resolve; }); return 'late'; });
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never, {
    importer: { setScanListener() {}, setProgressListener() {} }, classification: { setProgressListener() {} }, metadata: { get },
  } as never);
  const request = { path: '/photos/a.JPG', requestId: '11111111-1111-4111-8111-111111111111', refresh: true };
  const handler = handlers.get(IPC.mediaMetadata)!;
  expect(() => handler({ ...event, senderFrame: {} }, request)).toThrow('主窗口');
  const result = handler(event, request);
  expect(get).toHaveBeenCalledWith(request.path, expect.any(AbortSignal), true);
  if (kind === 'cancel') handlers.get(IPC.mediaMetadataCancel)!(event, request.requestId);
  else if (kind === 'navigation') sender.emit('did-start-navigation', {}, 'file://reload', false, true);
  else sender.emit(kind);
  expect(signal.aborted).toBe(true); finish(); await expect(result).resolves.toEqual({ readCancelled: true });
  expect(sender.eventNames()).toEqual([]);
});

test('同名 AbortError 若不是此任务的撤销原因，仍按真实故障返回', async () => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  const unrelated = new DOMException('decoder aborted', 'AbortError');
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never, {
    importer: { setScanListener() {}, setProgressListener() {} }, classification: { setProgressListener() {} },
    metadata: { get: vi.fn().mockRejectedValue(unrelated) },
  } as never);
  await expect(handlers.get(IPC.mediaMetadata)!(event, { path: '/test.jpg', requestId: '11111111-1111-4111-8111-111111111111' })).rejects.toBe(unrelated);
});
