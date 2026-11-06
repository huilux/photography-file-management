import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';
import { FILE_STAT_BATCH_SIZE } from '../src/main/services/filesystem';
const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: { handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler) } }));
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-read-cancel-'));
  await Promise.all(Array.from({ length: 80 }, (_, i) => fs.writeFile(path.join(root, `${i}.JPG`), 'fixture')));
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
function setup() {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const window = { webContents: sender, isDestroyed: () => false };
  registerIpcHandlers(() => window as never, { classification: { setProgressListener: vi.fn() }, importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() } } as never);
  return { sender, event: { sender, senderFrame: sender.mainFrame } };
}

test.each(['cancel', 'destroyed', 'render-process-gone', 'navigation'])('%s aborts browser reads at the batch boundary and cannot return a partial listing', async kind => {
  const { sender, event } = setup(), requestId = randomUUID();
  const realLstat = fs.lstat.bind(fs); let release!: () => void, reached!: () => void, stats = 0;
  const gate = new Promise<void>(r => { release = r; }), entered = new Promise<void>(r => { reached = r; });
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
    if (path.dirname(String(args[0])) === root) { stats++; reached(); await gate; }
    return realLstat(...args);
  });
  const reading = handlers.get(IPC.browserList)!(event, { directory: root, sidecarExtensions: [], requestId });
  const rejected = expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  await entered;
  if (kind === 'cancel') handlers.get(IPC.preparationCancel)!(event, requestId);
  else if (kind === 'navigation') sender.emit('did-start-navigation', {}, 'file://reload', false, true);
  else sender.emit(kind);
  release(); await rejected;
  expect(stats).toBe(FILE_STAT_BATCH_SIZE);
  expect(sender.eventNames()).toEqual([]);
  expect(sender.send).not.toHaveBeenCalled();
  const fresh = await handlers.get(IPC.browserList)!(event, { directory: root, sidecarExtensions: [], requestId: randomUUID() });
  expect(fresh.files).toHaveLength(80);
});

test('child frames, foreign windows and requests without a UUID cannot start browser reads', async () => {
  const { sender, event } = setup(), request = { directory: root, sidecarExtensions: [], requestId: randomUUID() };
  await expect(handlers.get(IPC.browserList)!({ sender, senderFrame: {} }, request)).rejects.toThrow('主窗口');
  await expect(handlers.get(IPC.browserList)!({ sender: {}, senderFrame: {} }, request)).rejects.toThrow('主窗口');
  await expect(handlers.get(IPC.browserList)!(event, { ...request, requestId: undefined })).rejects.toThrow();
});
