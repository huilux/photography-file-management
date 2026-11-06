import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import { duplicateScanCancelSchema, duplicateScanSchema, parseOrThrow } from './validation';
import type { DuplicateService } from './services/duplicate-service';

export function registerDuplicateScan(getWindow: () => BrowserWindow | null, service: DuplicateService) {
  let owner: { event: IpcMainInvokeEvent; id: string; controller: AbortController; dispose(): void } | null = null;
  function assertSender(event: IpcMainInvokeEvent) {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('查重扫描只能由当前主窗口请求');
  }
  function release() {
    if (!owner) return;
    owner.controller.abort(); service.cancel(owner.id); owner.dispose(); owner = null;
  }
  ipcMain.handle(IPC.duplicatesScan, async (event, raw: unknown) => {
    assertSender(event);
    const request = parseOrThrow(duplicateScanSchema, raw);
    release();
    const controller = new AbortController();
    const cancel = () => { if (owner === current) release(); };
    const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) cancel(); };
    const current = { event, id: request.scanId, controller, dispose: () => {
      event.sender.removeListener('destroyed', cancel); event.sender.removeListener('render-process-gone', cancel); event.sender.removeListener('did-start-navigation', navigate);
    } };
    owner = current;
    event.sender.on('destroyed', cancel); event.sender.on('render-process-gone', cancel); event.sender.on('did-start-navigation', navigate);
    try {
      const result = await service.scan(request, progress => {
        if (owner !== current || controller.signal.aborted) return;
        try { assertSender(event); event.sender.send(IPC.duplicatesScanProgress, progress); } catch { cancel(); }
      }, controller.signal);
      controller.signal.throwIfAborted(); assertSender(event);
      // Keep the completed result bound to its window until replaced or invalidated.
      return result;
    } catch (error) {
      cancel(); throw error;
    }
  });
  ipcMain.handle(IPC.duplicatesScanCancel, (event, raw: unknown) => {
    assertSender(event);
    const id = parseOrThrow(duplicateScanCancelSchema, raw);
    if (owner?.id === id && owner.event.sender === event.sender && owner.event.senderFrame === event.senderFrame) release();
  });
}
