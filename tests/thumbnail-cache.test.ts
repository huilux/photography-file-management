import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createThumbnailCache, bucketFor } from '../src/main/services/thumbnail-cache';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-cache-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function cachedEntry(kind: 'index' | 'failure' | 'image' | 'larger-image') {
  const root = await tmp(), directory = path.join(root, 'cache');
  const cache = createThumbnailCache(directory), file = '/source.jpg';
  if (kind === 'failure') await cache.writeFail(file, 256, 'unavailable', stats(1000));
  else await cache.write(file, kind === 'larger-image' ? 512 : 256, { buffer: Buffer.from('preview'), width: 1, height: 1 }, stats(1000));
  const suffix = kind === 'index' ? '.json' : kind === 'failure' ? '.fail' : '.jpg';
  const entry = path.join(directory, (await fs.readdir(directory)).find(name => name.endsWith(suffix))!);
  return { root, directory, entry, file, cache: createThumbnailCache(directory) };
}

test.each(['index', 'failure', 'image', 'larger-image'] as const)('cache reads reject symbolic links in %s files', async kind => {
  const { root, entry, file, cache } = await cachedEntry(kind);
  const original = await fs.readFile(entry), outside = path.join(root, 'outside');
  await fs.writeFile(outside, original); await fs.unlink(entry); await fs.symlink(outside, entry);
  expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  expect(await fs.readFile(outside)).toEqual(original);
  await expect(cache.getSummary()).resolves.toHaveProperty('limitBytes');
});

test.runIf(process.platform === 'linux').each(['index', 'failure', 'image', 'larger-image'] as const)('a FIFO %s cannot block subsequent cache requests', async kind => {
  const { entry, file, cache } = await cachedEntry(kind);
  await fs.unlink(entry); execFileSync('mkfifo', [entry]);
  expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  await cache.write('/next.jpg', 256, { buffer: Buffer.from('next preview'), width: 1, height: 1 }, stats(1000));
  expect((await cache.read('/next.jpg', 256, stats(1000))).kind).toBe('hit');
  await expect(cache.getSummary()).resolves.toHaveProperty('limitBytes');
});

test.each([
  ['image', 0], ['larger-image', 0], ['image', 16 * 1024 * 1024 + 1], ['larger-image', 16 * 1024 * 1024 + 1],
] as const)('a %s cache file with %i bytes is treated as a miss and can be regenerated', async (kind, size) => {
  const { entry, file, cache } = await cachedEntry(kind);
  await fs.truncate(entry, size);
  expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  await cache.write(file, 256, { buffer: Buffer.from('rebuilt'), width: 1, height: 1 }, stats(1000));
  expect((await cache.read(file, 256, stats(1000))).kind).toBe('hit');
});

test('cache usage counts managed files and clearing preserves source, settings, recovery and unknown entries', async () => {
  const dir = await tmp(); const cacheDirectory = path.join(dir, 'cache');
  const cache = createThumbnailCache(cacheDirectory);
  await cache.write('/source.jpg', 256, { buffer: Buffer.from('preview'), width: 1, height: 1 }, stats(1));
  await cache.writeFail('/bad.raw', 512, 'no preview', stats(1));
  const known = await fs.readdir(cacheDirectory);
  const expected = (await Promise.all(known.map(name => fs.stat(path.join(cacheDirectory, name))))).reduce((sum, file) => sum + file.size, 0);
  await fs.writeFile(path.join(dir, 'source.jpg'), 'original');
  await fs.writeFile(path.join(dir, 'preferences.json'), 'preferences');
  await fs.writeFile(path.join(dir, 'import-recovery-plan.json'), 'recovery');
  await fs.writeFile(path.join(cacheDirectory, 'keep.txt'), 'unknown');
  const linkedName = `${'a'.repeat(32)}_256.jpg`;
  await fs.symlink(path.join(dir, 'source.jpg'), path.join(cacheDirectory, linkedName));
  const directoryName = `${'b'.repeat(32)}_512.json`;
  await fs.mkdir(path.join(cacheDirectory, directoryName));
  const summary = await cache.getSummary();
  expect(summary).toMatchObject({ bytes: expected, files: 3 });
  expect(await cache.clear()).toMatchObject({ bytes: 0, files: 0 });
  expect(await fs.readdir(cacheDirectory)).toEqual(expect.arrayContaining(['keep.txt', linkedName, directoryName]));
  expect(await fs.readFile(path.join(dir, 'source.jpg'), 'utf8')).toBe('original');
  expect(await fs.readFile(path.join(dir, 'preferences.json'), 'utf8')).toBe('preferences');
  expect(await fs.readFile(path.join(dir, 'import-recovery-plan.json'), 'utf8')).toBe('recovery');
  expect((await cache.read('/source.jpg', 256, stats(1))).kind).toBe('miss');
});

