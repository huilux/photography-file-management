import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { listDirectory } from '../src/main/services/browser';
import { ClassificationService } from '../src/main/services/classification';
import { scanDuplicates } from '../src/main/services/duplicates';
import { ReconcileService } from '../src/main/services/reconcile';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { readDirectFiles } from '../src/main/services/filesystem';
import {
  detectExtensions,
  scanRealFiles,
  scanSourceFolders,
} from '../src/main/services/scan';

const temporaryDirectories: string[] = [];

async function makeTemporaryDirectory(label: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `photography-${label}-`));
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

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('directory reconciliation', () => {
  test('matches case-insensitive stems and separates differences from conflicts', async () => {
    const directoryA = await makeTemporaryDirectory('reconcile-a');
    const directoryB = await makeTemporaryDirectory('reconcile-b');

    await Promise.all([
      writeFixture(directoryA, 'PANA0001.JPG'),
      writeFixture(directoryA, 'PANA0002.JPG'),
      writeFixture(directoryA, 'PANA0004.JPG'),
      writeFixture(directoryA, 'pana0004.jpeg'),
      writeFixture(directoryB, 'pana0001.RW2'),
      writeFixture(directoryB, 'PANA0003.RW2'),
      writeFixture(directoryB, 'PANA0004.RW2'),
    ]);

    const result = await new ReconcileService(new FileOperationLock()).reconcile({
      directoryA,
      directoryB,
      extensionsA: ['jpg', '.JPEG'],
      extensionsB: ['rw2'],
      sidecarExtensions: ['XMP'],
    });

    expect(result.summary).toEqual({
      matched: 1,
      onlyA: 1,
      onlyB: 1,
      conflicts: 1,
    });
    expect(result.rows.map((row) => [row.key, row.status])).toEqual([
      ['pana0001', 'matched'],
      ['pana0002', 'only-a'],
      ['pana0003', 'only-b'],
      ['pana0004', 'conflict'],
    ]);
  });
});

