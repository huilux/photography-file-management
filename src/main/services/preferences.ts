import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AppPreferences, PreferencesPatch } from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS, normalizeExtensionList } from '../../shared/media-formats';

const preferencesSchema: z.ZodType<AppPreferences> = z.object({
  lastWorkspace: z.enum(['reconcile', 'browser', 'classify', 'import', 'duplicates', 'settings']),
  reconcile: z.object({
    extensionsA: z.array(z.string()),
    extensionsB: z.array(z.string()),
    directoryA: z.string().optional(),
    directoryB: z.string().optional(),
  }),
  browser: z.object({
    root: z.string().optional(),
    sortField: z.enum(['name', 'captureTime', 'modifiedTime']),
    sortDirection: z.enum(['asc', 'desc']),
  }),
  duplicates: z.object({
    root: z.string().optional(),
    extensions: z.array(z.string()),
    includeHidden: z.boolean(),
  }),
  importer: z.object({
    sourceRoot: z.string().optional(),
    destinationParent: z.string().optional(),
    includeHidden: z.boolean(),
  }).default({ includeHidden: false }),
  sidecarExtensions: z.array(z.string()),
});

export const DEFAULT_PREFERENCES: AppPreferences = {
  lastWorkspace: 'reconcile',
  reconcile: {
    extensionsA: ['JPG', 'JPEG'],
    extensionsB: ['RW2'],
  },
  browser: {
    sortField: 'name',
    sortDirection: 'asc',
  },
  duplicates: {
    extensions: ['JPG', 'JPEG', 'RW2'],
    includeHidden: false,
  },
  importer: {
    includeHidden: false,
  },
  sidecarExtensions: DEFAULT_SIDECAR_EXTENSIONS,
};

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(temporary, filePath);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readJson<T>(filePath: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return schema.parse(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export class PreferencesStore {
  readonly filePath: string;

  constructor(storageDirectory: string) {
    this.filePath = path.join(storageDirectory, 'preferences.json');
  }

  async get(): Promise<AppPreferences> {
    const stored = await readJson(this.filePath, preferencesSchema);
    if (!stored) {
      return structuredClone(DEFAULT_PREFERENCES);
    }
    return {
      ...DEFAULT_PREFERENCES,
      ...stored,
      reconcile: { ...DEFAULT_PREFERENCES.reconcile, ...stored.reconcile },
      browser: { ...DEFAULT_PREFERENCES.browser, ...stored.browser },
      duplicates: { ...DEFAULT_PREFERENCES.duplicates, ...stored.duplicates },
      importer: { ...DEFAULT_PREFERENCES.importer, ...stored.importer },
      sidecarExtensions: normalizeExtensionList(stored.sidecarExtensions),
    };
  }

  async update(patch: PreferencesPatch): Promise<AppPreferences> {
    const current = await this.get();
    const next: AppPreferences = {
      ...current,
      ...patch,
      reconcile: { ...current.reconcile, ...patch.reconcile },
      browser: { ...current.browser, ...patch.browser },
      duplicates: { ...current.duplicates, ...patch.duplicates },
      importer: { ...current.importer, ...patch.importer },
      sidecarExtensions: patch.sidecarExtensions
        ? normalizeExtensionList(patch.sidecarExtensions)
        : current.sidecarExtensions,
    };
    await writeJsonAtomic(this.filePath, next);
    return next;
  }
}
