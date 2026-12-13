import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: {
  handle: vi.fn((channel, handler) => handlers.set(channel, handler)),
} }));
let base: string;
let root: string;
let service: ClassificationService;
beforeEach(async () => {
  handlers.clear(); base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-start-stop-'));
  root = path.join(base, 'media'); await fs.mkdir(root);
  service = new ClassificationService(path.join(base, 'state'));
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });
async function plan(name = 'shot.JPG', folderName = 'JPG') {
  await fs.writeFile(path.join(root, name), name);
  return service.createPlan({ root, rules: [{ id: 'jpg', folderName, extensions: ['JPG'] }], sidecarExtensions: [] });
}
function pause() {
  let enter!: () => void; let release!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { entered, release, async block() { enter(); await wait; } };
}

test.each(['classify', 'undo'] as const)('stop during the import recovery check cannot start %s afterwards', async (operation) => {
  const prepared = await plan();
  if (operation === 'undo') expect((await service.executePlan(prepared.id)).status).toBe('completed');
  const undoBefore = operation === 'undo' ? await fs.readFile(service.undoPath, 'utf8') : null;
  const gate = pause();
  const guard = vi.fn(() => gate.block());
  registerIpcHandlers(() => null, {
    classification: service,
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn(), assertClassificationWritesAllowed: guard },
    preferences: {}, thumbnail: {},
  } as never);
  const execution = handlers.get(operation === 'classify' ? IPC.classificationExecute : IPC.undoExecute)!(null, prepared.id);
  await gate.entered;
  await handlers.get(IPC.classificationStop)!(null);
  gate.release();
  const result = await execution as { status: string; moved: number };
  expect(result).toMatchObject({ status: 'rolled-back', moved: 0 });
  if (operation === 'classify') {
    expect(await fs.readFile(prepared.moves[0].source, 'utf8')).toBe('shot.JPG');
    await expect(fs.access(prepared.moves[0].target)).rejects.toMatchObject({ code: 'ENOENT' });
    guard.mockResolvedValue();
    expect(await handlers.get(IPC.classificationExecute)!(null, prepared.id)).toMatchObject({ status: 'completed' });
  } else {
    expect(await fs.readFile(prepared.moves[0].target, 'utf8')).toBe('shot.JPG');
    expect(await fs.readFile(service.undoPath, 'utf8')).toBe(undoBefore);
  }
});

test('stop while loading undo keeps the archived files and undo record intact', async () => {
  const prepared = await plan(); expect((await service.executePlan(prepared.id)).status).toBe('completed');
  const undoBefore = await fs.readFile(service.undoPath, 'utf8');
  const gate = pause(); const realRead = fs.readFile.bind(fs);
  vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => {
    if (args[0] === service.undoPath) await gate.block();
    return realRead(...args);
  });
  const execution = service.undoLast(); await gate.entered;
  const preparingWasRunning = service.isRunning;
  service.requestStop(); gate.release();
  expect(await execution).toMatchObject({ status: 'rolled-back', moved: 0 });
  expect(preparingWasRunning).toBe(true);
  expect(await fs.readFile(prepared.moves[0].target, 'utf8')).toBe('shot.JPG');
  expect(await fs.readFile(service.undoPath, 'utf8')).toBe(undoBefore);
  expect((await service.undoLast()).status).toBe('completed');
});

test('another classification cannot replace the undo record while undo preparation is pending', async () => {
  const old = await plan('old.JPG'); expect((await service.executePlan(old.id)).status).toBe('completed');
  const newer = await plan('new.JPG', 'NEW');
  const gate = pause(); const realRead = fs.readFile.bind(fs);
  vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => {
    if (args[0] === service.undoPath) await gate.block();
    return realRead(...args);
  });
  const undo = service.undoLast(); await gate.entered;
  const concurrent = await service.executePlan(newer.id);
  service.requestStop(); gate.release(); await undo;
  expect(concurrent.status).toBe('blocked');
  expect(await fs.readFile(newer.moves[0].source, 'utf8')).toBe('new.JPG');
  expect((await service.getUndoSummary()).available).toBe(true);
});

test('stopping validation skips remaining files and creates no target directory or new recovery record', async () => {
  const old = await plan('old.JPG', 'OLD'); expect((await service.executePlan(old.id)).status).toBe('completed');
  const undoBefore = await fs.readFile(service.undoPath, 'utf8');
  for (const name of ['second.JPG', 'third.JPG']) await fs.writeFile(path.join(root, name), name);
  const prepared = await plan('first.JPG', 'NEW');
  const gate = pause(); const realLstat = fs.lstat.bind(fs);
  const lstat = vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
    if (args[0] === path.join(root, 'first.JPG')) await gate.block();
    return realLstat(...args);
  });
  const mkdir = vi.spyOn(fs, 'mkdir');
  const execution = service.executePlan(prepared.id); await gate.entered;
  service.requestStop(); gate.release();
  expect(await execution).toMatchObject({ status: 'rolled-back', moved: 0 });
  expect(lstat.mock.calls.some(([target]) => target === path.join(root, 'second.JPG') || target === path.join(root, 'third.JPG'))).toBe(false);
  expect(mkdir.mock.calls.some(([target]) => target === path.join(root, 'NEW'))).toBe(false);
  expect(await fs.readFile(service.undoPath, 'utf8')).toBe(undoBefore);
  await expect(fs.access(service.recoveryPath)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('stop during the final per-file check never starts that rename', async () => {
  const prepared = await plan(); const gate = pause(); const realLstat = fs.lstat.bind(fs);
  let sourceChecks = 0;
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
    if (args[0] === prepared.moves[0].source && ++sourceChecks === 2) await gate.block();
    return realLstat(...args);
  });
  const rename = vi.spyOn(fs, 'rename');
  const execution = service.executePlan(prepared.id); await gate.entered;
  service.requestStop(); gate.release();
  expect(await execution).toMatchObject({ status: 'rolled-back', moved: 0 });
  expect(rename.mock.calls.some(([source]) => source === prepared.moves[0].source)).toBe(false);
  expect(await fs.readFile(prepared.moves[0].source, 'utf8')).toBe('shot.JPG');
});

test('cancelled IPC preflight returns before its read finishes and a later rejection cannot start the task', async () => {
  const prepared = await plan();
  let rejectCheck!: (error: Error) => void;
  const guard = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectCheck = reject; }));
  const execute = vi.spyOn(service, 'executePlan');
  registerIpcHandlers(() => null, {
    classification: service,
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn(), assertClassificationWritesAllowed: guard },
    preferences: {}, thumbnail: {},
  } as never);
  const execution = handlers.get(IPC.classificationExecute)!(null, prepared.id);
  await handlers.get(IPC.classificationStop)!(null);
  expect(await execution).toMatchObject({ status: 'rolled-back', moved: 0 });
  expect(execute).not.toHaveBeenCalled();
  rejectCheck(new Error('late recovery read failure'));
  await Promise.resolve(); await Promise.resolve();
  expect(execute).not.toHaveBeenCalled();
  expect(await fs.readFile(prepared.moves[0].source, 'utf8')).toBe('shot.JPG');
});
