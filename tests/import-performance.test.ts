import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  copyChunks,
  createProgressThrottler,
} from '../src/main/services/import-executor';
import {
  scanImportSource,
  type ImportScannerFs,
} from '../src/main/services/import-scanner';
import type {
  ImportScanEvent,
  ImportSourceFile,
  ImportSourceFolderNode,
} from '../src/shared/contracts';
import {
  buildGalleryRows,
  visibleGalleryRows,
} from '../src/renderer/lib/import-gallery';
import {
  createImportProjectionIndex,
  createImportSelectionIndex,
} from '../src/renderer/lib/import-selection';

const FOLDER_COUNT = 100;
const FILES_PER_FOLDER = 200;
const FILE_COUNT = FOLDER_COUNT * FILES_PER_FOLDER;
const FILE_SIZE = 10_000_000;
const SOURCE_ROOT = '/virtual/source';

function virtualStats(kind: 'directory' | 'file'): Stats {
  return {
    size: kind === 'file' ? FILE_SIZE : 0,
    mtimeMs: 1_777_777_777,
    ino: 17,
    dev: 23,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    isSymbolicLink: () => false,
  } as unknown as Stats;
}

function virtualDirent(name: string, kind: 'directory' | 'file'): Dirent {
  return {
    name,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    isSymbolicLink: () => false,
  } as unknown as Dirent;
}

function folderName(index: number): string {
  return `F${String(index).padStart(3, '0')}`;
}

function fileName(index: number): string {
  return `P${String(index).padStart(3, '0')}.JPG`;
}

function syntheticScannerFs(): ImportScannerFs {
  return {
    lstat: async (target) => {
      const relative = path.relative(SOURCE_ROOT, target);
      return virtualStats(relative === '' || !relative.includes(path.sep) ? 'directory' : 'file');
    },
    readdir: async (target) => {
      if (target === SOURCE_ROOT) {
        return Array.from(
          { length: FOLDER_COUNT },
          (_, index) => virtualDirent(folderName(index), 'directory'),
        );
      }
      return Array.from(
        { length: FILES_PER_FOLDER },
        (_, index) => virtualDirent(fileName(index), 'file'),
      );
    },
    access: async () => undefined,
  };
}

function syntheticEventModel(): {
  files: Map<string, ImportSourceFile>;
  folders: ImportSourceFolderNode[];
} {
  const files = new Map<string, ImportSourceFile>();
  const folders: ImportSourceFolderNode[] = [];
  for (let folderIndex = 0; folderIndex < FOLDER_COUNT; folderIndex += 1) {
    const folder = folderName(folderIndex);
    const directFileIds: string[] = [];
    const childFileIds: string[] = [];
    for (let fileIndex = 0; fileIndex < FILES_PER_FOLDER; fileIndex += 1) {
      const name = fileName(fileIndex);
      const nested = fileIndex >= FILES_PER_FOLDER / 2;
      const owner = nested ? `${folder}/NESTED` : folder;
      const id = `${owner}/${name}`;
      (nested ? childFileIds : directFileIds).push(id);
      files.set(id, {
        id,
        relativePath: id,
        folderRelativePath: owner,
        path: `${SOURCE_ROOT}/${id}`,
        name,
        stem: name.slice(0, -4),
        extension: 'JPG',
        size: FILE_SIZE,
        mtimeMs: 1_777_777_777,
        kind: 'image',
        identity: {
          size: FILE_SIZE,
          mtimeMs: 1_777_777_777,
          ino: folderIndex * FILES_PER_FOLDER + fileIndex,
          dev: 23,
        },
      });
    }
    folders.push({
      id: folder,
      path: `${SOURCE_ROOT}/${folder}`,
      relativePath: folder,
      name: folder,
      directFileIds,
      totalFileCount: FILES_PER_FOLDER,
      totalBytes: FILES_PER_FOLDER * FILE_SIZE,
      extensions: [{ extension: 'JPG', count: FILES_PER_FOLDER }],
      children: [{
        id: `${folder}/NESTED`,
        path: `${SOURCE_ROOT}/${folder}/NESTED`,
        relativePath: `${folder}/NESTED`,
        name: 'NESTED',
        directFileIds: childFileIds,
        totalFileCount: childFileIds.length,
        totalBytes: childFileIds.length * FILE_SIZE,
        extensions: [{ extension: 'JPG', count: childFileIds.length }],
        children: [],
      }],
    });
  }
  return { files, folders };
}

