import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import type { ClassificationPlan, RecoveryProgress } from '../src/shared/contracts';

let base: string;
let root: string;
let service: ClassificationService;

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-recovery-'));
  root = path.join(base, 'media');
  await fs.mkdir(root);
  service = new ClassificationService(path.join(base, 'state'));
});
afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });

async function prepare() {
  await fs.writeFile(path.join(root, 'shot.JPG'), 'original photo');
  const plan = await service.createPlan({ root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  await fs.mkdir(path.join(root, 'JPG'));
  return plan;
}

async function record(plan: ClassificationPlan, completedMoveIds: string[], phase = 'moving', currentMoveId?: string | null) {
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  await fs.writeFile(service.recoveryPath, JSON.stringify({
    version: 1, operation: 'classify', root, planId: plan.id,
    createdAt: plan.createdAt, updatedAt: plan.createdAt,
    moves: plan.moves, completedMoveIds, createdFolders: plan.foldersToCreate,
    removedSourceFolders: [], phase, currentMoveId,
  }));
}

test('recovery returns a file moved just before its completion checkpoint was written', async () => {
  const plan = await prepare();
  const move = plan.moves[0];
  await fs.rename(move.source, move.target);
  await record(plan, []);
  const restarted = new ClassificationService(path.join(base, 'state'));
  const progress: RecoveryProgress[] = [];
  expect((await restarted.rollbackRecovery(value => progress.push(value))).status).toBe('rolled-back');
  expect(progress.find(event => event.scope)?.scope).toEqual({ root: plan.root });
  expect(progress).toContainEqual(expect.objectContaining({ phase: 'checking', completed: 1, total: 1 }));
  expect(progress).toContainEqual(expect.objectContaining({ phase: 'restoring', completed: 1, total: 1 }));
  expect(progress.at(-1)?.phase).toBe('finalizing');
  expect(await fs.readFile(move.source, 'utf8')).toBe('original photo');
  await expect(fs.lstat(move.target)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await restarted.getRecoverySummary()).toEqual({ required: false });
});

test('a move intent recovers the last rename without treating untouched edited files as moved', async () => {
  await fs.writeFile(path.join(root, 'untouched.JPG'), 'untouched photo');
  const plan = await prepare();
  const active = plan.moves.find((move) => move.source.endsWith('shot.JPG'))!;
  const untouched = plan.moves.find((move) => move.source.endsWith('untouched.JPG'))!;
  await fs.rename(active.source, active.target);
  await fs.appendFile(untouched.source, ' edited outside app');
  await record(plan, [], 'moving', active.id);
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(active.source, 'utf8')).toBe('original photo');
  expect(await fs.readFile(untouched.source, 'utf8')).toBe('untouched photo edited outside app');
  expect(await service.getRecoverySummary()).toEqual({ required: false });
});

test('recovery accepts an already returned file when rollback checkpoint still says moved', async () => {
  const plan = await prepare();
  await record(plan, [plan.moves[0].id], 'rolling-back');
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('original photo');
  expect(await service.getRecoverySummary()).toEqual({ required: false });
});

test('recovery preserves an unrelated replacement at a logged destination and keeps its journal', async () => {
  const plan = await prepare();
  const move = plan.moves[0];
  await fs.rename(move.source, path.join(base, 'saved-original'));
  await fs.writeFile(move.target, 'unrelated replacement');
  await record(plan, [move.id]);
  const result = await service.rollbackRecovery();
  expect(result.status).toBe('failed');
  expect(await fs.readFile(move.target, 'utf8')).toBe('unrelated replacement');
  await expect(fs.lstat(move.source)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await service.getRecoverySummary()).required).toBe(true);
  expect(result.issues[0]).toMatchObject({ severity: 'blocking', candidates: [move.source, move.target] });
});

test('a late file occupying the original path cannot be overwritten during rollback', async () => {
  const plan = await prepare();
  const move = plan.moves[0];
  await fs.rename(move.source, move.target);
  await record(plan, [move.id]);
  service.setProgressListener((progress) => {
    if (progress.operation === 'rollback') writeFileSync(move.source, 'late incoming photo');
  });
  expect((await service.rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(move.source, 'utf8')).toBe('late incoming photo');
  expect(await fs.readFile(move.target, 'utf8')).toBe('original photo');
  expect((await service.getRecoverySummary()).required).toBe(true);
  service.setProgressListener(null);
  await fs.unlink(move.source);
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(move.source, 'utf8')).toBe('original photo');
});

test('an already returned original does not remove an unrelated destination', async () => {
  const plan = await prepare();
  await fs.writeFile(plan.moves[0].target, 'keep this incoming file');
  await record(plan, [plan.moves[0].id], 'rolling-back');
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('original photo');
  expect(await fs.readFile(plan.moves[0].target, 'utf8')).toBe('keep this incoming file');
});

test('a rollback interrupted after directory cleanup can be checked again safely', async () => {
  const plan = await prepare();
  await fs.rmdir(path.join(root, 'JPG'));
  await record(plan, [], 'rolling-back');
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('original photo');
});

test.each(['{truncated', '{"version":99}'])('an unreadable recovery record stays visible and can be explicitly discarded: %s', async (contents) => {
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  await fs.writeFile(service.recoveryPath, contents);
  const summary = await service.getRecoverySummary();
  expect(summary).toMatchObject({ required: true, needsAttention: true, paths: [service.recoveryPath] });
  expect(summary.reason).toContain('恢复记录');
  expect((await service.rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(service.recoveryPath, 'utf8')).toBe(contents);
  await service.discardRecovery();
  expect(await service.getRecoverySummary()).toEqual({ required: false });
});

test('a repaired recovery record can be rechecked and safely rolled back', async () => {
  const plan = await prepare();
  await fs.rename(plan.moves[0].source, plan.moves[0].target);
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  await fs.writeFile(service.recoveryPath, 'bad record');
  expect((await service.getRecoverySummary()).needsAttention).toBe(true);
  await record(plan, [plan.moves[0].id]);
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('original photo');
});

test('inconsistent move intent is treated as a damaged record and never cleared automatically', async () => {
  const plan = await prepare();
  const move = plan.moves[0];
  await fs.rename(move.source, move.target);
  await record(plan, [], 'moving', 'not-a-planned-move');
  const contents = await fs.readFile(service.recoveryPath, 'utf8');
  expect((await service.getRecoverySummary()).needsAttention).toBe(true);
  expect((await service.rollbackRecovery()).status).toBe('failed');
  expect(await fs.readFile(move.target, 'utf8')).toBe('original photo');
  expect(await fs.readFile(service.recoveryPath, 'utf8')).toBe(contents);
});

test.each(['edited', 'replaced'] as const)('undo blocks an %s destination using the original recorded identity', async (change) => {
  await fs.writeFile(path.join(root, 'shot.JPG'), 'original photo');
  const plan = await service.createPlan({ root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const move = plan.moves[0];
  if (change === 'edited') await fs.appendFile(move.target, ' edited');
  else {
    await fs.rename(move.target, path.join(base, 'original-kept'));
    await fs.writeFile(move.target, 'original photo');
  }
  expect((await service.undoLast()).status).toBe('blocked');
  expect(await fs.readFile(move.target, 'utf8')).toBe(change === 'edited' ? 'original photo edited' : 'original photo');
  await expect(fs.lstat(move.source)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await service.getUndoSummary()).available).toBe(true);
});
