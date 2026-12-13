import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserTrashService } from '../src/main/services/browser-trash';
import { ClassificationService } from '../src/main/services/classification';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { TaskReportStore } from '../src/main/services/task-reports';
import { readDirectFiles } from '../src/main/services/filesystem';
import type { BrowserTrashPlanRequest } from '../src/shared/contracts';

let base: string, root: string, trashDirectory: string;
let lock: FileOperationLock, reports: TaskReportStore, service: BrowserTrashService;
let settings: typeof DEFAULT_PREFERENCES;
let undoImpact: string | null;
const removed = vi.fn(), beforeRemove = vi.fn();
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-trash-')); root = path.join(base, 'photos'); trashDirectory = path.join(base, 'trash');
  await fs.mkdir(root); await fs.mkdir(trashDirectory);
  lock = new FileOperationLock(); reports = new TaskReportStore(path.join(base, 'state'), lock);
  settings = { ...structuredClone(DEFAULT_PREFERENCES), browser: { ...DEFAULT_PREFERENCES.browser, root }, sidecarExtensions: ['XMP'] };
  undoImpact = null; removed.mockReset(); beforeRemove.mockReset();
  service = new BrowserTrashService(lock, reports, { preferences: async () => settings, undoImpact: async () => undoImpact, beforeRemove, removed });
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });
const write = (name: string, value = name) => fs.writeFile(path.join(root, name), value);
async function fixture() { await Promise.all(['A.RW2', 'A.JPG', 'A.xmp', 'A.RW2.xmp'].map(name => write(name))); }
async function request(name = 'A.RW2'): Promise<BrowserTrashPlanRequest> {
  const file = (await readDirectFiles(root, ['XMP'])).files.find(file => file.name === name)!;
  return { root, files: [{ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs! }], taskId: randomUUID() };
}
const trash = async (file: string) => { await fs.rename(file, path.join(trashDirectory, path.basename(file))); };

test('a single-use plan trashes only the selected subject and unique sidecars, then records the actual group', async () => {
  await fixture();
  const plan = await service.prepare(await request());
  expect(plan.groups[0].sidecars.map(file => file.name)).toEqual(['A.RW2.xmp', 'A.xmp']);
  const result = await service.execute(plan.id, trash);
  expect(result.removedPaths.map(file => path.basename(file))).toEqual(['A.RW2', 'A.RW2.xmp', 'A.xmp']);
  expect(await fs.readFile(path.join(root, 'A.JPG'), 'utf8')).toBe('A.JPG');
  expect(beforeRemove).toHaveBeenCalledWith(new Set(result.removedPaths)); expect(removed).toHaveBeenCalledOnce();
  expect(lock.currentOwner).toBeNull();
  const report = await reports.get(result.reportId!);
  expect(report).toMatchObject({ kind: 'browser-cleanup', deletionMode: 'trash', status: 'completed' });
  expect(report.files.map(file => file.status)).toEqual(['trashed', 'trashed', 'trashed']);
  await expect(service.execute(plan.id, trash)).rejects.toThrow('失效');
});

test('returned confirmation data cannot mutate the main-process authorization', async () => {
  await fixture(); const plan = await service.prepare(await request());
  plan.groups[0].file.path = path.join(base, 'outside'); plan.groups[0].sidecars.length = 0;
  expect((await service.execute(plan.id, trash)).removedPaths).toHaveLength(3);
});

test('ambiguous sidecars and same-stem alternate formats remain in place', async () => {
  await Promise.all(['A.JPG', 'A.PNG', 'A.xmp'].map(name => write(name)));
  const plan = await service.prepare(await request('A.JPG'));
  expect(plan.groups[0].sidecars).toEqual([]); expect(plan.retainedSidecars.map(file => file.name)).toEqual(['A.xmp']);
  await service.execute(plan.id, trash);
  expect((await fs.readdir(root)).sort()).toEqual(['A.PNG', 'A.xmp']);
});

