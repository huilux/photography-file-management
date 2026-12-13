import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES, PreferencesStore } from '../src/main/services/preferences';
import { normalizeExtensionList } from '../src/shared/media-formats';

const persistedDefaults = { ...DEFAULT_PREFERENCES, sidecarExtensions: normalizeExtensionList(DEFAULT_PREFERENCES.sidecarExtensions) };

let base: string;
let store: PreferencesStore;
beforeEach(async () => { base = await fs.mkdtemp(path.join(os.tmpdir(), 'preferences-recovery-')); store = new PreferencesStore(base); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(base, { recursive: true, force: true }); });

test.each(['{broken', '{"lastWorkspace":"unknown"}'])('corrupt preferences are backed up byte for byte before reset: %s', async (contents) => {
  await fs.writeFile(store.filePath, contents);
  const safetyRecord = path.join(base, 'classification-recovery.json');
  const undoRecord = path.join(base, 'classification-undo.json');
  const photo = path.join(base, 'keep.JPG');
  await Promise.all([safetyRecord, undoRecord, photo].map((file) => fs.writeFile(file, 'keep exactly')));
  expect(await store.getRecoverySummary()).toMatchObject({ required: true, path: store.filePath, canReset: true });
  expect(await fs.readFile(store.filePath, 'utf8')).toBe(contents);
  const result = await store.resetCorrupted();
  expect(result.preferences).toEqual(DEFAULT_PREFERENCES);
  expect(await fs.readFile(result.backupPath, 'utf8')).toBe(contents);
  expect((await fs.stat(result.backupPath)).mode & 0o777).toBe(0o600);
  expect(await store.get()).toEqual(persistedDefaults);
  for (const file of [safetyRecord, undoRecord, photo]) expect(await fs.readFile(file, 'utf8')).toBe('keep exactly');
});

test('a repaired valid settings file cannot be erased by a stale reset request', async () => {
  await store.update({ theme: 'light', lastWorkspace: 'browser' });
  const before = await fs.readFile(store.filePath, 'utf8');
  await expect(store.resetCorrupted()).rejects.toThrow(/已可读取/u);
  expect(await fs.readFile(store.filePath, 'utf8')).toBe(before);
  expect((await fs.readdir(base)).filter((name) => name.startsWith('preferences.backup-'))).toEqual([]);
});

test('symbolic settings paths never reset or modify their referent', async () => {
  const target = path.join(base, 'other.json');
  await fs.writeFile(target, 'other malformed data');
  await fs.symlink(target, store.filePath);
  expect(await store.getRecoverySummary()).toMatchObject({ required: true, canReset: false });
  await expect(store.resetCorrupted()).rejects.toThrow();
  expect((await fs.lstat(store.filePath)).isSymbolicLink()).toBe(true);
  expect(await fs.readFile(target, 'utf8')).toBe('other malformed data');
});

test('backup write failure leaves the original settings untouched', async () => {
  await fs.writeFile(store.filePath, '{broken');
  const realOpen = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    if (String(args[0]).includes('preferences.backup-')) throw new Error('backup permission denied');
    return realOpen(...args);
  });
  await expect(store.resetCorrupted()).rejects.toThrow('backup permission denied');
  expect(await fs.readFile(store.filePath, 'utf8')).toBe('{broken');
});

test('external changes during backup prevent the defaults from replacing newer settings', async () => {
  await fs.writeFile(store.filePath, '{broken');
  const realOpen = fs.open.bind(fs);
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await realOpen(...args);
    if (String(args[0]).includes('preferences.backup-')) {
      const sync = handle.sync.bind(handle);
      vi.spyOn(handle, 'sync').mockImplementation(async () => {
        await sync();
        await fs.writeFile(store.filePath, '{newer external settings');
      });
    }
    return handle;
  });
  await expect(store.resetCorrupted()).rejects.toThrow(/变化/u);
  expect(await fs.readFile(store.filePath, 'utf8')).toBe('{newer external settings');
  const backups = (await fs.readdir(base)).filter((name) => name.startsWith('preferences.backup-'));
  expect(backups).toHaveLength(1);
  expect(await fs.readFile(path.join(base, backups[0]), 'utf8')).toBe('{broken');
});

test('concurrent reset requests keep one backup and cannot overwrite a successful reset', async () => {
  await fs.writeFile(store.filePath, '{broken');
  const outcomes = await Promise.allSettled([store.resetCorrupted(), store.resetCorrupted()]);
  expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.filter((item) => item.status === 'rejected')).toHaveLength(1);
  expect((await fs.readdir(base)).filter((name) => name.startsWith('preferences.backup-'))).toHaveLength(1);
  expect(await store.get()).toEqual(persistedDefaults);
});

test('valid symbolic settings and oversized files require manual inspection rather than silent defaults', async () => {
  const target = path.join(base, 'valid-settings.json');
  await fs.writeFile(target, JSON.stringify(DEFAULT_PREFERENCES));
  await fs.symlink(target, store.filePath);
  await expect(store.get()).rejects.toThrow(/普通文件/u);
  expect(await store.getRecoverySummary()).toMatchObject({ required: true, canReset: false });
  await fs.unlink(store.filePath);
  await fs.writeFile(store.filePath, ' '.repeat(1024 * 1024 + 1));
  await expect(store.get()).rejects.toThrow(/大小异常/u);
  expect(await store.getRecoverySummary()).toMatchObject({ required: true, canReset: false });
  await expect(store.resetCorrupted()).rejects.toThrow(/大小异常/u);
});

test('replacement failure retains a complete backup and the original settings', async () => {
  await fs.writeFile(store.filePath, '{broken');
  vi.spyOn(fs, 'rename').mockRejectedValue(new Error('defaults rename denied'));
  await expect(store.resetCorrupted()).rejects.toThrow(/defaults rename denied.*原设置备份/u);
  expect(await fs.readFile(store.filePath, 'utf8')).toBe('{broken');
  const names = await fs.readdir(base);
  expect(names.filter((name) => name.endsWith('.tmp'))).toHaveLength(0);
  const backups = names.filter((name) => name.startsWith('preferences.backup-'));
  expect(backups).toHaveLength(1);
  expect(await fs.readFile(path.join(base, backups[0]), 'utf8')).toBe('{broken');
});