describe('20,000-file import performance safeguards', () => {
  test('scans 200 GB of metadata in bounded batches and yields between batches', async () => {
    const events: ImportScanEvent[] = [];
    const progressAfterTimer: boolean[] = [];
    let timerFired = false;
    const timer = new Promise<void>((resolve) => {
      setTimeout(() => {
        timerFired = true;
        resolve();
      }, 0);
    });

    const snapshot = await scanImportSource(
      { scanId: 'performance-scan', sourceRoot: SOURCE_ROOT, includeHidden: false },
      (event) => {
        events.push(event);
        if (event.type === 'progress') progressAfterTimer.push(timerFired);
      },
      new AbortController().signal,
      syntheticScannerFs(),
    );
    await timer;

    const progress = events.filter((event) => event.type === 'progress');
    expect(progress).toHaveLength(80);
    expect(progress.every((event) => event.files.length <= 250)).toBe(true);
    expect(events.filter((event) => event.type === 'complete')).toHaveLength(1);
    expect(snapshot.files).toHaveLength(FILE_COUNT);
    expect(snapshot.summary).toEqual({ files: FILE_COUNT, bytes: 200_000_000_000, blocking: 0 });
    expect(progressAfterTimer.some(Boolean)).toBe(true);
  });

  test('indexes 20,000 selections and exposes only virtualized gallery rows', () => {
    const { files, folders } = syntheticEventModel();
    const projectionStartedAt = performance.now();
    const projection = createImportProjectionIndex(files, folders);
    const projectionElapsedMs = performance.now() - projectionStartedAt;
    const selectionStartedAt = performance.now();
    const index = createImportSelectionIndex(projection);
    const selectionElapsedMs = performance.now() - selectionStartedAt;

    expect(index.byExtension.get('JPG')).toHaveLength(FILE_COUNT);
    expect(index.byFolderSubtree.get('F042')).toEqual(
      [
        ...Array.from(
          { length: FILES_PER_FOLDER / 2 },
          (_, fileIndex) => `F042/${fileName(fileIndex)}`,
        ),
        ...Array.from(
          { length: FILES_PER_FOLDER / 2 },
          (_, fileIndex) => `F042/NESTED/${fileName(fileIndex + FILES_PER_FOLDER / 2)}`,
        ),
      ],
    );

    const startedAt = performance.now();
    const rows = buildGalleryRows(projection, 5);
    const elapsedMs = performance.now() - startedAt;
    const mountedRows = visibleGalleryRows(rows, 20_000, 900, 1_800);

    expect(projectionElapsedMs).toBeLessThan(1_000);
    expect(selectionElapsedMs).toBeLessThan(250);
    expect(elapsedMs).toBeLessThan(1_000);
    expect(rows.length).toBeGreaterThan(4_000);
    expect(mountedRows.length).toBeLessThan(100);
    expect(mountedRows.length).toBeLessThan(rows.length);
  });

  test('copies 512 MB with one in-flight chunk and throttles operation byte progress', async () => {
    const chunk = Buffer.alloc(1024 * 1024);
    let inFlight = 0;
    let peakInFlight = 0;
    let countedBytes = 0;
    async function* source(): AsyncGenerator<Buffer> {
      for (let index = 0; index < 512; index += 1) {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        yield chunk;
      }
    }

    const copiedBytes = await copyChunks(
      source(),
      async (buffer) => {
        countedBytes += buffer.byteLength;
        inFlight -= 1;
      },
      () => undefined,
    );

    expect(peakInFlight).toBe(1);
    expect(countedBytes).toBe(512 * 1024 * 1024);
    expect(copiedBytes).toBe(countedBytes);

    let currentTime = 0;
    const emitted: number[] = [];
    const throttle = createProgressThrottler(
      100,
      () => currentTime,
      (bytes) => emitted.push(bytes),
    );
    for (let index = 1; index <= 512; index += 1) {
      currentTime += 10;
      throttle(index * 1024 * 1024);
    }
    expect(emitted.length).toBeLessThan(60);
  }, 30_000);
});
