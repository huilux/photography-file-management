import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trashItem: vi.fn(async () => undefined),
}));

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler);
    }),
  },
  shell: {
    openPath: vi.fn(),
    showItemInFolder: vi.fn(),
    trashItem: electronMocks.trashItem,
  },
}));

function makeServices() {
  return {
    preferences: { get: vi.fn(), update: vi.fn(async (patch) => patch) },
    importer: {
      setScanListener: vi.fn(),
      setProgressListener: vi.fn(),
      assertClassificationWritesAllowed: vi.fn(),
    },
    classification: {
      setProgressListener: vi.fn(),
      clearPreparedPlans: vi.fn(),
    },
    reconcile: {
      reconcile: vi.fn(async () => ({ planId: 'plan-result' })),
      delete: vi.fn(async (_request, trashFile: (filePath: string) => Promise<void>) => {
        await trashFile('/tmp/trash-me');
        return { deletedPaths: [], failures: [] };
      }),
      clearPreparedPlans: vi.fn(),
    },
    thumbnail: {},
  };
}

beforeEach(() => {
  electronMocks.handlers.clear();
  electronMocks.trashItem.mockClear();
});

describe('reconcile IPC plan gate', () => {
  test('对账运行由主进程计划服务创建计划', async () => {
    const services = makeServices();
    registerIpcHandlers(() => null, services as never);
    const handler = electronMocks.handlers.get(IPC.reconcileRun);
    const request = {
      directoryA: path.resolve('/tmp/reconcile-a'),
      directoryB: path.resolve('/tmp/reconcile-b'),
      extensionsA: ['jpg'],
      extensionsB: ['rw2'],
      sidecarExtensions: ['xmp'],
    };

    await expect(handler?.(undefined, request)).resolves.toEqual({ planId: 'plan-result' });
    expect(services.reconcile.reconcile).toHaveBeenCalledWith({
      ...request,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });
  });

  test('删除 IPC 只把计划标识和计划内路径交给服务', async () => {
    const services = makeServices();
    registerIpcHandlers(() => null, services as never);
    const handler = electronMocks.handlers.get(IPC.reconcileDelete);
    const request = {
      planId: '11111111-1111-4111-8111-111111111111',
      paths: [path.resolve('/tmp/reconcile-a/ONLY.JPG')],
    };

    await expect(handler?.(undefined, request)).resolves.toEqual({
      deletedPaths: [],
      failures: [],
    });
    expect(services.reconcile.delete).toHaveBeenCalledWith(request, expect.any(Function));
    expect(electronMocks.trashItem).toHaveBeenCalledWith('/tmp/trash-me');
  });

  test('修改附属后缀时同时清除已有对账计划', async () => {
    const services = makeServices();
    registerIpcHandlers(() => null, services as never);
    const handler = electronMocks.handlers.get(IPC.preferencesUpdate);

    await handler?.(undefined, { sidecarExtensions: ['pp3'] });

    expect(services.classification.clearPreparedPlans).toHaveBeenCalledTimes(1);
    expect(services.reconcile.clearPreparedPlans).toHaveBeenCalledTimes(1);
  });
});
