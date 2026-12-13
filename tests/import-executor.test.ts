import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ImportPlan, ImportProgress } from '../src/shared/contracts';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import {
  ImportExecutor,
  createProgressThrottler,
  writeFully,
} from '../src/main/services/import-executor';
import { buildImportPlan } from '../src/main/services/import-plan';
import { scanImportSource } from '../src/main/services/import-scanner';

const roots: string[] = [];

async function makePlan(
  files: Readonly<Record<string, string | Buffer>>,
  verification: 'size' | 'sha256' = 'size',
): Promise<{
  storage: string;
  source: string;
  destination: string;
  plan: ImportPlan;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-import-executor-'));
  roots.push(root);
  const storage = path.join(root, 'storage');
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(storage);
  await fs.mkdir(source);
  await fs.mkdir(destination);
  for (const [relativePath, contents] of Object.entries(files)) {
    const sourcePath = path.join(source, ...relativePath.split('/'));
    await fs.mkdir(path.dirname(sourcePath), { recursive: true });
    await fs.writeFile(sourcePath, contents);
  }
  const scanId = crypto.randomUUID();
  const snapshot = await scanImportSource(
    { scanId, sourceRoot: source, includeHidden: false },
    () => undefined,
    new AbortController().signal,
  );
  const plan = await buildImportPlan(snapshot, {
    scanId,
    destinationRoot: destination,
    selectedFileIds: Object.keys(files),
    verification,
  });
  return { storage, source, destination, plan };
}

