import { expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { getEnvironmentDiagnostics } from '../src/main/services/environment-diagnostics';
import type { EnvironmentDiagnostics } from '../src/shared/contracts';
import { IPC } from '../src/shared/ipc-channels';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: {
  handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler)),
} }));
vi.mock('../src/main/services/environment-diagnostics', () => ({ getEnvironmentDiagnostics: vi.fn() }));

test('diagnostics IPC validates callers, shares in-flight work, and releases both successful and failed tasks', async () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const event = { sender: webContents, senderFrame: mainFrame };
  const result: EnvironmentDiagnostics = { tools: [], checkedAt: '2026-11-06T01:00:00.000Z' };
  let finish!: (value: EnvironmentDiagnostics) => void;
  vi.mocked(getEnvironmentDiagnostics).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue(result);
  registerIpcHandlers(() => ({ isDestroyed: () => false, webContents }) as never, {
    classification: { setProgressListener: vi.fn() },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
  } as never);
  const invoke = handlers.get(IPC.environmentDiagnostics)!;
  expect(() => invoke({ ...event, senderFrame: {} })).toThrow('主窗口');
  expect(() => invoke(event, { command: '/other/program' })).toThrow();
  expect(getEnvironmentDiagnostics).not.toHaveBeenCalled();
  const first = invoke(event);
  const second = invoke(event);
  expect(first).toBe(second);
  expect(getEnvironmentDiagnostics).toHaveBeenCalledTimes(1);
  finish(result);
  await expect(first).resolves.toEqual(result);
  await expect(invoke(event)).resolves.toEqual(result);
  expect(getEnvironmentDiagnostics).toHaveBeenCalledTimes(2);
  vi.mocked(getEnvironmentDiagnostics).mockRejectedValueOnce(new Error('diagnostics failed'));
  await expect(invoke(event)).rejects.toThrow('diagnostics failed');
  await expect(invoke(event)).resolves.toEqual(result);
  expect(getEnvironmentDiagnostics).toHaveBeenCalledTimes(4);
});
