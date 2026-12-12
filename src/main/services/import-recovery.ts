import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  FileIdentity,
  ImportPlan,
  ImportRecoverySummary,
} from '../../shared/contracts';
import { identityFromStats, isWithin } from './filesystem';
import {
  type AtomicWriteAdapter,
  readJson,
  syncDirectory,
  writeJsonAtomic,
} from './preferences';

export interface ImportRecoveryCheckpoint {
  version: 1;
  planId: string;
  sourceRoot: string;
  destinationRoot: string;
  createdAt: string;
  updatedAt: string;
  completedCopyCount: number;
  totalCopyCount: number;
  createdFolderCount: number;
  current: {
    copyIndex: number;
    entryId: string;
    temporaryPath: string;
    temporaryIdentity: FileIdentity | null;
    target: string;
  } | null;
  phase: 'copying' | 'stopping' | 'needs-attention';
}

export interface RecordedDestinationRoot {
  path: string;
  realPath: string;
  identity: FileIdentity;
}

interface ImportRecoveryPlanRecord {
  version: 1;
  plan: ImportPlan;
  destinationRoot: RecordedDestinationRoot;
}

export interface CreatedFolderRecord {
  version: 1;
  folderIndex: number;
  path: string;
  identity: FileIdentity;
}

export interface ImportRecoveryState {
  plan: ImportPlan;
  destinationRoot: RecordedDestinationRoot;
  checkpoint: ImportRecoveryCheckpoint;
  createdFolders: CreatedFolderRecord[];
}

export interface ImportRecoveryStoreAdapters {
  atomicWrite: Partial<AtomicWriteAdapter>;
  syncFile(handle: FileHandle, filePath: string): Promise<void>;
  syncDirectory(directory: string): Promise<void>;
}

const identitySchema: z.ZodType<FileIdentity> = z.object({
  size: z.number().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  ino: z.number().nonnegative(),
  dev: z.number().nonnegative(),
}).strict();

const issueCodeSchema = z.enum([
  'symlink-skipped',
  'special-file-skipped',
  'unreadable-source',
  'invalid-path',
  'invalid-selection',
  'changed-since-scan',
  'changed-since-plan',
  'target-conflict',
  'unwritable-target',
  'insufficient-space',
  'verification-failed',
  'hardlink-unsupported',
]);

const issueSchema = z.object({
  id: z.string(),
  severity: z.enum(['notice', 'blocking']),
  code: issueCodeSchema,
  message: z.string(),
  path: z.string().optional(),
}).strict();

const planEntrySchema = z.object({
  id: z.string(),
  fileId: z.string(),
  source: z.string(),
  relativePath: z.string(),
  target: z.string(),
  action: z.enum(['copy', 'skip-identical', 'conflict', 'blocked']),
  identity: identitySchema,
  targetIdentity: identitySchema.optional(),
}).strict();

const importPlanSchema: z.ZodType<ImportPlan> = z.object({
  id: z.string(),
  scanId: z.string(),
  sourceRoot: z.string(),
  destinationRoot: z.string(),
  createdAt: z.string(),
  verification: z.enum(['size', 'sha256']).optional(),
  entries: z.array(planEntrySchema),
  foldersToCreate: z.array(z.string()),
  issues: z.array(issueSchema),
  summary: z.object({
    selected: z.number().int().nonnegative(),
    copy: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    conflicts: z.number().int().nonnegative(),
    blocking: z.number().int().nonnegative(),
    selectedBytes: z.number().nonnegative(),
    copyBytes: z.number().nonnegative(),
    sourceFolders: z.number().int().nonnegative(),
  }).strict(),
}).strict();

const destinationRootSchema: z.ZodType<RecordedDestinationRoot> = z.object({
  path: z.string(),
  realPath: z.string(),
  identity: identitySchema,
}).strict();

const planRecordSchema: z.ZodType<ImportRecoveryPlanRecord> = z.object({
  version: z.literal(1),
  plan: importPlanSchema,
  destinationRoot: destinationRootSchema,
}).strict();

const currentSchema = z.object({
  copyIndex: z.number().int().nonnegative(),
  entryId: z.string(),
  temporaryPath: z.string(),
  temporaryIdentity: identitySchema.nullable(),
  target: z.string(),
}).strict();

const checkpointSchema: z.ZodType<ImportRecoveryCheckpoint> = z.object({
  version: z.literal(1),
  planId: z.string(),
  sourceRoot: z.string(),
  destinationRoot: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedCopyCount: z.number().int().nonnegative(),
  totalCopyCount: z.number().int().nonnegative(),
  createdFolderCount: z.number().int().nonnegative(),
  current: currentSchema.nullable(),
  phase: z.enum(['copying', 'stopping', 'needs-attention']),
}).strict();