test('capacity evicts whole least recently used entries while keeping recently read previews', async () => {
  const dir = await tmp(); const data = { buffer: Buffer.alloc(256), width: 1, height: 1 };
  const seed = createThumbnailCache(dir);
  await seed.write('/a.jpg', 256, data, stats(1));
  const entryBytes = (await seed.getSummary()).bytes;
  const cache = createThumbnailCache(dir, entryBytes * 2);
  let now = Date.now() + 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now++);
  await cache.write('/b.jpg', 256, data, stats(1));
  expect((await cache.read('/a.jpg', 256, stats(1))).kind).toBe('hit');
  await cache.write('/c.jpg', 256, data, stats(1));
  const summary = await cache.getSummary();
  expect(summary.bytes).toBeLessThanOrEqual(entryBytes * 2);
  expect(summary.files).toBe(4);
  expect((await cache.read('/a.jpg', 256, stats(1))).kind).toBe('hit');
  expect((await cache.read('/b.jpg', 256, stats(1))).kind).toBe('miss');
  expect((await cache.read('/c.jpg', 256, stats(1))).kind).toBe('hit');
});

test('old cache and orphan temporary files are accounted for, and concurrent writes finish before clear', async () => {
  const dir = await tmp();
  const orphan = `${'a'.repeat(32)}_256.jpg.${'b'.repeat(32)}.tmp`;
  await fs.writeFile(path.join(dir, orphan), Buffer.alloc(1024));
  const cache = createThumbnailCache(dir, 512);
  expect(await cache.getSummary()).toMatchObject({ bytes: 0, files: 0, limitBytes: 512 });
  const writes = [1, 2, 3].map(index => cache.write(`/${index}.jpg`, 256, { buffer: Buffer.alloc(32), width: 1, height: 1 }, stats(1)));
  const cleared = cache.clear();
  await Promise.all(writes);
  expect(await cleared).toMatchObject({ bytes: 0, files: 0 });
  expect(await fs.readdir(dir)).toEqual([]);
  await cache.writeFail('/new.raw', 256, 'unavailable', stats(1));
  expect((await cache.getSummary()).files).toBe(1);
});

test('cache maintenance rejects a symlink root and optional cache failures still behave as a miss', async () => {
  const dir = await tmp(); const outside = await tmp();
  await fs.writeFile(path.join(outside, `${'a'.repeat(32)}_256.jpg`), 'preserve');
  const linked = path.join(dir, 'cache');
  await fs.symlink(outside, linked);
  const cache = createThumbnailCache(linked);
  await expect(cache.clear()).rejects.toThrow('普通目录');
  await expect(cache.getSummary()).rejects.toThrow('普通目录');
  expect((await cache.read('/a.jpg', 256, stats(1))).kind).toBe('miss');
  await cache.write('/a.jpg', 256, { buffer: Buffer.from('preview'), width: 1, height: 1 }, stats(1));
  expect(await fs.readdir(outside)).toHaveLength(1);
});

test('a failed cache scan waits for its other observations before releasing queued maintenance', async () => {
  const dir = await tmp();
  const broken = path.join(dir, `${'a'.repeat(32)}_256.json`);
  const delayed = path.join(dir, `${'b'.repeat(32)}_256.jpg`);
  await fs.writeFile(broken, 'broken'); await fs.writeFile(delayed, 'preview');
  const delayedStats = await fs.lstat(delayed);
  const originalLstat = fs.lstat;
  let release!: (value: typeof delayedStats) => void;
  let started!: () => void;
  const observing = new Promise<void>(resolve => { started = resolve; });
  let failOnce = true;
  let delayOnce = true;
  vi.spyOn(fs, 'lstat').mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
    if (args[0] === broken && failOnce) { failOnce = false; throw new Error('cache observation failed'); }
    if (args[0] === delayed && delayOnce) {
      delayOnce = false; started();
      return new Promise<typeof delayedStats>(resolve => { release = resolve; });
    }
    return originalLstat(...args);
  }) as typeof fs.lstat);
  const cache = createThumbnailCache(dir);
  const scan = cache.getSummary();
  let settled = false;
  void scan.then(() => { settled = true; }, () => { settled = true; });
  const clear = cache.clear();
  try {
    await observing;
    await new Promise(resolve => setImmediate(resolve));
    expect(settled).toBe(false);
  } finally {
    release(delayedStats);
    await expect(scan).rejects.toThrow('cache observation failed');
    expect(await clear).toMatchObject({ bytes: 0, files: 0 });
  }
});

const stats = (mtimeMs: number) => ({ mtimeMs, size: 1234, dev: 1, ino: 10, ctimeMs: 1000 });

describe('bucketFor', () => {
  test('rounds up to nearest bucket, clamps to max', () => {
    expect(bucketFor(96)).toBe(256);
    expect(bucketFor(184)).toBe(256);
    expect(bucketFor(256)).toBe(256);
    expect(bucketFor(520)).toBe(1024);
    expect(bucketFor(1800)).toBe(2048);
    expect(bucketFor(9999)).toBe(2048);
  });
});

