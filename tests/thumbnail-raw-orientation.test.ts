import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createThumbnailCache } from '../src/main/services/thumbnail-cache';
import { createThumbnailQueue } from '../src/main/services/thumbnail-queue';
import { createThumbnailService } from '../src/main/services/thumbnail';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
let base: string;
let source: string;
let preview: Buffer;
let extracted: string;
let orientationOutput: string;
let orientationError = false;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'raw-orientation-'));
  source = path.join(base, 'camera.RW2');
  await fs.writeFile(source, 'original raw bytes');
  preview = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#c83232' } }).jpeg().toBuffer();
  orientationOutput = 'Exif.Image.Orientation                       6\n';
  orientationError = false;
  vi.mocked(execFile).mockReset().mockImplementation(((program: string, args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    expect(program).toBe('/usr/bin/exiv2');
    expect(args.at(-1)).toBe(source);
    if (args.includes('-ep')) {
      extracted = args[args.indexOf('-l') + 1];
      void fs.writeFile(path.join(extracted, 'camera-preview1.jpg'), preview).then(() => callback(null, '', ''), (error) => callback(error, '', ''));
    } else {
      expect(args).toContain('-Pkv');
      callback(orientationError ? new Error('metadata temporarily unreadable') : null, orientationOutput, '');
    }
    return {};
  }) as never);
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });

test.each([
  ['Exif.Image.Orientation                       6\n', 80, 120],
  ['Exif.PanasonicRaw.Orientation                8\n', 80, 120],
  ['Exif.Image.Orientation                       99\n', 120, 80],
  ['Exif.PanasonicRaw.Orientation                8\nExif.Image.Orientation                       1\n', 120, 80],
] as const)('RAW extraction carries available parent orientation into rendering: %s', async (output, width, height) => {
  orientationOutput = output;
  const before = await fs.stat(source);
  const service = createThumbnailService({ cache: createThumbnailCache(path.join(base, 'cache')), queue: createThumbnailQueue(2) });
  const result = await service.getThumbnail(source, 256);
  expect(result).toMatchObject({ source: 'embedded-preview', width, height });
  expect(result.dataUrl).toContain('base64');
  await expect(fs.access(extracted)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(source, 'utf8')).toBe('original raw bytes');
  const after = await fs.stat(source);
  expect([after.ino, after.mtimeMs, after.ctimeMs]).toEqual([before.ino, before.mtimeMs, before.ctimeMs]);
  await service.getThumbnail(source, 256);
  expect(execFile).toHaveBeenCalledTimes(2);
});

test('parent orientation read failure preserves the available embedded preview', async () => {
  orientationError = true;
  const service = createThumbnailService({ cache: createThumbnailCache(path.join(base, 'cache')), queue: createThumbnailQueue(1) });
  expect(await service.getThumbnail(source, 256)).toMatchObject({ source: 'embedded-preview', width: 120, height: 80 });
});

test('an embedded JPEG with its own tag avoids the extra parent metadata process', async () => {
  preview = await sharp(preview).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const service = createThumbnailService({ cache: createThumbnailCache(path.join(base, 'cache')), queue: createThumbnailQueue(1) });
  expect(await service.getThumbnail(source, 256)).toMatchObject({ source: 'embedded-preview', width: 80, height: 120 });
  expect(execFile).toHaveBeenCalledOnce();
});
