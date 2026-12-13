import path from 'node:path';
import sharp from 'sharp';
import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const events = new Map<string, (...args: unknown[]) => void>();
  const window = {
    once: vi.fn(), on: vi.fn(), loadFile: vi.fn(), setMenuBarVisibility: vi.fn(), isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => true), restore: vi.fn(), show: vi.fn(), focus: vi.fn(),
    webContents: { setWindowOpenHandler: vi.fn(), on: vi.fn() },
  };
  const BrowserWindow = Object.assign(vi.fn(function () { return window; }), { getAllWindows: vi.fn(() => [window]) });
  const app = {
    enableSandbox: vi.fn(), requestSingleInstanceLock: vi.fn(() => true), quit: vi.fn(),
    whenReady: vi.fn(() => Promise.resolve()), getPath: vi.fn(() => '/tmp/photography-single-instance-unit-unused'),
    on: vi.fn((event, handler) => { events.set(event, handler); }),
  };
  return { events, window, BrowserWindow, app, handle: vi.fn() };
});
vi.mock('electron', () => ({
  app: mocks.app, BrowserWindow: mocks.BrowserWindow, dialog: {},
  ipcMain: { handle: mocks.handle, on: vi.fn() }, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() } },
}));
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks(); mocks.events.clear();
  mocks.app.requestSingleInstanceLock.mockReturnValue(true); mocks.window.isDestroyed.mockReturnValue(false); mocks.window.isMinimized.mockReturnValue(true);
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined); vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'main_window');
});

test('a secondary process quits before initializing storage, IPC handlers or a window', async () => {
  mocks.app.requestSingleInstanceLock.mockReturnValue(false);
  await import('../src/main/index');
  expect(mocks.app.quit).toHaveBeenCalledOnce();
  expect(mocks.app.whenReady).not.toHaveBeenCalled();
  expect(mocks.app.getPath).not.toHaveBeenCalled();
  expect(mocks.handle).not.toHaveBeenCalled();
  expect(mocks.BrowserWindow).not.toHaveBeenCalled();
});

test('the main window uses the transparent PNG shipped with the Linux launcher', async () => {
  await import('../src/main/index');
  const icon = path.resolve('assets/icon.png');
  expect(mocks.BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({ icon }));
  expect(await sharp(icon).metadata()).toMatchObject({ format: 'png', width: 512, height: 512, hasAlpha: true });
});

test('a second launch restores and focuses the primary window without recreating services or a window', async () => {
  await import('../src/main/index');
  expect(mocks.BrowserWindow).toHaveBeenCalledOnce();
  if (process.platform !== 'darwin') expect(mocks.window.setMenuBarVisibility).toHaveBeenCalledWith(false);
  expect(mocks.window.webContents.on).toHaveBeenCalledWith('render-process-gone', expect.any(Function));
  expect(mocks.window.loadFile).toHaveBeenCalledOnce();
  const handlerCount = mocks.handle.mock.calls.length;
  mocks.events.get('second-instance')!();
  expect(mocks.window.restore).toHaveBeenCalledOnce();
  expect(mocks.window.show).toHaveBeenCalledOnce();
  expect(mocks.window.focus).toHaveBeenCalledOnce();
  mocks.window.isMinimized.mockReturnValue(false);
  mocks.events.get('second-instance')!();
  expect(mocks.window.restore).toHaveBeenCalledOnce();
  expect(mocks.window.focus).toHaveBeenCalledTimes(2);
  mocks.window.isDestroyed.mockReturnValue(true);
  mocks.events.get('second-instance')!();
  expect(mocks.window.focus).toHaveBeenCalledTimes(2);
  expect(mocks.BrowserWindow).toHaveBeenCalledOnce();
  expect(mocks.handle).toHaveBeenCalledTimes(handlerCount);
});
