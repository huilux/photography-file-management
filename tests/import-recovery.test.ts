import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ImportPlan, RecoveryProgress } from '../src/shared/contracts';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { ImportExecutor } from '../src/main/services/import-executor';
import {
  ImportRecoveryStore,
  type ImportRecoveryCheckpoint,
} from '../src/main/services/import-recovery';
import { buildImportPlan } from '../src/main/services/import-plan';
import { scanImportSource } from '../src/main/services/import-scanner';
import { writeJsonAtomic } from '../src/main/services/preferences';
import { identityFromStats } from '../src/main/services/filesystem';

const electronMocks = vi.hoisted(() => ({
  showMessageBox: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    on: vi.fn(),
    whenReady: vi.fn(() => new Promise<void>(() => undefined)),
  },
  BrowserWindow: class {
    static getAllWindows() { return []; }
  },
  clipboard: { writeText: vi.fn() },
  dialog: {
    showMessageBox: electronMocks.showMessageBox,
    showOpenDialog: vi.fn(),
  },
  ipcMain: { handle: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  session: { defaultSession: {} },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}));

const roots: string[] = [];

test('recovery preserves full verification and accepts older plans without a verification field', async () => {
  const fixture = await makePlan(['photo.JPG']);
  const store = new ImportRecoveryStore(fixture.storage);
  await store.startState({ ...fixture.plan, verification: 'sha256' });
  expect((await store.load())?.plan.verification).toBe('sha256');
  const record = JSON.parse(await fs.readFile(store.planPath, 'utf8'));
  delete record.plan.verification;
  await fs.writeFile(store.planPath, JSON.stringify(record));
  expect((await store.load())?.plan.verification).toBeUndefined();
  record.plan.verification = 'unknown';
  await fs.writeFile(store.planPath, JSON.stringify(record));
  await expect(store.load()).rejects.toThrow();
});
const NOW = '2026-08-24T00:00:00.000Z';

async function makePlan(
  relativePaths: readonly string[] = ['A/0001.JPG'],
): Promise<{
  root: string;
  storage: string;
  source: string;
  destination: string;
  plan: ImportPlan;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-import-recovery-'));
  roots.push(root);
  const storage = path.join(root, 'storage');
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(storage);
  await fs.mkdir(source);
  await fs.mkdir(destination);
  for (const relativePath of relativePaths) {
    const sourcePath = path.join(source, ...relativePath.split('/'));
    await fs.mkdir(path.dirname(sourcePath), { recursive: true });
    await fs.writeFile(sourcePath, `source:${relativePath}`);
  }
  const scanId = crypto.randomUUID();
  const snapshot = await scanImportSource(
    { scanId, sourceRoot: source, includeHidden: false },
    () => undefined,
    new AbortController().signal,
  );
  const plan = await buildImportPlan(snapshot, {
    scanId,
    destinationRoot: destination,
    selectedFileIds: [...relativePaths],
  });
  return { root, storage, source, destination, plan };
}

function currentFor(
  fixture: Awaited<ReturnType<typeof makePlan>>,
  copyIndex = 0,
): NonNullable<ImportRecoveryCheckpoint['current']> {
  const entry = fixture.plan.entries.filter((item) => item.action === 'copy')[copyIndex];
  return {
    copyIndex,
    entryId: entry.id,
    temporaryPath: path.join(path.dirname(entry.target), `.photography-import-crash-${copyIndex}.partial`),
    temporaryIdentity: null,
    target: entry.target,
  };
}

