import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import { parseOrThrow, timelapseAuditIdSchema, timelapseAuditRequestSchema } from './validation';
import { TimelapseAuditService } from './services/timelapse-audit';

export function registerTimelapseAudit(getWindow: () => BrowserWindow | null, audit: TimelapseAuditService) {
  const assertSender = (event: IpcMainInvokeEvent) => {
    const window = getWindow();
    if (!window || window.isDestroyed() || window.webContents !== event.sender || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('体检只能由当前应用窗口请求');
  };
  ipcMain.handle(IPC.timelapseAudit, async (event, raw: unknown) => {
    assertSender(event);
    const result = await audit.run(parseOrThrow(timelapseAuditRequestSchema, raw), progress => {
      try { assertSender(event); event.sender.send(IPC.timelapseProgress, progress); } catch { audit.cancel(progress.id); }
    });
    assertSender(event); return result;
  });
  ipcMain.handle(IPC.timelapseCancel, (event, raw: unknown) => { assertSender(event); audit.cancel(parseOrThrow(timelapseAuditIdSchema, raw)); });
}