test.each(['subject', 'ownership', 'settings', 'undo', 'root'])('changed %s blocks the entire group before any trash call', async kind => {
  await fixture(); const plan = await service.prepare(await request());
  if (kind === 'subject') await write('A.RW2', 'changed');
  if (kind === 'ownership') await write('A_02.RW2.xmp');
  if (kind === 'settings') settings.sidecarExtensions = ['XMP', 'PP3'];
  if (kind === 'undo') undoImpact = 'new-undo-record';
  if (kind === 'root') settings.browser.root = base;
  const remove = vi.fn(trash);
  await expect(service.execute(plan.id, remove)).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled(); expect(lock.currentOwner).toBeNull();
  expect((await reports.list()).reports).toEqual([]);
});

test('in-place changes with the same size and restored mtime are rejected through ctime', async () => {
  await fixture(); const input = await request(), plan = await service.prepare(input);
  await write('A.RW2', 'B.RW2'); await fs.utimes(input.files[0].path, new Date(input.files[0].identity.mtimeMs), new Date(input.files[0].identity.mtimeMs));
  const remove = vi.fn(trash);
  await expect(service.execute(plan.id, remove)).rejects.toThrow('变化'); expect(remove).not.toHaveBeenCalled();
});

test('incomplete directory observations cannot grant or execute a plan', async () => {
  await fixture(); const input = await request(), plan = await service.prepare(input);
  const stat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation((async (file: string) => {
    if (String(file).endsWith('A.JPG')) throw new Error('EACCES: fixture');
    return stat(file);
  }) as typeof fs.lstat);
  await expect(service.execute(plan.id, vi.fn())).rejects.toThrow('不完整');
  await expect(service.prepare(input)).rejects.toThrow('不完整');
});

test('symbolic directory replacement and subjects outside the saved browsing root are rejected', async () => {
  await fixture(); const input = await request(), plan = await service.prepare(input);
  const moved = path.join(base, 'moved'); await fs.rename(root, moved); await fs.symlink(moved, root);
  await expect(service.execute(plan.id, vi.fn())).rejects.toThrow('真实浏览');
  await expect(service.prepare({ ...input, files: [{ ...input.files[0], path: path.join(base, 'outside.JPG') }] })).rejects.toThrow('真实浏览');
});

test.each(['A.RW2', 'A.RW2.xmp'])('failure of %s never falls back to permanent deletion or overstates success', async failed => {
  await fixture(); const plan = await service.prepare(await request());
  const remove = vi.fn(async file => { if (file.endsWith(`/${failed}`)) throw new Error('trash unavailable'); await trash(file); });
  const result = await service.execute(plan.id, remove);
  expect(result.failures).toEqual([expect.objectContaining({ path: path.join(root, failed) })]);
  expect(await fs.readFile(path.join(root, failed), 'utf8')).toBe(failed);
  const report = await reports.get(result.reportId!);
  expect(report.status).toBe('failed');
  if (failed === 'A.RW2') { expect(remove).toHaveBeenCalledOnce(); expect(report.files.map(file => file.status)).toEqual(['failed', 'not-started', 'not-started']); }
  else { expect(report.files.map(file => file.status)).toEqual(['trashed', 'failed', 'trashed']); expect(removed).toHaveBeenCalledOnce(); }
});

test('stopping before the subject leaves all files, stopping after it finishes the frozen group', async () => {
  await fixture(); let plan = await service.prepare(await request());
  let controller = new AbortController(); controller.abort();
  expect(await service.execute(plan.id, trash, { signal: controller.signal, report: vi.fn() })).toMatchObject({ stopped: true, removedPaths: [] });
  plan = await service.prepare(await request()); controller = new AbortController();
  const result = await service.execute(plan.id, async file => { await trash(file); controller.abort(); }, { signal: controller.signal, report: vi.fn() });
  expect(result.stopped).toBe(true); expect(result.removedPaths).toHaveLength(3);
});

test('the global lock and recovery gate block browsing writes', async () => {
  await fixture(); let plan = await service.prepare(await request());
  const release = lock.acquire('import')!;
  await expect(service.execute(plan.id, vi.fn())).rejects.toThrow('已有文件操作'); release();
  plan = await service.prepare(await request());
  vi.spyOn(lock, 'assertWritesAllowed').mockRejectedValueOnce(new Error('pending recovery'));
  await expect(service.execute(plan.id, vi.fn())).rejects.toThrow('pending recovery'); expect(lock.currentOwner).toBeNull();
});

