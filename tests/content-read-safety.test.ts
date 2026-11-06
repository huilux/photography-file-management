import { copyFileSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { scanDuplicates } from '../src/main/services/duplicates';
import { buildImportPlan } from '../src/main/services/import-plan';
import { fingerprintFile, filesAreByteEqual, hashFile } from '../src/main/services/file-content';
import { scanImportSource } from '../src/main/services/import-scanner';
import { ImportExecutor } from '../src/main/services/import-executor';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'content-read-safety-')); roots.push(root);
  const directory = path.join(root, 'photos'); await fs.mkdir(directory);
  const target = path.join(root, 'outside.jpg');
  await fs.writeFile(target, Buffer.alloc(128 * 1024, 7));
  return { root, directory, target };
}

test('import plan hashing rejects a symbolic link instead of reading its target', async () => {
  const { directory, target } = await fixture();
  const link = path.join(directory, 'link.jpg'); await fs.symlink(target, link);
  await expect(hashFile(link)).rejects.toThrow();
});

test.each(['left', 'right'])('byte comparison rejects a symbolic link on the %s', async side => {
  const { directory, target } = await fixture();
  const link = path.join(directory, 'link.jpg'); await fs.symlink(target, link);
  await expect(filesAreByteEqual(side === 'left' ? link : target, side === 'right' ? link : target)).rejects.toThrow();
});

test.each(['fingerprinting', 'hashing', 'comparing'] as const)('duplicate %s rejects a file replaced by a symlink after listing', async stage => {
  const { root, directory, target } = await fixture();
  const names = stage === 'hashing' ? ['a', 'b', 'c'] : ['a', 'b'];
  await Promise.all(names.map(name => fs.copyFile(target, path.join(directory, `${name}.jpg`))));
  const replaced = path.join(directory, 'a.jpg'); let changed = false;
  const result = await scanDuplicates({ root: directory, extensions: ['JPG'], includeHidden: false }, undefined, progress => {
    if (progress.stage !== stage || changed) return;
    changed = true; renameSync(replaced, path.join(root, 'original.jpg')); symlinkSync(target, replaced);
  });
  expect(changed).toBe(true);
  expect(result.groups.flatMap(group => group.files).some(file => file.path === replaced)).toBe(false);
  expect(result.warnings).toContainEqual(expect.objectContaining({ path: replaced }));
});

test.each(['fingerprinting', 'hashing', 'comparing'] as const)('duplicate %s rejects a replacement ordinary file with identical bytes', async stage => {
  const { root, directory, target } = await fixture();
  const names = stage === 'hashing' ? ['a', 'b', 'c'] : ['a', 'b'];
  await Promise.all(names.map(name => fs.copyFile(target, path.join(directory, `${name}.jpg`))));
  const replaced = path.join(directory, 'a.jpg'); let changed = false;
  const result = await scanDuplicates({ root: directory, extensions: ['JPG'], includeHidden: false }, undefined, progress => {
    if (progress.stage !== stage || changed) return;
    changed = true; renameSync(replaced, path.join(root, 'original.jpg')); copyFileSync(target, replaced);
  });
  expect(changed).toBe(true);
  expect(result.groups.flatMap(group => group.files).some(file => file.path === replaced)).toBe(false);
  expect(result.warnings).toContainEqual(expect.objectContaining({ path: replaced }));
});

test.runIf(process.platform === 'linux').each(['hash', 'prefix', 'left', 'right'] as const)('%s rejects a FIFO without waiting for a writer', async reader => {
  const { directory, target } = await fixture();
  const fifo = path.join(directory, 'pipe.jpg'); execFileSync('mkfifo', [fifo]);
  const operation = reader === 'hash' ? hashFile(fifo) : reader === 'prefix' ? fingerprintFile(fifo)
    : filesAreByteEqual(reader === 'left' ? fifo : target, reader === 'right' ? fifo : target);
  await expect(operation).rejects.toThrow('不是可用的真实文件');
});

test('hashing rejects a path replacement during a read even when bytes are unchanged', async () => {
  const { root, target } = await fixture(); let changed = false;
  await expect(hashFile(target, undefined, () => {
    if (changed) return;
    changed = true; renameSync(target, path.join(root, 'original.jpg')); copyFileSync(path.join(root, 'original.jpg'), target);
  })).rejects.toThrow('文件在读取期间发生变化');
});

test('cancelled hashing closes its verified descriptor before returning', async () => {
  const { target } = await fixture(); const controller = new AbortController();
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [], open = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
    const handle = await open(file, flags, mode); handles.push(handle); return handle;
  });
  await expect(hashFile(target, controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(handles).toHaveLength(1);
  expect(handles[0].fd).toBe(-1);
});

