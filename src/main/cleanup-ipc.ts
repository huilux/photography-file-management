import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import type { CleanupContext } from './services/cleanup';

export function createCleanupTasks(getWindow: () => BrowserWindow | null) {
  const tasks = new Map<string, { event: IpcMainInvokeEvent; controller: AbortController }>();
  function assertSender(event: IpcMainInvokeEvent) {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('清理任务只能由当前主窗口请求');
  }
  return {
    async run<T>(event: IpcMainInvokeEvent, id: string | undefined, action: (context?: CleanupContext) => Promise<T>): Promise<T> {
      if (!id) return action();
      assertSender(event);
      if (tasks.has(id)) throw new Error('清理任务标识已在使用');
      const controller = new AbortController();
      tasks.set(id, { event, controller });
      const cancel = () => controller.abort();
      const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) cancel(); };
      event.sender.on('destroyed', cancel); event.sender.on('render-process-gone', cancel); event.sender.on('did-start-navigation', navigate);
      let lastAt = -Infinity, stage = '';
      try {
        // A stopped writer must return its completed prefix, never reject it as a stale read.
        return await action({ signal: controller.signal, report: progress => {
          if (controller.signal.aborted) return;
          try { assertSender(event); } catch { cancel(); return; }
          const now = Date.now();
          if (stage !== progress.stage || now - lastAt >= 100 || progress.completed === progress.total || progress.totalBytes !== undefined && progress.bytesRead === progress.totalBytes) {
            stage = progress.stage; lastAt = now;
            try { event.sender.send(IPC.cleanupProgress, { ...progress, taskId: id }); } catch { cancel(); }
          }
        } });
      } finally {
        controller.abort(); tasks.delete(id);
        event.sender.removeListener('destroyed', cancel); event.sender.removeListener('render-process-gone', cancel); event.sender.removeListener('did-start-navigation', navigate);
      }
    },
    cancel(event: IpcMainInvokeEvent, id: string) {
      assertSender(event);
      const task = tasks.get(id);
      if (task?.event.sender === event.sender && task.event.senderFrame === event.senderFrame) task.controller.abort();
    },
  };
}
