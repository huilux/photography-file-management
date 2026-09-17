import { beforeEach, describe, expect, test, vi } from 'vitest';
import { IPC } from '../src/shared/ipc-channels';
import { registerIpcHandlers } from '../src/main/ipc';

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler);
    }),
  },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}));

beforeEach(() => {
  electronMocks.handlers.clear();
});

describe('import recovery IPC gate', () => {
  test.each([
    [IPC.classificationExecute, '11111111-1111-4111-8111-111111111111'],
    [IPC.undoExecute, undefined],
  ])('blocks %s before invoking a classification write', async (channel, argument) => {
    const assertClassificationWritesAllowed = vi.fn(async () => {
      throw new Error('素材导入恢复状态尚未处理');
    });
    const executePlan = vi.fn();
    const undoLast = vi.fn();
    const services = {
      preferences: { get: vi.fn(), update: vi.fn() },
      importer: {
        setScanListener: vi.fn(),
        setProgressListener: vi.fn(),
        assertClassificationWritesAllowed,
      },
      classification: {
        setProgressListener: vi.fn(),
        executePlan,
        undoLast,
      },
      thumbnail: {},
    };
    registerIpcHandlers(() => null, services as never);
    const handler = electronMocks.handlers.get(channel);
    if (!handler) throw new Error(`Missing IPC handler: ${channel}`);

    await expect(handler(undefined, argument)).rejects.toThrow(/恢复状态/u);
    expect(assertClassificationWritesAllowed).toHaveBeenCalledTimes(1);
    expect(executePlan).not.toHaveBeenCalled();
    expect(undoLast).not.toHaveBeenCalled();
  });
});

test('classification planning enforces saved global exclusions and changing them invalidates prepared plans', async () => {
  const createPlan = vi.fn(async (request) => request); const clearPreparedPlans = vi.fn();
  const services = {
    preferences: { get: vi.fn(async () => ({ classification: { excludedExtensions: ['JPG'] } })), update: vi.fn(async (patch) => patch) },
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    classification: { setProgressListener: vi.fn(), createPlan, clearPreparedPlans }, thumbnail: {},
  };
  registerIpcHandlers(() => null, services as never);
  await electronMocks.handlers.get(IPC.classificationPlan)!(null, { root: '/media', rules: [], sidecarExtensions: ['XMP'], exclusions: [] });
  expect(createPlan).toHaveBeenCalledWith(expect.objectContaining({ exclusions: [{ path: '/media', extensions: ['JPG'] }] }));
  await electronMocks.handlers.get(IPC.preferencesUpdate)!(null, { classification: { defaultRules: [], keepEmptySourceFolders: true, excludedExtensions: ['.mp4'] } });
  expect(services.preferences.update).toHaveBeenCalledWith(expect.objectContaining({ classification: expect.objectContaining({ excludedExtensions: ['MP4'] }) }));
  expect(clearPreparedPlans).toHaveBeenCalledOnce();
});
