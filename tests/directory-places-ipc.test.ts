import { expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { directoryPlaces } from '../src/main/services/directory-places';
import { IPC } from '../src/shared/ipc-channels';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({
  app: { getPath: (name: string) => '/system/' + name },
  clipboard: {}, dialog: {}, shell: {}, ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));
vi.mock('../src/main/services/directory-places', () => ({ directoryPlaces: vi.fn() }));

test('目录导航位置仅允许主窗口主框架请求，渲染器不能传入待检测路径', async () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const event = { sender: webContents, senderFrame: mainFrame };
  registerIpcHandlers(() => ({ isDestroyed: () => false, webContents }) as never, {
    classification: { setProgressListener: vi.fn() },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
  } as never);
  const places = [{ path: '/system/home', name: '主目录', kind: 'home' as const }];
  vi.mocked(directoryPlaces).mockResolvedValue(places);
  const invoke = handlers.get(IPC.directoryPlaces)!;
  expect(() => invoke({ ...event, sender: {} })).toThrow('主窗口');
  expect(() => invoke({ ...event, senderFrame: {} })).toThrow('主窗口');
  expect(() => invoke(event, { path: '/private' })).toThrow();
  expect(directoryPlaces).not.toHaveBeenCalled();
  await expect(invoke(event)).resolves.toEqual(places);
  expect(directoryPlaces).toHaveBeenCalledWith('/system/home', '/system/pictures');
});
