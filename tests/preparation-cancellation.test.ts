import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { detectExtensions, scanSourceFolders } from '../src/main/services/scan';
import { ImportService } from '../src/main/services/import-service';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { ClassificationService } from '../src/main/services/classification';
import type { PreparationProgress } from '../src/shared/contracts';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-preparation-')); roots.push(root);
  const source = path.join(root, 'source'), target = path.join(root, 'target'), storage = path.join(root, 'state');
  await fs.mkdir(source); await fs.mkdir(target);
  return { root, source, target, storage };
}

test.each(['extensions', 'folders'])('%s pre-scan stops before later batches and returns no partial result', async kind => {
  const f = await fixture();
  await Promise.all(Array.from({ length: 100 }, (_, index) => fs.writeFile(path.join(f.source, `${index}.JPG`), 'photo')));
  const stat = vi.spyOn(fs, 'lstat'), controller = new AbortController();
  const progress: Array<Omit<PreparationProgress, 'taskId'>> = [];
  const context = { signal: controller.signal, report: (value: Omit<PreparationProgress, 'taskId'>) => {
    progress.push(value); if (value.completed > 0) controller.abort();
  } };
  const result = kind === 'extensions' ? detectExtensions({ root: f.source, recursive: true, includeHidden: false }, context)
    : scanSourceFolders({ root: f.source }, context);
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(progress.some(value => value.completed > 0)).toBe(true);
  expect(stat.mock.calls.length).toBeLessThanOrEqual(33);
});

test('import-plan content comparison is cancellable by bytes and cannot publish a replacement plan', async () => {
  const f = await fixture(), bytes = Buffer.alloc(8 * 1024 * 1024, 7);
  await fs.writeFile(path.join(f.source, 'video.MP4'), bytes); await fs.writeFile(path.join(f.target, 'video.MP4'), bytes);
  const service = new ImportService(f.storage, new FileOperationLock()), scanId = randomUUID();
  await service.startScan({ scanId, sourceRoot: f.source, destinationRoot: f.target, includeHidden: false }); await service.waitForScanForTests(scanId);
  const request = { scanId, destinationRoot: f.target, selectedFileIds: ['video.MP4'] };
  const previous = await service.createPlan(request), controller = new AbortController(); let read = 0;
  await expect(service.createPlan(request, { signal: controller.signal, report: value => {
    if (value.stage === 'hashing' && value.bytesRead) { read = value.bytesRead; controller.abort(); }
  } })).rejects.toMatchObject({ name: 'AbortError' });
  expect(read).toBeGreaterThan(0); expect(read).toBeLessThan(bytes.length * 2);
  expect((await service.executePlan(previous.id)).status).toBe('blocked');
  expect((await fs.readFile(path.join(f.target, 'video.MP4'))).equals(bytes)).toBe(true);
  expect(await fs.readdir(f.target)).toEqual(['video.MP4']);
  expect((await service.createPlan(request)).summary.skipped).toBe(1);
});

test('a cancelled classification plan leaves source files and undo state untouched and can be retried', async () => {
  const f = await fixture(); await fs.writeFile(path.join(f.source, 'photo.JPG'), 'original');
  const service = new ClassificationService(f.storage), controller = new AbortController();
  const request = { root: f.source, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] };
  const old = await service.createPlan(request);
  await expect(service.createPlan(request, { signal: controller.signal, report: value => {
    if (value.currentPath?.endsWith('photo.JPG')) controller.abort();
  } })).rejects.toMatchObject({ name: 'AbortError' });
  expect((await service.executePlan(old.id)).status).toBe('blocked');
  expect(await fs.readdir(f.source)).toEqual(['photo.JPG']);
  expect(await service.getUndoSummary()).toEqual({ available: false });
  expect((await service.createPlan(request)).summary.mediaMoves).toBe(1);
});
