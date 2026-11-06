import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMetadataService } from '../src/main/services/metadata-service';
import type { MediaMetadata } from '../src/shared/contracts';
let root: string;
const value = (file: string, source = 'read'): MediaMetadata => ({ path: file, source: 'filesystem', summary: [], fields: [{ group: 'test', label: 'source', value: source }] });
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-metadata-service-')); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
async function file(name = 'photo.JPG') { const result = path.join(root, name); await fs.writeFile(result, 'photo'); return result; }
async function flush() { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); }

test('all readers share a four-task budget and cancelled queued work never starts extraction', async () => {
  const files = await Promise.all(Array.from({ length: 20 }, (_, i) => file(`${i}.JPG`)));
  const finishes: Array<() => void> = [];
  let active = 0, max = 0;
  const read = vi.fn((p: string) => new Promise<MediaMetadata>(resolve => { active++; max = Math.max(max, active); finishes.push(() => { active--; resolve(value(p)); }); }));
  const service = createMetadataService(read), controllers = files.map(() => new AbortController());
  const outcomes = Promise.allSettled(files.map((p, i) => service.get(p, controllers[i].signal)));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  for (const controller of controllers) controller.abort();
  finishes.splice(0).forEach(finish => finish()); await outcomes; await flush();
  expect(max).toBe(4); expect(read).toHaveBeenCalledTimes(4);
});

test('one cancelled consumer leaves shared extraction alive; the last one aborts it and a retry is fresh', async () => {
  const photo = await file(); let signal!: AbortSignal;
  const read = vi.fn((p: string, s?: AbortSignal) => new Promise<MediaMetadata>((_resolve, reject) => { signal = s!; s!.addEventListener('abort', () => reject(s!.reason), { once: true }); }));
  const service = createMetadataService(read), a = new AbortController(), b = new AbortController();
  const first = service.get(photo, a.signal), second = service.get(photo, b.signal);
  const outcomes = Promise.allSettled([first, second]);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1)); a.abort(); expect(signal.aborted).toBe(false);
  b.abort(); await outcomes; expect(signal.aborted).toBe(true);
  read.mockResolvedValueOnce(value(photo, 'retry'));
  expect((await service.get(photo)).fields[0].value).toBe('retry'); expect(read).toHaveBeenCalledTimes(2);
});

test('explicit refresh bypasses old work and later consumers share the refreshed observation', async () => {
  const photo = await file(), finishes: Array<(v: MediaMetadata) => void> = [];
  const observed = await fs.lstat(photo); vi.spyOn(fs, 'lstat').mockResolvedValue(observed);
  const read = vi.fn(() => new Promise<MediaMetadata>(resolve => { finishes.push(resolve); })); const service = createMetadataService(read);
  const old = service.get(photo); await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const refreshed = service.get(photo, undefined, true); await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const consumer = service.get(photo); await flush();
  finishes[0](value(photo, 'old')); await old;
  const another = service.get(photo); await flush(); expect(read).toHaveBeenCalledTimes(2);
  finishes[1](value(photo, 'new'));
  expect((await Promise.all([refreshed, consumer, another])).every(v => v.fields[0].value === 'new')).toBe(true);
});

test('a replaced file does not reuse an older observation at the same path', async () => {
  const photo = await file(); let finish!: (v: MediaMetadata) => void;
  const read = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(value(photo, 'new'));
  const service = createMetadataService(read); const old = service.get(photo);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const replacement = await file('replacement.JPG'); await fs.rename(replacement, photo);
  expect((await service.get(photo)).fields[0].value).toBe('new'); finish(value(photo, 'old')); await old;
  expect(read).toHaveBeenCalledTimes(2);
});
