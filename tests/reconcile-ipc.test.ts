import { EventEmitter } from 'node:events';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ReconcileService } from '../src/main/services/reconcile';
import { DesktopApplications } from '../src/main/services/open-with';
import { PreferencesStore } from '../src/main/services/preferences';
import type { ReconcileDeleteResult } from '../src/shared/contracts';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trashItem: vi.fn(async () => undefined),
  openPath: vi.fn(async () => ''),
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
    openPath: electronMocks.openPath,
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
  electronMocks.trashItem.mockReset();
  electronMocks.openPath.mockReset().mockResolvedValue('');
});

const temporaryDirectories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe('reconcile IPC plan gate', () => {
  test('自定义打开应用按后缀持久化，默认打开使用它，恢复系统默认不影响其他后缀', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'open-default-'));
    temporaryDirectories.push(directory);
    const preferences = new PreferencesStore(directory);
    await preferences.update({ reconcile: { defaultApplications: { RW2: '/apps/raw.desktop' } } });
    const open = vi.spyOn(DesktopApplications.prototype, 'open').mockResolvedValue(undefined);
    registerIpcHandlers(() => null, { ...makeServices(), preferences } as never);
    const handler = electronMocks.handlers.get(IPC.systemOpenWith)!;
    await handler(undefined, { path: '/tmp/photo.jpg', applicationId: '/apps/viewer.desktop', remember: true });
    expect((await new PreferencesStore(directory).get()).reconcile.defaultApplications).toEqual({ JPG: '/apps/viewer.desktop', RW2: '/apps/raw.desktop' });
    await electronMocks.handlers.get(IPC.systemOpenPath)!(undefined, { path: '/tmp/another.JPG' });
    expect(open).toHaveBeenLastCalledWith('/tmp/another.JPG', '/apps/viewer.desktop');
    expect(electronMocks.openPath).not.toHaveBeenCalled();
    await handler(undefined, { path: '/tmp/photo.jpg', applicationId: null, remember: true });
    expect((await preferences.get()).reconcile.defaultApplications).toEqual({ RW2: '/apps/raw.desktop' });
    await handler(undefined, { path: '/tmp/photo.jpg', applicationId: '/apps/once.desktop', remember: false });
    expect((await preferences.get()).reconcile.defaultApplications).toEqual({ RW2: '/apps/raw.desktop' });
    open.mockRejectedValueOnce(new Error('launch failed'));
    await expect(handler(undefined, { path: '/tmp/photo.jpg', applicationId: '/apps/fail.desktop', remember: true })).rejects.toThrow('launch failed');
    expect((await preferences.get()).reconcile.defaultApplications).toEqual({ RW2: '/apps/raw.desktop' });
  });
  test.each(['permanent', 'trash'] as const)('%s 删除经过真实计划，回收站失败不永久删除', async (mode) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reconcile-mode-'));
    temporaryDirectories.push(directory);
    const directoryA = path.join(directory, 'a');
    const directoryB = path.join(directory, 'b');
    await fs.mkdir(directoryA);
    await fs.mkdir(directoryB);
    const media = path.join(directoryA, 'ONLY.JPG');
    const sidecar = `${media}.xmp`;
    await fs.writeFile(media, 'photo');
    await fs.writeFile(sidecar, 'sidecar');
    const reconcile = new ReconcileService();
    const plan = await reconcile.reconcile({ directoryA, directoryB, extensionsA: ['JPG'], extensionsB: ['RW2'], sidecarExtensions: ['XMP'] });
    registerIpcHandlers(() => null, { ...makeServices(), reconcile } as never);
    electronMocks.trashItem.mockRejectedValue(new Error('Failed to move item to trash'));
    const response = await electronMocks.handlers.get(IPC.reconcileDelete)?.(undefined, { planId: plan.planId, paths: [media], mode }) as ReconcileDeleteResult;
    if (mode === 'permanent') {
      expect(response).toEqual({ deletedPaths: [media, sidecar], failures: [] });
      await expect(fs.stat(media)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(fs.stat(sidecar)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(electronMocks.trashItem).not.toHaveBeenCalled();
    } else {
      expect(response.deletedPaths).toEqual([]);
      expect(response.failures[0].reason).toContain('回收站');
      await expect(fs.readFile(media, 'utf8')).resolves.toBe('photo');
      await expect(fs.readFile(sidecar, 'utf8')).resolves.toBe('sidecar');
    }
  });

  test('拒绝未知删除模式', async () => {
    const services = makeServices();
    registerIpcHandlers(() => null, services as never);
    await expect(electronMocks.handlers.get(IPC.reconcileDelete)?.(undefined, {
      planId: '11111111-1111-4111-8111-111111111111', paths: ['/tmp/file'], mode: 'invalid',
    })).rejects.toThrow();
    expect(services.reconcile.delete).not.toHaveBeenCalled();
  });

  test.each([
    ['EROFS', '磁盘为只读'],
    ['EACCES', '无删除权限'],
    ['EPERM', '无删除权限'],
  ])('回收站错误 %s 保留原始原因并提供中文提示', async (code, hint) => {
    registerIpcHandlers(() => null, makeServices() as never);
    electronMocks.trashItem.mockRejectedValue(Object.assign(new Error('original failure'), { code }));
    await expect(electronMocks.handlers.get(IPC.reconcileDelete)?.(undefined, {
      planId: '11111111-1111-4111-8111-111111111111', paths: ['/tmp/file'], mode: 'trash',
    })).rejects.toThrow(`${hint}`);
    await expect(electronMocks.handlers.get(IPC.reconcileDelete)?.(undefined, {
      planId: '11111111-1111-4111-8111-111111111111', paths: ['/tmp/file'], mode: 'trash',
    })).rejects.toThrow('original failure');
  });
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


test('tracked reconciliation IPC validates task ownership and wires progress, cancellation and invalidation', async () => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  const services = makeServices();
  let release!: () => void;
  let signal!: AbortSignal;
  services.reconcile.reconcile = vi.fn(async (_request, context) => {
    signal = context.signal;
    context.report({ stage: 'checking', completed: 1, total: 2 });
    await new Promise<void>(resolve => { release = resolve; });
    return { planId: 'late' };
  }) as never;
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never, services as never);
  const request = { taskId: '11111111-1111-4111-8111-111111111111', directoryA: '/a', directoryB: '/b', extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] };
  const run = electronMocks.handlers.get(IPC.reconcileRun)!;
  await expect(run({ ...event, senderFrame: {} }, request)).rejects.toThrow('主窗口');
  const result = run(event, request);
  expect(sender.send).toHaveBeenCalledWith(IPC.preparationProgress, expect.objectContaining({ taskId: request.taskId, completed: 1 }));
  electronMocks.handlers.get(IPC.preparationCancel)!(event, request.taskId);
  expect(signal.aborted).toBe(true);
  release(); await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(() => electronMocks.handlers.get(IPC.reconcileInvalidate)!({ ...event, senderFrame: {} })).toThrow('主窗口');
  electronMocks.handlers.get(IPC.reconcileInvalidate)!(event);
  expect(services.reconcile.clearPreparedPlans).toHaveBeenCalled();
});

