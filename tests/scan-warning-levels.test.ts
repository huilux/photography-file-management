import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { scanSourceFolders } from '../src/main/services/scan';
import { isIncompleteScanWarning } from '../src/shared/scan-warnings';
let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-scan-warning-')); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });

test('policy skips are explicit while an unreadable subtree remains incomplete', async () => {
  await fs.writeFile(path.join(root, 'photo.JPG'), 'fixture');
  await fs.symlink('photo.JPG', path.join(root, 'alias.JPG'));
  const child = path.join(root, 'unreadable'); await fs.mkdir(child);
  const read = fs.readdir.bind(fs);
  vi.spyOn(fs, 'readdir').mockImplementation((async (directory: string, options: unknown) => {
    if (directory === child) throw new Error('EACCES: controlled unreadable subtree');
    return read(directory, options as { withFileTypes: true });
  }) as typeof fs.readdir);
  const result = await scanSourceFolders({ root });
  expect(result.rootExtensions).toEqual([{ extension: 'JPG', count: 1 }]);
  expect(result.warnings).toContainEqual({ path: path.join(root, 'alias.JPG'), reason: '已跳过符号链接', code: 'symlink-skipped' });
  expect(result.warnings.filter(isIncompleteScanWarning)).toEqual([{ path: child, reason: 'EACCES: controlled unreadable subtree', code: 'unreadable' }]);
});

test('known special entries are skips; a regular file changing type is incomplete', async () => {
  const file = path.join(root, 'changed.JPG'); await fs.writeFile(file, 'fixture');
  const rootStats = await fs.lstat(root); const stat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => target === file ? rootStats : stat(target)) as typeof fs.lstat);
  const read = fs.readdir.bind(fs);
  vi.spyOn(fs, 'readdir').mockImplementation((async (directory: string, options: unknown) => [
    ...await read(directory, options as { withFileTypes: true }),
    { name: 'pipe', isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false } as unknown as Dirent,
  ]) as typeof fs.readdir);
  const result = await scanSourceFolders({ root });
  expect(result.warnings).toContainEqual({ path: path.join(root, 'pipe'), reason: '已跳过特殊文件', code: 'special-file-skipped' });
  expect(result.warnings.filter(isIncompleteScanWarning)).toEqual([{ path: file, reason: '文件类型在扫描期间发生变化，请重新扫描', code: 'unreadable' }]);
  expect(isIncompleteScanWarning({ path: '/legacy', reason: '已跳过符号链接' })).toBe(true);
});

test('a queued directory that becomes a symlink is omitted from the restorable tree', async () => {
  const child = path.join(root, 'changed'); await fs.mkdir(child);
  const alias = path.join(root, 'alias'); await fs.symlink('changed', alias);
  const linkStats = await fs.lstat(alias); const stat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => target === child ? linkStats : stat(target)) as typeof fs.lstat);
  const result = await scanSourceFolders({ root });
  expect(result.topLevelFolders).toEqual([]);
  expect(result.warnings.every(warning => warning.code === 'symlink-skipped')).toBe(true);
});
