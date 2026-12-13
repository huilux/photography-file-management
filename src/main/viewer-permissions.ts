import type { BrowserWindow, Session, WebContents } from 'electron';

/** Local playback needs fullscreen, never microphone/camera or other browser permissions. */
export function installViewerPermissions(session: Session, getWindow: () => BrowserWindow | null): void {
  const allowed = (sender: WebContents | null, permission: string, isMainFrame: boolean) => {
    const window = getWindow();
    return permission === 'fullscreen' && isMainFrame && Boolean(window && !window.isDestroyed() && sender === window.webContents);
  };
  session.setPermissionRequestHandler((sender, permission, callback, details) => callback(allowed(sender, permission, details.isMainFrame)));
  session.setPermissionCheckHandler((sender, permission, _origin, details) => allowed(sender, permission, details.isMainFrame));
}