async function namesRecursively(directory: string): Promise<string[]> {
  const names: string[] = [];
  async function visit(current: string): Promise<void> {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      names.push(fullPath);
      if (entry.isDirectory()) await visit(fullPath);
    }
  }
  await visit(directory);
  return names;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('ImportExecutor', () => {
  test('full verification rereads empty and multi-chunk copies before publication and preserves source metadata', async () => {
    const fixture = await makePlan({ 'empty.JPG': '', 'large.JPG': Buffer.alloc(1024 * 1024 + 31, 7) }, 'sha256');
    const before = await fs.stat(path.join(fixture.source, 'large.JPG'));
    const progress: ImportProgress[] = [];
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock());
    executor.setProgressListener(event => progress.push(event));
    const result = await executor.execute(fixture.plan);
    expect(result).toMatchObject({ status: 'completed', copied: 2, verification: 'sha256', verified: 2 });
    expect(progress.filter(event => event.phase === 'verifying').at(-1)).toMatchObject({ verifiedBytes: (1024 * 1024 + 31) * 2, totalVerificationBytes: (1024 * 1024 + 31) * 2 });
    expect(await fs.readFile(path.join(fixture.destination, 'large.JPG'))).toEqual(await fs.readFile(path.join(fixture.source, 'large.JPG')));
    const after = await fs.stat(path.join(fixture.source, 'large.JPG'));
    expect([after.mtimeMs, after.ctimeMs, after.ino]).toEqual([before.mtimeMs, before.ctimeMs, before.ino]);
    expect(await fs.readdir(fixture.storage)).toEqual([]);
  });

  test('a same-size corrupted copy is rejected before publication while prior verified copies remain', async () => {
    const fixture = await makePlan({ 'a.JPG': 'good', 'b.JPG': 'good', 'c.JPG': 'good' }, 'sha256');
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      writeChunk: async (handle, buffer) => {
        const names = await fs.readdir(fixture.destination);
        await writeFully(handle, names.includes('a.JPG') ? Buffer.alloc(buffer.length, 1) : buffer);
      },
    });
    const result = await executor.execute(fixture.plan);
    expect(result).toMatchObject({ status: 'failed', copied: 1, verified: 1 });
    expect(result.issues[0]).toMatchObject({ code: 'verification-failed' });
    expect(await fs.readdir(fixture.destination)).toEqual(['a.JPG']);
    expect(await fs.readFile(path.join(fixture.source, 'b.JPG'), 'utf8')).toBe('good');
    expect(await fs.readdir(fixture.storage)).toEqual([]);
  });

  test('stopping during verification removes the current partial and releases the write lock', async () => {
    const fixture = await makePlan({ 'photo.JPG': Buffer.alloc(2 * 1024 * 1024) }, 'sha256');
    const lock = new FileOperationLock();
    const executor = new ImportExecutor(fixture.storage, lock);
    executor.setProgressListener(event => { if (event.phase === 'verifying' && (event.verifiedBytes ?? 0) > 0) executor.requestStop(); });
    expect(await executor.execute(fixture.plan)).toMatchObject({ status: 'stopped', copied: 0, verified: 0 });
    expect(await fs.readdir(fixture.destination)).toEqual([]);
    expect(await fs.readdir(fixture.storage)).toEqual([]);
    expect(lock.currentOwner).toBeNull();
  });

  test('a source edit with preserved size and mtime cannot pass full verification', async () => {
    const fixture = await makePlan({ 'photo.JPG': 'original' }, 'sha256');
    const file = path.join(fixture.source, 'photo.JPG'); const before = await fs.stat(file);
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async () => { await fs.writeFile(file, 'modified'); await fs.utimes(file, before.atime, before.mtime); },
    });
    expect(await executor.execute(fixture.plan)).toMatchObject({ status: 'failed', copied: 0, verified: 0, issues: [expect.objectContaining({ code: 'verification-failed' })] });
    expect(await fs.readdir(fixture.destination)).toEqual([]);
  });
  test('a stop during preflight is honored even when all entries would be skipped', async () => {
    const { storage, source, destination } = await makePlan({ 'same.JPG': 'same image' });
    await fs.copyFile(path.join(source, 'same.JPG'), path.join(destination, 'same.JPG'));
    const scanId = crypto.randomUUID();
    const snapshot = await scanImportSource({ scanId, sourceRoot: source, includeHidden: false }, () => undefined, new AbortController().signal);
    const plan = await buildImportPlan(snapshot, { scanId, destinationRoot: destination, selectedFileIds: ['same.JPG'] });
    expect(plan.summary.copy).toBe(0);
    let reached!: () => void; let resume!: () => void;
    const entered = new Promise<void>((resolve) => { reached = resolve; });
    const gate = new Promise<void>((resolve) => { resume = resolve; });
    const lock = new FileOperationLock({ classification: async () => { reached(); await gate; }, importer: async () => undefined });
    const executor = new ImportExecutor(storage, lock);
    const execution = executor.execute(plan); await entered;
    executor.requestStop(); resume();
    expect(await execution).toMatchObject({ status: 'stopped', copied: 0, skipped: 1 });
    expect(await fs.readFile(path.join(source, 'same.JPG'), 'utf8')).toBe('same image');
    expect(await fs.readFile(path.join(destination, 'same.JPG'), 'utf8')).toBe('same image');
    expect(await fs.readdir(storage)).toEqual([]);
  });
  test('streams a prepared nested copy without mutating its source', async () => {
    const fixture = await makePlan({ 'TIMELAPSE/0001.PNG': 'frame' });
    const sourceFile = path.join(fixture.source, 'TIMELAPSE', '0001.PNG');
    const sourceBefore = await fs.lstat(sourceFile);
    const progress: ImportProgress[] = [];
    const executor = new ImportExecutor(
      fixture.storage,
      new FileOperationLock(),
      {
        now: () => '2026-08-24T00:00:00.000Z',
        nowMs: () => 0,
        uuid: () => 'successful-copy',
      },
    );
    executor.setProgressListener((event) => progress.push(event));

    const result = await executor.execute(fixture.plan);

    const target = path.join(fixture.destination, 'TIMELAPSE', '0001.PNG');
    expect(result).toMatchObject({ status: 'completed', copied: 1, skipped: 0, failed: 0 });
    await expect(fs.readFile(target, 'utf8')).resolves.toBe('frame');
    await expect(fs.readFile(sourceFile, 'utf8')).resolves.toBe('frame');
    const sourceAfter = await fs.lstat(sourceFile);
    expect({
      size: sourceAfter.size,
      mtimeMs: sourceAfter.mtimeMs,
      ino: sourceAfter.ino,
      dev: sourceAfter.dev,
    }).toEqual({
      size: sourceBefore.size,
      mtimeMs: sourceBefore.mtimeMs,
      ino: sourceBefore.ino,
      dev: sourceBefore.dev,
    });
    expect(Math.abs((await fs.lstat(target)).mtimeMs - sourceBefore.mtimeMs)).toBeLessThan(2_000);
    expect((await namesRecursively(fixture.destination)).some((name) => name.endsWith('.partial')))
      .toBe(false);
    await expect(fs.stat(path.join(fixture.storage, 'import-recovery-plan.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(fixture.storage, 'import-recovery-checkpoint.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect(progress.find(event => event.phase === 'validating')?.scope).toEqual({
      sourceRoot: fixture.source, destinationRoot: fixture.destination,
    });
    expect(progress.filter((event) => event.phase === 'complete')).toEqual([
      expect.objectContaining({ completedFiles: 1, totalFiles: 1, copiedBytes: 5 }),
    ]);
  });

  test('keeps completed targets and removes only the current partial when stopped', async () => {
    const large = Buffer.alloc(1024 * 1024 + 64, 7);
    const fixture = await makePlan({
      'A/0001.BIN': 'first',
      'A/0002.BIN': large,
    });
    const progress: ImportProgress[] = [];
    let executor!: ImportExecutor;
    executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      now: () => '2026-08-24T00:00:00.000Z',
      nowMs: () => 0,
      uuid: () => 'stopped-copy',
      afterChunk: async (entry) => {
        if (entry.relativePath === 'A/0002.BIN') executor.requestStop();
      },
    });
    executor.setProgressListener((event) => progress.push(event));

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'stopped', copied: 1, failed: 0 });
    await expect(fs.readFile(path.join(fixture.destination, 'A', '0001.BIN'), 'utf8'))
      .resolves.toBe('first');
    await expect(fs.stat(path.join(fixture.destination, 'A', '0002.BIN')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect((await namesRecursively(fixture.destination)).some((name) => name.endsWith('.partial')))
      .toBe(false);
    await expect(fs.readFile(path.join(fixture.source, 'A', '0002.BIN'))).resolves.toEqual(large);
    expect(progress.filter((event) => event.phase === 'stopping')).toEqual([
      expect.objectContaining({ completedFiles: 1, totalFiles: 2, copiedBytes: 5 }),
    ]);
  });

  test('retains earlier targets and removes the current partial after a write failure', async () => {
    const fixture = await makePlan({
      'A/0001.BIN': 'first',
      'A/0002.BIN': 'second',
    });
    let writes = 0;
    const lock = new FileOperationLock();
    const executor = new ImportExecutor(fixture.storage, lock, {
      now: () => '2026-08-24T00:00:00.000Z',
      nowMs: () => 0,
      uuid: () => 'failed-copy',
      writeChunk: async (handle, buffer) => {
        writes += 1;
        if (writes === 2) {
          const error = new Error('disk full') as NodeJS.ErrnoException;
          error.code = 'ENOSPC';
          throw error;
        }
        await writeFully(handle, buffer);
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 1, failed: 1 });
    await expect(fs.readFile(path.join(fixture.destination, 'A', '0001.BIN'), 'utf8'))
      .resolves.toBe('first');
    await expect(fs.stat(path.join(fixture.destination, 'A', '0002.BIN')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect((await namesRecursively(fixture.destination)).some((name) => name.endsWith('.partial')))
      .toBe(false);
    await expect(fs.readFile(path.join(fixture.source, 'A', '0002.BIN'), 'utf8'))
      .resolves.toBe('second');
    expect(lock.acquire('classification')).toBeTypeOf('function');
  });

  test('removes its live temporary but never a target created by a publication race', async () => {
    const fixture = await makePlan({ 'RACE/0001.JPG': 'source' });
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        await fs.writeFile(entry.target, 'racer');
        throw new Error('publication race');
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 0 });
    await expect(fs.readFile(path.join(fixture.destination, 'RACE', '0001.JPG'), 'utf8'))
      .resolves.toBe('racer');
    expect((await namesRecursively(fixture.destination)).some((name) => name.endsWith('.partial')))
      .toBe(false);
    await expect(fs.stat(path.join(fixture.storage, 'import-recovery-plan.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(fixture.storage, 'import-recovery-checkpoint.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('durably syncs copied data and the target directory around publication', async () => {
    const fixture = await makePlan({ 'DURABLE/0001.JPG': 'source' });
    const trace: string[] = [];
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      syncFile: async (handle, filePath) => {
        if (filePath.endsWith('.partial')) trace.push('sync-data');
        await handle.sync();
      },
      link: async (source, target) => {
        trace.push('link');
        await fs.link(source, target);
      },
      unlink: async (filePath) => {
        if (filePath.endsWith('.partial')) trace.push('unlink-partial');
        await fs.unlink(filePath);
      },
      syncDirectory: async (directory) => {
        if (directory === path.join(fixture.destination, 'DURABLE')) {
          trace.push('sync-target-directory');
        }
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result.status).toBe('completed');
    expect(trace).toEqual([
      'sync-data',
      'link',
      'sync-target-directory',
      'unlink-partial',
      'sync-target-directory',
    ]);
  });

  test('is blocked by the global lock before creating planned directories', async () => {
    const fixture = await makePlan({ 'LOCKED/0001.JPG': 'image' });
    const lock = new FileOperationLock();
    const release = lock.acquire('classification');
    const executor = new ImportExecutor(fixture.storage, lock);

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'blocked', copied: 0 });
    await expect(fs.stat(path.join(fixture.destination, 'LOCKED')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    release?.();
  });

  test('revalidates the prepared plan and creates nothing after the source changes', async () => {
    const fixture = await makePlan({ 'CHANGED/0001.JPG': 'before' });
    await fs.writeFile(path.join(fixture.source, 'CHANGED', '0001.JPG'), 'after-change');
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock());

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'blocked', copied: 0 });
    expect(result.issues).toEqual([
      expect.objectContaining({ code: 'changed-since-plan' }),
    ]);
    await expect(fs.stat(path.join(fixture.destination, 'CHANGED')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('rejects a same-content source replacement immediately before its queued copy', async () => {
    const fixture = await makePlan({
      'QUEUE/0001.JPG': 'first',
      'QUEUE/0002.JPG': 'second',
    });
    let replaced = false;
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        if (entry.relativePath !== 'QUEUE/0001.JPG' || replaced) return;
        replaced = true;
        const second = path.join(fixture.source, 'QUEUE', '0002.JPG');
        await fs.unlink(second);
        await fs.writeFile(second, 'second');
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 1 });
    await expect(fs.readFile(path.join(fixture.destination, 'QUEUE', '0001.JPG'), 'utf8'))
      .resolves.toBe('first');
    await expect(fs.stat(path.join(fixture.destination, 'QUEUE', '0002.JPG')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('does not follow a source symlink introduced after initial validation', async () => {
    const fixture = await makePlan({
      'QUEUE/0001.JPG': 'first',
      'QUEUE/0002.JPG': 'second',
    });
    const outside = path.join(path.dirname(fixture.source), 'outside.JPG');
    await fs.writeFile(outside, 'second');
    let replaced = false;
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        if (entry.relativePath !== 'QUEUE/0001.JPG' || replaced) return;
        replaced = true;
        const second = path.join(fixture.source, 'QUEUE', '0002.JPG');
        await fs.unlink(second);
        await fs.symlink(outside, second);
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 1 });
    await expect(fs.stat(path.join(fixture.destination, 'QUEUE', '0002.JPG')))
      .rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.lstat(path.join(fixture.source, 'QUEUE', '0002.JPG')))
      .resolves.toMatchObject({});
  });

  test('rejects a source ancestor symlink introduced before a queued copy', async () => {
    const fixture = await makePlan({
      'A/0001.JPG': 'first',
      'B/0002.JPG': 'second',
    });
    const outside = path.join(path.dirname(fixture.source), 'outside-source');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, '0002.JPG'), 'second');
    let replaced = false;
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        if (entry.relativePath !== 'A/0001.JPG' || replaced) return;
        replaced = true;
        await fs.rename(path.join(fixture.source, 'B'), path.join(fixture.source, 'B-original'));
        await fs.symlink(outside, path.join(fixture.source, 'B'));
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 1 });
    await expect(fs.stat(path.join(fixture.destination, 'B', '0002.JPG')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('rechecks target absence immediately before exclusive publication', async () => {
    const fixture = await makePlan({ 'RACE/0001.JPG': 'source' });
    let raced = false;
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        if (raced) return;
        raced = true;
        await fs.writeFile(entry.target, 'racer');
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 0 });
    await expect(fs.readFile(path.join(fixture.destination, 'RACE', '0001.JPG'), 'utf8'))
      .resolves.toBe('racer');
    expect((await namesRecursively(fixture.destination)).some((name) => name.endsWith('.partial')))
      .toBe(false);
  });

  test('rejects a target ancestor symlink introduced between queued files', async () => {
    const fixture = await makePlan({
      'A/0001.JPG': 'first',
      'B/0002.JPG': 'second',
    });
    const attacker = path.join(path.dirname(fixture.destination), 'attacker');
    await fs.mkdir(attacker);
    let replaced = false;
    const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
      afterChunk: async (entry) => {
        if (entry.relativePath !== 'A/0001.JPG' || replaced) return;
        replaced = true;
        await fs.rmdir(path.join(fixture.destination, 'B'));
        await fs.symlink(attacker, path.join(fixture.destination, 'B'));
      },
    });

    const result = await executor.execute(fixture.plan);

    expect(result).toMatchObject({ status: 'failed', copied: 1 });
    await expect(fs.readFile(path.join(fixture.destination, 'A', '0001.JPG'), 'utf8'))
      .resolves.toBe('first');
    await expect(fs.stat(path.join(attacker, '0002.JPG')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });
});

test('writeFully retries short writes until the entire buffer is persisted', async () => {
  const writes: Buffer[] = [];
  const handle = {
    write: async (buffer: Buffer, offset: number, length: number) => {
      const bytesWritten = Math.min(2, length);
      writes.push(Buffer.from(buffer.subarray(offset, offset + bytesWritten)));
      return { bytesWritten, buffer };
    },
  };

  await writeFully(handle as never, Buffer.from('abcdefg'));

  expect(Buffer.concat(writes).toString('utf8')).toBe('abcdefg');
  expect(writes).toHaveLength(4);
});

test('writeFully rejects a stalled zero-byte write', async () => {
  const handle = {
    write: async (buffer: Buffer) => ({ bytesWritten: 0, buffer }),
  };

  await expect(writeFully(handle as never, Buffer.from('x'))).rejects.toThrow('目标文件写入停滞');
});

test('createProgressThrottler emits at most once per interval', () => {
  let current = 0;
  const emitted: number[] = [];
  const throttle = createProgressThrottler(100, () => current, (bytes) => emitted.push(bytes));

  throttle(10);
  current = 99;
  throttle(20);
  current = 100;
  throttle(30);

  expect(emitted).toEqual([10, 30]);
});

test('byte progress throttling is operation-scoped across many small files', async () => {
  const files = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [
      `SMALL/${String(index).padStart(4, '0')}.JPG`,
      'x',
    ]),
  );
  const fixture = await makePlan(files);
  const progress: ImportProgress[] = [];
  let current = 0;
  const executor = new ImportExecutor(fixture.storage, new FileOperationLock(), {
    nowMs: () => current,
    afterChunk: async () => {
      current += 10;
    },
  });
  executor.setProgressListener((event) => progress.push(event));

  const result = await executor.execute(fixture.plan);

  expect(result.status).toBe('completed');
  const copying = progress.filter((event) => event.phase === 'copying');
  expect(copying).toHaveLength(22);
  expect(copying.some((event) => event.bytesPerSecond === 100)).toBe(true);
});