test.each([IPC.reconcileDelete, IPC.duplicatesTrash])('%s scopes cleanup progress and stop without discarding completed results', async channel => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  let release!: () => void;
  let signal!: AbortSignal;
  const cleanup = vi.fn(async (_request, _remove, context) => {
    signal = context.signal; context.report({ stage: 'cleaning', completed: 0, total: 2 });
    await new Promise<void>(resolve => { release = resolve; });
    return { stopped: signal.aborted, completed: ['/finished'] };
  });
  const services = makeServices(); services.reconcile.delete = cleanup as never;
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never, { ...services, duplicates: { trash: cleanup } } as never);
  const id = '11111111-1111-4111-8111-111111111111';
  const request = { taskId: id, paths: ['/a/photo.JPG'], ...(channel === IPC.reconcileDelete ? { planId: id } : { scanId: id }) };
  const handler = electronMocks.handlers.get(channel)!;
  await expect(handler({ ...event, senderFrame: {} }, request)).rejects.toThrow('主窗口');
  const result = handler(event, request);
  expect(sender.send).toHaveBeenCalledWith(IPC.cleanupProgress, expect.objectContaining({ taskId: id }));
  expect(() => electronMocks.handlers.get(IPC.cleanupCancel)!({ ...event, senderFrame: {} }, id)).toThrow('主窗口');
  electronMocks.handlers.get(IPC.cleanupCancel)!(event, id); release();
  await expect(result).resolves.toEqual({ stopped: true, completed: ['/finished'] });
  expect(sender.eventNames()).toEqual([]);
});
