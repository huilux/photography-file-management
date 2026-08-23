import fs from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ImportScanEvent } from '../src/shared/contracts';
import {
  scanImportSource,
  type ImportScannerFs,
} from '../src/main/services/import-scanner';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function fixtureRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-scanner-'));
  roots.push(root);
  return root;
}

async function writeFixture(root: string, relativePath: string, contents = 'fixture'): Promise<string> {
  const target = path.join(root, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  return target;
}

function virtualStats(kind: 'directory' | 'file' | 'symlink', size = 1): Stats {
  return {
    size,
    mtimeMs: 1234,
    ino: 17,
    dev: 23,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    isSymbolicLink: () => kind === 'symlink',
  } as unknown as Stats;
}

function virtualFile(name: string): Dirent {
  return {
    name,
    isDirectory: () => false,
    isFile: () => true,
    isSymbolicLink: () => false,
  } as unknown as Dirent;
}

function virtualScannerFs(fileCount: number): ImportScannerFs {
  const root = '/virtual/source';
  return {
    lstat: async (target) => target === root ? virtualStats('directory') : virtualStats('file'),
    readdir: async () => Array.from(
      { length: fileCount },
      (_, index) => virtualFile(`P${fileCount - index}.JPG`),
    ),
    access: async () => undefined,
  };
}

describe('scanImportSource', () => {
  test('recursively snapshots visible files with normalized ids and descendant folder totals', async () => {
    const root = await fixtureRoot();
    const scanId = crypto.randomUUID();
    const visible = await writeFixture(root, '100_PANA/P1001.RW2');
    await writeFixture(root, '100_PANA/P1001.THM');
    await writeFixture(root, 'README');
    await writeFixture(root, 'TIMELAPSE/0001.PNG');
    await writeFixture(root, '.hidden/SECRET.JPG');
    const link = path.join(root, 'linked.JPG');
    await fs.symlink(visible, link);
    const events: ImportScanEvent[] = [];

    const snapshot = await scanImportSource(
      { scanId, sourceRoot: root, includeHidden: false },
      (event) => events.push(event),
      new AbortController().signal,
    );

    expect([...snapshot.files.keys()]).toEqual([
      '100_PANA/P1001.RW2',
      '100_PANA/P1001.THM',
      'README',
      'TIMELAPSE/0001.PNG',
    ]);
    expect([...snapshot.files.values()].every((file) => file.id === file.relativePath)).toBe(true);
    expect(events.filter((event) => event.type === 'progress').every(
      (event) => event.type !== 'progress' || event.files.length <= 250,
    )).toBe(true);
    expect(Object.fromEntries(snapshot.extensions.map((item) => [item.extension, item.count]))).toEqual({
      '（无后缀）': 1,
      PNG: 1,
      RW2: 1,
      THM: 1,
    });
    expect(snapshot.folders).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: '100_PANA',
        totalFileCount: 2,
        directFileIds: ['100_PANA/P1001.RW2', '100_PANA/P1001.THM'],
      }),
      expect.objectContaining({ id: 'TIMELAPSE', totalFileCount: 1 }),
    ]));
    expect(snapshot.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'symlink-skipped', severity: 'notice', path: link }),
    ]));
    expect(snapshot.summary).toEqual({
      files: 4,
      bytes: 28,
      blocking: 0,
    });
  });

  test('includes hidden files only when explicitly requested', async () => {
    const root = await fixtureRoot();
    await writeFixture(root, '.hidden/SECRET.JPG');

    const snapshot = await scanImportSource(
      { scanId: crypto.randomUUID(), sourceRoot: root, includeHidden: true },
      () => undefined,
      new AbortController().signal,
    );

    expect([...snapshot.files.keys()]).toEqual(['.hidden/SECRET.JPG']);
  });

  test('emits cancelled without scanning when the signal is already aborted', async () => {
    const root = await fixtureRoot();
    const controller = new AbortController();
    controller.abort();
    const events: ImportScanEvent[] = [];

    const snapshot = await scanImportSource(
      { scanId: 'cancelled-scan', sourceRoot: root, includeHidden: false },
      (event) => events.push(event),
      controller.signal,
    );

    expect(events).toEqual([{ type: 'cancelled', scanId: 'cancelled-scan' }]);
    expect(snapshot.summary).toEqual({ files: 0, bytes: 0, blocking: 0 });
  });

  test('records an unreadable source root as a blocking completed snapshot', async () => {
    const sourceRoot = '/virtual/unreadable-source';
    const events: ImportScanEvent[] = [];

    const snapshot = await scanImportSource(
      { scanId: 'unreadable-root', sourceRoot, includeHidden: false },
      (event) => events.push(event),
      new AbortController().signal,
      {
        lstat: async () => Promise.reject(new Error('permission denied')),
        readdir: async () => [],
        access: async () => undefined,
      },
    );

    expect(snapshot.summary).toEqual({ files: 0, bytes: 0, blocking: 1 });
    expect(snapshot.issues).toEqual([
      expect.objectContaining({
        code: 'unreadable-source',
        severity: 'blocking',
        path: sourceRoot,
      }),
    ]);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'complete',
        scanId: 'unreadable-root',
        sourceRoot,
        summary: { files: 0, bytes: 0, blocking: 1 },
      }),
    ]);
  });

  test('emits cancelled rather than complete when root metadata fails after aborting', async () => {
    const sourceRoot = '/virtual/aborted-unreadable-source';
    const controller = new AbortController();
    const events: ImportScanEvent[] = [];
    let rejectRootLstat: (error: Error) => void = () => undefined;
    const scan = scanImportSource(
      { scanId: 'abort-before-root-failure', sourceRoot, includeHidden: false },
      (event) => events.push(event),
      controller.signal,
      {
        lstat: () => new Promise<Stats>((_resolve, reject) => {
          rejectRootLstat = reject;
        }),
        readdir: async () => [],
        access: async () => undefined,
      },
    );

    controller.abort();
    rejectRootLstat(new Error('permission denied'));
    const snapshot = await scan;

    expect(events).toEqual([{ type: 'cancelled', scanId: 'abort-before-root-failure' }]);
    expect(snapshot.summary).toEqual({ files: 0, bytes: 0, blocking: 0 });
  });

  test('emits natural-order batches of 250 files and stops before completion after cancellation', async () => {
    const controller = new AbortController();
    const cancelledEvents: ImportScanEvent[] = [];

    await scanImportSource(
      { scanId: 'cancel-during-progress', sourceRoot: '/virtual/source', includeHidden: false },
      (event) => {
        cancelledEvents.push(event);
        if (event.type === 'progress') controller.abort();
      },
      controller.signal,
      virtualScannerFs(501),
    );

    expect(cancelledEvents.map((event) => event.type)).toEqual(['progress', 'cancelled']);
    expect(cancelledEvents.some((event) => event.type === 'complete')).toBe(false);

    const events: ImportScanEvent[] = [];
    await scanImportSource(
      { scanId: 'batched-scan', sourceRoot: '/virtual/source', includeHidden: false },
      (event) => events.push(event),
      new AbortController().signal,
      virtualScannerFs(501),
    );
    const batches = events.filter((event) => event.type === 'progress');

    expect(batches.map((event) => event.files.length)).toEqual([250, 250, 1]);
    expect(batches.flatMap((event) => event.files.map((file) => file.id))).toEqual(
      Array.from({ length: 501 }, (_, index) => `P${index + 1}.JPG`),
    );
  });
});
