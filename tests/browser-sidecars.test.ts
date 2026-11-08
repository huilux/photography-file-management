import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { listDirectory } from '../src/main/services/browser';
import { matchSidecars } from '../src/main/services/sidecars';
import { readDirectFiles } from '../src/main/services/filesystem';
let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-browser-sidecars-')); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
async function fixture(names: string[]) { for (const name of names) await fs.writeFile(path.join(root, name), 'fixture'); }

test('browsing shares RAW preference, exact names and versioned XMP ownership with classification and cleanup', async () => {
  await fixture(['PHOTO.JPG', 'PHOTO.RW2', 'PHOTO.xmp', 'PHOTO.JPG.xmp', 'PHOTO_01.RW2.xmp', 'orphan.xmp']);
  const result = await listDirectory(root, ['xmp']);
  const direct = await readDirectFiles(root, ['XMP']);
  const expected = matchSidecars(direct.files, ['XMP']);
  expect(result.files.map(file => file.name)).toEqual(['PHOTO.JPG', 'PHOTO.RW2']);
  expect(result.sidecarCount).toBe(4);
  for (const file of result.files) {
    expect(file.sidecars).toEqual((expected.attached.get(file.path) ?? []).map(item => item.path));
    expect(file.possibleSidecars).toEqual([]); expect(file.sidecarStatus).toBe('complete');
  }
  expect(result.files[0].sidecars.map(file => path.basename(file))).toEqual(['PHOTO.JPG.xmp']);
  expect(result.files[1].sidecars.map(file => path.basename(file))).toEqual(['PHOTO_01.RW2.xmp', 'PHOTO.xmp']);
});

test('current-level counts include orphan and ambiguous sidecars once and exclude descendants and symlinks', async () => {
  await fixture(['A.JPG', 'A.PNG', 'A.xmp', 'orphan.xmp', '.hidden.xmp', 'README.TXT']);
  await fs.mkdir(path.join(root, 'child'));
  await fs.mkdir(path.join(root, 'empty'));
  await fs.writeFile(path.join(root, 'child', 'nested.xmp'), 'descendant');
  await fs.symlink('A.xmp', path.join(root, 'linked.xmp'));
  await fs.symlink('child', path.join(root, 'linked-folder'));
  const result = await listDirectory(root, ['XMP']);
  expect(result.directories.map(folder => folder.name)).toEqual(['child', 'empty']);
  expect(result.files).toHaveLength(3);
  expect(result.sidecarCount).toBe(3);
  const withoutSidecarRules = await listDirectory(root, []);
  expect(withoutSidecarRules.files).toHaveLength(6);
  expect(withoutSidecarRules.sidecarCount).toBe(0);
});

test('same-stem and versioned ambiguities are candidates instead of definite attachments', async () => {
  await fixture(['A.JPG', 'A.PNG', 'A.xmp', 'B.RW2', 'B_01.RW2', 'B_01.RW2.xmp']);
  const result = await listDirectory(root, ['XMP']);
  expect(result.files.every(file => file.sidecars.length === 0 && file.possibleSidecars?.length === 1)).toBe(true);
  expect(result.files.find(file => file.name === 'A.JPG')?.possibleSidecars).toEqual([path.join(root, 'A.xmp')]);
  expect(result.files.find(file => file.name === 'B.RW2')?.possibleSidecars).toEqual([path.join(root, 'B_01.RW2.xmp')]);
});

test.each(['PHOTO.RW2', 'PHOTO.xmp'])('a failed observation of %s never promotes an uncertain attachment to a definite owner', async failed => {
  await fixture(['PHOTO.JPG', 'PHOTO.RW2', 'PHOTO.xmp', 'PHOTO_01.RW2.xmp']);
  const stat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => {
    if (target === path.join(root, failed)) throw new Error('EACCES: controlled failure');
    return stat(target);
  }) as typeof fs.lstat);
  const result = await listDirectory(root, ['XMP']);
  expect(result.warnings).toContainEqual(expect.objectContaining({ path: path.join(root, failed) }));
  expect(result.sidecarCount).toBe(failed === 'PHOTO.xmp' ? 1 : 2);
  expect(result.files.every(file => file.sidecarStatus === 'incomplete' && file.sidecars.length === 0)).toBe(true);
  const candidate = result.files.find(file => file.name === (failed === 'PHOTO.RW2' ? 'PHOTO.JPG' : 'PHOTO.RW2'))!;
  expect(candidate.possibleSidecars).toContain(path.join(root, failed === 'PHOTO.RW2' ? 'PHOTO.xmp' : 'PHOTO_01.RW2.xmp'));
});

test('a sidecar changed to a symlink before its stat is excluded and its target stays intact', async () => {
  await fixture(['PHOTO.RW2', 'PHOTO.xmp', 'target.txt']);
  const stat = fs.lstat.bind(fs); const sidecar = path.join(root, 'PHOTO.xmp');
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => {
    if (target === sidecar) { await fs.rm(sidecar); await fs.symlink('target.txt', sidecar); }
    return stat(target);
  }) as typeof fs.lstat);
  const result = await listDirectory(root, ['XMP']);
  expect(result.files.find(file => file.name === 'PHOTO.RW2')?.sidecars).toEqual([]);
  expect(result.sidecarCount).toBe(0);
  expect(await fs.readFile(path.join(root, 'target.txt'), 'utf8')).toBe('fixture');
});

test('sidecar attribute reads honor cancellation instead of publishing partial ownership', async () => {
  await fixture(['PHOTO.RW2', 'PHOTO.xmp']); const controller = new AbortController();
  const stat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => {
    const observed = await stat(target);
    if (target.endsWith('PHOTO.xmp')) controller.abort(new Error('cancel fixture'));
    return observed;
  }) as typeof fs.lstat);
  await expect(listDirectory(root, ['XMP'], controller.signal)).rejects.toThrow('cancel fixture');
});
