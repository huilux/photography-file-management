import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  ImportPlanDependencies,
  ImportPlanValidationDependencies,
} from '../src/main/services/import-plan';
import {
  buildImportPlan,
  validateImportPlan,
} from '../src/main/services/import-plan';
import { hashFile } from '../src/main/services/file-content';
import { scanImportSource, type ImportSourceSnapshot } from '../src/main/services/import-scanner';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function fixtureRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-plan-'));
  roots.push(root);
  return root;
}

async function writeFixture(root: string, relativePath: string, contents: string): Promise<string> {
  const target = path.join(root, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  return target;
}

async function snapshotFor(sourceRoot: string): Promise<ImportSourceSnapshot> {
  return scanImportSource(
    { scanId: crypto.randomUUID(), sourceRoot, includeHidden: false },
    () => undefined,
    new AbortController().signal,
  );
}

function dependencies(overrides: Partial<ImportPlanDependencies> = {}): ImportPlanDependencies {
  return {
    hashFile,
    freeBytes: async () => Number.MAX_SAFE_INTEGER,
    probeHardLinks: async () => true,
    now: () => '2026-08-24T00:00:00.000Z',
    uuid: () => 'plan-id',
    ...overrides,
  };
}

describe('buildImportPlan', () => {
  test('preserves selected relative directories and plans an absent target without hashing', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '101_PANA/P1000001.RW2', 'raw-image');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    const hash = vi.fn(hashFile);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['101_PANA/P1000001.RW2'],
    }, dependencies({ hashFile: hash }));

    expect(plan.entries).toEqual([expect.objectContaining({
      relativePath: '101_PANA/P1000001.RW2',
      target: path.join(destination, '101_PANA', 'P1000001.RW2'),
      action: 'copy',
    })]);
    expect(plan.foldersToCreate).toContain(path.join(destination, '101_PANA'));
    expect(plan.summary).toMatchObject({ selected: 1, copy: 1, copyBytes: 9, blocking: 0 });
    expect(hash).not.toHaveBeenCalled();
  });

  test.each(['destination-inside-source', 'source-inside-destination'])(
    'blocks %s roots',
    async (kind) => {
      const root = await fixtureRoot();
      const outer = path.join(root, 'outer');
      const source = kind === 'destination-inside-source' ? outer : path.join(outer, 'source');
      const destination = kind === 'destination-inside-source'
        ? path.join(source, 'destination')
        : outer;
      await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
      await fs.mkdir(destination, { recursive: true });
      const snapshot = await snapshotFor(source);

      const plan = await buildImportPlan(snapshot, {
        scanId: snapshot.id,
        destinationRoot: destination,
        selectedFileIds: ['100_PANA/P1001.RW2'],
      }, dependencies());

      expect(plan.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ severity: 'blocking', code: 'invalid-path' }),
      ]));
      expect(plan.summary.blocking).toBeGreaterThan(0);
    },
  );

  test.each(['destination-through-alias', 'source-through-alias'])(
    'blocks physical root containment when the %s uses an intermediate symlink',
    async (kind) => {
      const root = await fixtureRoot();
      const physical = path.join(root, 'physical');
      const alias = path.join(root, 'alias');
      const physicalSource = kind === 'source-through-alias'
        ? path.join(physical, 'destination', 'source')
        : path.join(physical, 'source');
      const source = kind === 'source-through-alias' ? path.join(alias, 'source') : physicalSource;
      const destination = kind === 'source-through-alias'
        ? path.join(physical, 'destination')
        : path.join(alias, 'source', 'destination');
      await writeFixture(physicalSource, '100_PANA/P1001.RW2', 'raw');
      await fs.mkdir(
        kind === 'source-through-alias' ? destination : path.join(physicalSource, 'destination'),
        { recursive: true },
      );
      await fs.symlink(
        kind === 'source-through-alias' ? destination : physical,
        alias,
        'dir',
      );
      expect(await fs.realpath(source)).toBe(physicalSource);
      expect(await fs.realpath(destination)).toBe(
        kind === 'source-through-alias'
          ? destination
          : path.join(physicalSource, 'destination'),
      );
      const snapshot = await snapshotFor(source);

      const plan = await buildImportPlan(snapshot, {
        scanId: snapshot.id,
        destinationRoot: destination,
        selectedFileIds: ['100_PANA/P1001.RW2'],
      }, dependencies());

      expect(plan.entries[0]?.action).toBe('blocked');
      expect(plan.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'invalid-path' }),
      ]));
    },
  );

  test('blocks an unknown or unsafe selected snapshot identity', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['missing.RW2', '../escape.RW2'],
    }, dependencies());

    expect(plan.entries).toEqual([]);
    expect(plan.issues.filter((issue) => issue.code === 'invalid-selection')).toHaveLength(2);
  });

  test('blocks a relative destination even when it resolves to a real working directory', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    const snapshot = await snapshotFor(source);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: '.',
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());

    expect(plan.entries[0]?.action).toBe('blocked');
    expect(plan.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'invalid-path' }),
    ]));
  });

  test('blocks a selected source that changed after its scan', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    const sourceFile = await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    await fs.writeFile(sourceFile, 'changed-raw');

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());

    expect(plan.entries[0]?.action).toBe('blocked');
    expect(plan.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'changed-since-scan', path: sourceFile }),
    ]));
  });

  test('classifies an existing different-size target as a conflict without hashing', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'source');
    await writeFixture(destination, '100_PANA/P1001.RW2', 'target-is-different-size');
    const snapshot = await snapshotFor(source);
    const hash = vi.fn(hashFile);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies({ hashFile: hash }));

    expect(plan.entries[0]?.action).toBe('conflict');
    expect(plan.summary.conflicts).toBe(1);
    expect(hash).not.toHaveBeenCalled();
  });

  test.each([
    ['same-content', 'skip-identical'],
    ['other-data!!', 'conflict'],
  ] as const)('hashes only equal-sized targets and classifies %s data', async (targetContents, action) => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'same-content');
    await writeFixture(destination, '100_PANA/P1001.RW2', targetContents);
    const snapshot = await snapshotFor(source);
    const hash = vi.fn(hashFile);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies({ hashFile: hash }));

    expect(plan.entries[0]?.action).toBe(action);
    expect(hash).toHaveBeenCalledTimes(2);
  });

  test('records capacity and hardlink preparation failures as blocking issues', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies({ freeBytes: async () => 0, probeHardLinks: async () => false }));

    expect(plan.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'insufficient-space', severity: 'blocking' }),
      expect.objectContaining({ code: 'hardlink-unsupported', severity: 'blocking' }),
    ]));
  });

  test('probes hardlink support for a zero-byte copy even though capacity is zero', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', '');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    const probeHardLinks = vi.fn(async () => false);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies({ probeHardLinks }));

    expect(probeHardLinks).toHaveBeenCalledWith(destination);
    expect(plan.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'hardlink-unsupported', severity: 'blocking' }),
    ]));
  });

  test('carries blocking scan issues and makes the plan non-executable', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    snapshot.issues.push({
      id: 'unreadable-source',
      severity: 'blocking',
      code: 'unreadable-source',
      message: 'permission denied',
      path: source,
    });

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());

    expect(plan.entries[0]?.action).toBe('blocked');
    expect(plan.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unreadable-source', severity: 'blocking' }),
    ]));
  });

  test('lists only absent target folders, not an existing target parent', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(path.join(destination, '100_PANA'), { recursive: true });
    const snapshot = await snapshotFor(source);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());

    expect(plan.entries[0]?.action).toBe('copy');
    expect(plan.foldersToCreate).toEqual([]);
  });
});