describe('read-only scanning and browsing', () => {
  test('associates exact-name and stem-only sidecars without listing them as media', async () => {
    const root = await makeTemporaryDirectory('browser');
    const child = path.join(root, 'child');
    await fs.mkdir(child);
    const raw = await writeFixture(root, 'PANA1001.RW2');
    const rawSidecar = await writeFixture(root, 'PANA1001.RW2.xmp');
    const jpeg = await writeFixture(root, 'PANA1002.JPG');
    const jpegSidecar = await writeFixture(root, 'PANA1002.xmp');
    await writeFixture(root, 'orphan.xmp');

    const listing = await listDirectory(root, ['XMP']);

    expect(listing.directories).toEqual([{ path: child, name: 'child' }]);
    expect(listing.files.map((file) => file.path)).toEqual([raw, jpeg]);
    expect(listing.files[0].sidecars).toEqual([rawSidecar]);
    expect(listing.files[1].sidecars).toEqual([jpegSidecar]);
  });

  test('浏览大目录时限制并发文件读取，并忽略扫描期间变成符号链接的文件', async () => {
    const root = await makeTemporaryDirectory('browser-batch');
    const target = await writeFixture(await makeTemporaryDirectory('browser-symlink-target'), 'target.txt');
    await Promise.all(Array.from({ length: 96 }, (_, index) =>
      writeFixture(root, `PANA${index}.JPG`)));
    const swapped = path.join(root, 'PANA0.JPG');
    const originalLstat = fs.lstat.bind(fs);
    let active = 0;
    let maximum = 0;
    const lstat = vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
      const filePath = String(args[0]);
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      try {
        if (filePath === swapped) {
          await fs.rm(swapped);
          await fs.symlink(target, swapped);
        }
        return await originalLstat(...args);
      } finally {
        active -= 1;
      }
    });
    try {
      const listing = await listDirectory(root, []);
      expect(maximum).toBeLessThanOrEqual(32);
      expect(listing.files).toHaveLength(95);
      expect(listing.files.some((file) => file.path === swapped)).toBe(false);
    } finally {
      lstat.mockRestore();
    }
  });

  test('skips hidden items and symbolic links while reporting link warnings', async () => {
    const root = await makeTemporaryDirectory('scan');
    const visible = await writeFixture(root, 'visible.JPG', 'same bytes');
    await writeFixture(root, '.hidden.JPG', 'same bytes');
    const hiddenDirectory = path.join(root, '.hidden-directory');
    await fs.mkdir(hiddenDirectory);
    await writeFixture(hiddenDirectory, 'nested.JPG', 'same bytes');
    const link = path.join(root, 'linked.JPG');
    await fs.symlink(visible, link);

    const scan = await scanRealFiles(root, {
      recursive: true,
      includeHidden: false,
    });
    const extensions = await detectExtensions({
      root,
      recursive: true,
      includeHidden: false,
    });

    expect(scan.files.map((file) => file.name)).toEqual(['visible.JPG']);
    expect(scan.warnings).toEqual([
      { path: link, reason: '已跳过符号链接' },
    ]);
    expect(extensions.extensions).toEqual([{ extension: 'JPG', count: 1 }]);
  });

  test('reports only byte-identical files as duplicate groups', async () => {
    const root = await makeTemporaryDirectory('duplicates');
    const firstDirectory = path.join(root, 'first');
    const secondDirectory = path.join(root, 'second');
    await Promise.all([fs.mkdir(firstDirectory), fs.mkdir(secondDirectory)]);
    const first = await writeFixture(firstDirectory, 'COPY-A.JPG', 'identical payload');
    const second = await writeFixture(secondDirectory, 'COPY-B.PNG', 'identical payload');
    await writeFixture(secondDirectory, 'SAME-SIZE.JPG', 'different payload!');
    await writeFixture(secondDirectory, '.HIDDEN.JPG', 'identical payload');

    const result = await scanDuplicates({
      root,
      extensions: ['JPG', 'PNG'],
      includeHidden: false,
    });

    expect(result.scannedFiles).toBe(3);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].files.map((file) => file.path)).toEqual([first, second]);
    expect(result.groups[0].size).toBe(Buffer.byteLength('identical payload'));
    expect(result.groups[0].wastedBytes).toBe(Buffer.byteLength('identical payload'));
  });

  test('builds a source folder tree with per-directory extension counts', async () => {
    const root = await makeTemporaryDirectory('source-structure');
    const folderA = path.join(root, 'A');
    const folderB = path.join(root, 'B');
    await fs.mkdir(folderA);
    await Promise.all([
      fs.mkdir(folderB),
      fs.mkdir(path.join(folderA, 'nested')),
    ]);
    await writeFixture(root, 'root.JPG');
    await writeFixture(folderA, 'a1.JPG');
    await writeFixture(folderA, 'a2.RW2');
    await writeFixture(folderA, '.hidden.JPG');
    await writeFixture(folderB, 'b1.MOV');
    await writeFixture(path.join(folderA, 'nested'), 'nested.JPG');
    const link = path.join(folderB, 'linked.JPG');
    await fs.symlink(path.join(root, 'root.JPG'), link);

    const scan = await scanSourceFolders({ root, includeHidden: false });

    expect(scan.rootExtensions).toEqual([{ extension: 'JPG', count: 1 }]);
    expect(scan.topLevelFolders.map((node) => node.name)).toEqual(['A', 'B']);
    const folderANode = scan.topLevelFolders.find((node) => node.name === 'A');
    expect(folderANode?.fileCount).toBe(2);
    expect(folderANode?.extensions).toEqual([
      { extension: 'JPG', count: 1 },
      { extension: 'RW2', count: 1 },
    ]);
    expect(folderANode?.children.map((child) => child.name)).toEqual(['nested']);
    expect(folderANode?.children[0].fileCount).toBe(1);
    expect(
      scan.topLevelFolders.find((node) => node.name === 'B')?.extensions,
    ).toEqual([{ extension: 'MOV', count: 1 }]);
    expect(scan.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: link })]),
    );
  });

  test('归类来源根目录缺失或不是目录时直接报错', async () => {
    const parent = await makeTemporaryDirectory('source-root-unavailable');
    await expect(scanSourceFolders({ root: path.join(parent, 'missing') }))
      .rejects.toThrow();
    const filePath = await writeFixture(parent, 'not-a-directory.txt');
    await expect(scanSourceFolders({ root: filePath }))
      .rejects.toThrow('素材目录不是可用的真实目录');
  });

  test('归类来源树的每一层目录都按自然顺序排列', async () => {
    const root = await makeTemporaryDirectory('source-order');
    const parent = path.join(root, 'DCIM');
    await fs.mkdir(parent);
    for (const name of ['folder10', 'folder2', 'folder1']) {
      await fs.mkdir(path.join(parent, name));
    }
    const scan = await scanSourceFolders({ root });
    expect(scan.topLevelFolders[0].children.map((item) => item.name))
      .toEqual(['folder1', 'folder2', 'folder10']);
  });

  test('归类来源树扫描限制单个大目录的并发文件读取', async () => {
    const root = await makeTemporaryDirectory('source-batch');
    await Promise.all(Array.from({ length: 96 }, (_, index) =>
      writeFixture(root, `PANA${index}.JPG`)));
    const originalLstat = fs.lstat.bind(fs);
    let active = 0;
    let maximum = 0;
    const lstat = vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      try {
        return await originalLstat(...args);
      } finally {
        active -= 1;
      }
    });
    try {
      const scan = await scanSourceFolders({ root });
      expect(scan.rootExtensions).toEqual([{ extension: 'JPG', count: 96 }]);
      expect(maximum).toBeLessThanOrEqual(32);
    } finally {
      lstat.mockRestore();
    }
  });

  test('递归扫描的多层目录也限制整体并发读取', async () => {
    const root = await makeTemporaryDirectory('recursive-batch');
    for (let directory = 0; directory < 8; directory += 1) {
      const child = path.join(root, `folder${directory}`);
      await fs.mkdir(child);
      await Promise.all(Array.from({ length: 16 }, (_, index) =>
        writeFixture(child, `PANA${index}.JPG`)));
    }
    const originalLstat = fs.lstat.bind(fs);
    let active = 0;
    let maximum = 0;
    const lstat = vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      try {
        return await originalLstat(...args);
      } finally {
        active -= 1;
      }
    });
    try {
      const files = await scanRealFiles(root, { recursive: true, includeHidden: false });
      expect(files.files).toHaveLength(128);
      expect(maximum).toBeLessThanOrEqual(32);
      maximum = 0;
      const folders = await scanSourceFolders({ root });
      expect(folders.topLevelFolders).toHaveLength(8);
      expect(maximum).toBeLessThanOrEqual(32);
    } finally {
      lstat.mockRestore();
    }
  });

  test('目录对账的直接文件扫描分批读取大目录', async () => {
    const root = await makeTemporaryDirectory('direct-batch');
    await Promise.all(Array.from({ length: 96 }, (_, index) =>
      writeFixture(root, `PANA${index}.JPG`)));
    const originalLstat = fs.lstat.bind(fs);
    let active = 0;
    let maximum = 0;
    const lstat = vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      try {
        return await originalLstat(...args);
      } finally {
        active -= 1;
      }
    });
    try {
      const scan = await readDirectFiles(root);
      expect(scan.files).toHaveLength(96);
      expect(maximum).toBeLessThanOrEqual(32);
    } finally {
      lstat.mockRestore();
    }
  });
});

