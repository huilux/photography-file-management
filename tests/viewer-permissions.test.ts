import { expect, test, vi } from 'vitest';
import { installViewerPermissions } from '../src/main/viewer-permissions';
test('only the current app main frame can request fullscreen; every capture/device permission stays denied', () => {
  const session = { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() }, sender = {};
  let window: { webContents: object; isDestroyed(): boolean } | null = { webContents: sender, isDestroyed: () => false };
  installViewerPermissions(session as never, () => window as never);
  const request = session.setPermissionRequestHandler.mock.calls[0][0], check = session.setPermissionCheckHandler.mock.calls[0][0];
  for (const permission of ['fullscreen', 'media', 'display-capture', 'geolocation', 'fileSystem', 'notifications', 'openExternal']) {
    const callback = vi.fn(); request(sender, permission, callback, { isMainFrame: true }); expect(callback).toHaveBeenCalledWith(permission === 'fullscreen');
    expect(check(sender, permission, '', { isMainFrame: true })).toBe(permission === 'fullscreen');
  }
  expect(check(sender, 'fullscreen', '', { isMainFrame: false })).toBe(false);
  expect(check({}, 'fullscreen', '', { isMainFrame: true })).toBe(false);
  window = null; expect(check(sender, 'fullscreen', '', { isMainFrame: true })).toBe(false);
});