describe('validateImportPlan', () => {
  test('immediately validates a plan built with the real hardlink probe', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);

    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    });

    await expect(validateImportPlan(plan)).resolves.toEqual([]);
  });

  test('returns changed-since-plan issues when a source or planned target changes', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    const sourceFile = await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());
    await fs.writeFile(sourceFile, 'changed');
    await writeFixture(destination, '100_PANA/P1001.RW2', 'target');

    const issues = await validateImportPlan(plan);

    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'changed-since-plan', path: sourceFile }),
      expect.objectContaining({ code: 'changed-since-plan', path: path.join(destination, '100_PANA/P1001.RW2') }),
    ]));
  });

  test('rejects a replacement for a skip-identical target', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, '100_PANA/P1001.RW2', 'same-content');
    const target = await writeFixture(destination, '100_PANA/P1001.RW2', 'same-content');
    const snapshot = await snapshotFor(source);
    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());
    await fs.writeFile(target, 'other-data!!');

    const issues = await validateImportPlan(plan);

    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'changed-since-plan', path: target }),
    ]));
  });

  test('blocks execution when a selected source identity exists but cannot be opened for reading', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    const sourceFile = await writeFixture(source, '100_PANA/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['100_PANA/P1001.RW2'],
    }, dependencies());
    const validationDependencies: Partial<ImportPlanValidationDependencies> = {
      openSource: async () => {
        const error = new Error('permission denied') as NodeJS.ErrnoException;
        error.code = 'EACCES';
        throw error;
      },
    };

    const issues = await validateImportPlan(plan, validationDependencies);

    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'changed-since-plan', path: sourceFile }),
    ]));
  });

  test('rechecks writability, space, and hardlinks on the actual existing target parent filesystem', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    const actualParent = path.join(destination, 'mounted-volume');
    await writeFixture(source, 'mounted-volume/P1001.RW2', 'raw');
    await fs.mkdir(actualParent, { recursive: true });
    const snapshot = await snapshotFor(source);
    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['mounted-volume/P1001.RW2'],
    }, dependencies());
    const accessDirectory = vi.fn(async () => undefined);
    const freeBytes = vi.fn(async () => 0);
    const probeHardLinks = vi.fn(async () => false);

    const issues = await validateImportPlan(plan, {
      accessDirectory,
      freeBytes,
      probeHardLinks,
    });

    expect(accessDirectory).toHaveBeenCalledWith(actualParent);
    expect(freeBytes).toHaveBeenCalledWith(actualParent);
    expect(probeHardLinks).toHaveBeenCalledWith(actualParent);
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'insufficient-space', path: actualParent }),
      expect.objectContaining({ code: 'hardlink-unsupported', path: actualParent }),
    ]));
  });

  test('blocks when the nearest existing target parent is not writable', async () => {
    const root = await fixtureRoot();
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    await writeFixture(source, 'new-folder/P1001.RW2', 'raw');
    await fs.mkdir(destination);
    const snapshot = await snapshotFor(source);
    const plan = await buildImportPlan(snapshot, {
      scanId: snapshot.id,
      destinationRoot: destination,
      selectedFileIds: ['new-folder/P1001.RW2'],
    }, dependencies());

    const issues = await validateImportPlan(plan, {
      accessDirectory: async () => {
        const error = new Error('read only') as NodeJS.ErrnoException;
        error.code = 'EACCES';
        throw error;
      },
    });

    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unwritable-target', path: destination }),
    ]));
  });
});
