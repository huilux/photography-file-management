import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createThumbnailCache, bucketFor } from '../src/main/services/thumbnail-cache';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-cache-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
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
