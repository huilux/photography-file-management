import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ReconcileService } from '../src/main/services/reconcile';
import { DuplicateService } from '../src/main/services/duplicate-service';
import { TaskReportStore } from '../src/main/services/task-reports';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
let root: string, a: string, b: string, storage: string, lock: FileOperationLock, reports: TaskReportStore;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cleanup-reports-'));
  a = path.join(root, 'a'); b = path.join(root, 'b'); storage = path.join(root, 'state');
  await Promise.all([a, b].map(dir => fs.mkdir(dir)));
  lock = new FileOperationLock(); reports = new TaskReportStore(storage, lock);
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
async function photos(names: string[]) {
  for (const name of names) { await fs.writeFile(path.join(a, name), 'same photo'); await fs.writeFile(path.join(a, `${name}.xmp`), 'settings'); }
}

test('permanent cleanup reports actual subject and sidecar outcomes, failures and untouched files after stop', async () => {
  await photos(['one.JPG', 'two.JPG', 'three.JPG']);
  const service = new ReconcileService(lock, undefined, reports);
  const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['JPG'], sidecarExtensions: ['XMP'] });
  const controller = new AbortController();
  const result = await service.delete({ planId: plan.planId, paths: ['one.JPG', 'two.JPG', 'three.JPG'].map(name => path.join(a, name)), mode: 'permanent' }, async file => {
    if (file.endsWith('one.JPG')) throw new Error('permission denied');
    if (file.endsWith('.xmp')) { controller.abort(); throw new Error('sidecar locked'); }
    await fs.unlink(file);
  }, { signal: controller.signal, report: () => {} });
  expect(result).toMatchObject({ stopped: true, deletedPaths: [path.join(a, 'two.JPG')], failures: expect.any(Array) });
  const restarted = new TaskReportStore(storage, lock);
  const report = await restarted.get(result.reportId!);
  expect(report).toMatchObject({ kind: 'reconcile-cleanup', deletionMode: 'permanent', status: 'stopped' });
  expect(report.files.map(file => [path.basename(file.source), file.role, file.status, file.target])).toEqual([
    ['one.JPG', 'subject', 'failed', undefined], ['one.JPG.xmp', 'sidecar', 'not-started', undefined],
    ['two.JPG', 'subject', 'deleted', undefined], ['two.JPG.xmp', 'sidecar', 'failed', undefined],
    ['three.JPG', 'subject', 'not-started', undefined], ['three.JPG.xmp', 'sidecar', 'not-started', undefined],
  ]);
  expect(await fs.readdir(a)).toEqual(['one.JPG', 'one.JPG.xmp', 'three.JPG', 'three.JPG.xmp', 'two.JPG.xmp']);
  expect((await restarted.list()).reports[0]).toMatchObject({ kind: 'reconcile-cleanup', deletionMode: 'permanent', fileCount: 6 });
  const output = path.join(root, 'report.json'); await restarted.export(report.id, output);
  expect(JSON.parse(await fs.readFile(output, 'utf8'))).toEqual(report);
  expect(lock.currentOwner).toBeNull();
});

test('duplicate cleanup records only selected subjects and owned sidecars, including unprocessed items', async () => {
  await photos(['keep.JPG', 'remove.JPG', 'later.JPG']);
  const service = new DuplicateService(lock, reports), scanId = randomUUID();
  await service.scan({ scanId, root: a, extensions: ['JPG'], includeHidden: false });
  const controller = new AbortController();
  const result = await service.trash({ scanId, paths: [path.join(a, 'remove.JPG'), path.join(a, 'later.JPG')] }, async file => {
    await fs.rename(file, path.join(b, path.basename(file)));
    if (file.endsWith('.xmp')) controller.abort();
  }, { signal: controller.signal, report: () => {} });
  const report = await reports.get(result.reportId!);
  expect(report).toMatchObject({ kind: 'duplicate-cleanup', deletionMode: 'trash', status: 'stopped' });
  expect(report.files.filter(file => file.status === 'trashed').map(file => file.source).sort())
    .toEqual([...result.trashedPaths, ...result.trashedSidecarPaths].sort());
  expect(report.files.filter(file => file.status === 'not-started')).toHaveLength(2);
  expect(report.files.some(file => file.source.endsWith('keep.JPG'))).toBe(false);
  expect(await fs.readFile(path.join(a, 'keep.JPG'), 'utf8')).toBe('same photo');
  expect(await fs.readdir(b)).toHaveLength(2);
});

test('stopping before checks records all subjects as unprocessed and does not call deletion', async () => {
  await photos(['one.JPG']);
  const service = new ReconcileService(lock, undefined, reports);
  const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['JPG'], sidecarExtensions: ['XMP'] });
  const controller = new AbortController(); controller.abort(); const remove = vi.fn();
  const result = await service.delete({ planId: plan.planId, paths: [path.join(a, 'one.JPG')] }, remove, { signal: controller.signal, report: () => {} });
  expect(remove).not.toHaveBeenCalled();
  expect((await reports.get(result.reportId!)).files.map(file => file.status)).toEqual(['not-started', 'not-started']);
});

test.each(['reconcile', 'duplicate'] as const)('%s report write failure preserves successful file results and releases the lock', async kind => {
  await photos(['keep.JPG', 'remove.JPG']);
  await fs.writeFile(storage, 'not a directory');
  const remove = async (file: string) => fs.rename(file, path.join(b, path.basename(file)));
  const source = path.join(a, 'remove.JPG');
  let result;
  if (kind === 'reconcile') {
    const service = new ReconcileService(lock, undefined, reports);
    const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['JPG'], sidecarExtensions: ['XMP'] });
    result = await service.delete({ planId: plan.planId, paths: [source] }, remove);
    expect(result.deletedPaths).toContain(source);
  } else {
    const service = new DuplicateService(lock, reports), scanId = randomUUID();
    await service.scan({ scanId, root: a, extensions: ['JPG'], includeHidden: false });
    await expect(service.trash({ scanId, paths: [source, path.join(a, 'keep.JPG')] }, remove)).rejects.toThrow('至少保留一份');
    result = await service.trash({ scanId, paths: [source] }, remove);
    expect(result.trashedPaths).toContain(source);
  }
  expect(result.reportError).toContain('任务报告保存失败');
  expect(await fs.readFile(path.join(b, 'remove.JPG'), 'utf8')).toBe('same photo');
  expect(lock.currentOwner).toBeNull();
});