async function prepareCurrent(
  fixture: Awaited<ReturnType<typeof makePlan>>,
  copyIndex = 0,
): Promise<{
  store: ImportRecoveryStore;
  checkpoint: ImportRecoveryCheckpoint;
  current: NonNullable<ImportRecoveryCheckpoint['current']>;
}> {
  const store = new ImportRecoveryStore(fixture.storage, () => NOW);
  const checkpoint = await store.start(fixture.plan);
  const current = currentFor(fixture, copyIndex);
  const folder = path.dirname(current.target);
  await fs.mkdir(folder, { recursive: true });
  await store.recordCreatedFolder(
    checkpoint,
    fixture.plan.foldersToCreate.indexOf(folder),
    folder,
    identityFromStats(await fs.lstat(folder)),
  );
  checkpoint.current = current;
  await store.writeCheckpoint(checkpoint);
  await fs.writeFile(current.temporaryPath, 'partial');
  current.temporaryIdentity = identityFromStats(await fs.lstat(current.temporaryPath));
  await store.writeCheckpoint(checkpoint);
  return { store, checkpoint, current };
}

async function replaceRecordedTemporary(
  store: ImportRecoveryStore,
  checkpoint: ImportRecoveryCheckpoint,
  current: NonNullable<ImportRecoveryCheckpoint['current']>,
  contents: string,
): Promise<void> {
  await fs.writeFile(current.temporaryPath, contents);
  current.temporaryIdentity = identityFromStats(await fs.lstat(current.temporaryPath));
  await store.writeCheckpoint(checkpoint);
}

