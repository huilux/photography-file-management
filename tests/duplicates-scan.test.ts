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