test('authorization invalidated while preflight waits cannot start a system trash call', async () => {
  await fixture(); const plan = await service.prepare(await request());
  let release!: () => void;
  vi.spyOn(lock, 'assertWritesAllowed').mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const remove = vi.fn(trash), executing = service.execute(plan.id, remove);
  service.invalidate(); release();
  await expect(executing).rejects.toThrow('授权已失效'); expect(remove).not.toHaveBeenCalled();
});

test('undo impact checks only the confirmed destination paths without changing the record', async () => {
  await fixture(); const classification = new ClassificationService(path.join(base, 'state'), lock);
  const input = await request(); const time = new Date().toISOString();
  const record = JSON.stringify({ version: 1, root, completedAt: time, moves: [{ id: 'move', source: path.join(root, 'old.RW2'), target: input.files[0].path,
    targetFolder: root, kind: 'media', groupId: 'group', identity: input.files[0].identity }], createdFolders: [], removedSourceFolders: [] });
  await fs.mkdir(path.dirname(classification.undoPath), { recursive: true }); await fs.writeFile(classification.undoPath, record);
  expect(await classification.getUndoImpact([input.files[0].path])).toBe(`${root}\0${time}`);
  expect(await classification.getUndoImpact([path.join(root, 'A.JPG')])).toBeNull();
  expect(await fs.readFile(classification.undoPath, 'utf8')).toBe(record);
});

test('a directory swap after the subject succeeds preserves unprocessed sidecars and the actual report', async () => {
  await fixture(); const plan = await service.prepare(await request());
  const displaced = path.join(base, 'displaced'), foreign = path.join(base, 'foreign');
  await fs.mkdir(foreign); await fs.writeFile(path.join(foreign, 'A.xmp'), 'foreign sidecar');
  const calls: string[] = [];
  const result = await service.execute(plan.id, async file => {
    calls.push(file); await trash(file);
    if (file === plan.groups[0].file.path) { await fs.rename(root, displaced); await fs.symlink(foreign, root); }
  });
  expect(calls).toEqual([plan.groups[0].file.path]);
  expect(result.removedPaths).toEqual([plan.groups[0].file.path]); expect(result.failures).toHaveLength(2);
  expect(result.refreshError).toContain('刷新未完成');
  expect(await fs.readFile(path.join(foreign, 'A.xmp'), 'utf8')).toBe('foreign sidecar');
  expect(await fs.readFile(path.join(displaced, 'A.xmp'), 'utf8')).toBe('A.xmp');
  expect(await reports.get(result.reportId!)).toMatchObject({ status: 'failed', kind: 'browser-cleanup' });
});

test('an unrelated token does not consume the valid plan', async () => {
  await fixture(); const plan = await service.prepare(await request());
  await expect(service.execute(randomUUID(), trash)).rejects.toThrow('失效');
  expect((await service.execute(plan.id, trash)).removedPaths).toHaveLength(3);
});

async function batchRequest(names: string[]) {
  const requests = await Promise.all(names.map(name => request(name)));
  return { ...requests[0], files: requests.flatMap(value => value.files) };
}

test('a batch freezes all ownership once and never claims newly unambiguous sidecars', async () => {
  await Promise.all(['A.JPG', 'A.PNG', 'A.xmp', 'B.JPG', 'B.JPG.xmp'].map(name => write(name)));
  const plan = await service.prepare(await batchRequest(['A.JPG', 'A.PNG', 'B.JPG']));
  expect(plan.groups.map(group => group.sidecars.length)).toEqual([0, 0, 1]);
  expect(plan.retainedSidecars.map(file => file.name)).toEqual(['A.xmp']);
  const result = await service.execute(plan.id, trash);
  expect(result.removedPaths.map(file => path.basename(file))).toEqual(['A.JPG', 'A.PNG', 'B.JPG', 'B.JPG.xmp']);
  expect(await fs.readFile(path.join(root, 'A.xmp'), 'utf8')).toBe('A.xmp');
  const report = await reports.get(result.reportId!);
  expect(report.files.map(file => file.role)).toEqual(['subject', 'subject', 'subject', 'sidecar']);
});

