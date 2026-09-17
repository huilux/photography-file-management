import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AppPreferences, PreferencesPatch } from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS, normalizeExtensionList } from '../../shared/media-formats';
import { DEFAULT_PURPOSE_CONFIG } from '../../shared/classification-purpose';
import { DEFAULT_CLASSIFICATION_RULES } from '../../shared/classification-rules';
import { classificationPreferencesSchema } from '../validation';

const preferencesSchema: z.ZodType<AppPreferences> = z.object({
  classification: classificationPreferencesSchema.optional(),
  lastWorkspace: z.enum(['reconcile', 'browser', 'classify', 'import', 'duplicates', 'settings']),
  theme: z.enum(['dark', 'light']).default('dark'),
  reconcile: z.object({
    extensionsA: z.array(z.string()),
    extensionsB: z.array(z.string()),
    directoryA: z.string().optional(),
    directoryB: z.string().optional(),
    defaultApplications: z.record(z.string(), z.string()).optional(),
  }),
  browser: z.object({
    root: z.string().optional(),
    currentDirectory: z.string().optional(),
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
  classification: {
    excludedExtensions: [], purposeConfig: DEFAULT_PURPOSE_CONFIG,
    defaultRules: DEFAULT_CLASSIFICATION_RULES, keepEmptySourceFolders: true,
    fileSortField: 'name', fileSortDirection: 'desc', timeLapseLayout: 'preserve',
  },
  lastWorkspace: 'reconcile',
  theme: 'dark',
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

export interface AtomicWriteAdapter {
  syncFile(handle: FileHandle, filePath: string): Promise<void>;
  rename(source: string, target: string): Promise<void>;
  syncDirectory(directory: string): Promise<void>;
}

export async function syncDirectory(directory: string): Promise<void> {
  const handle = await fs.open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const atomicWriteAdapter: AtomicWriteAdapter = {
  syncFile: async (handle) => handle.sync(),
  rename: async (source, target) => fs.rename(source, target),
  syncDirectory,
};

export async function writeJsonAtomic(
  filePath: string,
  value: unknown,
  overrides: Partial<AtomicWriteAdapter> = {},
): Promise<void> {
  const adapter = { ...atomicWriteAdapter, ...overrides };
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  let handle: FileHandle | null = null;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await adapter.syncFile(handle, temporary);
    await handle.close();
    handle = null;
    await adapter.rename(temporary, filePath);
    await adapter.syncDirectory(path.dirname(filePath));
  } catch (error) {
    await handle?.close().catch(() => undefined);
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
  private pendingUpdate: Promise<void> = Promise.resolve();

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
      classification: { ...DEFAULT_PREFERENCES.classification!, ...stored.classification },
      reconcile: { ...DEFAULT_PREFERENCES.reconcile, ...stored.reconcile },
      browser: { ...DEFAULT_PREFERENCES.browser, ...stored.browser },
      duplicates: { ...DEFAULT_PREFERENCES.duplicates, ...stored.duplicates },
      importer: { ...DEFAULT_PREFERENCES.importer, ...stored.importer },
      sidecarExtensions: normalizeExtensionList(stored.sidecarExtensions),
    };
  }

  async update(patch: PreferencesPatch): Promise<AppPreferences> {
    const operation = this.pendingUpdate.then(async () => {
      const current = await this.get();
      const next: AppPreferences = {
        ...current,
        ...patch,
        classification: { ...DEFAULT_PREFERENCES.classification!, ...current.classification, ...patch.classification },
        reconcile: { ...current.reconcile, ...patch.reconcile },
        browser: { ...current.browser, ...patch.browser },
        duplicates: { ...current.duplicates, ...patch.duplicates },
        importer: { ...current.importer, ...patch.importer },
        sidecarExtensions: patch.sidecarExtensions
          ? normalizeExtensionList(patch.sidecarExtensions)
          : current.sidecarExtensions,
      };
      preferencesSchema.parse(next);
      await writeJsonAtomic(this.filePath, next);
      return next;
    });
    this.pendingUpdate = operation.then(() => undefined, () => undefined);
    return operation;
  }
}
