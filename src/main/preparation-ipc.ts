import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron';
import { CANCELLED_READ, IPC } from '../shared/ipc-channels';
import type { PreparationContext } from './services/preparation';

export function createPreparationTasks(getWindow: () => BrowserWindow | null) {
  const tasks = new Map<string, { event: IpcMainInvokeEvent; controller: AbortController }>();
  const owners = new Map<WebContents, { count: number; dispose(): void }>();
  function retainOwner(sender: WebContents) {
    let owner = owners.get(sender);
    if (!owner) {
      const cancel = () => { for (const task of tasks.values()) if (task.event.sender === sender) task.controller.abort(); };
      const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) cancel(); };
      sender.on('destroyed', cancel); sender.on('render-process-gone', cancel); sender.on('did-start-navigation', navigate);
      owner = { count: 0, dispose: () => {
        sender.removeListener('destroyed', cancel); sender.removeListener('render-process-gone', cancel); sender.removeListener('did-start-navigation', navigate);
      } };
      owners.set(sender, owner);
    }
    owner.count += 1;
    const retained = owner;
    return () => { if (--retained.count === 0) { retained.dispose(); owners.delete(sender); } };
  }
  function assertSender(event: IpcMainInvokeEvent) {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('准备任务只能由当前主窗口请求');
  }
  async function run<T>(event: IpcMainInvokeEvent, id: string | undefined, action: (context?: PreparationContext) => Promise<T>): Promise<T> {
    if (!id) return action();
    assertSender(event);
    if (tasks.has(id)) throw new Error('准备任务标识已在使用');
    const controller = new AbortController();
    tasks.set(id, { event, controller });
    const cancel = () => controller.abort();
    const releaseOwner = retainOwner(event.sender);
    let lastAt = -Infinity;
    let stage = '';
    try {
      const result = await action({ signal: controller.signal, report: progress => {
        controller.signal.throwIfAborted();
        try { assertSender(event); } catch { cancel(); controller.signal.throwIfAborted(); }
        const now = Date.now();
        if (stage !== progress.stage || now - lastAt >= 100 || progress.total !== null && progress.completed === progress.total || progress.totalBytes !== undefined && progress.bytesRead === progress.totalBytes) {
          stage = progress.stage; lastAt = now;
          try { event.sender.send(IPC.preparationProgress, { ...progress, taskId: id }); }
          catch { cancel(); controller.signal.throwIfAborted(); }
        }
      } });
      controller.signal.throwIfAborted();
      return result;
    } finally {
      controller.abort();
      tasks.delete(id);
      releaseOwner();
    }
  }

  async function read<T>(event: IpcMainInvokeEvent, id: string | undefined, action: (context?: PreparationContext) => Promise<T>) {
    let signal: AbortSignal | undefined;
    try {
      return await run(event, id, context => {
        signal = context?.signal;
        return action(context);
      });
    } catch (error) {
      // Do not hide unrelated AbortErrors, I/O failures or a rejected sender.
      if (signal?.aborted && error === signal.reason) return CANCELLED_READ;
      throw error;
    }
  }

  return {
    run,
    read,
    cancel(event: IpcMainInvokeEvent, id: string) {
      assertSender(event);
      const task = tasks.get(id);
      if (task && task.event.sender === event.sender && task.event.senderFrame === event.senderFrame) task.controller.abort();
    },
  };
}
