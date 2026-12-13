import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { ClassificationRecoveryStore, type RecoveryRecord } from '../src/main/services/classification-recovery';
import { ClassificationService } from '../src/main/services/classification';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function fixture(count = 2) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-journal-')); roots.push(base);
  const root = path.join(base, 'photos'), storage = path.join(base, 'state');
  await fs.mkdir(root);
  for (let index = 0; index < count; index++) await fs.writeFile(path.join(root, `shot${index}.JPG`), `photo${index}`);
  const service = new ClassificationService(storage);
  const plan = await service.createPlan({ root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  await fs.mkdir(path.join(root, 'JPG'));
  const record: RecoveryRecord = { version: 1, root, planId: plan.id, operation: 'classify', createdAt: plan.createdAt,
    updatedAt: plan.createdAt, moves: plan.moves, completedMoveIds: [], currentMoveId: null,
    createdFolders: plan.foldersToCreate, removedSourceFolders: [], phase: 'moving' };
  const store = new ClassificationRecoveryStore(storage);
  return { base, root, storage, plan, record, store };
}
async function checkpoint(store: ClassificationRecoveryStore) { return JSON.parse(await fs.readFile(store.checkpointPath, 'utf8')); }
function eventFile(store: ClassificationRecoveryStore, generation: string) { return path.join(store.directory, `${generation}.events.jsonl`); }

test('a persisted intent recovers a rename without its completion checkpoint and leaves untouched edits alone', async () => {
  const f = await fixture();
  await f.store.start(f.record);
  f.record.currentMoveId = f.plan.moves[0].id;
  await f.store.write(f.record);
  await fs.rename(f.plan.moves[0].source, f.plan.moves[0].target);
  await fs.appendFile(f.plan.moves[1].source, ' external edit');
  const restarted = new ClassificationService(f.storage);
  expect((await restarted.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(f.plan.moves[0].source, 'utf8')).toBe('photo0');
  expect(await fs.readFile(f.plan.moves[1].source, 'utf8')).toBe('photo1 external edit');
  expect(await restarted.getRecoverySummary()).toEqual({ required: false });
  expect(await fs.readdir(f.store.directory)).toEqual([]);
});

test('a resumed rollback excludes files already returned and checkpointed before a later external edit', async () => {
  const f = await fixture();
  for (const move of f.plan.moves) await fs.rename(move.source, move.target);
  f.record.phase = 'rolling-back'; f.record.completedMoveIds = f.plan.moves.map(move => move.id);
  await f.store.start(f.record);
  const returned = f.plan.moves[1];
  await fs.rename(returned.target, returned.source);
  f.record.completedMoveIds.pop(); await f.store.write(f.record);
  await fs.appendFile(returned.source, ' edited after return');
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(returned.source, 'utf8')).toBe('photo1 edited after return');
  expect(await fs.readFile(f.plan.moves[0].source, 'utf8')).toBe('photo0');
});

test('only the checkpointed event prefix is replayed; missing events and mismatched snapshots stay blocked', async () => {
  const f = await fixture(); await f.store.start(f.record);
  f.record.currentMoveId = f.record.moves[0].id; await f.store.write(f.record);
  const pointer = await checkpoint(f.store), log = eventFile(f.store, pointer.generation);
  await fs.appendFile(log, '{torn uncommitted tail');
  expect(await new ClassificationRecoveryStore(f.storage).load()).toEqual(f.record);
  await fs.writeFile(f.store.checkpointPath, JSON.stringify({ ...pointer, events: pointer.events + 1 }));
  expect((await new ClassificationService(f.storage).getRecoverySummary()).needsAttention).toBe(true);
  await fs.writeFile(f.store.checkpointPath, JSON.stringify({ ...pointer, planId: 'another-plan' }));
  await expect(f.store.load()).rejects.toThrow('不匹配');
  await fs.writeFile(f.store.checkpointPath, JSON.stringify(pointer));
  await fs.unlink(path.join(f.store.directory, `${pointer.generation}.plan.json`));
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(f.plan.moves[0].source, 'utf8')).toBe('photo0');
});

test('failed checkpoint publication keeps the old prefix and requires a fresh generation before retrying', async () => {
  const f = await fixture(); await f.store.start(f.record);
  const old = await checkpoint(f.store);
  vi.spyOn(fs, 'rename').mockImplementationOnce(async () => { throw new Error('checkpoint publication failed'); });
  f.record.currentMoveId = f.record.moves[0].id;
  await expect(f.store.write(f.record)).rejects.toThrow('publication failed');
  expect((await f.store.load())?.currentMoveId).toBeNull();
  await expect(f.store.write(f.record)).rejects.toThrow('重新建立');
  vi.restoreAllMocks();
  await f.store.start(f.record);
  expect((await checkpoint(f.store)).generation).not.toBe(old.generation);
  expect((await f.store.load())?.currentMoveId).toBe(f.record.currentMoveId);
  expect(await fs.stat(eventFile(f.store, old.generation))).toMatchObject({ size: expect.any(Number) });
  await fs.writeFile(path.join(f.store.directory, 'keep.txt'), 'unrelated');
  await fs.writeFile(path.join(f.store.directory, `${old.generation}.plan.json.123.456.tmp`), 'interrupted snapshot');
  await f.store.discard();
  expect(await fs.readdir(f.store.directory)).toEqual(['keep.txt']);
});

