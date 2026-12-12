/** @vitest-environment jsdom */
import { beforeEach, expect, test, vi } from 'vitest';
import { FileOperationLock, type FileOperationOwner } from '../src/main/services/file-operation-lock';
import type { PhotographyApi } from '../src/shared/contracts';

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn(), sendSync: vi.fn() },
}));
vi.mock('electron', () => electron);
import '../src/preload/index';

beforeEach(() => electron.ipcRenderer.sendSync.mockReset());

test.each<FileOperationOwner>(['classification', 'import', 'reconcile', 'duplicates', 'browser', 'report'])('window unload is cancelled while the main process owns %s, then allowed after release', (owner) => {
  const lock = new FileOperationLock();
  electron.ipcRenderer.sendSync.mockImplementation(() => lock.currentOwner === null);
  const release = lock.acquire(owner)!;
  const busy = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(busy);
  expect(busy.defaultPrevented).toBe(true);
  release();
  const idle = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(idle);
  expect(idle.defaultPrevented).toBe(false);
});

test('an unknown lifecycle response does not abandon an active task', () => {
  electron.ipcRenderer.sendSync.mockReturnValue(undefined);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

test.each(['executeClassification', 'executeImport', 'rollbackRecovery', 'exportTaskReport'] as const)('pending %s preflight is protected before a main-process lock exists', async (method) => {
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as PhotographyApi;
  let finish!: (value: unknown) => void;
  electron.ipcRenderer.invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  electron.ipcRenderer.sendSync.mockImplementation((_channel, pending) => pending !== true);
  const pending = method === 'rollbackRecovery' ? api.rollbackRecovery() : api[method]('qa-plan');
  const busy = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(busy);
  expect(busy.defaultPrevented).toBe(true);
  finish({}); await pending;
  const idle = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(idle);
  expect(idle.defaultPrevented).toBe(false);
});

test('failed write requests release the lifecycle guard and read requests do not claim it', async () => {
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as PhotographyApi;
  electron.ipcRenderer.sendSync.mockImplementation((_channel, pending) => pending !== true);
  electron.ipcRenderer.invoke.mockRejectedValueOnce(new Error('preflight failed'));
  await expect(api.executeImport('qa-plan')).rejects.toThrow('preflight failed');
  electron.ipcRenderer.invoke.mockImplementationOnce(() => new Promise(() => undefined));
  void api.getMetadata('/qa/read-only.jpg');
  const idle = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(idle);
  expect(idle.defaultPrevented).toBe(false);
});


test('browser trash preflight owns the unload guard before its lock and releases it after failure', async () => {
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as PhotographyApi;
  let fail!: (error: Error) => void;
  electron.ipcRenderer.invoke.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  electron.ipcRenderer.sendSync.mockImplementation((_channel, pending) => pending !== true);
  const pending = api.executeBrowserTrash({ taskId: crypto.randomUUID(), planId: crypto.randomUUID() });
  const busy = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(busy); expect(busy.defaultPrevented).toBe(true);
  fail(new Error('changed')); await expect(pending).rejects.toThrow('changed');
  const idle = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(idle); expect(idle.defaultPrevented).toBe(false);
});

test('目录、缩略图和元数据的正常取消在桥内还原为 AbortError，真实读取错误原样返回', async () => {
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as PhotographyApi;
  for (const read of [() => api.listDirectory('/test', []), () => api.getThumbnail('/test/a.jpg'), () => api.getMetadata('/test/a.jpg')]) {
    electron.ipcRenderer.invoke.mockResolvedValueOnce({ readCancelled: true });
    await expect(read()).rejects.toMatchObject({ name: 'AbortError' });
    electron.ipcRenderer.invoke.mockRejectedValueOnce(new Error('read failed'));
    await expect(read()).rejects.toThrow('read failed');
  }
});
