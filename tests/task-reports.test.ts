import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { TaskReportStore } from '../src/main/services/task-reports';
import { ImportService } from '../src/main/services/import-service';
import { ImportExecutor } from '../src/main/services/import-executor';
import { buildImportPlan } from '../src/main/services/import-plan';
import { ClassificationService } from '../src/main/services/classification';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function fixture(files = ['a.JPG']) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-task-reports-')); roots.push(root);
  const storage = path.join(root, 'storage'), source = path.join(root, 'source'), destination = path.join(root, 'destination');
  await Promise.all([storage, source, destination].map(folder => fs.mkdir(folder)));
  for (const name of files) await fs.writeFile(path.join(source, name), `photo:${name}`);
  const lock = new FileOperationLock(); const reports = new TaskReportStore(storage, lock);
  return { root, storage, source, destination, lock, reports };
}
async function prepare(f: Awaited<ReturnType<typeof fixture>>, importer = new ImportService(f.storage, f.lock, undefined, f.reports)) {
  const scanId = randomUUID();
  await importer.startScan({ scanId, sourceRoot: f.source, destinationRoot: f.destination, includeHidden: false });
  await importer.waitForScanForTests(scanId);
  const plan = await importer.createPlan({ scanId, destinationRoot: f.destination, selectedFileIds: await fs.readdir(f.source), verification: 'sha256' });
  return { importer, plan };
}

test('import reports survive restart, include full verification, and export without overwriting or writing sources', async () => {
  const f = await fixture(); const { importer, plan } = await prepare(f);
  const result = await importer.executePlan(plan.id);
  expect(result).toMatchObject({ status: 'completed', copied: 1, verified: 1, reportId: expect.any(String) });
  const restarted = new TaskReportStore(f.storage, f.lock);
  const report = await restarted.get(result.reportId!);
  expect(report.files).toEqual([{ source: path.join(f.source, 'a.JPG'), target: path.join(f.destination, 'a.JPG'), size: 11, status: 'copied', verification: 'sha256' }]);
  expect((await restarted.list()).reports[0]).toMatchObject({ status: 'completed', fileCount: 1 });
  const exported = path.join(f.root, 'report.json');
  await restarted.export(report.id, exported);
  expect(JSON.parse(await fs.readFile(exported, 'utf8'))).toEqual(report);
  await expect(restarted.export(report.id, exported)).rejects.toMatchObject({ code: 'EEXIST' });
  await expect(restarted.export(report.id, path.join(f.source, 'report.json'))).rejects.toThrow('只读');
  await fs.symlink(f.source, path.join(f.root, 'source-alias'));
  await expect(restarted.export(report.id, path.join(f.root, 'source-alias', 'report.json'))).rejects.toThrow('只读');
  expect(await fs.readdir(f.source)).toEqual(['a.JPG']);
  expect(f.lock.currentOwner).toBeNull();
  const rootSourceReport = { ...report, sourceRoot: path.parse(f.source).root };
  await fs.writeFile(path.join(f.storage, 'task-reports', `${report.id}.json`), JSON.stringify(rootSourceReport));
  await expect(restarted.export(report.id, path.join(f.root, 'root-source.json'))).rejects.toThrow('只读');
  expect(await restarted.recordImport({ ...plan, sourceRoot: rootSourceReport.sourceRoot }, result, new Date().toISOString()))
    .toMatchObject({ reportError: expect.stringContaining('只读来源') });
});

test('stopped import reports distinguish completed, skipped, interrupted, and unstarted files', async () => {
  const f = await fixture(['a.JPG', 'b.JPG', 'c.JPG', 'same.JPG']);
  await fs.copyFile(path.join(f.source, 'same.JPG'), path.join(f.destination, 'same.JPG'));
  const executor = new ImportExecutor(f.storage, f.lock, { afterChunk: async entry => { if (entry.relativePath === 'b.JPG') executor.requestStop(); } });
  const { importer, plan } = await prepare(f, new ImportService(f.storage, f.lock, { buildPlan: buildImportPlan, executor }, f.reports));
  const result = await importer.executePlan(plan.id);
  expect(result).toMatchObject({ status: 'stopped', copied: 1, skipped: 1 });
  const report = await f.reports.get(result.reportId!);
  expect(report.files.map(file => file.status)).toEqual(['copied', 'stopped', 'not-started', 'skipped']);
  expect(report.files.map(file => file.verification)).toEqual(['sha256', undefined, undefined, 'existing-identical']);
});

