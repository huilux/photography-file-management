import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import sharp from 'sharp';
import { createThumbnailCache } from '../src/main/services/thumbnail-cache';
import { createThumbnailQueue } from '../src/main/services/thumbnail-queue';
import { createThumbnailService } from '../src/main/services/thumbnail';
import { renderThumbnail } from '../src/main/services/thumbnail-render';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-svc-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function writeImage(dir: string, name: string): Promise<string> {
  const file = path.join(dir, name);
  const buffer = await sharp({
    create: { width: 900, height: 600, channels: 3, background: { r: 10, g: 100, b: 200 } },
  })
    .png()
    .toBuffer();
  await fs.writeFile(file, buffer);
  return file;
}

function service(dir: string, render = renderThumbnail) {
  return createThumbnailService({
    cache: createThumbnailCache(path.join(dir, 'cache')),
    queue: createThumbnailQueue(2),
    render,
  });
}

describe('thumbnail service', () => {
  test('image renders and second call hits cache (render called once)', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'a.png');
    const render = vi.fn(renderThumbnail);
    const svc = service(dir, render);

    const first = await svc.getThumbnail(file, 520);
    const second = await svc.getThumbnail(file, 520);

    expect(first.dataUrl).toContain('base64');
    expect(first.source).toBe('cache');
    expect(second.source).toBe('cache');
    expect(render.mock.calls.length).toBe(1);
  });

  test('per-path serialization: concurrent same-bucket requests render once', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'b.png');
    const render = vi.fn(renderThumbnail);
    const svc = service(dir, render);

    const [a, b] = await Promise.all([
      svc.getThumbnail(file, 520),
      svc.getThumbnail(file, 520),
    ]);

    // Serializing same-path requests means the second hits the cache the
    // first wrote – render runs exactly once. Without serialization both
    // would miss concurrently and render twice.
    expect(a.dataUrl).toEqual(b.dataUrl);
    expect(render.mock.calls.length).toBe(1);
  });

  test('upscale from larger bucket avoids re-reading original', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'c.png');
    const render = vi.fn(renderThumbnail);
    const svc = service(dir, render);

    await svc.getThumbnail(file, 1800); // miss → render original once, writes bucket 2048
    const small = await svc.getThumbnail(file, 184); // bucket 256 → upscale-source: render(2048 buffer, 256)

    expect(small.dataUrl).toContain('base64');
    expect(render.mock.calls.length).toBe(2); // original once + upscale shrink once
    // 256 was produced from the cached 2048 buffer, not by re-reading the original path
    const lastCall = render.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    expect(Buffer.isBuffer(lastCall?.[0])).toBe(true);
  });

  test('missing file rejects', async () => {
    const dir = await tmp();
    const svc = service(dir);
    await expect(svc.getThumbnail(path.join(dir, 'nope.png'), 256)).rejects.toThrow();
  });
});
