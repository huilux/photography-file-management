import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

const temporaryDirectories: string[] = [];

async function makeTemporaryDirectory(label: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `photography-${label}-`));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

test('allows one owner and releases exactly once', () => {
  const lock = new FileOperationLock();
  const release = lock.acquire('import');

  expect(release).toBeTypeOf('function');
  expect(lock.currentOwner).toBe('import');
  expect(lock.acquire('classification')).toBeNull();

  release?.();
  release?.();

  expect(lock.currentOwner).toBeNull();
  expect(lock.acquire('classification')).toBeTypeOf('function');
});

test('blocks classification while an import operation owns the lock', async () => {
  const root = await makeTemporaryDirectory('locked-classification');
  const storage = await makeTemporaryDirectory('locked-classification-state');
  const source = path.join(root, 'PANA0001.JPG');
  await fs.writeFile(source, 'image');
  const lock = new FileOperationLock();
  const releaseImport = lock.acquire('import');
  const service = new ClassificationService(storage, lock);
  const plan = await service.createPlan({
    root,
    rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
    sidecarExtensions: ['xmp'],
  });

  const result = await service.executePlan(plan.id);

  expect(result.status).toBe('blocked');
  expect(result.moved).toBe(0);
  await expect(fs.readFile(source, 'utf8')).resolves.toBe('image');
  await expect(fs.stat(path.join(root, 'JPG'))).rejects.toMatchObject({ code: 'ENOENT' });
  releaseImport?.();
});

test('releases the lock when classification execution throws', async () => {
  const root = await makeTemporaryDirectory('failed-classification');
  const storage = await makeTemporaryDirectory('failed-classification-state');
  await fs.writeFile(path.join(root, 'PANA0002.JPG'), 'image');
  const lock = new FileOperationLock();
  const service = new ClassificationService(storage, lock);
  const plan = await service.createPlan({
    root,
    rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
    sidecarExtensions: ['xmp'],
  });

  await fs.rm(root, { recursive: true });

  await expect(service.executePlan(plan.id)).rejects.toThrow();
  expect(lock.currentOwner).toBeNull();
  expect(lock.acquire('import')).toBeTypeOf('function');
});

test('blocks recovery rollback while an import operation owns the lock', async () => {
  const root = await makeTemporaryDirectory('locked-recovery');
  const storage = await makeTemporaryDirectory('locked-recovery-state');
  const source = path.join(root, 'PANA0003.JPG');
  const targetFolder = path.join(root, 'JPG');
  const target = path.join(targetFolder, 'PANA0003.JPG');
  await fs.mkdir(targetFolder);
  await fs.writeFile(target, 'image');
  const targetStats = await fs.stat(target);
  const lock = new FileOperationLock();
  const service = new ClassificationService(storage, lock);
  await fs.writeFile(
    service.recoveryPath,
    JSON.stringify({
      version: 1,
      operation: 'classify',
      root,
      planId: 'recovery-plan',
      createdAt: '2026-08-24T00:00:00.000Z',
      updatedAt: '2026-08-24T00:00:00.000Z',
      moves: [
        {
          id: 'recovery-move',
          source,
          target,
          targetFolder,
          kind: 'media',
          groupId: 'recovery-group',
          identity: {
            size: targetStats.size,
            mtimeMs: targetStats.mtimeMs,
            ino: targetStats.ino,
            dev: targetStats.dev,
          },
        },
      ],
      completedMoveIds: ['recovery-move'],
      createdFolders: [],
      phase: 'moving',
    }),
  );
  const releaseImport = lock.acquire('import');

  const result = await service.rollbackRecovery();

  expect(result).toMatchObject({ status: 'blocked', moved: 0 });
  await expect(fs.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.readFile(target, 'utf8')).resolves.toBe('image');
  releaseImport?.();
});

test('releases the lock when an unreadable recovery record requires attention', async () => {
  const storage = await makeTemporaryDirectory('failed-recovery-state');
  const lock = new FileOperationLock();
  const service = new ClassificationService(storage, lock);
  await fs.writeFile(service.recoveryPath, 'not valid json');

  expect((await service.rollbackRecovery()).status).toBe('failed');
  expect((await service.getRecoverySummary()).needsAttention).toBe(true);
  expect(lock.currentOwner).toBeNull();
  expect(lock.acquire('import')).toBeTypeOf('function');
});