test('cancelled duplicate scans wait for all concurrent content handles to close', async () => {
  const { directory, target } = await fixture(); const controller = new AbortController();
  await Promise.all(['a', 'b', 'c', 'd'].map(name => fs.copyFile(target, path.join(directory, `${name}.jpg`))));
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [], open = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
    const handle = await open(file, flags, mode); handles.push(handle); return handle;
  });
  await expect(scanDuplicates({ root: directory, extensions: ['JPG'], includeHidden: false }, controller.signal, progress => {
    if (progress.stage === 'hashing' && progress.bytesRead) controller.abort();
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(handles.length).toBeGreaterThan(4);
  expect(handles.every(handle => handle.fd === -1)).toBe(true);
});

test('byte comparison fills short reads instead of declaring identical files different', async () => {
  const { directory, target } = await fixture(); const right = path.join(directory, 'right.jpg'); await fs.copyFile(target, right);
  const open = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
    const handle = await open(file, flags, mode);
    if (file === target) {
      const read = handle.read.bind(handle);
      vi.spyOn(handle, 'read').mockImplementation(((buffer: Buffer, offset: number, length: number, position: number) =>
        read(buffer, offset, Math.min(length, 4096), position)) as typeof handle.read);
    }
    return handle;
  });
  await expect(filesAreByteEqual(target, right)).resolves.toBe(true);
});

test.each(['source', 'target'] as const)('import plan rejects the %s replaced just before hashing starts', async side => {
  const { root, directory, target } = await fixture(); const source = path.join(directory, 'photo.jpg'); await fs.copyFile(target, source);
  const destination = path.join(root, 'destination'); await fs.mkdir(destination);
  const existing = path.join(destination, 'photo.jpg'); await fs.copyFile(target, existing);
  const scanId = crypto.randomUUID();
  const snapshot = await scanImportSource({ scanId, sourceRoot: directory, includeHidden: false }, () => undefined, new AbortController().signal);
  let changed = false;
  await expect(buildImportPlan(snapshot, { scanId, destinationRoot: destination, selectedFileIds: ['photo.jpg'] }, {
    preparation: { signal: new AbortController().signal, report: progress => {
      if (progress.stage !== 'hashing' || changed) return;
      changed = true; const replaced = side === 'source' ? source : existing;
      renameSync(replaced, path.join(root, 'original.jpg')); copyFileSync(target, replaced);
    } },
  })).rejects.toThrow('内容比较前后文件已变化');
  expect(changed).toBe(true);
});

test('failed import hashing cancels and waits for its companion before returning', async () => {
  const { root, directory, target } = await fixture(); const source = path.join(directory, 'photo.jpg'); await fs.copyFile(target, source);
  const destination = path.join(root, 'destination'); await fs.mkdir(destination); await fs.copyFile(target, path.join(destination, 'photo.jpg'));
  const scanId = crypto.randomUUID();
  const snapshot = await scanImportSource({ scanId, sourceRoot: directory, includeHidden: false }, () => undefined, new AbortController().signal);
  let companionExited = false;
  await expect(buildImportPlan(snapshot, { scanId, destinationRoot: destination, selectedFileIds: ['photo.jpg'] }, {
    hashFile: async (file, signal) => {
      if (file === source) { await new Promise(resolve => setImmediate(resolve)); throw new Error('source read failed'); }
      try { return await new Promise<string>((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })); }
      finally { companionExited = true; }
    },
  })).rejects.toThrow('source read failed');
  expect(companionExited).toBe(true);
});

test.runIf(process.platform === 'linux').each(['preflight', 'copying'] as const)('import rejects a source replaced by a FIFO during %s and releases the operation lock', async stage => {
  const { root, directory, target } = await fixture(); const source = path.join(directory, 'photo.jpg'); await fs.copyFile(target, source);
  const destination = path.join(root, 'destination'); await fs.mkdir(destination);
  const scanId = crypto.randomUUID();
  const snapshot = await scanImportSource({ scanId, sourceRoot: directory, includeHidden: false }, () => undefined, new AbortController().signal);
  const plan = await buildImportPlan(snapshot, { scanId, destinationRoot: destination, selectedFileIds: ['photo.jpg'] });
  const storage = path.join(root, 'storage'); await fs.mkdir(storage);
  const lock = new FileOperationLock(), executor = new ImportExecutor(storage, lock);
  let changed = false;
  const replace = () => { if (!changed) { changed = true; unlinkSync(source); execFileSync('mkfifo', [source]); } };
  if (stage === 'preflight') replace();
  executor.setProgressListener(progress => { if (stage === 'copying' && progress.phase === 'copying') replace(); });
  const result = await executor.execute(plan);
  expect(changed, JSON.stringify(result)).toBe(true);
  expect(result.status).toBe(stage === 'preflight' ? 'blocked' : 'failed');
  expect(result.copied).toBe(0); expect(executor.isRunning).toBe(false); expect(lock.currentOwner).toBeNull();
  expect(await fs.readdir(destination)).toEqual([]);
  expect((await fs.lstat(source)).isFIFO()).toBe(true);
});
