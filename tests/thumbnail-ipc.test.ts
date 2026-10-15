import { beforeEach, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';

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