function executorFor(storage: string): ImportExecutor {
  return new ImportExecutor(storage, new FileOperationLock(), {
    now: () => NOW,
    nowMs: () => 0,
    uuid: () => 'recovery',
  });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('import recovery cleanup', () => {
  test('removes a recorded temporary-only crash state and its now-empty created folder', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);

    const progress: RecoveryProgress[] = [];
    const result = await executorFor(fixture.storage).recover(value => progress.push(value));
    expect(progress.find(event => event.scope)?.scope).toEqual({ sourceRoot: fixture.source, destinationRoot: fixture.destination });
    expect(progress).toContainEqual(expect.objectContaining({ phase: 'checking', completed: 2, total: 2 }));
    expect(progress).toContainEqual(expect.objectContaining({ phase: 'cleaning', currentPath: current.temporaryPath }));
    expect(progress.at(-1)?.phase).toBe('finalizing');

    expect(result).toEqual({
      status: 'cleared',
      message: '未完成的素材复制已安全清理，已完成文件保留不变',
      summary: { required: false },
    });
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.dirname(current.target))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(path.join(fixture.source, 'A', '0001.JPG'), 'utf8'))
      .resolves.toBe('source:A/0001.JPG');
  });

  test('recognizes a published hardlink, removes only its temporary name, and keeps the target', async () => {
    const fixture = await makePlan();
    const { store, checkpoint, current } = await prepareCurrent(fixture);
    await replaceRecordedTemporary(store, checkpoint, current, 'source:A/0001.JPG');
    await fs.link(current.temporaryPath, current.target);

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(current.target, 'utf8')).resolves.toBe('source:A/0001.JPG');
    await expect(executorFor(fixture.storage).getRecoverySummary())
      .resolves.toEqual({ required: false });
  });

  test('does not require the removable source to clean a recorded temporary', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    await fs.rm(fixture.source, { recursive: true });

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('reports attention and preserves both names when temporary and target identities differ', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    await fs.writeFile(current.target, 'unrelated');

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: {
        required: true,
        needsAttention: true,
        paths: expect.arrayContaining([current.temporaryPath, current.target]),
      },
    });
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('partial');
    await expect(fs.readFile(current.target, 'utf8')).resolves.toBe('unrelated');
  });

  test('never removes an unsafe recorded temporary outside the destination root', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const outside = path.join(fixture.root, '.photography-import-outside.partial');
    await fs.writeFile(outside, 'keep');
    checkpoint.current = {
      ...currentFor(fixture),
      temporaryPath: outside,
    };
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({ status: 'needs-attention' });
    await expect(fs.readFile(outside, 'utf8')).resolves.toBe('keep');
  });

  test('never treats the pre-existing destination root as a job-created folder', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    await store.recordCreatedFolder(
      checkpoint,
      0,
      fixture.destination,
      identityFromStats(await fs.lstat(fixture.destination)),
    );

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: { paths: expect.arrayContaining([fixture.destination]) },
    });
    await expect(fs.stat(fixture.destination)).resolves.toMatchObject({});
  });

  test('does not clean through a replacement destination root', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    const originalDestination = `${fixture.destination}-original`;
    await fs.rename(fixture.destination, originalDestination);
    await fs.mkdir(fixture.destination);

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: { paths: expect.arrayContaining([fixture.destination]) },
    });
    await expect(fs.readFile(path.join(originalDestination, 'A', path.basename(current.temporaryPath)), 'utf8'))
      .resolves.toBe('partial');
  });

  test('does not unlink through a recreated target ancestor', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    const originalFolder = `${path.dirname(current.target)}-original`;
    await fs.rename(path.dirname(current.target), originalFolder);
    await fs.mkdir(path.dirname(current.target));
    await fs.writeFile(current.temporaryPath, 'replacement-file');

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({ status: 'needs-attention' });
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('replacement-file');
    await expect(fs.readFile(path.join(originalFolder, path.basename(current.temporaryPath)), 'utf8'))
      .resolves.toBe('partial');
  });

  test('does not remove a job-created folder that was deleted and recreated', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const folder = fixture.plan.foldersToCreate[0];
    await fs.mkdir(folder);
    await store.recordCreatedFolder(
      checkpoint,
      0,
      folder,
      identityFromStats(await fs.lstat(folder)),
    );
    await fs.rmdir(folder);
    await fs.mkdir(folder);

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({ status: 'needs-attention' });
    await expect(fs.stat(folder)).resolves.toMatchObject({});
  });

  test('returns attention instead of throwing when a verified temporary cannot be unlinked', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    const folder = path.dirname(current.temporaryPath);
    await fs.chmod(folder, 0o500);
    try {
      const result = await executorFor(fixture.storage).recover();

      expect(result).toMatchObject({
        status: 'needs-attention',
        summary: { paths: expect.arrayContaining([current.temporaryPath]) },
      });
    } finally {
      await fs.chmod(folder, 0o700);
    }
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('partial');
  });

  test('returns attention when cleaned material records cannot be removed', async () => {
    const fixture = await makePlan();
    const { store, current } = await prepareCurrent(fixture);
    await fs.chmod(fixture.storage, 0o500);
    let result;
    try {
      result = await executorFor(fixture.storage).recover();
    } finally {
      await fs.chmod(fixture.storage, 0o700);
    }

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: {
        required: true,
        paths: expect.arrayContaining([store.planPath, store.checkpointPath]),
      },
    });
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('returns structured attention when ambiguity cannot be persisted', async () => {
    const fixture = await makePlan();
    const { store, current } = await prepareCurrent(fixture);
    await fs.writeFile(current.target, 'different');
    await fs.chmod(fixture.storage, 0o500);
    let result;
    try {
      result = await executorFor(fixture.storage).recover();
    } finally {
      await fs.chmod(fixture.storage, 0o700);
    }

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: {
        paths: expect.arrayContaining([
          current.temporaryPath,
          current.target,
          store.planPath,
          store.checkpointPath,
        ]),
      },
    });
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('partial');
    await expect(fs.readFile(current.target, 'utf8')).resolves.toBe('different');
  });

  test.each([
    ['missing', async (_target: string) => undefined],
    ['wrong-size', async (target: string) => fs.writeFile(target, 'wrong')],
    ['wrong-mtime', async (target: string, fixture: Awaited<ReturnType<typeof makePlan>>) => {
      await fs.writeFile(target, 'source:A/0001.JPG');
      await fs.utimes(target, new Date(0), new Date(0));
    }],
    ['symlink', async (target: string, fixture: Awaited<ReturnType<typeof makePlan>>) => {
      const outside = path.join(fixture.root, 'outside-target');
      await fs.writeFile(outside, 'source:A/0001.JPG');
      await fs.symlink(outside, target);
    }],
  ])('requires attention for a %s completed target', async (_label, createTarget) => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const entry = fixture.plan.entries.find((item) => item.action === 'copy')!;
    await fs.mkdir(path.dirname(entry.target));
    await store.recordCreatedFolder(
      checkpoint,
      0,
      path.dirname(entry.target),
      identityFromStats(await fs.lstat(path.dirname(entry.target))),
    );
    checkpoint.completedCopyCount = 1;
    await createTarget(entry.target, fixture);
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: { paths: expect.arrayContaining([entry.target]) },
    });
    if (_label !== 'missing') await expect(fs.lstat(entry.target)).resolves.toMatchObject({});
  });

  test('discard removes only records and leaves temporary and final material untouched', async () => {
    const fixture = await makePlan();
    const { store, current } = await prepareCurrent(fixture);
    await fs.writeFile(current.target, 'final');

    await executorFor(fixture.storage).discardRecovery();

    await expect(fs.stat(store.planPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(store.checkpointPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('partial');
    await expect(fs.readFile(current.target, 'utf8')).resolves.toBe('final');
  });

  test('retains the completed prefix while cleaning only the current partial', async () => {
    const fixture = await makePlan(['A/0001.JPG', 'B/0002.JPG']);
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const copyEntries = fixture.plan.entries.filter((entry) => entry.action === 'copy');
    await fs.mkdir(path.dirname(copyEntries[0].target), { recursive: true });
    await fs.mkdir(path.dirname(copyEntries[1].target), { recursive: true });
    await fs.writeFile(copyEntries[0].target, 'source:A/0001.JPG');
    await fs.utimes(copyEntries[0].target, new Date(), new Date(copyEntries[0].identity.mtimeMs));
    const current = currentFor(fixture, 1);
    await fs.writeFile(current.temporaryPath, 'partial');
    current.temporaryIdentity = identityFromStats(await fs.lstat(current.temporaryPath));
    checkpoint.completedCopyCount = 1;
    await store.recordCreatedFolder(
      checkpoint,
      0,
      path.dirname(copyEntries[0].target),
      identityFromStats(await fs.lstat(path.dirname(copyEntries[0].target))),
    );
    await store.recordCreatedFolder(
      checkpoint,
      1,
      path.dirname(copyEntries[1].target),
      identityFromStats(await fs.lstat(path.dirname(copyEntries[1].target))),
    );
    checkpoint.current = current;
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.readFile(copyEntries[0].target, 'utf8')).resolves.toBe('source:A/0001.JPG');
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.dirname(current.target))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('rewrites only the compact checkpoint after the immutable plan is started', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const before = await fs.readFile(store.planPath, 'utf8');
    checkpoint.completedCopyCount = 1;

    await store.writeCheckpoint(checkpoint);

    await expect(fs.readFile(store.planPath, 'utf8')).resolves.toBe(before);
    await expect(fs.readFile(store.checkpointPath, 'utf8')).resolves.toContain(
      '"completedCopyCount": 1',
    );
  });

  test('keeps the checkpoint bounded for a 20000-folder immutable plan', async () => {
    const fixture = await makePlan();
    const foldersToCreate = Array.from(
      { length: 20_000 },
      (_, index) => path.join(fixture.destination, `folder-${index}`),
    );
    const plan = { ...fixture.plan, foldersToCreate };
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(plan);
    checkpoint.createdFolderCount = foldersToCreate.length;

    await store.writeCheckpoint(checkpoint);

    expect((await fs.stat(store.checkpointPath)).size).toBeLessThan(2_048);
  });

  test('ignores a synced trailing folder journal record when its checkpoint count was not advanced', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const folder = fixture.plan.foldersToCreate[0];
    await fs.mkdir(folder);
    await store.recordCreatedFolder(
      checkpoint,
      0,
      folder,
      identityFromStats(await fs.lstat(folder)),
    );
    checkpoint.createdFolderCount = 0;
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.stat(folder)).resolves.toMatchObject({});
  });

  test('reports an incomplete folder journal when the checkpoint prefix is not durable', async () => {
    const fixture = await makePlan();
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const folder = fixture.plan.foldersToCreate[0];
    await fs.mkdir(folder);
    await store.recordCreatedFolder(
      checkpoint,
      0,
      folder,
      identityFromStats(await fs.lstat(folder)),
    );
    await fs.truncate(store.folderJournalPath, 0);

    await expect(store.getSummary()).resolves.toMatchObject({
      required: true,
      needsAttention: true,
      reason: expect.stringMatching(/导入恢复记录/),
      paths: expect.arrayContaining([store.folderJournalPath]),
    });
  });

  test('syncs the storage directory only after all recovery records are deleted', async () => {
    const fixture = await makePlan();
    const deletedAtSync: boolean[] = [];
    const store = new ImportRecoveryStore(fixture.storage, () => NOW, {
      syncDirectory: async () => {
        const paths = [store.planPath, store.checkpointPath, store.folderJournalPath];
        const present = await Promise.all(paths.map(async (filePath) => {
          try {
            await fs.lstat(filePath);
            return true;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
            throw error;
          }
        }));
        deletedAtSync.push(present.every((item) => !item));
      },
    });
    await store.start(fixture.plan);
    deletedAtSync.length = 0;

    await store.clear();

    expect(deletedAtSync).toEqual([true]);
  });
});

