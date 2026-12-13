import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { constants, type Stats } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  AppPreferences,
  PreferencesPatch,
  PreferencesRecoverySummary,
  PreferencesResetResult,
} from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS, normalizeExtensionList } from '../../shared/media-formats';
import { DEFAULT_PURPOSE_CONFIG } from '../../shared/classification-purpose';
import { DEFAULT_CLASSIFICATION_RULES } from '../../shared/classification-rules';
import { classificationPreferencesSchema } from '../validation';

const preferencesSchema: z.ZodType<AppPreferences> = z.object({
  classification: classificationPreferencesSchema.optional(),
  lastWorkspace: z.enum(['reconcile', 'browser', 'classify', 'import', 'duplicates', 'settings']),
  theme: z.enum(['dark', 'light']).default('dark'),
  keyboardMode: z.enum(['standard', 'vim']).default('standard'),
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
  keyboardMode: 'standard',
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
    let opened: { handle: FileHandle; stats: Stats };
    try {
      opened = await this.openSettingsFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(DEFAULT_PREFERENCES);
      throw error;
    }
    let stored: AppPreferences;
    try {
      stored = preferencesSchema.parse(JSON.parse(await opened.handle.readFile('utf8')));
    } finally {
      await opened.handle.close();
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

  async getRecoverySummary(): Promise<PreferencesRecoverySummary> {
    try {
      await this.get();
      return { required: false };
    } catch {
      try {
        const original = await this.openCorrupted();
        await original.handle.close();
        return { required: true, path: this.filePath, canReset: true, reason: '设置文件内容损坏或不符合当前格式。' };
      } catch (error) {
        return { required: true, path: this.filePath, canReset: false, reason: `设置暂不可恢复：${error instanceof Error ? error.message : String(error)}` };
      }
    }
  }

  private async openSettingsFile(): Promise<{ handle: FileHandle; stats: Stats }> {
    const entry = await fs.lstat(this.filePath);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('设置路径不是普通文件，请检查路径后重新读取。');
    const handle = await fs.open(this.filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.size > 1024 * 1024) throw new Error('设置文件类型或大小异常，请检查原文件后重新读取。');
      return { handle, stats };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  private async openCorrupted(): Promise<{ handle: FileHandle; bytes: Buffer; stats: Stats }> {
    const { handle, stats } = await this.openSettingsFile();
    try {
      const bytes = await handle.readFile();
      let valid = false;
      try {
        valid = preferencesSchema.safeParse(JSON.parse(bytes.toString('utf8'))).success;
      } catch {
        // Invalid JSON can be backed up without interpreting its contents.
      }
      if (valid) throw new Error('设置已可读取，请重新读取本地状态。');
      await this.assertOriginalUnchanged(handle, stats);
      return { handle, bytes, stats };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  private async assertOriginalUnchanged(handle: FileHandle, original: Stats): Promise<void> {
    const [opened, entry] = await Promise.all([handle.stat(), fs.lstat(this.filePath)]);
    if ([opened, entry].some((stats) => !stats.isFile() || stats.isSymbolicLink()
      || stats.dev !== original.dev || stats.ino !== original.ino || stats.size !== original.size
      || stats.mtimeMs !== original.mtimeMs || stats.ctimeMs !== original.ctimeMs)) {
      throw new Error('设置文件在恢复期间发生变化，请重新读取本地状态。');
    }
  }

  async resetCorrupted(): Promise<PreferencesResetResult> {
    const operation = this.pendingUpdate.then(async () => {
      const original = await this.openCorrupted();
      const backupPath = path.join(path.dirname(this.filePath), `preferences.backup-${randomUUID()}.json`);
      let backup: FileHandle | null = null;
      let backupCreated = false;
      let backupComplete = false;
      try {
        backup = await fs.open(backupPath, 'wx', 0o600);
        backupCreated = true;
        await backup.writeFile(original.bytes);
        await backup.sync();
        await backup.close();
        backup = null;
        backupComplete = true;
        await syncDirectory(path.dirname(backupPath));
        await this.assertOriginalUnchanged(original.handle, original.stats);
        const preferences = structuredClone(DEFAULT_PREFERENCES);
        await writeJsonAtomic(this.filePath, preferences, {
          rename: async (source, target) => {
            await this.assertOriginalUnchanged(original.handle, original.stats);
            await fs.rename(source, target);
          },
        });
        return { preferences, backupPath };
      } catch (error) {
        await backup?.close().catch(() => undefined);
        if (backupCreated && !backupComplete) await fs.rm(backupPath).catch(() => undefined);
        if (backupComplete) throw new Error(`${error instanceof Error ? error.message : String(error)}；原设置备份：${backupPath}`);
        throw error;
      } finally {
        await original.handle.close();
      }
    });
    this.pendingUpdate = operation.then(() => undefined, () => undefined);
    return operation;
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
