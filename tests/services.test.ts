import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { listDirectory } from '../src/main/services/browser';
import { ClassificationService } from '../src/main/services/classification';
import { scanDuplicates } from '../src/main/services/duplicates';
import { reconcileDirectories } from '../src/main/services/reconcile';
import { detectExtensions, scanRealFiles } from '../src/main/services/scan';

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

    const result = await reconcileDirectories({
      directoryA,
      directoryB,
      extensionsA: ['jpg', '.JPEG'],
      extensionsB: ['rw2'],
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
});