describe('active import close protection', () => {
  test('blocks every active close attempt, requests stop only on confirmation, and releases when idle', async () => {
    const { installImportCloseGuard } = await import('../src/main/index');
    let closeListener: ((event: { preventDefault(): void }) => void) | undefined;
    const window = {
      on: vi.fn((name: string, listener: typeof closeListener) => {
        if (name === 'close') closeListener = listener;
      }),
    };
    let running = false;
    const importService = {
      get isRunning() { return running; },
      requestStop: vi.fn(),
    };
    installImportCloseGuard(
      window as never,
      importService as never,
    );
    if (!closeListener) throw new Error('close listener was not installed');

    const idleEvent = { preventDefault: vi.fn() };
    closeListener(idleEvent);
    expect(idleEvent.preventDefault).not.toHaveBeenCalled();
    expect(electronMocks.showMessageBox).not.toHaveBeenCalled();

    let resolveFirst: ((value: { response: number }) => void) | undefined;
    electronMocks.showMessageBox.mockImplementationOnce(() => new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    running = true;
    const firstActiveEvent = { preventDefault: vi.fn() };
    const repeatedQuitEvent = { preventDefault: vi.fn() };
    closeListener(firstActiveEvent);
    closeListener(repeatedQuitEvent);
    expect(firstActiveEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(repeatedQuitEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1);
    expect(electronMocks.showMessageBox).toHaveBeenCalledWith(window, {
      type: 'warning',
      title: '素材仍在复制',
      message: '关闭窗口前需要先停止当前素材导入。',
      detail: '继续导入会保持窗口打开；停止导入会清理当前半成品并保留已完成文件。',
      buttons: ['继续导入', '停止导入'],
      defaultId: 0,
      cancelId: 0,
    });
    resolveFirst?.({ response: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(importService.requestStop).not.toHaveBeenCalled();

    electronMocks.showMessageBox.mockResolvedValueOnce({ response: 1 });
    const stopEvent = { preventDefault: vi.fn() };
    closeListener(stopEvent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stopEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(importService.requestStop).toHaveBeenCalledTimes(1);

    running = false;
    const releasedEvent = { preventDefault: vi.fn() };
    closeListener(releasedEvent);
    expect(releasedEvent.preventDefault).not.toHaveBeenCalled();
    expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(2);
  });
});

test('writeJsonAtomic syncs the temporary file before rename and the parent after', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-atomic-json-'));
  roots.push(root);
  const filePath = path.join(root, 'record.json');
  const trace: string[] = [];

  await writeJsonAtomic(filePath, { version: 1 }, {
    syncFile: async (handle) => {
      trace.push('sync-file');
      await handle.sync();
    },
    rename: async (source, target) => {
      trace.push('rename');
      await fs.rename(source, target);
    },
    syncDirectory: async () => {
      trace.push('sync-directory');
    },
  });

  expect(trace).toEqual(['sync-file', 'rename', 'sync-directory']);
});