const createdFolderSchema: z.ZodType<CreatedFolderRecord> = z.object({
  version: z.literal(1),
  folderIndex: z.number().int().nonnegative(),
  path: z.string(),
  identity: identitySchema,
}).strict();

export class IncompleteImportRecoveryRecordError extends Error {
  constructor(readonly paths: string[]) {
    super('素材导入恢复记录不完整');
  }
}

export function isSafeImportTemporary(
  destinationRoot: string,
  temporaryPath: string,
  target: string,
): boolean {
  const resolvedRoot = path.resolve(destinationRoot);
  const resolvedTemporary = path.resolve(temporaryPath);
  const resolvedTarget = path.resolve(target);
  return isWithin(resolvedRoot, resolvedTemporary)
    && resolvedTemporary !== resolvedRoot
    && isWithin(resolvedRoot, resolvedTarget)
    && path.dirname(resolvedTemporary) === path.dirname(resolvedTarget)
    && path.basename(resolvedTemporary).startsWith('.photography-import-');
}

export class ImportRecoveryStore {
  readonly planPath: string;
  readonly checkpointPath: string;
  readonly folderJournalPath: string;
  private readonly adapters: ImportRecoveryStoreAdapters;

  constructor(
    private readonly storageDirectory: string,
    private readonly now: () => string = () => new Date().toISOString(),
    overrides: Partial<ImportRecoveryStoreAdapters> = {},
  ) {
    this.planPath = path.join(storageDirectory, 'import-recovery-plan.json');
    this.checkpointPath = path.join(storageDirectory, 'import-recovery-checkpoint.json');
    this.folderJournalPath = path.join(storageDirectory, 'import-recovery-folders.jsonl');
    this.adapters = {
      atomicWrite: overrides.atomicWrite ?? {},
      syncFile: overrides.syncFile ?? (async (handle) => handle.sync()),
      syncDirectory: overrides.syncDirectory ?? syncDirectory,
    };
  }

  async start(plan: ImportPlan): Promise<ImportRecoveryCheckpoint> {
    return (await this.startState(plan)).checkpoint;
  }