describe('journaled classification', () => {
  test('moves a media group, records undo, and restores every member', async () => {
    const root = await makeTemporaryDirectory('classify');
    const storage = await makeTemporaryDirectory('classification-state');
    const media = await writeFixture(root, 'PANA2001.JPG', 'image');
    const sidecar = await writeFixture(root, 'PANA2001.JPG.xmp', 'metadata');
    const staying = await writeFixture(root, 'notes.txt', 'leave in place');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['jpg'] }],
      sidecarExtensions: ['xmp'],
    });

    expect(plan.summary).toEqual({
      mediaMoves: 1,
      sidecarMoves: 1,
      staying: 1,
      foldersToCreate: 1,
      warnings: 0,
      blocking: 0,
    });
    expect(plan.staying).toEqual([staying]);

    const execution = await service.executePlan(plan.id);
    expect(execution).toMatchObject({ status: 'completed', moved: 2 });
    await expect(fs.stat(media)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(sidecar)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(path.join(root, 'JPG', 'PANA2001.JPG'), 'utf8')).resolves.toBe(
      'image',
    );
    await expect(
      fs.readFile(path.join(root, 'JPG', 'PANA2001.JPG.xmp'), 'utf8'),
    ).resolves.toBe('metadata');
    await expect(service.getUndoSummary()).resolves.toMatchObject({
      available: true,
      root,
      moveCount: 2,
    });
    await expect(service.getRecoverySummary()).resolves.toEqual({ required: false });

    const undo = await service.undoLast();
    expect(undo).toMatchObject({ status: 'completed', moved: 2 });
    await expect(fs.readFile(media, 'utf8')).resolves.toBe('image');
    await expect(fs.readFile(sidecar, 'utf8')).resolves.toBe('metadata');
    await expect(service.getUndoSummary()).resolves.toEqual({ available: false });
  });

  test('blocks execution if a source changes after plan creation', async () => {
    const root = await makeTemporaryDirectory('changed-plan');
    const storage = await makeTemporaryDirectory('changed-plan-state');
    const media = await writeFixture(root, 'PANA3001.JPG', 'before');
    const service = new ClassificationService(storage);
    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['XMP'],
    });

    await fs.appendFile(media, ' changed');
    const result = await service.executePlan(plan.id);

    expect(result.status).toBe('blocked');
    expect(result.moved).toBe(0);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'changed-since-plan',
          severity: 'blocking',
          path: media,
        }),
      ]),
    );
    await expect(fs.readFile(media, 'utf8')).resolves.toBe('before changed');
    await expect(fs.stat(path.join(root, 'JPG'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('requires an explicit owner for an ambiguous stem-only sidecar', async () => {
    const root = await makeTemporaryDirectory('ambiguous-sidecar');
    const storage = await makeTemporaryDirectory('ambiguous-sidecar-state');
    const jpeg = await writeFixture(root, 'PANA4001.JPG');
    const png = await writeFixture(root, 'PANA4001.PNG');
    const sidecar = await writeFixture(root, 'PANA4001.xmp');
    const service = new ClassificationService(storage);

    const ambiguous = await service.createPlan({
      root,
      rules: [
        { id: 'image-rule', folderName: 'Images', extensions: ['JPG', 'PNG'] },
      ],
      sidecarExtensions: ['XMP'],
    });

    expect(ambiguous.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ambiguous-sidecar',
          severity: 'blocking',
          path: sidecar,
          candidates: [jpeg, png],
        }),
      ]),
    );

    const resolved = await service.createPlan({
      root,
      rules: [
        { id: 'image-rule', folderName: 'Images', extensions: ['JPG', 'PNG'] },
      ],
      sidecarExtensions: ['XMP'],
      sidecarResolutions: { [sidecar]: jpeg },
    });

    expect(resolved.summary.blocking).toBe(0);
    expect(resolved.summary.mediaMoves).toBe(2);
    expect(resolved.summary.sidecarMoves).toBe(1);
  });

  test('flattens files from the root level and selected source folders into the same target', async () => {
    const root = await makeTemporaryDirectory('multi-source');
    const storage = await makeTemporaryDirectory('multi-source-state');
    const folderA = path.join(root, 'A');
    const folderB = path.join(root, 'B');
    await Promise.all([fs.mkdir(folderA), fs.mkdir(folderB)]);
    await writeFixture(root, 'PANA5001.JPG', 'root');
    await writeFixture(folderA, 'PANA5002.JPG', 'a');
    await writeFixture(folderB, 'PANA5003.JPG', 'b');
    const aStaying = await writeFixture(folderA, 'notes.txt', 'leave');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA, folderB],
    });

    expect(plan.sourceFolders).toEqual([folderA, folderB]);
    expect(plan.summary).toEqual({
      mediaMoves: 3,
      sidecarMoves: 0,
      staying: 1,
      foldersToCreate: 1,
      warnings: 0,
      blocking: 0,
    });
    expect(plan.moves.map((move) => move.target).sort()).toEqual([
      path.join(root, 'JPG', 'PANA5001.JPG'),
      path.join(root, 'JPG', 'PANA5002.JPG'),
      path.join(root, 'JPG', 'PANA5003.JPG'),
    ]);
    expect(plan.moves.every((move) => move.targetFolder === path.join(root, 'JPG'))).toBe(true);
    expect(plan.staying).toEqual([aStaying]);
  });

  test('excludes files in nested folders that were not selected', async () => {
    const root = await makeTemporaryDirectory('nested-out');
    const storage = await makeTemporaryDirectory('nested-out-state');
    const selected = path.join(root, 'A', 'sel');
    const unselected = path.join(root, 'A', 'other');
    await Promise.all([
      fs.mkdir(selected, { recursive: true }),
      fs.mkdir(unselected, { recursive: true }),
    ]);
    const inScope = await writeFixture(selected, 'PANA6001.JPG');
    const outOfScope = await writeFixture(unselected, 'PANA6002.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [selected],
    });

    expect(plan.summary).toEqual({
      mediaMoves: 1,
      sidecarMoves: 0,
      staying: 0,
      foldersToCreate: 1,
      warnings: 0,
      blocking: 0,
    });
    expect(plan.moves.map((move) => move.source)).toEqual([inScope]);
    expect(plan.staying).not.toContain(outOfScope);
  });

  test('each selected folder contributes only its direct files without double counting', async () => {
    const root = await makeTemporaryDirectory('nested-in');
    const storage = await makeTemporaryDirectory('nested-in-state');
    const folderA = path.join(root, 'A');
    const folderAB = path.join(root, 'A', 'B');
    const folderAC = path.join(root, 'A', 'C');
    await fs.mkdir(folderA);
    await Promise.all([fs.mkdir(folderAB), fs.mkdir(folderAC)]);
    const aFile = await writeFixture(folderA, 'PANA7001.JPG');
    const abFile = await writeFixture(folderAB, 'PANA7002.JPG');
    const acFile = await writeFixture(folderAC, 'PANA7003.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA, folderAB],
    });

    expect(plan.summary.mediaMoves).toBe(2);
    expect(plan.moves.map((move) => move.source).sort()).toEqual([aFile, abFile].sort());
    expect(plan.moves.map((move) => move.source)).not.toContain(acFile);
  });

  test('blocks the plan when two sources would produce the same target path', async () => {
    const root = await makeTemporaryDirectory('dup-target');
    const storage = await makeTemporaryDirectory('dup-target-state');
    const folderA = path.join(root, 'A');
    const folderB = path.join(root, 'B');
    await Promise.all([fs.mkdir(folderA), fs.mkdir(folderB)]);
    await writeFixture(folderA, 'DSC0001.JPG');
    await writeFixture(folderB, 'DSC0001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA, folderB],
    });

    expect(plan.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'duplicate-target',
          severity: 'blocking',
          path: path.join(root, 'JPG', 'DSC0001.JPG'),
        }),
      ]),
    );
    expect(plan.summary.blocking).toBeGreaterThanOrEqual(1);
    await expect(service.executePlan(plan.id)).resolves.toMatchObject({
      status: 'blocked',
      moved: 0,
    });
  });

  test('attaches sidecars only within the same source folder', async () => {
    const root = await makeTemporaryDirectory('per-folder-sidecar');
    const storage = await makeTemporaryDirectory('per-folder-sidecar-state');
    const folderA = path.join(root, 'A');
    const folderB = path.join(root, 'B');
    await Promise.all([fs.mkdir(folderA), fs.mkdir(folderB)]);
    const aMedia = await writeFixture(folderA, 'PANA8001.JPG');
    const aSidecar = await writeFixture(folderA, 'PANA8001.xmp');
    await writeFixture(folderB, 'PANA8001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA, folderB],
    });

    expect(plan.summary.mediaMoves).toBe(2);
    expect(plan.summary.sidecarMoves).toBe(1);
    const sidecarMove = plan.moves.find((move) => move.kind === 'sidecar');
    expect(sidecarMove).toMatchObject({ source: aSidecar, follows: aMedia });
  });

  test('undo restores files to their original source folders', async () => {
    const root = await makeTemporaryDirectory('multi-undo');
    const storage = await makeTemporaryDirectory('multi-undo-state');
    const folderA = path.join(root, 'A');
    const folderB = path.join(root, 'B');
    await Promise.all([fs.mkdir(folderA), fs.mkdir(folderB)]);
    const aMedia = await writeFixture(folderA, 'PANA1001.JPG', 'a-image');
    const bMedia = await writeFixture(folderB, 'PANA1002.JPG', 'b-image');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA, folderB],
    });
    const execution = await service.executePlan(plan.id);
    expect(execution).toMatchObject({ status: 'completed', moved: 2 });
    await expect(fs.stat(aMedia)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(path.join(root, 'JPG', 'PANA1001.JPG'), 'utf8')).resolves.toBe(
      'a-image',
    );

    const undo = await service.undoLast();
    expect(undo).toMatchObject({ status: 'completed', moved: 2 });
    await expect(fs.readFile(aMedia, 'utf8')).resolves.toBe('a-image');
    await expect(fs.readFile(bMedia, 'utf8')).resolves.toBe('b-image');
    await expect(service.getUndoSummary()).resolves.toEqual({ available: false });
  });

  test('blocks execution when a source moves outside the selected folders', async () => {
    const root = await makeTemporaryDirectory('scope-check');
    const storage = await makeTemporaryDirectory('scope-check-state');
    const folderA = path.join(root, 'A');
    const outside = path.join(root, 'Outside');
    await Promise.all([fs.mkdir(folderA), fs.mkdir(outside)]);
    const media = await writeFixture(folderA, 'PANA9001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA],
    });
    expect(plan.summary.blocking).toBe(0);

    await fs.rename(media, path.join(outside, 'PANA9001.JPG'));
    const result = await service.executePlan(plan.id);

    expect(result.status).toBe('blocked');
    expect(result.moved).toBe(0);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'changed-since-plan', severity: 'blocking' }),
      ]),
    );
  });

  test('blocks execution when a source folder disappears after planning', async () => {
    const root = await makeTemporaryDirectory('source-gone');
    const storage = await makeTemporaryDirectory('source-gone-state');
    const folderA = path.join(root, 'A');
    await fs.mkdir(folderA);
    await writeFixture(folderA, 'PANA2001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA],
    });
    expect(plan.summary.blocking).toBe(0);

    await fs.rm(folderA, { recursive: true });
    const result = await service.executePlan(plan.id);

    expect(result.status).toBe('blocked');
    expect(result.moved).toBe(0);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'changed-since-plan', severity: 'blocking' }),
      ]),
    );
  });

  test('blocks a source folder that equals a rule target folder', async () => {
    const root = await makeTemporaryDirectory('source-is-target');
    const storage = await makeTemporaryDirectory('source-is-target-state');
    const targetFolder = path.join(root, 'JPG');
    await fs.mkdir(targetFolder);
    await writeFixture(targetFolder, 'PANA3001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [targetFolder],
    });

    expect(plan.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'source-is-target', severity: 'blocking' }),
      ]),
    );
    expect(plan.summary.blocking).toBeGreaterThanOrEqual(1);
  });

  test('excludes hidden files from source folder scans', async () => {
    const root = await makeTemporaryDirectory('hidden-source');
    const storage = await makeTemporaryDirectory('hidden-source-state');
    const folderA = path.join(root, 'A');
    await fs.mkdir(folderA);
    await writeFixture(folderA, 'PANA4001.JPG');
    await writeFixture(folderA, '.hidden.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [folderA],
    });

    expect(plan.summary.mediaMoves).toBe(1);
    expect(plan.moves.map((move) => move.source)).toEqual([path.join(folderA, 'PANA4001.JPG')]);
  });

  test('accepts an empty selected source folder with no contribution', async () => {
    const root = await makeTemporaryDirectory('empty-source');
    const storage = await makeTemporaryDirectory('empty-source-state');
    const empty = path.join(root, 'Empty');
    await fs.mkdir(empty);
    await writeFixture(root, 'PANA5001.JPG');
    const service = new ClassificationService(storage);

    const plan = await service.createPlan({
      root,
      rules: [{ id: 'jpg-rule', folderName: 'JPG', extensions: ['JPG'] }],
      sidecarExtensions: ['xmp'],
      sourceFolders: [empty],
    });

    expect(plan.summary).toEqual({
      mediaMoves: 1,
      sidecarMoves: 0,
      staying: 0,
      foldersToCreate: 1,
      warnings: 0,
      blocking: 0,
    });
  });
});