test('a state-log sync failure leaves the previous checkpoint readable and the failed generation unusable', async () => {
  const f = await fixture(); await f.store.start(f.record);
  const open = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await open(...args);
    if (typeof args[1] === 'number' && (args[1] & constants.O_APPEND)) {
      vi.spyOn(handle, 'sync').mockRejectedValueOnce(new Error('journal sync failed'));
    }
    return handle;
  });
  f.record.currentMoveId = f.record.moves[0].id;
  await expect(f.store.write(f.record)).rejects.toThrow('journal sync failed');
  expect((await new ClassificationRecoveryStore(f.storage).load())?.currentMoveId).toBeNull();
  await expect(f.store.write(f.record)).rejects.toThrow('重新建立');
});

test.each(['generation', 'sequence', 'unknown-id', 'missing-prefix'])('invalid %s in a committed journal prefix blocks recovery', async invalid => {
  const f = await fixture(); await f.store.start(f.record);
  f.record.currentMoveId = f.record.moves[0].id; await f.store.write(f.record);
  const pointer = await checkpoint(f.store), file = eventFile(f.store, pointer.generation);
  const event = JSON.parse(await fs.readFile(file, 'utf8'));
  if (invalid === 'generation') event.generation = '11111111-1111-4111-8111-111111111111';
  if (invalid === 'sequence') event.sequence++;
  if (invalid === 'unknown-id') event.completed.append.push('not-in-plan');
  if (invalid === 'missing-prefix') event.completed.keep = 100;
  await fs.writeFile(file, `${JSON.stringify(event)}\n`);
  const restarted = new ClassificationService(f.storage);
  expect((await restarted.getRecoverySummary()).needsAttention).toBe(true);
  expect((await restarted.rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(f.record.moves[0].source, 'utf8')).toBe('photo0');
});

test('directory removal intents can be retracted without retaining an obsolete append entry', async () => {
  const f = await fixture(); await f.store.start(f.record);
  f.record.removedSourceFolders.push({ path: path.join(f.root, 'kept'), mode: 0o750 });
  await f.store.write(f.record);
  f.record.removedSourceFolders.pop(); await f.store.write(f.record);
  expect((await f.store.load())?.removedSourceFolders).toEqual([]);
});

test('a checkpoint error after rename still preserves a visible committed state and finishes without rollback', async () => {
  const f = await fixture(1);
  const service = new ClassificationService(f.storage);
  const plan = await service.createPlan({ root: f.root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  const rename = fs.rename.bind(fs); let failed = false;
  vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    const committed = args[1] === service.recoveryPath && JSON.parse(await fs.readFile(args[0], 'utf8')).phase === 'committed';
    await rename(...args);
    if (committed && !failed) { failed = true; throw new Error('post-rename sync failure'); }
  });
  expect((await service.executePlan(plan.id)).status).toBe('failed');
  expect((await service.getRecoverySummary()).phase).toBe('committed');
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('completed');
  expect(await fs.readFile(plan.moves[0].target, 'utf8')).toBe('photo0');
  await expect(fs.stat(plan.moves[0].source)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('failed rollback snapshot creation preserves the previous recovery pointer and moved files', async () => {
  const f = await fixture(); await f.store.start(f.record);
  f.record.currentMoveId = f.record.moves[0].id; await f.store.write(f.record);
  await fs.rename(f.record.moves[0].source, f.record.moves[0].target);
  const previous = await fs.readFile(f.store.checkpointPath, 'utf8'), rename = fs.rename.bind(fs);
  vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    if (String(args[1]).endsWith('.plan.json')) throw new Error('snapshot cannot be saved');
    await rename(...args);
  });
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(f.store.checkpointPath, 'utf8')).toBe(previous);
  expect(await fs.readFile(f.record.moves[0].target, 'utf8')).toBe('photo0');
  vi.restoreAllMocks();
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('rolled-back');
});

test('a checkpoint-removal sync failure restores a committed recovery pointer before reporting failure', async () => {
  const f = await fixture(1), service = new ClassificationService(f.storage);
  const plan = await service.createPlan({ root: f.root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  const rm = fs.rm.bind(fs), open = fs.open.bind(fs); let removed = false, failed = false;
  vi.spyOn(fs, 'rm').mockImplementation(async (...args) => {
    await rm(...args); if (args[0] === service.recoveryPath) removed = true;
  });
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await open(...args);
    if (args[0] === f.storage && removed && !failed) { failed = true; vi.spyOn(handle, 'sync').mockRejectedValueOnce(new Error('directory sync failed')); }
    return handle;
  });
  expect((await service.executePlan(plan.id)).status).toBe('failed');
  expect((await service.getRecoverySummary()).phase).toBe('committed');
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('completed');
  expect(await fs.readFile(plan.moves[0].target, 'utf8')).toBe('photo0');
});

test('a rollback interrupted after returning a file can be restarted from its previous durable prefix', async () => {
  const f = await fixture();
  await f.store.start(f.record);
  f.record.currentMoveId = f.record.moves[0].id; await f.store.write(f.record);
  await fs.rename(f.record.moves[0].source, f.record.moves[0].target);
  await fs.appendFile(f.record.moves[1].source, ' untouched edit');
  const rename = fs.rename.bind(fs); let failed = false;
  vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    if (args[1] === f.store.checkpointPath && !failed) {
      const value = JSON.parse(await fs.readFile(args[0], 'utf8'));
      if (value.phase === 'rolling-back' && value.events === 2) { failed = true; throw new Error('rollback checkpoint failed'); }
    }
    await rename(...args);
  });
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('failed');
  expect((await new ClassificationService(f.storage).rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(f.record.moves[0].source, 'utf8')).toBe('photo0');
  expect(await fs.readFile(f.record.moves[1].source, 'utf8')).toBe('photo1 untouched edit');
});

