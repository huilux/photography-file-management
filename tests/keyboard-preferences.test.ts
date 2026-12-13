import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { DEFAULT_PREFERENCES, PreferencesStore } from '../src/main/services/preferences';
import { preferencesPatchSchema } from '../src/main/validation';

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'keyboard-preferences-')); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

test('new and legacy settings default to standard keys without a migration write', async () => {
  const store = new PreferencesStore(root);
  expect((await store.get()).keyboardMode).toBe('standard');
  const { keyboardMode: _mode, ...legacy } = DEFAULT_PREFERENCES;
  const bytes = JSON.stringify(legacy);
  await fs.writeFile(store.filePath, bytes);
  expect((await store.get()).keyboardMode).toBe('standard');
  expect(await fs.readFile(store.filePath, 'utf8')).toBe(bytes);
});

test('keyboard mode survives a fresh store and unrelated preference updates', async () => {
  const store = new PreferencesStore(root);
  await store.update({ keyboardMode: 'vim' });
  await store.update({ theme: 'light', lastWorkspace: 'browser' });
  expect(await new PreferencesStore(root).get()).toMatchObject({ keyboardMode: 'vim', theme: 'light', lastWorkspace: 'browser' });
  await store.update({ keyboardMode: 'standard' });
  expect((await new PreferencesStore(root).get()).keyboardMode).toBe('standard');
});

test('IPC accepts only the two supported modes', () => {
  expect(preferencesPatchSchema.parse({ keyboardMode: 'vim' })).toEqual({ keyboardMode: 'vim' });
  for (const keyboardMode of ['custom', '', null, 1]) expect(preferencesPatchSchema.safeParse({ keyboardMode }).success).toBe(false);
});
