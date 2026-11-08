import { beforeEach, expect, test, vi } from 'vitest';
import { IPC } from '../src/shared/ipc-channels';
import { registerIpcHandlers } from '../src/main/ipc';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({
  clipboard: {}, dialog: {}, shell: {},
  ipcMain: { handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler)) },
}));

beforeEach(() => handlers.clear());
function setup() {
  const services = {
    preferences: { get: vi.fn().mockResolvedValue(structuredClone(DEFAULT_PREFERENCES)), update: vi.fn().mockResolvedValue(structuredClone(DEFAULT_PREFERENCES)), getRecoverySummary: vi.fn().mockResolvedValue({ required: true, canReset: true }), resetCorrupted: vi.fn().mockResolvedValue({ backupPath: '/private/backup.json' }) },
    classification: { setProgressListener: vi.fn(), clearPreparedPlans: vi.fn(), createPlan: vi.fn().mockResolvedValue({ id: 'new-plan' }) },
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

const planRequest = { root: '/photos', rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: ['XMP'] };

test.each([
  { classification: { excludedExtensions: ['JPG'] } },
  { sidecarExtensions: ['XMP', 'ACR'] },
])('late preference reads cannot recreate a classification plan after a settings change: %j', async patch => {
  const services = setup(); let finish!: (value: typeof DEFAULT_PREFERENCES) => void;
  services.preferences.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const planning = handlers.get(IPC.classificationPlan)!(null, planRequest);
  await handlers.get(IPC.preferencesUpdate)!(null, patch);
  finish(structuredClone(DEFAULT_PREFERENCES));
  await expect(planning).rejects.toThrow('归类设置');
  expect(services.classification.createPlan).not.toHaveBeenCalled();
});

test('classification planning is blocked until a settings save finishes, then uses the saved exclusions', async () => {
  const services = setup(); let finish!: (value: typeof DEFAULT_PREFERENCES) => void;
  services.preferences.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const saving = handlers.get(IPC.preferencesUpdate)!(null, { classification: { excludedExtensions: ['JPG'] } });
  await expect(handlers.get(IPC.classificationPlan)!(null, planRequest)).rejects.toThrow('保存');
  expect(services.preferences.get).not.toHaveBeenCalled();
  const saved = { ...structuredClone(DEFAULT_PREFERENCES), classification: { ...DEFAULT_PREFERENCES.classification!, excludedExtensions: ['JPG'] } };
  services.preferences.get.mockResolvedValue(saved); finish(saved); await saving;
  await expect(handlers.get(IPC.classificationPlan)!(null, planRequest)).resolves.toEqual({ id: 'new-plan' });
  expect(services.classification.createPlan).toHaveBeenCalledWith(expect.objectContaining({ exclusions: [{ path: '/photos', extensions: ['JPG'] }] }));
});

test('overlapping saves keep classification blocked until the last save exits, including failure', async () => {
  const services = setup(); let firstDone!: (value: typeof DEFAULT_PREFERENCES) => void, secondFailed!: (error: Error) => void;
  services.preferences.update
    .mockImplementationOnce(() => new Promise(resolve => { firstDone = resolve; }))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { secondFailed = reject; }));
  const first = handlers.get(IPC.preferencesUpdate)!(null, { classification: { excludedExtensions: ['JPG'] } });
  const second = handlers.get(IPC.preferencesUpdate)!(null, { sidecarExtensions: ['ACR'] });
  firstDone(structuredClone(DEFAULT_PREFERENCES)); await first;
  await expect(handlers.get(IPC.classificationPlan)!(null, planRequest)).rejects.toThrow('保存');
  secondFailed(new Error('save failed')); await expect(second).rejects.toThrow('save failed');
  await expect(handlers.get(IPC.classificationPlan)!(null, planRequest)).resolves.toEqual({ id: 'new-plan' });
});

test('a successful settings reset also rejects a pending old classification preference read', async () => {
  const services = setup(); let finish!: (value: typeof DEFAULT_PREFERENCES) => void;
  services.preferences.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const planning = handlers.get(IPC.classificationPlan)!(null, planRequest);
  await handlers.get(IPC.preferencesResetCorrupted)!(null);
  finish(structuredClone(DEFAULT_PREFERENCES));
  await expect(planning).rejects.toThrow('归类设置');
  expect(services.classification.createPlan).not.toHaveBeenCalled();
});

test.each([{ classification: { fileSortDirection: 'desc' } }, { keyboardMode: 'vim' }])('view-only preference saves do not block a media plan: %j', async patch => {
  const services = setup(); let finish!: (value: typeof DEFAULT_PREFERENCES) => void;
  services.preferences.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const saving = handlers.get(IPC.preferencesUpdate)!(null, patch);
  await expect(handlers.get(IPC.classificationPlan)!(null, planRequest)).resolves.toEqual({ id: 'new-plan' });
  finish(structuredClone(DEFAULT_PREFERENCES)); await saving;
  expect(services.classification.clearPreparedPlans).not.toHaveBeenCalled();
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
