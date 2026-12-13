import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { scanDuplicates } from '../src/main/services/duplicates';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, createReadStream: vi.fn(actual.createReadStream) };
});

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.mocked(createReadStream).mockClear();
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    fs.rm(directory, { recursive: true, force: true }),
  ));
});

test('same-size JPEGs with different content do not need full-file hashes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-prefix-'));
  temporaryDirectories.push(root);
  const files = Array.from({ length: 1000 }, (_, index) => index);
  for (let start = 0; start < files.length; start += 32) {
    await Promise.all(files.slice(start, start + 32).map(async (index) => {
      const contents = Buffer.alloc(128 * 1024, 0x42);
      contents.writeUInt32BE(index, 0);
      await fs.writeFile(path.join(root, `${index}.jpg`), contents);
    }));
  }

  const result = await scanDuplicates({ root, extensions: ['JPG'], includeHidden: false });
  expect(result.scannedFiles).toBe(1000);
  expect(result.groups).toEqual([]);
  expect(vi.mocked(createReadStream).mock.calls.length).toBe(0);
});

test('a shared prefix is never treated as proof of equality', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-suffix-'));
  temporaryDirectories.push(root);
  const shared = Buffer.alloc(64 * 1024, 0x42);
  await fs.writeFile(path.join(root, 'a.jpg'), Buffer.concat([shared, Buffer.from('one')]));
  await fs.writeFile(path.join(root, 'b.jpg'), Buffer.concat([shared, Buffer.from('two')]));

  const result = await scanDuplicates({ root, extensions: ['JPG'], includeHidden: false });
  expect(result.groups).toEqual([]);
  expect(vi.mocked(createReadStream).mock.calls.length).toBe(0);
});

test('larger candidate sets are grouped by complete SHA-256', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-full-hash-'));
  temporaryDirectories.push(root);
  const shared = Buffer.alloc(64 * 1024, 0x42);
  await Promise.all([
    fs.writeFile(path.join(root, 'a.jpg'), Buffer.concat([shared, Buffer.from('one')])),
    fs.writeFile(path.join(root, 'b.jpg'), Buffer.concat([shared, Buffer.from('one')])),
    fs.writeFile(path.join(root, 'c.jpg'), Buffer.concat([shared, Buffer.from('two')])),
  ]);

  const result = await scanDuplicates({ root, extensions: ['JPG'], includeHidden: false });
  expect(result.groups).toHaveLength(1);
  expect(result.groups[0].files.map((file) => file.name)).toEqual(['a.jpg', 'b.jpg']);
  expect(vi.mocked(createReadStream).mock.calls.length).toBe(3);
});

test('reports scan stages and distinguishes attached, ambiguous, and absent sidecars', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-sidecars-'));
  temporaryDirectories.push(root);
  const content = Buffer.alloc(128 * 1024, 0x42);
  await Promise.all(['a', 'b', 'c'].map((name) => fs.mkdir(path.join(root, name))));
  await Promise.all([
    fs.writeFile(path.join(root, 'a', 'a.jpg'), content),
    fs.writeFile(path.join(root, 'a', 'a.jpg.xmp'), 'sidecar'),
    fs.writeFile(path.join(root, 'b', 'b.jpg'), content),
    fs.writeFile(path.join(root, 'b', 'b.png'), 'unrelated'),
    fs.writeFile(path.join(root, 'b', 'b.xmp'), 'ambiguous'),
    fs.writeFile(path.join(root, 'c', 'c.jpg'), content),
  ]);
  const progress: Array<{ stage: string; completed: number; total: number | null }> = [];

  const result = await scanDuplicates(
    { root, extensions: ['JPG'], includeHidden: false, sidecarExtensions: ['XMP'] },
    undefined,
    (event) => progress.push(event),
  );

  expect(result.groups).toHaveLength(1);
  const files = new Map(result.groups[0].files.map((file) => [file.name, file]));
  expect(files.get('a.jpg')?.sidecars.map((sidecar) => sidecar.name)).toEqual(['a.jpg.xmp']);
  expect(files.get('b.jpg')?.possibleSidecars.map((sidecar) => sidecar.name)).toEqual(['b.xmp']);
  expect(files.get('c.jpg')?.sidecars).toEqual([]);
  expect(files.get('c.jpg')?.possibleSidecars).toEqual([]);
  expect(progress).toContainEqual({ stage: 'listing', completed: 6, total: 6 });
  expect(progress).toContainEqual({ stage: 'fingerprinting', completed: 3, total: 3 });
  expect(progress).toContainEqual(expect.objectContaining({ stage: 'hashing', completed: 3, total: 3, bytesRead: content.length * 3, totalBytes: content.length * 3 }));
  expect(progress.at(-1)).toEqual({ stage: 'finalizing', completed: 0, total: null });
});

