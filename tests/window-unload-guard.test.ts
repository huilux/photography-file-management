import { beforeEach, expect, test, vi } from 'vitest';
import { FileOperationLock, type FileOperationOwner } from '../src/main/services/file-operation-lock';
import { registerWindowUnloadGuard } from '../src/main/window-unload-guard';
import { IPC } from '../src/shared/ipc-channels';

const handlers = vi.hoisted(() => new Map<string, (event: { returnValue?: unknown; sender: { send: (channel: string) => void } }, pending: unknown) => void>());
vi.mock('electron', () => ({ ipcMain: { on: vi.fn((channel, handler) => handlers.set(channel, handler)) } }));
beforeEach(() => handlers.clear());

test.each<FileOperationOwner>(['classification', 'import', 'reconcile', 'duplicates', 'report'])('lifecycle permission uses the current %s lock and reports cancellation only while busy', (owner) => {
  const lock = new FileOperationLock(); registerWindowUnloadGuard(lock);
  const sender = { send: vi.fn() };
  const invoke = () => { const event = { returnValue: undefined as unknown, sender }; handlers.get(IPC.windowCanUnload)!(event, false); return event.returnValue; };
  expect(invoke()).toBe(true);
  expect(sender.send).not.toHaveBeenCalled();
  const release = lock.acquire(owner)!;
  expect(invoke()).toBe(false);
  expect(sender.send).toHaveBeenCalledWith(IPC.windowUnloadBlocked);
  release();
  expect(invoke()).toBe(true);
  expect(sender.send).toHaveBeenCalledOnce();
});

test('a pending preflight or unknown flag cannot unload an otherwise idle main process', () => {
  registerWindowUnloadGuard(new FileOperationLock());
  for (const flag of [true, undefined, 'false']) {
    const event = { returnValue: undefined as unknown, sender: { send: vi.fn() } };
    handlers.get(IPC.windowCanUnload)!(event, flag);
    expect(event.returnValue).toBe(false);
    expect(event.sender.send).toHaveBeenCalledOnce();
  }
});
