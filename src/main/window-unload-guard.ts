import { ipcMain } from 'electron';
import { IPC } from '../shared/ipc-channels';
import type { FileOperationLock } from './services/file-operation-lock';

export function registerWindowUnloadGuard(lock: Pick<FileOperationLock, 'currentOwner'>): void {
  // beforeunload needs an immediate answer; this reads only in-memory lock state.
  ipcMain.on(IPC.windowCanUnload, (event, pendingRequest: unknown) => {
    const allowed = lock.currentOwner === null && pendingRequest === false;
    event.returnValue = allowed;
    if (!allowed) event.sender.send(IPC.windowUnloadBlocked);
  });
}
