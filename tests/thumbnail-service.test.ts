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

  test('concurrent same-bucket requests share one render', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'b.png');
    const render = vi.fn(renderThumbnail);
    const svc = service(dir, render);

    const [a, b] = await Promise.all([
      svc.getThumbnail(file, 520),
      svc.getThumbnail(file, 520),
    ]);

    // Concurrent consumers of the same path and bucket share one job.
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

test('large preview of a queued file bypasses the folder backlog', async () => {
  const dir = await tmp();
  const file = await writeImage(dir, 'priority.png');
  const queue = createThumbnailQueue(1);
  let release!: () => void;
  const blocker = queue.run(() => new Promise<void>((resolve) => { release = resolve; }));
  await Promise.resolve();
  const sizes: number[] = [];
  const svc = createThumbnailService({ cache: createThumbnailCache(path.join(dir, 'cache')), queue,
    render: async (source, bucket) => { sizes.push(bucket); return renderThumbnail(source, bucket); },
  });
  const small = svc.getThumbnail(file, 160);
  const large = svc.getThumbnail(file, 2048);
  // Allow the service to submit requests while the only worker is occupied.
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  await Promise.all([blocker, small, large]);
  expect(sizes).toEqual([2048, 256]);
});

test('replacing a source while preserving mtime rebuilds its cached image', async () => {
  const dir = await tmp(); const file = await writeImage(dir, 'replaced.png');
  await fs.utimes(file, 1000, 1000);
  const render = vi.fn(renderThumbnail); const svc = service(dir, render);
  const before = await svc.getThumbnail(file, 256);
  const replacement = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c8640a' } }).png().toBuffer();
  const newer = path.join(dir, 'newer.png');
  await fs.writeFile(newer, replacement); await fs.utimes(newer, 1000, 1000); await fs.rename(newer, file);
  const after = await svc.getThumbnail(file, 256);
  expect(after.dataUrl).not.toBe(before.dataUrl);
  expect(render).toHaveBeenCalledTimes(2);
  expect((await fs.stat(file)).mtimeMs).toBe(1000_000);
  expect(await fs.readFile(file)).toEqual(replacement);
});

test('a file changing during generation cannot publish the obsolete preview', async () => {
  const dir = await tmp(); const file = await writeImage(dir, 'changing.png');
  let change = true;
  const svc = service(dir, async (source, bucket) => {
    const result = await renderThumbnail(source, bucket);
    if (change) {
      change = false;
      await fs.writeFile(file, await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c8640a' } }).png().toBuffer());
    }
    return result;
  });
  expect(await svc.getThumbnail(file, 256)).toMatchObject({ dataUrl: null, source: 'unavailable', message: expect.stringContaining('变化') });
  expect((await svc.getThumbnail(file, 256)).dataUrl).toContain('base64');
});

test('explicit regeneration bypasses an unchanged source failure cache', async () => {
  const dir = await tmp(); const file = await writeImage(dir, 'retry.png');
  const render = vi.fn(renderThumbnail).mockRejectedValueOnce(new Error('decoder temporarily unavailable'));
  const svc = service(dir, render);
  expect((await svc.getThumbnail(file, 256)).dataUrl).toBeNull();
  expect((await svc.getThumbnail(file, 256)).dataUrl).toBeNull();
  expect(render).toHaveBeenCalledOnce();
  expect((await svc.getThumbnail(file, 256, true)).dataUrl).toContain('base64');
  expect((await svc.getThumbnail(file, 256)).dataUrl).toContain('base64');
  expect(render).toHaveBeenCalledTimes(2);
});

test('regeneration waits for an existing read and concurrent retries share one new render', async () => {
  const dir = await tmp(); const file = await writeImage(dir, 'queued-retry.png');
  let release!: () => void;
  const render = vi.fn(renderThumbnail).mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => { release = resolve; });
    throw new Error('transient failure');
  });
  const svc = service(dir, render);
  const ordinary = svc.getThumbnail(file, 256);
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const retry = svc.getThumbnail(file, 256, true);
  const anotherRetry = svc.getThumbnail(file, 256, true);
  release();
  const [old, fresh, shared] = await Promise.all([ordinary, retry, anotherRetry]);
  expect(old.dataUrl).toBeNull();
  expect(fresh.dataUrl).toContain('base64');
  expect(shared.dataUrl).toBe(fresh.dataUrl);
  expect(render).toHaveBeenCalledTimes(2);
});

