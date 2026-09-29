import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { DEFAULT_PREFERENCES, PreferencesStore } from '../src/main/services/preferences';
import { preferencesPatchSchema } from '../src/main/validation';
import { DEFAULT_CLASSIFICATION_RULES, suggestClassificationRules } from '../src/shared/classification-rules';

let base: string;
let root: string;
let service: ClassificationService;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-nested-'));
  root = path.join(base, 'media');
  await fs.mkdir(root);
  service = new ClassificationService(path.join(base, 'state'));
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });
const rules = [{ id: 'jpg', folderName: 'Photo/JPG', extensions: ['JPG'] }];
async function file(relative: string, contents = relative) {
  const value = path.join(root, relative);
  await fs.mkdir(path.dirname(value), { recursive: true });
  await fs.writeFile(value, contents);
  return value;
}

test('creates shared target ancestors once, moves sidecars, and undoes nested destinations', async () => {
  const jpg = await file('photo.JPG');
  const sidecar = await file('photo.JPG.xmp');
  const raw = await file('photo.RW2');
  const plan = await service.createPlan({ root, rules: [...rules, { id: 'raw', folderName: 'Photo/RAW', extensions: ['RW2'] }], sidecarExtensions: ['XMP'] });
  expect(plan.summary.blocking).toBe(0);
  expect(plan.foldersToCreate).toEqual([path.join(root, 'Photo'), path.join(root, 'Photo/JPG'), path.join(root, 'Photo/RAW')]);
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect(await fs.readFile(path.join(root, 'Photo/JPG/photo.JPG.xmp'), 'utf8')).toBe('photo.JPG.xmp');
  expect((await service.undoLast()).status).toBe('completed');
  for (const value of [jpg, sidecar, raw]) expect((await fs.stat(value)).isFile()).toBe(true);
  await expect(fs.stat(path.join(root, 'Photo'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('文件操作进行中不能放弃撤销记录，空闲后可以明确放弃', async () => {
  const lock = new FileOperationLock();
  service = new ClassificationService(path.join(base, 'state'), lock);
  await file('photo.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const release = lock.acquire('import')!;
  try {
    await expect(service.discardUndo()).rejects.toThrow('文件操作正在执行');
    expect((await service.getUndoSummary()).available).toBe(true);
  } finally {
    release();
  }
  await service.discardUndo();
  expect((await service.getUndoSummary()).available).toBe(false);
});

test('撤销准备期间不能删掉其撤销记录', async () => {
  await file('photo.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const target = path.join(root, 'Photo/JPG/photo.JPG');
  const originalLstat = fs.lstat.bind(fs);
  let reachedTarget!: () => void;
  const targetStarted = new Promise<void>((resolve) => { reachedTarget = resolve; });
  let releaseTarget!: () => void;
  const targetGate = new Promise<void>((resolve) => { releaseTarget = resolve; });
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
    if (args[0] === target) {
      reachedTarget();
      await targetGate;
    }
    return originalLstat(...args);
  });
  const undo = service.undoLast();
  await targetStarted;
  await expect(service.discardUndo()).rejects.toThrow('撤销操作正在准备');
  expect((await service.getUndoSummary()).available).toBe(true);
  releaseTarget();
  expect((await undo).status).toBe('completed');
});

test('removes only selected empty source directories and undo restores the complete hierarchy', async () => {
  const source = await file('DCIM/100CAM/shot.JPG');
  await file('keep/.hidden');
  await fs.mkdir(path.join(root, 'unselected'));
  const selected = ['DCIM', 'DCIM/100CAM', 'keep'].map((item) => path.join(root, item));
  const plan = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'], sourceFolders: selected, keepEmptySourceFolders: false });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  await expect(fs.stat(path.join(root, 'DCIM'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await fs.stat(path.join(root, 'keep'))).isDirectory()).toBe(true);
  expect((await fs.stat(path.join(root, 'unselected'))).isDirectory()).toBe(true);
  expect((await fs.stat(root)).isDirectory()).toBe(true);
  const restarted = new ClassificationService(path.join(base, 'state'));
  expect((await restarted.undoLast()).status).toBe('completed');
  expect(await fs.readFile(source, 'utf8')).toBe('DCIM/100CAM/shot.JPG');
});

test('keeps selected empty sources by default and protects ancestors of target folders', async () => {
  await file('DCIM/shot.JPG');
  const sourceFolder = path.join(root, 'DCIM');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'], sourceFolders: [sourceFolder] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect((await fs.stat(sourceFolder)).isDirectory()).toBe(true);
  const next = await service.createPlan({ root, rules: [{ id: 'empty', folderName: 'DCIM/Output', extensions: ['MOV'] }], sidecarExtensions: ['XMP'], sourceFolders: [sourceFolder], keepEmptySourceFolders: false });
  expect((await service.executePlan(next.id)).status).toBe('completed');
  expect((await fs.stat(path.join(sourceFolder, 'Output'))).isDirectory()).toBe(true);
});

test.each(['/outside', '../outside', 'Photo/../outside', 'Photo//JPG', 'C:\\outside'])('rejects unsafe target path %s', async (folderName) => {
  const source = await file('photo.JPG');
  const plan = await service.createPlan({ root, rules: [{ ...rules[0], folderName }], sidecarExtensions: ['XMP'] });
  expect(plan.issues.some((item) => item.code === 'invalid-rule')).toBe(true);
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
  expect((await fs.stat(source)).isFile()).toBe(true);
});

test('rejects symlink ancestors both during planning and after the plan was prepared', async () => {
  const source = await file('photo.JPG');
  const outside = path.join(base, 'outside');
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(root, 'Photo'));
  const blocked = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'] });
  expect(blocked.issues.some((item) => item.code === 'target-is-symlink')).toBe(true);
  await fs.unlink(path.join(root, 'Photo'));
  const plan = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'] });
  await fs.symlink(outside, path.join(root, 'Photo'));
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
  expect(await fs.readdir(outside)).toEqual([]);
  expect((await fs.stat(source)).isFile()).toBe(true);
});

test('stopping rolls moves back and removes newly created nested targets', async () => {
  await file('a.JPG'); await file('b.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'] });
  service.setProgressListener((progress) => { if (progress.phase === 'moving') service.requestStop(); });
  expect((await service.executePlan(plan.id)).status).toBe('rolled-back');
  expect((await fs.stat(path.join(root, 'a.JPG'))).isFile()).toBe(true);
  await expect(fs.stat(path.join(root, 'Photo'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('crash recovery restores cleaned source directories before returning their files', async () => {
  const source = await file('DCIM/100CAM/shot.JPG');
  const sourceFolders = ['DCIM', 'DCIM/100CAM'].map((item) => path.join(root, item));
  const plan = await service.createPlan({ root, rules, sidecarExtensions: ['XMP'], sourceFolders, keepEmptySourceFolders: false });
  for (const folder of plan.foldersToCreate) await fs.mkdir(folder);
  await fs.rename(source, plan.moves[0].target);
  for (const folder of [...sourceFolders].reverse()) await fs.rmdir(folder);
  await fs.mkdir(path.dirname(service.recoveryPath), { recursive: true });
  await fs.writeFile(service.recoveryPath, JSON.stringify({
    version: 1, operation: 'classify', root, planId: plan.id, createdAt: '', updatedAt: '',
    moves: plan.moves, completedMoveIds: plan.moves.map((move) => move.id), createdFolders: plan.foldersToCreate,
    removedSourceFolders: sourceFolders.map((folder) => ({ path: folder, mode: 0o755 })), phase: 'moving',
  }));
  expect((await service.rollbackRecovery()).status).toBe('rolled-back');
  expect(await fs.readFile(source, 'utf8')).toBe('DCIM/100CAM/shot.JPG');
  expect(await service.getRecoverySummary()).toEqual({ required: false });
});

test('defaults migrate for old preferences and configured nested rules persist', async () => {
  const store = new PreferencesStore(path.join(base, 'prefs'));
  const legacy = structuredClone(DEFAULT_PREFERENCES);
  delete legacy.classification;
  await fs.mkdir(path.dirname(store.filePath), { recursive: true });
  await fs.writeFile(store.filePath, JSON.stringify(legacy));
  expect((await store.get()).classification).toMatchObject({ defaultRules: DEFAULT_CLASSIFICATION_RULES, fileSortField: 'name', fileSortDirection: 'desc', timeLapseLayout: 'preserve' });
  const patch = preferencesPatchSchema.parse({ classification: { defaultRules: rules, keepEmptySourceFolders: false } });
  await store.update(patch);
  expect((await store.get()).classification).toMatchObject(patch.classification!);
  const first = preferencesPatchSchema.parse({ classification: { fileSortField: 'capture' } });
  const second = preferencesPatchSchema.parse({ classification: { fileSortDirection: 'asc' } });
  const third = preferencesPatchSchema.parse({ classification: { timeLapseLayout: 'flat' } });
  await Promise.all([store.update(first), store.update(second), store.update(third)]);
  expect((await new PreferencesStore(path.dirname(store.filePath)).get()).classification).toMatchObject({
    defaultRules: rules, keepEmptySourceFolders: false,
    fileSortField: 'capture', fileSortDirection: 'asc', timeLapseLayout: 'flat',
  });
  expect(preferencesPatchSchema.safeParse({ classification: { defaultRules: [{ ...rules[0], folderName: '../bad' }], keepEmptySourceFolders: true } }).success).toBe(false);
});

test('suggestions keep MOV and MP4 separate and never classify unknown extensions as RAW', () => {
  const suggestions = suggestClassificationRules(['JPG', 'RW2', 'MOV', 'MP4', 'TXT', 'PNG'].map((extension) => ({ extension, count: 1 })), DEFAULT_CLASSIFICATION_RULES);
  expect(suggestions.map((rule) => [rule.folderName, rule.extensions])).toEqual([
    ['JPG', ['JPG']], ['RAW', ['RW2']], ['MOV', ['MOV']], ['MP4', ['MP4']],
  ]);
});

test('undo after restart removes new children but keeps pre-existing target ancestors', async () => {
  await fs.mkdir(path.join(root, 'Photo'));
  await file('a.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const restarted = new ClassificationService(path.join(base, 'state'));
  expect((await restarted.undoLast()).status).toBe('completed');
  expect(await fs.readdir(path.join(root, 'Photo'))).toEqual([]);
  expect(await fs.readFile(path.join(root, 'a.JPG'), 'utf8')).toBe('a.JPG');
});

test('undo preserves new target directories that now contain unrelated files', async () => {
  await file('a.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  await service.executePlan(plan.id);
  await file('Photo/JPG/new.txt', 'keep me');
  expect((await service.undoLast()).status).toBe('completed');
  expect(await fs.readFile(path.join(root, 'Photo/JPG/new.txt'), 'utf8')).toBe('keep me');
  expect(await fs.readFile(path.join(root, 'a.JPG'), 'utf8')).toBe('a.JPG');
});

test('undo removes new empty targets even when no files matched a rule', async () => {
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect((await fs.stat(path.join(root, 'Photo/JPG'))).isDirectory()).toBe(true);
  expect((await service.undoLast()).status).toBe('completed');
  await expect(fs.stat(path.join(root, 'Photo'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('legacy undo records restore files without guessing which folders were created', async () => {
  await file('a.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  await service.executePlan(plan.id);
  const record = JSON.parse(await fs.readFile(service.undoPath, 'utf8'));
  delete record.createdFolders;
  await fs.writeFile(service.undoPath, JSON.stringify(record));
  expect((await service.undoLast()).status).toBe('completed');
  expect(await fs.readFile(path.join(root, 'a.JPG'), 'utf8')).toBe('a.JPG');
  expect((await fs.stat(path.join(root, 'Photo/JPG'))).isDirectory()).toBe(true);
});


test('interrupted undo cleanup restores target directories before rolling files back', async () => {
  await file('a.JPG');
  const plan = await service.createPlan({ root, rules, sidecarExtensions: [] });
  await service.executePlan(plan.id);
  const remove = fs.rmdir.bind(fs);
  vi.spyOn(fs, 'rmdir').mockImplementation(async (...args) => {
    await remove(...args);
    service.requestStop();
  });
  expect((await service.undoLast()).status).toBe('rolled-back');
  expect(await fs.readFile(path.join(root, 'Photo/JPG/a.JPG'), 'utf8')).toBe('a.JPG');
  await expect(fs.stat(path.join(root, 'a.JPG'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await service.getUndoSummary()).available).toBe(true);
  vi.restoreAllMocks();
  expect((await service.undoLast()).status).toBe('completed');
  await expect(fs.stat(path.join(root, 'Photo'))).rejects.toMatchObject({ code: 'ENOENT' });
});
