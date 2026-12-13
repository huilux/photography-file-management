import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { IPC } from '../shared/ipc-channels';
import { browserTrashPlanSchema, browserTrashExecuteSchema, parseOrThrow } from './validation';
import type { BrowserTrashService } from './services/browser-trash';
import type { createPreparationTasks } from './preparation-ipc';
import type { createCleanupTasks } from './cleanup-ipc';

export function registerBrowserTrash(getWindow: () => BrowserWindow | null, service: BrowserTrashService,
  preparations: ReturnType<typeof createPreparationTasks>, cleanups: ReturnType<typeof createCleanupTasks>, trash: (path: string) => Promise<void>) {
  let owner: { event: IpcMainInvokeEvent; controller: AbortController; id?: string; executing: boolean; dispose(): void } | null = null;
  let settingsSaves = 0;
  function assertSender(event: IpcMainInvokeEvent) {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('浏览清理只能由当前主窗口请求');
  }
  function invalidate() {
    owner?.controller.abort(); owner?.dispose(); owner = null; service?.invalidate();
  }
  ipcMain.handle(IPC.browserTrashInvalidate, (event, raw: unknown) => { assertSender(event); parseOrThrow(z.undefined(), raw); invalidate(); });
  ipcMain.handle(IPC.browserTrashPlan, async (event, raw: unknown) => {
    assertSender(event);
    if (settingsSaves) throw new Error('浏览起点或附属规则正在保存，请稍后重新确认');
    const request = parseOrThrow(browserTrashPlanSchema, raw);
    invalidate();
    const controller = new AbortController();
    const cancel = () => { if (owner === current) invalidate(); };
    const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (!inPlace && mainFrame) cancel(); };
    const current = { event, controller, id: undefined as string | undefined, executing: false, dispose: () => {
      event.sender.removeListener('destroyed', cancel); event.sender.removeListener('render-process-gone', cancel); event.sender.removeListener('did-start-navigation', navigate);
    } };
    owner = current;
    event.sender.on('destroyed', cancel); event.sender.on('render-process-gone', cancel); event.sender.on('did-start-navigation', navigate);
    try {
      const plan = await preparations.run(event, request.taskId, task => service.prepare(request, { ...task!, signal: AbortSignal.any([task!.signal, controller.signal]) }));
      controller.signal.throwIfAborted(); assertSender(event);
      if (owner !== current) throw new Error('浏览清理授权已失效');
      current.id = plan.id;
      return plan;
    } catch (error) { cancel(); throw error; }
  });
  ipcMain.handle(IPC.browserTrashExecute, async (event, raw: unknown) => {
    assertSender(event);
    if (settingsSaves) throw new Error('浏览起点或附属规则正在保存，请稍后重新确认');
    const request = parseOrThrow(browserTrashExecuteSchema, raw);
    const current = owner;
    if (!current || current.executing || current.id !== request.planId || current.event.senderFrame !== event.senderFrame) throw new Error('浏览清理授权已失效，请重新确认');
    current.executing = true;
    try {
      return await cleanups.run(event, request.taskId, task => service.execute(request.planId, trash, { ...task!, signal: AbortSignal.any([task!.signal, current.controller.signal]) }));
    } finally { if (owner === current) invalidate(); }
  });
  return { invalidate, beginSettingsChange() {
    settingsSaves += 1; invalidate();
    return () => { settingsSaves -= 1; invalidate(); };
  } };
}
