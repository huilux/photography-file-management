import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getMediaMetadata } from '../src/main/services/metadata';
import { identityFromStats } from '../src/main/services/filesystem';

const tool = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: tool.read }) };
});
let directory: string;
const date = new Date('2024-01-02T03:04:05.000Z');
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'metadata-observation-'));
  tool.read.mockReset().mockResolvedValue({ stdout: 'Exif.Image.Model Ascii 10 Old camera\n', stderr: '' });
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(directory, { recursive: true, force: true }); });
async function fixture(extension = 'JPG') {
  const filePath = path.join(directory, `sample.${extension}`);
  await fs.writeFile(filePath, 'old-photo'); await fs.utimes(filePath, date, date);
  return filePath;
}
function pauseTool(extension = 'JPG') {
  let enter!: () => void; let release!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  tool.read.mockImplementationOnce(async () => { enter(); await gate; return {
    stdout: extension === 'MP4' ? JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'old-codec' }] }) : 'Exif.Image.Model Ascii 10 Old camera\n', stderr: '',
  }; });
  return { entered, release };
}

test('stable metadata includes the exact filesystem observation and keeps the source intact', async () => {
  const filePath = await fixture(); const before = await fs.lstat(filePath);
  const metadata = await getMediaMetadata(filePath);
  expect(metadata).toMatchObject({ source: 'exiv2', fileInfo: {
    size: before.size, mtimeMs: before.mtimeMs, ctimeMs: before.ctimeMs, identity: identityFromStats(before),
  } });
  expect(metadata.summary.some((field) => field.value === 'Old camera')).toBe(true);
  expect(metadata.warning).toBeUndefined();
  const after = await fs.lstat(filePath);
  expect([after.ino, after.mtimeMs, after.ctimeMs, after.mode]).toEqual([before.ino, before.mtimeMs, before.ctimeMs, before.mode]);
  expect(await fs.readFile(filePath, 'utf8')).toBe('old-photo');
});

test.each(['JPG', 'RW2', 'MP4'])('an in-place %s edit preserving size and mtime discards mixed metadata', async (extension) => {
  const filePath = await fixture(extension); const before = await fs.lstat(filePath); const gate = pauseTool(extension);
  const reading = getMediaMetadata(filePath); await gate.entered;
  await fs.writeFile(filePath, 'new-photo'); await fs.utimes(filePath, date, date);
  const current = await fs.lstat(filePath);
  expect(identityFromStats(current)).toEqual(identityFromStats(before));
  expect(current.ctimeMs).not.toBe(before.ctimeMs);
  gate.release(); const metadata = await reading;
  expect(metadata.source).toBe('filesystem');
  expect(metadata.warning).toContain('读取期间');
  expect(metadata.fields.some((field) => field.value.includes('Old camera') || field.value.includes('old-codec'))).toBe(false);
  expect(metadata).toMatchObject({ fileInfo: { ctimeMs: current.ctimeMs } });
});

test('replacing the source while a tool reads discards the previous file metadata', async () => {
  const filePath = await fixture(); const before = await fs.lstat(filePath); const gate = pauseTool();
  const reading = getMediaMetadata(filePath); await gate.entered;
  const replacement = path.join(directory, 'replacement'); await fs.writeFile(replacement, 'new-photo'); await fs.utimes(replacement, date, date);
  await fs.rename(replacement, filePath); const current = await fs.lstat(filePath);
  expect(current.ino).not.toBe(before.ino); gate.release();
  const metadata = await reading;
  expect(metadata.warning).toContain('读取期间');
  expect(metadata.summary.some((field) => field.value === 'Old camera')).toBe(false);
  expect(metadata).toMatchObject({ fileInfo: { identity: identityFromStats(current) } });
});

test.each(['removed', 'symlink'] as const)('source becoming %s during metadata reading cannot publish old results', async (change) => {
  const filePath = await fixture(); const gate = pauseTool(); const reading = getMediaMetadata(filePath); await gate.entered;
  await fs.rm(filePath);
  if (change === 'symlink') { const target = path.join(directory, 'outside.JPG'); await fs.writeFile(target, 'other file'); await fs.symlink(target, filePath); }
  const rejected = expect(reading).rejects.toThrow('读取期间'); gate.release(); await rejected;
});

test('tool failure still returns current file properties while generic files need no external tool', async () => {
  const filePath = await fixture(); tool.read.mockRejectedValueOnce(new Error('tool unavailable'));
  const metadata = await getMediaMetadata(filePath); const current = await fs.lstat(filePath);
  expect(metadata.warning).toContain('tool unavailable');
  expect(metadata).toMatchObject({ fileInfo: { size: current.size, mtimeMs: current.mtimeMs, identity: identityFromStats(current) } });
  const text = await fixture('TXT');
  expect(await getMediaMetadata(text)).toMatchObject({ source: 'filesystem', fileInfo: { size: 9 } });
  expect(tool.read).toHaveBeenCalledTimes(1);
});

test('an aborted metadata read forwards cancellation to the tool and does not return a fallback as success', async () => {
  const filePath = await fixture(); const controller = new AbortController();
  let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
  tool.read.mockImplementationOnce((_executable, _args, options) => new Promise((_resolve, reject) => {
    expect(options.signal).toBe(controller.signal); entered();
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }));
  const pending = getMediaMetadata(filePath, controller.signal); await started; controller.abort(new Error('cancel metadata'));
  await expect(pending).rejects.toThrow('cancel metadata');
});

test.each(['container', 'stream'] as const)('video %s creation time is available to the shared capture parser', async (source) => {
  const filePath = await fixture('MP4');
  const tags = { creation_time: '2026-11-06T04:00:00.250000Z' };
  tool.read.mockResolvedValueOnce({ stdout: JSON.stringify({ streams: [{ codec_type: 'video', ...(source === 'stream' ? { tags } : {}) }],
    format: source === 'container' ? { tags } : {} }), stderr: '' });
  const result = await getMediaMetadata(filePath);
  expect(result.summary).toContainEqual({ group: '视频', label: '拍摄时间', value: tags.creation_time });
});
