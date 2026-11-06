import { beforeEach, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';
import { EventEmitter } from 'node:events';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: {
  handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler)),
} }));
beforeEach(() => handlers.clear());

test('thumbnail regeneration accepts only validated boolean requests and keeps the existing request form', async () => {
  const getThumbnail = vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' });
  registerIpcHandlers(() => null, {
    classification: { setProgressListener: vi.fn() },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    thumbnail: { getThumbnail },
  } as never);
  const invoke = handlers.get(IPC.mediaThumbnail)!;
  await invoke(null, { path: '/photos/a.jpg', size: 512 });
  expect(getThumbnail).toHaveBeenLastCalledWith('/photos/a.jpg', 512, undefined);
  await invoke(null, { path: '/photos/a.jpg', size: 512, regenerate: true });
  expect(getThumbnail).toHaveBeenLastCalledWith('/photos/a.jpg', 512, true);
  await expect(invoke(null, { path: '/photos/a.jpg', size: 512, regenerate: 'yes' })).rejects.toThrow();
  await expect(invoke(null, { path: '../a.jpg', size: 512, regenerate: true })).rejects.toThrow();
  expect(getThumbnail).toHaveBeenCalledTimes(2);
});

test('maintenance IPC is restricted to the current main frame and accepts no caller paths', async () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const event = { sender: webContents, senderFrame: mainFrame };
  const getSummary = vi.fn().mockResolvedValue({ bytes: 10, files: 2, limitBytes: 100 });
  const clear = vi.fn().mockResolvedValue({ bytes: 0, files: 0, limitBytes: 100 });
  registerIpcHandlers(() => ({ isDestroyed: () => false, webContents }) as never, {
    classification: { setProgressListener: vi.fn() },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    thumbnailCache: { getSummary, clear },
  } as never);
  for (const channel of [IPC.thumbnailCacheSummary, IPC.thumbnailCacheClear, IPC.environmentDiagnostics]) {
    const invoke = handlers.get(channel)!;
    expect(() => invoke({ ...event, senderFrame: {} })).toThrow('主窗口');
    expect(() => invoke({ ...event, sender: {} })).toThrow('主窗口');
    expect(() => invoke(event, { path: '/photos' })).toThrow();
  }
  expect(getSummary).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
  await expect(handlers.get(IPC.thumbnailCacheSummary)!(event)).resolves.toMatchObject({ bytes: 10 });
  await expect(handlers.get(IPC.thumbnailCacheClear)!(event)).resolves.toMatchObject({ files: 0 });
  expect(clear).toHaveBeenCalledWith();
});

test('thumbnail request ids are frame-owned and cancellation aborts only the registered consumer', async () => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame }, id = '11111111-1111-4111-8111-111111111111';
  const getThumbnail = vi.fn((_path, _size, _regenerate, signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never, {
    classification: { setProgressListener: vi.fn() }, importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() }, thumbnail: { getThumbnail },
  } as never);
  const request = { path: '/photos/a.jpg', size: 512, requestId: id };
  await expect(handlers.get(IPC.mediaThumbnail)!({ ...event, senderFrame: {} }, request)).rejects.toThrow('主窗口');
  expect(getThumbnail).not.toHaveBeenCalled();
  const pending = handlers.get(IPC.mediaThumbnail)!(event, request);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(() => handlers.get(IPC.mediaThumbnailCancel)!({ ...event, senderFrame: {} }, id)).toThrow('主窗口');
  expect(() => handlers.get(IPC.mediaThumbnailCancel)!(event, '../path')).toThrow();
  handlers.get(IPC.mediaThumbnailCancel)!(event, id); await rejected;
  expect(sender.eventNames()).toEqual([]);
});
