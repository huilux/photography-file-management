import { expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';
import type { ImportProgress } from '../src/shared/contracts';
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: { handle: vi.fn((channel, handler) => handlers.set(channel, handler)) } }));

test('a replacement renderer can observe and stop the existing task; stale IDs and child frames cannot stop it', async () => {
  let emit!: (progress: ImportProgress) => void;
  let finish!: (value: { status: string; message: string }) => void;
  const importer = {
    setScanListener: vi.fn(), setProgressListener: (listener: typeof emit) => { emit = listener; },
    executePlan: vi.fn(() => new Promise(resolve => { finish = resolve; })), requestStop: vi.fn(),
  };
  const frame = {};
  const sender = { mainFrame: frame, send: vi.fn() };
  const window = { isDestroyed: () => false, webContents: sender };
  registerIpcHandlers(() => window as never, { importer, classification: { setProgressListener: vi.fn() } } as never);
  const event = { sender, senderFrame: frame };
  const execution = handlers.get(IPC.importExecute)!(event, '00000000-0000-4000-8000-000000000001');
  sender.send.mockImplementation(() => { throw new Error('renderer gone'); });
  expect(() => emit({ phase: 'copying', completedFiles: 2, totalFiles: 3, copiedBytes: 20, totalBytes: 30 })).not.toThrow();
  const task = handlers.get(IPC.fileTaskGet)!(event) as { id: string };
  expect(task).toMatchObject({ running: true, kind: 'import', progress: { completedFiles: 2 } });
  expect(() => handlers.get(IPC.fileTaskGet)!({ sender, senderFrame: {} })).toThrow('仅主窗口');
  expect(() => handlers.get(IPC.fileTaskStop)!(event, '00000000-0000-4000-8000-000000000002')).toThrow();
  expect(importer.requestStop).not.toHaveBeenCalled();
  handlers.get(IPC.fileTaskStop)!(event, task.id);
  expect(importer.requestStop).toHaveBeenCalledOnce();
  finish({ status: 'stopped', message: '已安全停止' }); await execution;
  expect(handlers.get(IPC.fileTaskGet)!(event)).toBeNull();
  expect(handlers.get(IPC.fileTaskGet)!(event, task.id)).toMatchObject({ running: false, outcome: { message: '已安全停止' } });
  expect(() => handlers.get(IPC.fileTaskStop)!(event, task.id)).toThrow();
});
