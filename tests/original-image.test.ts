import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { OriginalImageService } from '../src/main/services/original-image';
import { descriptorFromStats } from '../src/main/services/filesystem';
import type { VideoPlaybackRequest } from '../src/shared/contracts';
let root: string, file: string, source: VideoPlaybackRequest, service: OriginalImageService;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'original-image-')); file = path.join(root, 'photo.JPG');
  await fs.writeFile(file, '0123456789');
  source = descriptorFromStats(file, await fs.lstat(file)); service = new OriginalImageService();
});
afterEach(async () => { service.clear(); await fs.rm(root, { recursive: true, force: true }); });
const request = (url: string, range?: string, method = 'GET') => new Request(url, { method, headers: range ? { range } : {} });

test('streams exact bytes read-only with a path-free temporary URL and HEAD metadata', async () => {
  const before = await fs.lstat(file); const url = await service.open(source);
  expect(url).toMatch(/^photo-original:\/\/image\/[\da-f-]{36}$/u); expect(url).not.toContain(file);
  const response = await service.respond(request(url)); expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/jpeg'); expect(await response.text()).toBe('0123456789');
  const head = await service.respond(request(url, undefined, 'HEAD')); expect(head.headers.get('content-length')).toBe('10'); expect(await head.text()).toBe('');
  const after = await fs.lstat(file);
  for (const key of ['size', 'mtimeMs', 'ctimeMs', 'ino', 'dev', 'mode', 'uid', 'gid'] as const) expect(after[key]).toBe(before[key]);
});
test.each([['bytes=2-4', '234', 'bytes 2-4/10'], ['bytes=7-', '789', 'bytes 7-9/10'], ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=8-99', '89', 'bytes 8-9/10']])('supports seeking range %s', async (range, bytes, header) => {
  const response = await service.respond(request(await service.open(source), range));
  expect(response.status).toBe(206); expect(response.headers.get('content-range')).toBe(header); expect(await response.text()).toBe(bytes);
});
test.each(['bytes=10-', 'bytes=5-2', 'bytes=-0', 'bytes=0-1,4-5', 'bytes=9007199254740992-', 'invalid'])('rejects invalid range %s', async (range) => {
  const response = await service.respond(request(await service.open(source), range)); expect(response.status).toBe(416); expect(response.headers.get('content-range')).toBe('bytes */10');
});
test('rejects unknown/released URLs and write methods', async () => {
  const url = await service.open(source);
  for (const value of [url + '?path=' + file, 'photo-original://image/../../../etc/passwd', 'file://' + file]) expect((await service.respond(request(value))).status).toBe(410);
  expect((await service.respond(request(url, undefined, 'POST'))).status).toBe(405);
  service.release(url); expect((await service.respond(request(url))).status).toBe(410);
});
test('rejects a changed identity, symlink, directory or non-image source', async () => {
  await expect(service.open({ ...source, identity: { ...source.identity, ino: source.identity.ino + 1 } })).rejects.toThrow('变化');
  const link = path.join(root, 'link.JPG'); await fs.symlink(file, link); await expect(service.open({ ...source, path: link })).rejects.toThrow();
  const dir = path.join(root, 'folder.JPG'); await fs.mkdir(dir); await expect(service.open({ ...source, path: dir })).rejects.toThrow();
  await expect(service.open({ ...source, path: file + '.txt' })).rejects.toThrow('格式');
});
test('revalidates opened descriptors for every range after replacement or same-size in-place editing', async () => {
  const url = await service.open(source);
  await fs.rename(file, file + '.old'); await fs.writeFile(file, 'abcdefghij');
  expect((await service.respond(request(url))).status).toBe(410);
  source = descriptorFromStats(file, await fs.lstat(file)); const next = await service.open(source);
  await fs.writeFile(file, 'klmnopqrst'); await fs.utimes(file, new Date(), new Date(source.identity.mtimeMs));
  expect((await service.respond(request(next))).status).toBe(410);
});
test('clear invalidates both existing leases and acquisitions still opening', async () => {
  const url = await service.open(source); const pending = service.open(source); service.clear();
  await expect(pending).rejects.toThrow('关闭'); expect((await service.respond(request(url))).status).toBe(410);
});
test('bounds live leases and closes an active response when released', async () => {
  const oldest = await service.open(source); for (let i = 0; i < 8; i++) await service.open(source);
  expect((await service.respond(request(oldest))).status).toBe(410);
  const url = await service.open(source); const response = await service.respond(request(url)); service.release(url);
  await expect(response.text()).rejects.toThrow();
});


test('revoking a cleanup group releases only its media leases', async () => {
  const other = path.join(root, 'other.JPG'); await fs.copyFile(file, other);
  const affected = await service.open(source);
  const retained = await service.open(descriptorFromStats(other, await fs.lstat(other)));
  service.revokePaths(new Set([file]));
  expect((await service.respond(request(affected))).status).toBe(410);
  expect(await (await service.respond(request(retained))).text()).toBe('0123456789');
});
