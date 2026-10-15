import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

let base: string;
let root: string;
let service: ClassificationService;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-finalization-'));
  root = path.join(base, 'media');
  await fs.mkdir(root);
  service = new ClassificationService(path.join(base, 'state'));
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });

async function prepare(name = 'shot.JPG', folder = 'JPG') {
  await fs.writeFile(path.join(root, name), name);
  return service.createPlan({ root, rules: [{ id: 'jpg', folderName: folder, extensions: ['JPG'] }], sidecarExtensions: [] });
}

test('a committed classification finishes saving undo after an undo-record write failure', async () => {
  const plan = await prepare();
  await fs.mkdir(service.undoPath, { recursive: true });
  const result = await service.executePlan(plan.id);
  expect(result.status).toBe('failed');
  expect((await service.getRecoverySummary()).required).toBe(true);
  await fs.rmdir(service.undoPath);
  const restarted = new ClassificationService(path.join(base, 'state'));
  expect((await restarted.rollbackRecovery()).status).toBe('completed');
  expect(await fs.readFile(plan.moves[0].target, 'utf8')).toBe('shot.JPG');
  await expect(fs.lstat(plan.moves[0].source)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await restarted.getUndoSummary()).available).toBe(true);
  expect(await restarted.getRecoverySummary()).toEqual({ required: false });
  expect((await restarted.undoLast()).status).toBe('completed');
});

test('a journal cleanup failure after commit never rolls back a finished classification', async () => {
  const plan = await prepare();
  const realRm = fs.rm.bind(fs);
  let failOnce = true;
  vi.spyOn(fs, 'rm').mockImplementation(async (...args) => {
    if (args[0] === service.recoveryPath && failOnce) { failOnce = false; throw new Error('checkpoint cleanup failed'); }
    return realRm(...args);
  });
  expect((await service.executePlan(plan.id)).status).toBe('failed');
  expect((await service.getRecoverySummary()).phase).toBe('committed');
  await expect(service.discardUndo()).rejects.toThrow('恢复记录');
  expect((await service.rollbackRecovery()).status).toBe('completed');
  expect(await fs.readFile(plan.moves[0].target, 'utf8')).toBe('shot.JPG');
  expect((await service.getUndoSummary()).available).toBe(true);
});

test('before commit, checkpoint failure rolls back new files and preserves the previous undo', async () => {
  const oldPlan = await prepare('old.JPG', 'OLD');
  expect((await service.executePlan(oldPlan.id)).status).toBe('completed');
  const oldUndo = await fs.readFile(service.undoPath, 'utf8');
  const plan = await prepare('new.JPG');
  const realRename = fs.rename.bind(fs);
  let failOnce = true;
  vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    if (args[1] === service.recoveryPath && failOnce) {
      const value = JSON.parse(await fs.readFile(args[0], 'utf8'));
      if (value.phase === 'committed') { failOnce = false; throw new Error('commit checkpoint failed'); }
    }
    return realRename(...args);
  });
  expect((await service.executePlan(plan.id)).status).toBe('failed');
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('new.JPG');
  expect(await fs.readFile(service.undoPath, 'utf8')).toBe(oldUndo);
});

test('a committed undo finishes clearing its undo record without reversing the restored files', async () => {
  const plan = await prepare();
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const realRm = fs.rm.bind(fs);
  let failOnce = true;
  vi.spyOn(fs, 'rm').mockImplementation(async (...args) => {
    if (args[0] === service.undoPath && failOnce) { failOnce = false; throw new Error('undo cleanup failed'); }
    return realRm(...args);
  });
  expect((await service.undoLast()).status).toBe('failed');
  expect((await service.rollbackRecovery()).status).toBe('completed');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('shot.JPG');
  expect(await service.getUndoSummary()).toEqual({ available: false });
});

test('a pending recovery cannot be overwritten by another classification', async () => {
  const plan = await prepare();
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  const pending = { version: 1, operation: 'classify', root, planId: 'previous', createdAt: '', updatedAt: '',
    moves: [], completedMoveIds: [], createdFolders: [], removedSourceFolders: [], phase: 'moving' };
  await fs.writeFile(service.recoveryPath, JSON.stringify(pending));
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
  expect(JSON.parse(await fs.readFile(service.recoveryPath, 'utf8')).planId).toBe('previous');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('shot.JPG');
});

test('recovery discard respects another active file operation', async () => {
  const lock = new FileOperationLock();
  service = new ClassificationService(path.join(base, 'state'), lock);
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  await fs.writeFile(service.recoveryPath, 'keep recovery');
  const release = lock.acquire('import')!;
  try {
    await expect(service.discardRecovery()).rejects.toThrow('文件操作');
    expect(await fs.readFile(service.recoveryPath, 'utf8')).toBe('keep recovery');
  } finally { release(); }
  await service.discardRecovery();
  await expect(fs.lstat(service.recoveryPath)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('a stop requested while flushing moved directories still rolls the files back before commit', async () => {
  const plan = await prepare();
  const realOpen = fs.open.bind(fs);
  let entered!: () => void;
  let release!: () => void;
  const reachedFlush = new Promise<void>((resolve) => { entered = resolve; });
  const flushGate = new Promise<void>((resolve) => { release = resolve; });
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await realOpen(...args);
    if (args[0] === root) { entered(); await flushGate; }
    return handle;
  });
  expect(service.isRunning).toBe(false);
  const execution = service.executePlan(plan.id);
  await reachedFlush;
  expect(service.isRunning).toBe(true);
  service.requestStop();
  release();
  expect((await execution).status).toBe('rolled-back');
  expect(service.isRunning).toBe(false);
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('shot.JPG');
  expect(await service.getUndoSummary()).toEqual({ available: false });
});