test('classification reports contain original and final sequence paths, and rollback is represented conservatively', async () => {
  const f = await fixture();
  const classification = new ClassificationService(f.storage, f.lock, f.reports);
  const plan = await classification.createPlan({ root: f.source, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
  const result = await classification.executePlan(plan.id);
  expect(result.status).toBe('completed');
  const report = await f.reports.get(result.reportId!);
  expect(report.files[0]).toMatchObject({ source: path.join(f.source, 'a.JPG'), target: path.join(f.source, 'JPG', 'a.JPG'), status: 'moved' });
  const saved = await f.reports.recordClassification(plan, { status: 'failed', moved: 0, message: '回滚不完整', issues: [] }, new Date().toISOString());
  expect((await f.reports.get(saved.reportId!)).files[0].status).toBe('needs-attention');
  const rolledBack = await f.reports.recordClassification(plan, { status: 'rolled-back', moved: 0, message: '已回滚', issues: [] }, new Date().toISOString());
  expect((await f.reports.get(rolledBack.reportId!)).files[0].status).toBe('rolled-back');
});

test('report storage failure cannot turn a completed import into failure or remove successful copies', async () => {
  const f = await fixture();
  await fs.writeFile(path.join(f.storage, 'task-reports'), 'occupied');
  const { importer, plan } = await prepare(f);
  const result = await importer.executePlan(plan.id);
  expect(result).toMatchObject({ status: 'completed', copied: 1, verified: 1, reportError: expect.stringContaining('保存失败') });
  expect(result.reportId).toBeUndefined();
  expect(await fs.readFile(path.join(f.destination, 'a.JPG'), 'utf8')).toBe('photo:a.JPG');
  expect(await fs.readFile(path.join(f.source, 'a.JPG'), 'utf8')).toBe('photo:a.JPG');
});

test('history keeps ten reports including the just-saved report even after the clock moves backwards', async () => {
  const f = await fixture(); const { plan } = await prepare(f);
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  await f.reports.recordImport(plan, { status: 'completed', copied: 1, skipped: 0, failed: 0, issues: [], message: '完成', destinationRoot: f.destination }, new Date().toISOString());
  vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
  const results = await Promise.all(Array.from({ length: 10 }, () => f.reports.recordImport(plan,
    { status: 'blocked', copied: 0, skipped: 0, failed: 0, issues: [], message: '未开始', destinationRoot: f.destination }, new Date().toISOString())));
  expect(results.every(result => result.reportId)).toBe(true);
  // Concurrent source checks can finish out of invocation order.
  const latest = await f.reports.recordImport(plan,
    { status: 'blocked', copied: 0, skipped: 0, failed: 0, issues: [], message: '最后保存', destinationRoot: f.destination }, new Date().toISOString());
  const list = await f.reports.list();
  expect(list.reports).toHaveLength(10);
  expect(list.reports.some(report => report.id === latest.reportId)).toBe(true);
});

test('damaged and symlink reports are reported without losing readable history; exports obey write gates', async () => {
  const f = await fixture(); const { importer, plan } = await prepare(f); const result = await importer.executePlan(plan.id);
  const broken = randomUUID(), linked = randomUUID();
  await fs.writeFile(path.join(f.storage, 'task-reports', `${broken}.json`), '{broken');
  await fs.symlink(path.join(f.storage, 'preferences.json'), path.join(f.storage, 'task-reports', `${linked}.json`));
  expect(await f.reports.list()).toMatchObject({ reports: [expect.objectContaining({ id: result.reportId })], warnings: expect.arrayContaining([expect.stringContaining(broken), expect.stringContaining(linked)]) });
  await expect(f.reports.get('../preferences')).rejects.toThrow();
  const release = f.lock.acquire('import')!;
  await expect(f.reports.export(result.reportId!, path.join(f.root, 'busy.json'))).rejects.toThrow('已有文件操作');
  expect(f.lock.currentOwner).toBe('import'); release();
  const guarded = new TaskReportStore(f.storage, new FileOperationLock({ classification: async () => { throw new Error('待恢复'); }, importer: async () => undefined }));
  await expect(guarded.export(result.reportId!, path.join(f.root, 'blocked.json'))).rejects.toThrow('待恢复');
});

test('a symlink report root and a storage alias inside the import source cannot receive report writes', async () => {
  const f = await fixture(); const { plan } = await prepare(f);
  const result = { status: 'completed' as const, copied: 1, skipped: 0, failed: 0, issues: [], message: '完成', destinationRoot: f.destination };
  await fs.symlink(f.source, path.join(f.storage, 'task-reports'));
  expect(await f.reports.recordImport(plan, result, new Date().toISOString())).toMatchObject({ reportError: expect.any(String) });
  await expect(f.reports.list()).rejects.toThrow('普通目录');
  expect(await fs.readdir(f.source)).toEqual(['a.JPG']);
  await fs.unlink(path.join(f.storage, 'task-reports'));
  const alias = path.join(f.root, 'storage-alias'); await fs.symlink(f.storage, alias);
  const report = await new TaskReportStore(alias, f.lock).recordImport({ ...plan, sourceRoot: f.storage }, result, new Date().toISOString());
  expect(report).toMatchObject({ reportError: expect.stringContaining('只读来源') });
  expect(await fs.readdir(f.storage)).toEqual([]);
});


test('cold report history reads only small summaries; opening details still reads and validates the full report', async () => {
  const f = await fixture(); const { plan } = await prepare(f);
  const large = { ...plan, entries: Array.from({ length: 2000 }, (_, i) => ({ ...plan.entries[0], id: String(i), source: path.join(f.source, `${i}.JPG`), target: path.join(f.destination, `${i}.JPG`) })) };
  const saved = [];
  for (let i = 0; i < 3; i++) saved.push(await f.reports.recordImport(large, { status: 'completed', copied: 2000, skipped: 0, failed: 0, issues: [], message: '完成', destinationRoot: f.destination }, new Date().toISOString()));
  const detailPaths = saved.map(report => path.join(f.storage, 'task-reports', `${report.reportId}.json`));
  const open = vi.spyOn(fs, 'open'); const restarted = new TaskReportStore(f.storage, f.lock);
  const history = await restarted.list(); expect(history.reports).toHaveLength(3); expect(history.reports.every(item => item.fileCount === 2000)).toBe(true);
  expect(open.mock.calls.some(([name]) => detailPaths.includes(String(name)))).toBe(false);
  expect((await restarted.get(saved[0].reportId!)).files).toHaveLength(2000);
  expect(open.mock.calls.filter(([name]) => detailPaths.includes(String(name)))).toHaveLength(1);
  open.mockClear();
  await restarted.recordImport(plan, { status: 'blocked', copied: 0, skipped: 0, failed: 0, issues: [], message: '未开始', destinationRoot: f.destination }, new Date().toISOString());
  expect(open.mock.calls.some(([name]) => detailPaths.includes(String(name)))).toBe(false);
});

test.each(['missing', 'broken', 'symlink', 'oversized'])('%s summary falls back once per observation without changing the original files', async kind => {
  const f = await fixture(); const { importer, plan } = await prepare(f); const saved = await importer.executePlan(plan.id);
  const summaryPath = path.join(f.storage, 'task-reports', `${saved.reportId}.summary.json`);
  const detailPath = path.join(f.storage, 'task-reports', `${saved.reportId}.json`);
  await fs.unlink(summaryPath);
  if (kind === 'broken') await fs.writeFile(summaryPath, '{broken');
  if (kind === 'symlink') await fs.symlink(detailPath, summaryPath);
  if (kind === 'oversized') await fs.writeFile(summaryPath, Buffer.alloc(256 * 1024 + 1));
  const before = await fs.readFile(detailPath); const open = vi.spyOn(fs, 'open'); const restarted = new TaskReportStore(f.storage, f.lock);
  expect((await restarted.list()).reports[0].fileCount).toBe(1); expect((await restarted.list()).warnings).toEqual([]);
  expect(open.mock.calls.filter(([name]) => String(name) === detailPath)).toHaveLength(1);
  expect((await fs.readFile(detailPath)).equals(before)).toBe(true);
  if (kind === 'symlink') expect((await fs.lstat(summaryPath)).isSymbolicLink()).toBe(true);
});

test('changed or damaged detail invalidates summary and memory observations', async () => {
  const f = await fixture(); const { importer, plan } = await prepare(f); const saved = await importer.executePlan(plan.id);
  const detailPath = path.join(f.storage, 'task-reports', `${saved.reportId}.json`);
  const store = new TaskReportStore(f.storage, f.lock); expect((await store.list()).reports[0].fileCount).toBe(1);
  const report = JSON.parse(await fs.readFile(detailPath, 'utf8')); report.files.push({ ...report.files[0], source: path.join(f.source, 'other.JPG') });
  await fs.writeFile(detailPath, JSON.stringify(report)); expect((await store.list()).reports[0].fileCount).toBe(2);
  await fs.writeFile(detailPath, '{broken');
  expect(await store.list()).toMatchObject({ reports: [], warnings: [expect.stringContaining(saved.reportId!)] });
  await expect(store.get(saved.reportId!)).rejects.toThrow();
});

test('summary cache write failure preserves the report and cannot change the operation outcome', async () => {
  const f = await fixture(); const { importer, plan } = await prepare(f);
  const original = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation((async (name, ...args) => {
    if (String(name).includes('.summary.json')) throw new Error('summary unavailable');
    return original(name, ...args);
  }) as typeof fs.open);
  const saved = await importer.executePlan(plan.id);
  expect(saved).toMatchObject({ status: 'completed', copied: 1, reportId: expect.any(String), reportError: expect.stringContaining('摘要') });
  expect((await new TaskReportStore(f.storage, f.lock).get(saved.reportId!)).files).toHaveLength(1);
  expect(await fs.readFile(path.join(f.destination, 'a.JPG'), 'utf8')).toBe('photo:a.JPG');
});

test('retention removes old managed summaries and ordinary orphan caches while preserving unknown items', async () => {
  const f = await fixture(); const { plan } = await prepare(f);
  const result = { status: 'blocked' as const, copied: 0, skipped: 0, failed: 0, issues: [], message: '未开始', destinationRoot: f.destination };
  for (let i = 0; i < 11; i++) await f.reports.recordImport(plan, result, new Date().toISOString());
  const directory = path.join(f.storage, 'task-reports'), orphan = `${randomUUID()}.summary.json`;
  await fs.writeFile(path.join(directory, orphan), '{}'); await fs.writeFile(path.join(directory, 'keep.json'), 'unknown');
  await f.reports.recordImport(plan, result, new Date().toISOString());
  const names = await fs.readdir(directory);
  expect(names.filter(name => name.endsWith('.summary.json'))).toHaveLength(10);
  expect((await f.reports.list()).reports).toHaveLength(10); expect(names).not.toContain(orphan); expect(names).toContain('keep.json');
});

test('same-size detail edits preserving mtime invalidate the persisted summary through ctime', async () => {
  const f = await fixture(); const { importer, plan } = await prepare(f); const saved = await importer.executePlan(plan.id);
  const detail = path.join(f.storage, 'task-reports', `${saved.reportId}.json`), index = path.join(f.storage, 'task-reports', `${saved.reportId}.summary.json`);
  const initial = JSON.parse(await fs.readFile(detail, 'utf8')); initial.message = '完成'; await fs.writeFile(detail, JSON.stringify(initial));
  const fixed = new Date('2025-01-01T00:00:00Z'); await fs.utimes(detail, fixed, fixed);
  const before = await fs.lstat(detail); const record = JSON.parse(await fs.readFile(index, 'utf8'));
  record.summary.message = '完成'; record.identity = { size: before.size, mtimeMs: before.mtimeMs, ino: Number(before.ino), dev: Number(before.dev) }; record.ctimeMs = before.ctimeMs;
  await fs.writeFile(index, JSON.stringify(record));
  const original = await fs.readFile(detail, 'utf8'), replacement = original.replace(record.summary.message, '失败');
  expect(Buffer.byteLength(replacement)).toBe(Buffer.byteLength(original));
  await fs.writeFile(detail, replacement); await fs.utimes(detail, fixed, fixed);
  const after = await fs.lstat(detail); expect([after.ino, after.size, after.mtimeMs]).toEqual([before.ino, before.size, before.mtimeMs]);
  expect(after.ctimeMs).not.toBe(before.ctimeMs);
  expect((await new TaskReportStore(f.storage, f.lock).list()).reports[0].message).not.toBe(record.summary.message);
});