test('an aborted duplicate scan does not publish a completed result', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-abort-'));
  temporaryDirectories.push(root);
  await fs.writeFile(path.join(root, 'a.jpg'), 'same');
  await fs.writeFile(path.join(root, 'b.jpg'), 'same');
  const controller = new AbortController();
  controller.abort();

  await expect(scanDuplicates(
    { root, extensions: ['JPG'], includeHidden: false },
    controller.signal,
  )).rejects.toMatchObject({ name: 'AbortError' });
});

test('an abort during full hashing stops without returning partial groups', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-hash-abort-'));
  temporaryDirectories.push(root);
  await Promise.all(['a', 'b', 'c'].map((name) =>
    fs.writeFile(path.join(root, `${name}.jpg`), Buffer.alloc(128 * 1024, 0x42)),
  ));
  const controller = new AbortController();
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  vi.mocked(createReadStream).mockImplementationOnce((filePath, options) => {
    controller.abort();
    return actual.createReadStream(filePath, options);
  });

  await expect(scanDuplicates(
    { root, extensions: ['JPG'], includeHidden: false },
    controller.signal,
  )).rejects.toMatchObject({ name: 'AbortError' });
});

test('full hashing reports monotonic aggregate bytes before the first file finishes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-hash-bytes-')); temporaryDirectories.push(root);
  const content = Buffer.alloc(1024 * 1024, 7);
  await Promise.all(['a', 'b', 'c'].map(name => fs.writeFile(path.join(root, `${name}.jpg`), content)));
  const events: Array<Omit<import('../src/shared/contracts').DuplicateScanProgress, 'scanId'>> = [];
  const result = await scanDuplicates({ root, extensions: ['JPG'], includeHidden: false }, undefined, progress => events.push(progress));
  const hashing = events.filter(event => event.stage === 'hashing');
  expect(result.groups).toHaveLength(1);
  expect(hashing.some(event => event.completed === 0 && event.bytesRead! > 0 && event.bytesRead! < event.totalBytes!)).toBe(true);
  expect(hashing.at(-1)).toMatchObject({ completed: 3, bytesRead: content.length * 3, totalBytes: content.length * 3, currentPath: expect.stringContaining(root) });
  expect(hashing.every((event, index) => index === 0 || event.bytesRead! >= hashing[index - 1].bytesRead!)).toBe(true);
  expect(events.at(-1)).not.toHaveProperty('bytesRead');
});

test('pair progress includes the differing block and does not pretend unread tails were read', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-pair-bytes-')); temporaryDirectories.push(root);
  const left = Buffer.alloc(3 * 1024 * 1024, 8), right = Buffer.from(left); right[128 * 1024] = 9;
  await fs.writeFile(path.join(root, 'a.jpg'), left); await fs.writeFile(path.join(root, 'b.jpg'), right);
  const events: Array<Omit<import('../src/shared/contracts').DuplicateScanProgress, 'scanId'>> = [];
  const result = await scanDuplicates({ root, extensions: ['JPG'], includeHidden: false }, undefined, progress => events.push(progress));
  const comparing = events.filter(event => event.stage === 'comparing');
  expect(result.groups).toHaveLength(0);
  expect(comparing.some(event => event.completed === 0 && event.bytesRead === 2 * 1024 * 1024)).toBe(true);
  expect(comparing.at(-1)).toMatchObject({ completed: 1, bytesRead: 2 * 1024 * 1024, totalBytes: 6 * 1024 * 1024 });
});

test('cancelling after a hashing byte update aborts streams and publishes no later progress or groups', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'duplicate-bytes-cancel-')); temporaryDirectories.push(root);
  await Promise.all(['a', 'b', 'c'].map(name => fs.writeFile(path.join(root, `${name}.jpg`), Buffer.alloc(1024 * 1024, 3))));
  const controller = new AbortController(); let updatesAfterCancel = 0, cancelAt = 0;
  await expect(scanDuplicates({ root, extensions: ['JPG'], includeHidden: false }, controller.signal, progress => {
    if (controller.signal.aborted) updatesAfterCancel++;
    if (progress.stage === 'hashing' && progress.bytesRead) { cancelAt = progress.bytesRead; controller.abort(); }
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelAt).toBeGreaterThan(0); expect(updatesAfterCancel).toBe(0);
});