test('one cancelled consumer cannot cancel a shared bucket still needed by another consumer', async () => {
  const dir = await tmp(), file = await writeImage(dir, 'shared-cancel.png'), queue = createThumbnailQueue(1);
  let release!: () => void;
  const blocker = queue.run(() => new Promise<void>(resolve => { release = resolve; })); await Promise.resolve();
  const render = vi.fn(renderThumbnail), svc = createThumbnailService({ queue, cache: createThumbnailCache(path.join(dir, 'cache')), render });
  const first = new AbortController(), second = new AbortController();
  const cancelled = svc.getThumbnail(file, 520, false, first.signal), live = svc.getThumbnail(file, 800, false, second.signal);
  const rejected = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' }); first.abort(); await rejected;
  release(); await blocker;
  expect((await live).dataUrl).toContain('base64'); expect(render).toHaveBeenCalledOnce();
});

test('the last cancelled consumer removes an unused queued job and a new request can retry immediately', async () => {
  const dir = await tmp(), file = await writeImage(dir, 'last-cancel.png'), queue = createThumbnailQueue(1);
  let release!: () => void;
  const blocker = queue.run(() => new Promise<void>(resolve => { release = resolve; })); await Promise.resolve();
  const render = vi.fn(renderThumbnail), svc = createThumbnailService({ queue, cache: createThumbnailCache(path.join(dir, 'cache')), render });
  const controller = new AbortController(), cancelled = svc.getThumbnail(file, 256, false, controller.signal);
  const rejected = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' }); controller.abort(); await rejected;
  const retry = svc.getThumbnail(file, 256);
  release(); await blocker;
  expect((await retry).dataUrl).toContain('base64'); expect(render).toHaveBeenCalledOnce();
  expect((await fs.readdir(path.join(dir, 'cache'))).some(name => name.endsWith('.fail'))).toBe(false);
});

test('a cancelled started consumer detaches while the shared decoder finishes and serves a new consumer', async () => {
  const dir = await tmp(), file = await writeImage(dir, 'running-cancel.png'); let release!: () => void;
  const render = vi.fn(async (...args: Parameters<typeof renderThumbnail>) => { await new Promise<void>(resolve => { release = resolve; }); return renderThumbnail(...args); });
  const svc = service(dir, render), controller = new AbortController();
  const old = svc.getThumbnail(file, 256, false, controller.signal), rejected = expect(old).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  controller.abort(); await rejected;
  const current = svc.getThumbnail(file, 256); release();
  expect((await current).dataUrl).toContain('base64'); expect(render).toHaveBeenCalledOnce();
});

test('a cancelled rebuild waiting behind an ordinary read never starts a second decoder', async () => {
  const dir = await tmp(), file = await writeImage(dir, 'waiting-rebuild.png'); let release!: () => void;
  const render = vi.fn(renderThumbnail).mockImplementationOnce(async (...args) => {
    await new Promise<void>(resolve => { release = resolve; }); return renderThumbnail(...args);
  });
  const svc = service(dir, render), ordinary = svc.getThumbnail(file, 256), controller = new AbortController();
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const rebuild = svc.getThumbnail(file, 256, true, controller.signal), rejected = expect(rebuild).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort(); await rejected; release(); await ordinary;
  expect((await svc.getThumbnail(file, 256, true)).dataUrl).toContain('base64');
  expect(render).toHaveBeenCalledTimes(2);
});

test('smaller previews reuse an upright larger cache without applying EXIF twice', async () => {
  const dir = await tmp(); const file = path.join(dir, 'portrait.jpg');
  await sharp({ create: { width: 120, height: 80, channels: 3, background: '#c83232' } }).withMetadata({ orientation: 6 }).jpeg().toFile(file);
  const render = vi.fn(renderThumbnail); const svc = service(dir, render);
  expect(await svc.getThumbnail(file, 2048)).toMatchObject({ width: 80, height: 120 });
  expect(await svc.getThumbnail(file, 256)).toMatchObject({ width: 80, height: 120 });
  expect(render).toHaveBeenCalledTimes(2);
  expect(Buffer.isBuffer(render.mock.calls[1][0])).toBe(true);
});