test('stopping a batch after a subject finishes only its frozen sidecars and reports the untouched suffix', async () => {
  await fixture(); await write('B.JPG'); await write('B.JPG.xmp');
  const plan = await service.prepare(await batchRequest(['A.RW2', 'B.JPG']));
  const controller = new AbortController(), progress = vi.fn();
  const result = await service.execute(plan.id, async file => { await trash(file); controller.abort(); }, { signal: controller.signal, report: progress });
  expect(result.removedPaths.map(file => path.basename(file))).toEqual(['A.RW2', 'A.RW2.xmp', 'A.xmp']);
  expect(result.stopped).toBe(true); expect(await fs.readFile(path.join(root, 'B.JPG'), 'utf8')).toBe('B.JPG');
  const report = await reports.get(result.reportId!);
  expect(report.files.slice(-2).map(file => file.status)).toEqual(['not-started', 'not-started']);
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ stage: 'cleaning', completed: 1, total: 2 }));
});

test('batch failures retain their own sidecars while independent subjects continue', async () => {
  await fixture(); await write('B.JPG'); await write('B.JPG.xmp');
  const plan = await service.prepare(await batchRequest(['A.RW2', 'B.JPG']));
  const result = await service.execute(plan.id, async file => { if (file === plan.groups[0].file.path) throw new Error('trash unavailable'); await trash(file); });
  expect(result.removedPaths.map(file => path.basename(file))).toEqual(['B.JPG', 'B.JPG.xmp']);
  expect((await fs.readdir(root)).sort()).toEqual(['A.JPG', 'A.RW2', 'A.RW2.xmp', 'A.xmp']);
  expect((await reports.get(result.reportId!)).files.map(file => file.status)).toEqual(['failed', 'not-started', 'not-started', 'trashed', 'trashed']);
});

test('one stale subject or sidecar blocks the whole batch before any write', async () => {
  await fixture(); await write('B.JPG'); await write('B.JPG.xmp');
  const plan = await service.prepare(await batchRequest(['A.RW2', 'B.JPG']));
  await write('B.JPG.xmp', 'changed'); const remove = vi.fn(trash);
  await expect(service.execute(plan.id, remove)).rejects.toThrow('变化'); expect(remove).not.toHaveBeenCalled();
});

test('a later subject changed during execution is retained without losing earlier success', async () => {
  await fixture(); await write('B.JPG'); await write('B.JPG.xmp');
  const plan = await service.prepare(await batchRequest(['A.RW2', 'B.JPG']));
  const result = await service.execute(plan.id, async file => { await trash(file); if (file === plan.groups[0].file.path) await write('B.JPG', 'new bytes'); });
  expect(result.removedPaths).toHaveLength(3); expect(result.failures[0].path).toBe(path.join(root, 'B.JPG'));
  expect(await fs.readFile(path.join(root, 'B.JPG.xmp'), 'utf8')).toBe('B.JPG.xmp');
});

test('scope revocation after the first subject stops subsequent groups while retaining a complete current group', async () => {
  await fixture(); await write('B.JPG');
  const plan = await service.prepare(await batchRequest(['A.RW2', 'B.JPG']));
  const result = await service.execute(plan.id, async file => { await trash(file); service.invalidate(); });
  expect(result).toMatchObject({ stopped: true }); expect(result.removedPaths).toHaveLength(3);
  expect(await fs.readFile(path.join(root, 'B.JPG'), 'utf8')).toBe('B.JPG');
});

test('empty, duplicate and cross-directory selection cannot grant a batch plan', async () => {
  await fixture(); const value = await request();
  for (const files of [[], [value.files[0], value.files[0]], [value.files[0], { ...value.files[0], path: path.join(root, 'sub', 'B.JPG') }]]) {
    await expect(service.prepare({ ...value, files })).rejects.toThrow('当前目录');
  }
});