test('indexed classification keeps version ambiguity and explicit owner or keep-in-place resolutions', async () => {
  const root = await makeTemporaryDirectory('indexed-classification');
  const service = new ClassificationService(await makeTemporaryDirectory('indexed-classification-state'));
  const raw = await writeFixture(root, 'photo.RW2');
  await writeFixture(root, 'photo.JPG');
  const version = await writeFixture(root, 'photo_01.RW2');
  const sidecar = await writeFixture(root, 'photo_01.RW2.xmp');
  const stemSidecar = await writeFixture(root, 'photo.xmp');
  const request = { root, rules: [{ id: 'raw', folderName: 'RAW', extensions: ['RW2'] }], sidecarExtensions: ['XMP'] };
  const ambiguous = await service.createPlan(request);
  expect(ambiguous.issues).toContainEqual(expect.objectContaining({ code: 'ambiguous-sidecar', candidates: [version, raw] }));
  const resolved = await service.createPlan({ ...request, sidecarResolutions: { [sidecar]: version } });
  expect(resolved.summary.blocking).toBe(0);
  expect(resolved.moves.find(move => move.source === sidecar)?.follows).toBe(version);
  expect(resolved.moves.find(move => move.source === stemSidecar)?.follows).toBe(raw);
  const skipped = await service.createPlan({ ...request, sidecarResolutions: { [sidecar]: null } });
  expect(skipped.moves.some(move => move.source === sidecar)).toBe(false);
  expect(skipped.staying).toContain(sidecar);
  expect(await fs.readFile(raw, 'utf8')).toBe('photo.RW2');
});
