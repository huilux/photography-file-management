import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { DuplicateService } from '../src/main/services/duplicate-service';
import { FileOperationLock, type FileOperationOwner } from '../src/main/services/file-operation-lock';
import { ImportService } from '../src/main/services/import-service';
import { ImportExecutor } from '../src/main/services/import-executor';
import { buildImportPlan } from '../src/main/services/import-plan';
import { scanImportSource } from '../src/main/services/import-scanner';
import { ReconcileService } from '../src/main/services/reconcile';

let base: string;
beforeEach(async () => { base = await fs.mkdtemp(path.join(os.tmpdir(), 'recovery-write-gate-')); });
afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });
const scanId = '11111111-1111-4111-8111-111111111111';

for (const recovery of ['classification', 'import'] as const) {
  test.each(['classification', 'import', 'reconcile', 'duplicates'] as const)(`${recovery} recovery blocks %s under the operation lock and permits it after recovery clears`, async (owner) => {
    const storage = path.join(base, 'state');
    const source = path.join(base, 'source');
    const destination = path.join(base, 'destination');
    await Promise.all([storage, source, destination].map((folder) => fs.mkdir(folder)));
    const original = path.join(source, 'shot.JPG');
    await fs.writeFile(original, 'photo');
    const checkedOwners: Array<FileOperationOwner | null> = [];
    const lock = new FileOperationLock({
      classification: async () => { checkedOwners.push(lock.currentOwner); await classification.assertNoPendingRecovery(); },
      importer: async () => { checkedOwners.push(lock.currentOwner); await importer.assertNoPendingRecovery(); },
    });
    const classification = new ClassificationService(storage, lock);
    const importer = new ImportService(storage, lock);
    const deletion = vi.fn(async (file: string) => fs.unlink(file));
    let run: () => Promise<unknown>;
    if (owner === 'classification') {
      const plan = await classification.createPlan({ root: source, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
      run = () => classification.executePlan(plan.id);
    } else if (owner === 'import') {
      const snapshot = await scanImportSource({ scanId, sourceRoot: source, includeHidden: false }, () => {}, new AbortController().signal);
      const plan = await buildImportPlan(snapshot, { scanId, destinationRoot: destination, selectedFileIds: ['shot.JPG'] });
      const executor = new ImportExecutor(storage, lock);
      run = () => executor.execute(plan);
    } else if (owner === 'reconcile') {
      const reconcile = new ReconcileService(lock);
      const plan = await reconcile.reconcile({ directoryA: source, directoryB: destination, extensionsA: ['JPG'], extensionsB: ['JPG'], sidecarExtensions: [] });
      run = () => reconcile.delete({ planId: plan.planId, paths: [original], mode: 'trash' }, deletion);
    } else {
      await fs.writeFile(path.join(source, 'copy.JPG'), 'photo');
      const duplicates = new DuplicateService(lock);
      await duplicates.scan({ scanId, root: source, extensions: ['JPG'], includeHidden: false, sidecarExtensions: [] });
      run = () => duplicates.trash({ scanId, paths: [original] }, deletion);
    }
    const journal = recovery === 'classification' ? classification.recoveryPath : path.join(storage, 'import-recovery-checkpoint.json');
    await fs.writeFile(journal, 'incomplete recovery record');
    if (owner === 'classification' || owner === 'import') {
      expect(await run()).toMatchObject({ status: 'blocked' });
    } else {
      await expect(run()).rejects.toThrow(/恢复/u);
    }
    expect(checkedOwners.length).toBeGreaterThan(0);
    expect(checkedOwners.every((value) => value === owner)).toBe(true);
    expect(lock.currentOwner).toBeNull();
    expect(deletion).not.toHaveBeenCalled();
    expect(await fs.readFile(original, 'utf8')).toBe('photo');
    expect(await fs.readdir(destination)).toEqual([]);
    await fs.unlink(journal);
    const result = await run();
    if (owner === 'classification' || owner === 'import') expect(result).toMatchObject({ status: 'completed' });
    else expect(deletion).toHaveBeenCalledWith(original);
    expect(lock.currentOwner).toBeNull();
  });
}

test('classification recovery runs first while import recovery waits for it', async () => {
  const classification = vi.fn(async () => { throw new Error('归类恢复尚未完成'); });
  const importer = vi.fn(async () => { throw new Error('导入恢复尚未完成'); });
  const lock = new FileOperationLock({ classification, importer });
  let release = lock.acquire('import')!;
  await expect(lock.assertWritesAllowed('import')).rejects.toThrow('归类恢复');
  expect(importer).not.toHaveBeenCalled();
  release();
  release = lock.acquire('classification')!;
  await expect(lock.assertWritesAllowed('classification')).resolves.toBeUndefined();
  release();
  await expect(lock.assertWritesAllowed()).rejects.toThrow(/锁/u);
});

test('recovery services preserve the pending records until classification recovery is resolved first', async () => {
  const storage = path.join(base, 'state');
  await fs.mkdir(storage);
  const lock = new FileOperationLock({
    classification: () => classification.assertNoPendingRecovery(), importer: () => importer.assertNoPendingRecovery(),
  });
  const classification = new ClassificationService(storage, lock);
  const importer = new ImportService(storage, lock);
  const importJournal = path.join(storage, 'import-recovery-checkpoint.json');
  await fs.writeFile(classification.recoveryPath, 'classification record');
  await fs.writeFile(importJournal, 'import record');
  await expect(importer.recover()).rejects.toThrow('归类恢复');
  expect(await fs.readFile(importJournal, 'utf8')).toBe('import record');
  expect(lock.currentOwner).toBeNull();
  await classification.discardRecovery();
  expect((await importer.recover()).status).toBe('needs-attention');
  await importer.discardRecovery();
  expect(await importer.getRecoverySummary()).toEqual({ required: false });
});
