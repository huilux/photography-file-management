import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { DuplicateService } from '../src/main/services/duplicate-service';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

async function fixture(count = 3, sidecarsFor: number[] = [], ambiguousFor: number[] = []) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-trash-'));
  temporaryDirectories.push(directory);
  const root = path.join(directory, 'photos');
  const trash = path.join(directory, 'trash');
  await fs.mkdir(root);
  await fs.mkdir(trash);
  const files = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const file = path.join(root, `photo-${index + 1}.jpg`);
    await fs.writeFile(file, Buffer.alloc(128 * 1024, 42));
    return file;
  }));
  await Promise.all(sidecarsFor.map((index) => fs.writeFile(`${files[index]}.xmp`, 'edit settings')));
  await Promise.all(ambiguousFor.flatMap((index) => [
    fs.writeFile(files[index].replace(/\.jpg$/u, '.png'), 'other photo'),
    fs.writeFile(files[index].replace(/\.jpg$/u, '.xmp'), 'ambiguous settings'),
  ]));
  const service = new DuplicateService(new FileOperationLock());
  const scanId = '11111111-1111-4111-8111-111111111111';
  const result = await service.scan({ scanId, root, extensions: ['JPG'], includeHidden: false });
  const move = vi.fn(async (file: string) => fs.rename(file, path.join(trash, path.basename(file))));
  return { root, trash, files, service, scanId, result, move };
}

test('moves an unambiguously attached sidecar with its selected photo', async () => {
  const { files, service, scanId, result, move, trash } = await fixture(2, [1]);
  const sidecar = `${files[1]}.xmp`;
  expect(result.groups[0].files.find((file) => file.path === files[1])?.sidecars[0]?.path).toBe(sidecar);

  const outcome = await service.trash({ scanId, paths: [files[1]] }, move);

  expect(outcome.failures).toEqual([]);
  expect(outcome.trashedSidecarPaths).toEqual([sidecar]);
  expect(move).toHaveBeenCalledWith(sidecar);
  expect(await fs.readdir(trash)).toEqual(['photo-2.jpg', 'photo-2.jpg.xmp']);
});

test('does not move a photo when its sidecar changed or appeared after scanning', async () => {
  const changed = await fixture(2, [1]);
  await fs.writeFile(`${changed.files[1]}.xmp`, 'different edit settings');
  const changedResult = await changed.service.trash(
    { scanId: changed.scanId, paths: [changed.files[1]] }, changed.move,
  );
  expect(changedResult.failures[0].reason).toContain('附属文件或归属在扫描后发生变化');
  expect(changed.move).not.toHaveBeenCalled();

  const appeared = await fixture(2);
  await fs.writeFile(`${appeared.files[1]}.xmp`, 'new settings');
  const appearedResult = await appeared.service.trash(
    { scanId: appeared.scanId, paths: [appeared.files[1]] }, appeared.move,
  );
  expect(appearedResult.failures[0].reason).toContain('附属文件或归属在扫描后发生变化');
  expect(appeared.move).not.toHaveBeenCalled();
});

test('keeps an ambiguously owned sidecar in place', async () => {
  const { files, service, scanId, result, move, root } = await fixture(2, [], [1]);
  const sidecar = path.join(root, 'photo-2.xmp');
  expect(result.groups[0].files.find((file) => file.path === files[1])?.possibleSidecars[0]?.path).toBe(sidecar);

  const outcome = await service.trash({ scanId, paths: [files[1]] }, move);

  expect(outcome.failures).toEqual([]);
  expect(outcome.trashedSidecarPaths).toEqual([]);
  expect(move).not.toHaveBeenCalledWith(sidecar);
  expect(await fs.readFile(sidecar, 'utf8')).toBe('ambiguous settings');
});

test('reports a sidecar trash failure after moving its photo', async () => {
  const { files, service, scanId, trash } = await fixture(2, [1]);
  const sidecar = `${files[1]}.xmp`;
  const move = vi.fn(async (file: string) => {
    if (file === sidecar) throw new Error('trash unavailable');
    await fs.rename(file, path.join(trash, path.basename(file)));
  });

  const outcome = await service.trash({ scanId, paths: [files[1]] }, move);

  expect(outcome.trashedPaths).toEqual([files[1]]);
  expect(outcome.trashedSidecarPaths).toEqual([]);
  expect(outcome.failures).toEqual([{ path: sidecar, reason: 'trash unavailable' }]);
  expect(await fs.readFile(sidecar, 'utf8')).toBe('edit settings');
});

test('trashes selected duplicates and keeps one verified copy', async () => {
  const { files, service, scanId, result, move, trash } = await fixture();
  expect(result.groups).toHaveLength(1);

  const outcome = await service.trash({ scanId, paths: files.slice(1) }, move);

  expect(outcome.trashedPaths).toEqual(files.slice(1));
  expect(outcome.failures).toEqual([]);
  expect(outcome.result.groups).toEqual([]);
  expect(await fs.readFile(files[0])).toEqual(Buffer.alloc(128 * 1024, 42));
  expect(await fs.readdir(trash)).toEqual(['photo-2.jpg', 'photo-3.jpg']);
});

