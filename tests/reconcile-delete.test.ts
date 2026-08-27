import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  deleteReconcileFiles,
} from '../src/main/services/reconcile';

const temporaryDirectories: string[] = [];

async function makeTemporaryDirectory(label: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `photography-reconcile-delete-${label}-`));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeFixture(
  directory: string,
  fileName: string,
  contents = fileName,
): Promise<string> {
  const filePath = path.join(directory, fileName);
  await fs.writeFile(filePath, contents);
  return filePath;
}

async function createTrashSpy() {
  const trashed: string[] = [];
  return {
    trashed,
    trashFile: async (filePath: string) => {
      trashed.push(filePath);
      await fs.rm(filePath);
    },
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('deleteReconcileFiles', () => {
  test('删除媒体文件时把同名主体的附属文件一并移入回收站', async () => {
    const directoryA = await makeTemporaryDirectory('a');
    const directoryB = await makeTemporaryDirectory('b');
    const media = await writeFixture(directoryA, 'PANA2392.JPG');
    const exactSidecar = await writeFixture(directoryA, 'PANA2392.JPG.xmp');
    const stemSidecar = await writeFixture(directoryA, 'PANA2392.xmp');
    const keptB = await writeFixture(directoryB, 'PANA2392.RW2');
    const keeperSpy = await createTrashSpy();

    const result = await deleteReconcileFiles(
      {
        directoryA,
        directoryB,
        paths: [media],
        sidecarExtensions: ['XMP'],
      },
      keeperSpy.trashFile,
    );

    expect(result.failures).toEqual([]);
    expect(result.deletedPaths).toEqual([media, exactSidecar, stemSidecar]);
    expect(keeperSpy.trashed[0]).toBe(media);
    await expect(fs.access(media)).rejects.toThrow();
    await expect(fs.access(exactSidecar)).rejects.toThrow();
    await expect(fs.access(stemSidecar)).rejects.toThrow();
    await expect(fs.access(keptB)).resolves.toBeUndefined();
  });

  test('同一批次内的重复路径只处理一次', async () => {
    const directoryA = await makeTemporaryDirectory('dedupe-a');
    const directoryB = await makeTemporaryDirectory('dedupe-b');
    const media = await writeFixture(directoryA, 'IMG_001.JPG');
    const spy = await createTrashSpy();

    const result = await deleteReconcileFiles(
      {
        directoryA,
        directoryB,
        paths: [media, media],
        sidecarExtensions: [],
      },
      spy.trashFile,
    );

    expect(result.deletedPaths).toEqual([media]);
    expect(result.failures).toEqual([]);
    expect(spy.trashed).toEqual([media]);
  });

  test('不在两个对账目录中的路径被拒绝且不影响其余处理', async () => {
    const directoryA = await makeTemporaryDirectory('guard-a');
    const directoryB = await makeTemporaryDirectory('guard-b');
    const elsewhere = await makeTemporaryDirectory('elsewhere');
    const outside = await writeFixture(elsewhere, 'OUTSIDE.JPG');
    const inside = await writeFixture(directoryA, 'INSIDE.JPG');
    const spy = await createTrashSpy();

    const result = await deleteReconcileFiles(
      {
        directoryA,
        directoryB,
        paths: [outside, inside],
        sidecarExtensions: [],
      },
      spy.trashFile,
    );

    expect(result.failures).toEqual([
      { path: outside, reason: expect.stringContaining('不在') },
    ]);
    expect(result.deletedPaths).toEqual([inside]);
    await expect(fs.access(outside)).resolves.toBeUndefined();
  });

  test('附属文件作为显式目标时只删除其自身，不牵连同主体媒体文件', async () => {
    const directoryA = await makeTemporaryDirectory('sidecar-target-a');
    const directoryB = await makeTemporaryDirectory('sidecar-target-b');
    const sidecar = await writeFixture(directoryA, 'PANA2392.xmp');
    const rawKept = await writeFixture(directoryA, 'PANA2392.RW2');
    const spy = await createTrashSpy();

    const result = await deleteReconcileFiles(
      {
        directoryA,
        directoryB,
        paths: [sidecar],
        sidecarExtensions: ['XMP'],
      },
      spy.trashFile,
    );

    expect(result.deletedPaths).toEqual([sidecar]);
    expect(result.failures).toEqual([]);
    await expect(fs.access(rawKept)).resolves.toBeUndefined();
  });

  test('单个文件回收失败时记录原因并继续处理其余文件', async () => {
    const directoryA = await makeTemporaryDirectory('partial-a');
    const directoryB = await makeTemporaryDirectory('partial-b');
    const missing = path.join(directoryA, 'GONE.JPG');
    const present = await writeFixture(directoryA, 'KEEP2.JPG');
    const other = await writeFixture(directoryB, 'OTHER.RW2');
    const spy = await createTrashSpy();

    const result = await deleteReconcileFiles(
      {
        directoryA,
        directoryB,
        paths: [missing, present, other],
        sidecarExtensions: [],
      },
      spy.trashFile,
    );

    expect(result.deletedPaths).toEqual([present, other]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.path).toBe(missing);
    expect(spy.trashed).toEqual([missing, present, other]);
  });
});