describe('thumbnail-cache', () => {
  test('miss then hit on second read', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';

    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
    await cache.write(file, 256, { buffer: Buffer.from('jpg-bytes'), width: 256, height: 200 }, stats(1000));

    const hit = await cache.read(file, 256, stats(1000));
    expect(hit.kind).toBe('hit');
    if (hit.kind === 'hit') {
      expect(hit.width).toBe(256);
      expect(hit.dataUrl).toContain('base64');
    }
  });

  test('mtime change invalidates a hit into miss', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 256, { buffer: Buffer.from('x'), width: 1, height: 1 }, stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('hit');
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });

  test('returns upscale-source when only a larger bucket exists', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 1024, { buffer: Buffer.from('big'), width: 1024, height: 800 }, stats(1000));

    const result = await cache.read(file, 256, stats(1000));
    expect(result.kind).toBe('upscale-source');
    if (result.kind === 'upscale-source') {
      expect(result.buffer.toString()).toBe('big');
      expect(result.width).toBe(1024);
    }
  });

  test('upscale respects mtime', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 1024, { buffer: Buffer.from('big'), width: 1024, height: 800 }, stats(1000));
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });

  test('corrupt index self-heals into miss', async () => {
    const dir = await tmp();
    const cache = createThumbnailCache(dir);
    const file = '/tmp/photo.jpg';
    await cache.write(file, 256, { buffer: Buffer.from('x'), width: 1, height: 1 }, stats(1000));
    // corrupt the index by finding the json file and overwriting it
    const entries = await fs.readdir(dir);
    const jsonFile = entries.find((e) => e.endsWith('.json'))!;
    await fs.writeFile(path.join(dir, jsonFile), '{ not valid json');
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  });

  test('fail record is honored while fresh, retried when mtime changes', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/bad.jpg';
    await cache.writeFail(file, 256, 'decode error', stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('fail');
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });

  test('write clears a prior fail so it is not shadowed', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.writeFail(file, 256, 'transient', stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('fail');
    await cache.write(file, 256, { buffer: Buffer.from('x'), width: 1, height: 1 }, stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('hit');
  });

  test('readJson size guard skips oversized json files without throwing', async () => {
    const dir = await tmp();
    const cache = createThumbnailCache(dir);
    const file = '/tmp/photo.jpg';
    const key = crypto.createHash('md5').update(path.resolve(file)).digest('hex');
    await fs.writeFile(path.join(dir, `${key}_256.json`), 'x'.repeat(70000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  });

  test.each(['size', 'ino', 'dev', 'ctimeMs'] as const)('%s change invalidates successful, larger and failed cache entries even if mtime is preserved', async (field) => {
    const cache = createThumbnailCache(await tmp());
    const before = stats(1000);
    const after = { ...before, [field]: before[field] + 1 };
    for (const bucket of [256, 1024] as const) await cache.write('/same.jpg', bucket, { buffer: Buffer.from('old'), width: 1, height: 1 }, before);
    await cache.writeFail('/failed.jpg', 256, 'temporarily unavailable', before);
    expect((await cache.read('/same.jpg', 256, after)).kind).toBe('miss');
    expect((await cache.read('/failed.jpg', 256, after)).kind).toBe('miss');
  });

  test('legacy cache without source identity is rebuilt', async () => {
    const dir = await tmp(); const file = '/legacy.jpg';
    const key = crypto.createHash('md5').update(file).digest('hex');
    await fs.writeFile(path.join(dir, `${key}_256.json`), JSON.stringify({ mtimeMs: 1000, size: 1234, width: 10, height: 10 }));
    await fs.writeFile(path.join(dir, `${key}_256.jpg`), 'old');
    expect((await createThumbnailCache(dir).read(file, 256, stats(1000))).kind).toBe('miss');
  });

  test('an earlier rendering version cannot hide corrected previews behind old success or failure entries', async () => {
    const dir = await tmp(); const cache = createThumbnailCache(dir);
    const file = '/old-rendering.jpg';
    await cache.write(file, 256, { buffer: Buffer.from('old orientation'), width: 10, height: 20 }, stats(1000));
    await cache.write(file, 1024, { buffer: Buffer.from('old larger orientation'), width: 40, height: 80 }, stats(1000));
    await cache.writeFail('/old-rendering-failure.jpg', 256, 'old decoder failure', stats(1000));
    for (const name of await fs.readdir(dir)) {
      if (!name.endsWith('.json') && !name.endsWith('.fail')) continue;
      const target = path.join(dir, name); const record = JSON.parse(await fs.readFile(target, 'utf8'));
      delete record.renderVersion;
      await fs.writeFile(target, JSON.stringify(record));
    }
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
    expect((await cache.read('/old-rendering-failure.jpg', 256, stats(1000))).kind).toBe('miss');
  });
});