  async startState(plan: ImportPlan): Promise<ImportRecoveryState> {
    const rootStats = await fs.lstat(plan.destinationRoot);
    if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
      throw new Error('目标根目录不是安全的真实目录');
    }
    const destinationRoot: RecordedDestinationRoot = {
      path: path.resolve(plan.destinationRoot),
      realPath: await fs.realpath(plan.destinationRoot),
      identity: identityFromStats(rootStats),
    };
    const copyCount = plan.entries.filter((entry) => entry.action === 'copy').length;
    const createdAt = this.now();
    const checkpoint: ImportRecoveryCheckpoint = {
      version: 1,
      planId: plan.id,
      sourceRoot: plan.sourceRoot,
      destinationRoot: plan.destinationRoot,
      createdAt,
      updatedAt: createdAt,
      completedCopyCount: 0,
      totalCopyCount: copyCount,
      createdFolderCount: 0,
      current: null,
      phase: 'copying',
    };
    await writeJsonAtomic(
      this.planPath,
      planRecordSchema.parse({ version: 1, plan, destinationRoot }),
      this.adapters.atomicWrite,
    );
    const journal = await fs.open(this.folderJournalPath, 'w', 0o600);
    try {
      await this.adapters.syncFile(journal, this.folderJournalPath);
    } finally {
      await journal.close();
    }
    await this.adapters.syncDirectory(this.storageDirectory);
    await writeJsonAtomic(
      this.checkpointPath,
      checkpointSchema.parse(checkpoint),
      this.adapters.atomicWrite,
    );
    return {
      plan,
      destinationRoot,
      checkpoint,
      createdFolders: [],
    };
  }

  async recordCreatedFolder(
    checkpoint: ImportRecoveryCheckpoint,
    folderIndex: number,
    folderPath: string,
    identity: FileIdentity,
  ): Promise<CreatedFolderRecord> {
    if (folderIndex !== checkpoint.createdFolderCount) {
      throw new Error('创建目录恢复记录不是连续前缀');
    }
    const record = createdFolderSchema.parse({
      version: 1,
      folderIndex,
      path: folderPath,
      identity,
    });
    const journal = await fs.open(this.folderJournalPath, 'a', 0o600);
    try {
      await journal.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
      await this.adapters.syncFile(journal, this.folderJournalPath);
    } finally {
      await journal.close();
    }
    checkpoint.createdFolderCount = folderIndex + 1;
    await this.writeCheckpoint(checkpoint);
    return record;
  }

  async writeCheckpoint(checkpoint: ImportRecoveryCheckpoint): Promise<void> {
    checkpoint.updatedAt = this.now();
    await writeJsonAtomic(
      this.checkpointPath,
      checkpointSchema.parse(checkpoint),
      this.adapters.atomicWrite,
    );
  }

  private async readCreatedFolders(
    plan: ImportPlan,
    count: number,
  ): Promise<CreatedFolderRecord[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.folderJournalPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && count === 0) return [];
      throw error;
    }
    const lines = raw.split('\n').filter(Boolean);
    if (lines.length < count) {
      throw new IncompleteImportRecoveryRecordError([this.folderJournalPath]);
    }
    return lines.slice(0, count).map((line, index) => {
      const record = createdFolderSchema.parse(JSON.parse(line));
      const plannedPath = plan.foldersToCreate[index];
      if (record.folderIndex !== index || !plannedPath
        || path.resolve(record.path) !== path.resolve(plannedPath)) {
        throw new IncompleteImportRecoveryRecordError([
          record.path,
          this.folderJournalPath,
        ]);
      }
      return record;
    });
  }

  async load(): Promise<ImportRecoveryState | null> {
    const [planRecord, checkpoint] = await Promise.all([
      readJson(this.planPath, planRecordSchema),
      readJson(this.checkpointPath, checkpointSchema),
    ]);
    if (!planRecord && !checkpoint) return null;
    if (!planRecord || !checkpoint) {
      throw new IncompleteImportRecoveryRecordError([
        !planRecord ? this.planPath : this.checkpointPath,
      ]);
    }
    const createdFolders = await this.readCreatedFolders(
      planRecord.plan,
      checkpoint.createdFolderCount,
    );
    return {
      plan: planRecord.plan,
      destinationRoot: planRecord.destinationRoot,
      checkpoint,
      createdFolders,
    };
  }

  async getSummary(): Promise<ImportRecoverySummary> {
    try {
      const state = await this.load();
      if (!state) return { required: false };
      const { plan, checkpoint } = state;
      const consistent = checkpoint.planId === plan.id
        && path.resolve(checkpoint.sourceRoot) === path.resolve(plan.sourceRoot)
        && path.resolve(checkpoint.destinationRoot) === path.resolve(plan.destinationRoot)
        && checkpoint.totalCopyCount === plan.entries.filter((entry) => entry.action === 'copy').length
        && checkpoint.completedCopyCount <= checkpoint.totalCopyCount
        && checkpoint.createdFolderCount <= plan.foldersToCreate.length;
      return {
        required: true,
        sourceRoot: checkpoint.sourceRoot,
        destinationRoot: checkpoint.destinationRoot,
        completedFiles: checkpoint.completedCopyCount,
        totalFiles: checkpoint.totalCopyCount,
        updatedAt: checkpoint.updatedAt,
        needsAttention: !consistent || checkpoint.phase === 'needs-attention',
        ...(!consistent ? { reason: '复制计划和进度记录不一致，无法安全判断已完成的文件。' }
          : checkpoint.phase === 'needs-attention' ? { reason: '上一次清理未完成，需要核对本次任务的文件状态。' } : {}),
        paths: !consistent ? [this.planPath, this.checkpointPath, this.folderJournalPath]
          : checkpoint.phase === 'needs-attention'
          ? checkpoint.current
            ? [checkpoint.current.temporaryPath, checkpoint.current.target]
            : [this.planPath, this.checkpointPath, this.folderJournalPath]
          : undefined,
      };
    } catch (error) {
      return {
        required: true,
        needsAttention: true,
        reason: error instanceof IncompleteImportRecoveryRecordError
          ? '导入恢复记录不完整，无法核对已完成的副本和半成品。'
          : '无法读取或验证导入恢复记录，请检查文件内容和访问权限。',
        paths: error instanceof IncompleteImportRecoveryRecordError
          ? error.paths
          : [this.planPath, this.checkpointPath, this.folderJournalPath],
      };
    }
  }

  async clear(): Promise<void> {
    let failure: unknown;
    for (const recordPath of [this.planPath, this.checkpointPath, this.folderJournalPath]) {
      try {
        await fs.rm(recordPath, { force: true });
      } catch (error) {
        failure ??= error;
      }
    }
    try {
      await this.adapters.syncDirectory(this.storageDirectory);
    } catch (error) {
      failure ??= error;
    }
    if (failure) throw failure;
  }
}
