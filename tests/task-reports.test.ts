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
afterEach(async () => { vi.useRealTimers(); await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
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
  const results = await Promise.all(Array.from({ length: 11 }, () => f.reports.recordImport(plan,
    { status: 'blocked', copied: 0, skipped: 0, failed: 0, issues: [], message: '未开始', destinationRoot: f.destination }, new Date().toISOString())));
  const list = await f.reports.list();
  expect(list.reports).toHaveLength(10);
  expect(list.reports.some(report => report.id === results.at(-1)?.reportId)).toBe(true);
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
