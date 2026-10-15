import { beforeEach, expect, test, vi } from 'vitest';
import { IPC } from '../src/shared/ipc-channels';
import { registerIpcHandlers } from '../src/main/ipc';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({
  clipboard: {}, dialog: {}, shell: {},
  ipcMain: { handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler)) },
}));

beforeEach(() => handlers.clear());
function setup() {
  const services = {
    preferences: { getRecoverySummary: vi.fn().mockResolvedValue({ required: true, canReset: true }), resetCorrupted: vi.fn().mockResolvedValue({ backupPath: '/private/backup.json' }) },
    classification: { setProgressListener: vi.fn(), clearPreparedPlans: vi.fn() },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn(), invalidatePlan: vi.fn() },
    reconcile: { clearPreparedPlans: vi.fn() },
  };
  registerIpcHandlers(() => null, services as never);
  return services;
}

test('preferences recovery inspection is read only and accepts no renderer file path', async () => {
  const services = setup();
  expect(await handlers.get(IPC.preferencesRecoverySummary)!(null, '/arbitrary/file')).toEqual({ required: true, canReset: true });
  expect(services.preferences.getRecoverySummary).toHaveBeenCalledWith();
  expect(services.preferences.resetCorrupted).not.toHaveBeenCalled();
});

test('successful preferences reset invalidates prepared media plans without accepting a renderer path', async () => {
  const services = setup();
  expect(await handlers.get(IPC.preferencesResetCorrupted)!(null, '/arbitrary/file')).toEqual({ backupPath: '/private/backup.json' });
  expect(services.preferences.resetCorrupted).toHaveBeenCalledWith();
  expect(services.classification.clearPreparedPlans).toHaveBeenCalledOnce();
  expect(services.importer.invalidatePlan).toHaveBeenCalledOnce();
  expect(services.reconcile.clearPreparedPlans).toHaveBeenCalledOnce();
});

test('failed settings backup preserves existing prepared plans and reports failure', async () => {
  const services = setup();
  services.preferences.resetCorrupted.mockRejectedValue(new Error('backup failed'));
  await expect(handlers.get(IPC.preferencesResetCorrupted)!(null)).rejects.toThrow('backup failed');
  expect(services.classification.clearPreparedPlans).not.toHaveBeenCalled();
  expect(services.importer.invalidatePlan).not.toHaveBeenCalled();
  expect(services.reconcile.clearPreparedPlans).not.toHaveBeenCalled();
});
