import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import { importScanStartSchema, importScanCancelSchema, parseOrThrow } from './validation';
import type { ImportService } from './services/import-service';

export function registerImportScan(getWindow: () => BrowserWindow | null, service: ImportService) {
  let owner: { event: IpcMainInvokeEvent; id: string; dispose(): void } | null = null;
  function assertSender(event: IpcMainInvokeEvent) {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('素材扫描只能由当前主窗口请求');
  }
  function release() {
    if (!owner) return;
    const previous = owner; owner = null;
    previous.dispose(); service.cancelScan(previous.id);
  }
  service.setScanListener(progress => {
    if (!owner || progress.scanId !== owner.id) return;
    try { assertSender(owner.event); owner.event.sender.send(IPC.importScanEvent, progress); }
    catch { release(); }
  });
  ipcMain.handle(IPC.importScanStart, async (event, raw: unknown) => {
    assertSender(event);
    const request = parseOrThrow(importScanStartSchema, raw);
    release();
    const cancel = () => { if (owner === current) release(); };
    const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) cancel(); };
    const current = { event, id: request.scanId, dispose: () => {
      event.sender.removeListener('destroyed', cancel); event.sender.removeListener('render-process-gone', cancel); event.sender.removeListener('did-start-navigation', navigate);
    } };
    owner = current;
    event.sender.on('destroyed', cancel); event.sender.on('render-process-gone', cancel); event.sender.on('did-start-navigation', navigate);
    try {
      const result = await service.startScan(request);
      if (owner !== current) throw new Error('素材扫描已取消');
      assertSender(event);
      // Completed snapshots and their prepared plans remain bound to this frame.
      return result;
    } catch (error) { cancel(); throw error; }
  });
  ipcMain.handle(IPC.importScanCancel, (event, raw: unknown) => {
    assertSender(event);
    const id = parseOrThrow(importScanCancelSchema, raw);
    if (owner?.id === id && owner.event.sender === event.sender && owner.event.senderFrame === event.senderFrame) release();
  });
}
