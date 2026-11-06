import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { PreferencesStore } from '../src/main/services/preferences';
import {
  importPlanRequestSchema,
  importScanStartSchema,
  parseOrThrow,
} from '../src/main/validation';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('import contracts', () => {
  test('accepts only supported optional verification modes', () => {
    const request = { scanId: crypto.randomUUID(), destinationRoot: '/photos/batch', selectedFileIds: ['a.JPG'] };
    expect(parseOrThrow(importPlanRequestSchema, request).verification).toBeUndefined();
    expect(parseOrThrow(importPlanRequestSchema, { ...request, verification: 'sha256' }).verification).toBe('sha256');
    expect(() => parseOrThrow(importPlanRequestSchema, { ...request, verification: 'unknown' })).toThrow();
  });
  test('persists importer chooser roots and hidden preference', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-preferences-'));
    roots.push(root);
    const store = new PreferencesStore(root);
    const saved = await store.update({
      lastWorkspace: 'import',
      importer: {
        sourceRoot: '/run/media/username/LUMIX/DCIM',
        destinationParent: '/photos/inbox',
        includeHidden: true,
      },
    });
    expect(saved.lastWorkspace).toBe('import');
    expect(saved.importer).toEqual({
      sourceRoot: '/run/media/username/LUMIX/DCIM',
      destinationParent: '/photos/inbox',
      includeHidden: true,
    });
  });

  test('defaults importer preferences when reading data from before import support', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-preferences-'));
    roots.push(root);
    await fs.writeFile(path.join(root, 'preferences.json'), JSON.stringify({
      lastWorkspace: 'reconcile',
      reconcile: { extensionsA: ['JPG'], extensionsB: ['RW2'] },
      browser: { sortField: 'name', sortDirection: 'asc' },
      duplicates: { extensions: ['JPG'], includeHidden: false },
      sidecarExtensions: ['XMP'],
    }));

    await expect(new PreferencesStore(root).get()).resolves.toMatchObject({
      importer: { includeHidden: false },
    });
  });

  test('validates absolute scan roots and at most 20000 selected ids', () => {
    expect(() => parseOrThrow(importScanStartSchema, {
      scanId: crypto.randomUUID(),
      sourceRoot: 'DCIM',
      destinationRoot: '/photos/batch',
      includeHidden: false,
    })).toThrow('必须使用绝对路径');
    expect(() => parseOrThrow(importPlanRequestSchema, {
      scanId: crypto.randomUUID(),
      destinationRoot: '/photos/batch',
      selectedFileIds: Array.from({ length: 20_001 }, (_, index) => `A/${index}.JPG`),
    })).toThrow();
  });
});