test('rejects deleting every copy before moving any file', async () => {
  const { files, service, scanId, move } = await fixture();
  await expect(service.trash({ scanId, paths: files }, move)).rejects.toThrow('至少保留一份');
  expect(move).not.toHaveBeenCalled();
});

test('rejects paths outside the completed scan', async () => {
  const { root, files, service, scanId, move } = await fixture();
  await expect(service.trash({ scanId, paths: [files[1], path.join(root, 'other.jpg')] }, move))
    .rejects.toThrow('不在当前重复扫描结果中');
  expect(move).not.toHaveBeenCalled();
});

test('does not move a file when its retained copy changed after scanning', async () => {
  const { files, service, scanId, move } = await fixture(2);
  await fs.writeFile(files[0], Buffer.alloc(128 * 1024, 99));

  const outcome = await service.trash({ scanId, paths: [files[1]] }, move);

  expect(outcome.trashedPaths).toEqual([]);
  expect(outcome.failures).toEqual([{ path: files[1], reason: '没有可验证的保留副本，请重新扫描' }]);
  expect(move).not.toHaveBeenCalled();
});

test('preserves failed files in the result for a retry', async () => {
  const { files, service, scanId, result } = await fixture(2);
  const move = vi.fn(async () => { throw new Error('trash unavailable'); });

  const outcome = await service.trash({ scanId, paths: [files[1]] }, move);

  expect(outcome.failures).toEqual([{ path: files[1], reason: 'trash unavailable' }]);
  expect(outcome.result.groups).toEqual(result.groups);
});

test('stopping cleanup during full content comparison closes readers and preserves the prepared result', async () => {
  const f = await fixture(3);
  const bytes = Buffer.alloc(8 * 1024 * 1024, 42);
  await Promise.all(f.files.map(file => fs.writeFile(file, bytes)));
  await f.service.scan({ scanId: f.scanId, root: f.root, extensions: ['JPG'], includeHidden: false });
  const controller = new AbortController(); let read = 0;
  const result = await f.service.trash({ scanId: f.scanId, paths: [f.files[1], f.files[2]] }, f.move, {
    signal: controller.signal, report: progress => { if (progress.bytesRead) { read = progress.bytesRead; controller.abort(); } },
  });
  expect(read).toBeGreaterThan(0); expect(read).toBeLessThan(bytes.length * 2);
  expect(result.stopped).toBe(true); expect(result.failures).toEqual([]); expect(result.trashedPaths).toEqual([]);
  expect(f.move).not.toHaveBeenCalled(); expect(result.result.groups[0].files).toHaveLength(3);
  expect((await fs.readFile(f.files[1])).equals(bytes)).toBe(true);
  expect((await f.service.trash({ scanId: f.scanId, paths: [f.files[1]] }, f.move)).trashedPaths).toEqual([f.files[1]]);
});

test('stopping after a duplicate subject is moved completes its sidecars and leaves later selections available', async () => {
  const f = await fixture(4, [1]); const controller = new AbortController();
  const result = await f.service.trash({ scanId: f.scanId, paths: [f.files[1], f.files[2]] }, async p => {
    await f.move(p); if (p === f.files[1]) controller.abort();
  }, { signal: controller.signal, report() {} });
  expect(result).toMatchObject({ stopped: true, trashedPaths: [f.files[1]], trashedSidecarPaths: [`${f.files[1]}.xmp`], failures: [] });
  expect(result.result.groups[0].files.map(file => file.path)).toContain(f.files[2]);
  expect(await fs.readdir(f.trash)).toEqual(['photo-2.jpg', 'photo-2.jpg.xmp']);
  expect((await f.service.trash({ scanId: f.scanId, paths: [f.files[2]] }, f.move)).trashedPaths).toEqual([f.files[2]]);
});

test('a real trash error is retained when stop arrives during the failed system operation', async () => {
  const f = await fixture(3); const controller = new AbortController();
  const result = await f.service.trash({ scanId: f.scanId, paths: [f.files[1], f.files[2]] }, async () => {
    controller.abort(); throw new Error('回收站不可写');
  }, { signal: controller.signal, report() {} });
  expect(result.stopped).toBe(true); expect(result.failures).toEqual([{ path: f.files[1], reason: '回收站不可写' }]);
  expect(result.trashedPaths).toEqual([]); expect(await fs.readdir(f.root)).toHaveLength(3);
});


test('window invalidation during cleanup cannot republish the old scan authorization', async () => {
  const f = await fixture(3);
  const result = await f.service.trash({ scanId: f.scanId, paths: [f.files[1]] }, async p => { await f.move(p); f.service.cancel(f.scanId); });
  expect(result.trashedPaths).toEqual([f.files[1]]);
  await expect(f.service.trash({ scanId: f.scanId, paths: [f.files[2]] }, f.move)).rejects.toThrow('失效');
});