test('linked journal roots, snapshots and special log files are refused without modifying the referenced files', async () => {
  const f = await fixture(); await f.store.start(f.record);
  const pointer = await checkpoint(f.store), plan = path.join(f.store.directory, `${pointer.generation}.plan.json`);
  const original = await fs.readFile(plan);
  await fs.unlink(plan); await fs.writeFile(path.join(f.base, 'outside.json'), original);
  await fs.symlink(path.join(f.base, 'outside.json'), plan);
  await expect(f.store.load()).rejects.toThrow();
  expect(await fs.readFile(path.join(f.base, 'outside.json'))).toEqual(original);
  await fs.unlink(plan); await fs.writeFile(plan, original);
  const log = eventFile(f.store, pointer.generation);
  await fs.unlink(log); await fs.mkdir(log);
  await expect(f.store.load()).rejects.toThrow('普通文件');
  await fs.rmdir(log); await fs.writeFile(log, '');
  await fs.truncate(log, 256 * 1024 * 1024 + 1);
  await expect(f.store.load()).rejects.toThrow('大小限制');
  await f.store.discard(); await fs.rmdir(f.store.directory);
  await fs.symlink(f.root, f.store.directory);
  await expect(f.store.start(f.record)).rejects.toThrow('普通目录');
  expect((await fs.readdir(f.root)).sort()).toEqual(['JPG', 'shot0.JPG', 'shot1.JPG']);
});

test('large plans and directory lists are written once with bounded checkpoints and linear journal growth', async () => {
  const f = await fixture(1), count = 2000;
  f.record.moves = Array.from({ length: count }, (_, index) => ({ ...f.record.moves[0], id: `move-${index}`,
    source: path.join(f.root, `${index}.JPG`), target: path.join(f.root, 'JPG', `${index}.JPG`) }));
  f.record.createdFolders = [];
  let planWrites = 0, checkpointBytes = 0, largestCheckpoint = 0;
  const rename = fs.rename.bind(fs);
  vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    if (String(args[1]).endsWith('.plan.json')) planWrites++;
    if (args[1] === f.store.checkpointPath) {
      const size = (await fs.stat(args[0])).size;
      checkpointBytes += size; largestCheckpoint = Math.max(largestCheckpoint, size);
    }
    await rename(...args);
  });
  await f.store.start(f.record);
  for (let index = 0; index < count; index++) {
    f.record.currentMoveId = f.record.moves[index].id;
    f.record.createdFolders.push(path.join(f.root, `new-${index}`));
    f.record.removedSourceFolders.push({ path: path.join(f.root, `old-${index}`), mode: 0o750 });
    await f.store.write(f.record);
    f.record.completedMoveIds.push(f.record.moves[index].id);
  }
  f.record.currentMoveId = null; await f.store.write(f.record);
  const pointer = await checkpoint(f.store);
  const planBytes = (await fs.stat(path.join(f.store.directory, `${pointer.generation}.plan.json`))).size;
  const logBytes = (await fs.stat(eventFile(f.store, pointer.generation))).size;
  expect(planWrites).toBe(1); expect(largestCheckpoint).toBeLessThan(1024);
  expect(planBytes + logBytes + checkpointBytes).toBeLessThan(4 * 1024 * 1024);
  expect(await new ClassificationRecoveryStore(f.storage).load()).toEqual(f.record);
}, 30_000);
