import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ImportPlan } from '../src/shared/contracts';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { ImportExecutor } from '../src/main/services/import-executor';
import {
  ImportRecoveryStore,
  type ImportRecoveryCheckpoint,
} from '../src/main/services/import-recovery';
import { buildImportPlan } from '../src/main/services/import-plan';
import { scanImportSource } from '../src/main/services/import-scanner';

const roots: string[] = [];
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
  checkpoint.createdFolders.push(folder);
  checkpoint.current = current;
  await store.writeCheckpoint(checkpoint);
  return { store, checkpoint, current };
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
    await fs.writeFile(current.temporaryPath, 'partial');

    const result = await executorFor(fixture.storage).recover();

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
    const { current } = await prepareCurrent(fixture);
    await fs.writeFile(current.temporaryPath, 'source:A/0001.JPG');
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
    await fs.writeFile(current.temporaryPath, 'partial');
    await fs.rm(fixture.source, { recursive: true });

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.stat(current.temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('reports attention and preserves both names when temporary and target identities differ', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    await fs.writeFile(current.temporaryPath, 'partial');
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
    checkpoint.createdFolders.push(fixture.destination);
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result).toMatchObject({
      status: 'needs-attention',
      summary: { paths: expect.arrayContaining([fixture.destination]) },
    });
    await expect(fs.stat(fixture.destination)).resolves.toMatchObject({});
  });

  test('returns attention instead of throwing when a verified temporary cannot be unlinked', async () => {
    const fixture = await makePlan();
    const { current } = await prepareCurrent(fixture);
    await fs.writeFile(current.temporaryPath, 'partial');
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
    await fs.writeFile(current.temporaryPath, 'partial');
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

  test('discard removes only records and leaves temporary and final material untouched', async () => {
    const fixture = await makePlan();
    const { store, current } = await prepareCurrent(fixture);
    await fs.writeFile(current.temporaryPath, 'temporary');
    await fs.writeFile(current.target, 'final');

    await executorFor(fixture.storage).discardRecovery();

    await expect(fs.stat(store.planPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(store.checkpointPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(current.temporaryPath, 'utf8')).resolves.toBe('temporary');
    await expect(fs.readFile(current.target, 'utf8')).resolves.toBe('final');
  });

  test('retains the completed prefix while cleaning only the current partial', async () => {
    const fixture = await makePlan(['A/0001.JPG', 'B/0002.JPG']);
    const store = new ImportRecoveryStore(fixture.storage, () => NOW);
    const checkpoint = await store.start(fixture.plan);
    const copyEntries = fixture.plan.entries.filter((entry) => entry.action === 'copy');
    await fs.mkdir(path.dirname(copyEntries[0].target), { recursive: true });
    await fs.mkdir(path.dirname(copyEntries[1].target), { recursive: true });
    await fs.writeFile(copyEntries[0].target, 'completed');
    const current = currentFor(fixture, 1);
    await fs.writeFile(current.temporaryPath, 'partial');
    checkpoint.completedCopyCount = 1;
    checkpoint.createdFolders.push(path.dirname(copyEntries[0].target), path.dirname(copyEntries[1].target));
    checkpoint.current = current;
    await store.writeCheckpoint(checkpoint);

    const result = await executorFor(fixture.storage).recover();

    expect(result.status).toBe('cleared');
    await expect(fs.readFile(copyEntries[0].target, 'utf8')).resolves.toBe('completed');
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
});
