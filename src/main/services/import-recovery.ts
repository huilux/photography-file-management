import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  ImportPlan,
  ImportRecoverySummary,
} from '../../shared/contracts';
import { isWithin } from './filesystem';
import { readJson, writeJsonAtomic } from './preferences';

export interface ImportRecoveryCheckpoint {
  version: 1;
  planId: string;
  sourceRoot: string;
  destinationRoot: string;
  createdAt: string;
  updatedAt: string;
  completedCopyCount: number;
  totalCopyCount: number;
  createdFolders: string[];
  current: {
    copyIndex: number;
    entryId: string;
    temporaryPath: string;
    target: string;
  } | null;
  phase: 'copying' | 'stopping' | 'needs-attention';
}

interface ImportRecoveryPlanRecord {
  version: 1;
  plan: ImportPlan;
}

export interface ImportRecoveryState {
  plan: ImportPlan;
  checkpoint: ImportRecoveryCheckpoint;
}

const identitySchema = z.object({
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

const planRecordSchema: z.ZodType<ImportRecoveryPlanRecord> = z.object({
  version: z.literal(1),
  plan: importPlanSchema,
}).strict();

const currentSchema = z.object({
  copyIndex: z.number().int().nonnegative(),
  entryId: z.string(),
  temporaryPath: z.string(),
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
  createdFolders: z.array(z.string()),
  current: currentSchema.nullable(),
  phase: z.enum(['copying', 'stopping', 'needs-attention']),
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
    && isWithin(resolvedRoot, resolvedTarget)
    && path.dirname(resolvedTemporary) === path.dirname(resolvedTarget)
    && path.basename(resolvedTemporary).startsWith('.photography-import-');
}

export class ImportRecoveryStore {
  readonly planPath: string;
  readonly checkpointPath: string;

  constructor(
    storageDirectory: string,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    this.planPath = path.join(storageDirectory, 'import-recovery-plan.json');
    this.checkpointPath = path.join(storageDirectory, 'import-recovery-checkpoint.json');
  }

  async start(plan: ImportPlan): Promise<ImportRecoveryCheckpoint> {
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
      createdFolders: [],
      current: null,
      phase: 'copying',
    };
    await writeJsonAtomic(this.planPath, planRecordSchema.parse({ version: 1, plan }));
    await writeJsonAtomic(this.checkpointPath, checkpointSchema.parse(checkpoint));
    return checkpoint;
  }

  async writeCheckpoint(checkpoint: ImportRecoveryCheckpoint): Promise<void> {
    checkpoint.updatedAt = this.now();
    await writeJsonAtomic(this.checkpointPath, checkpointSchema.parse(checkpoint));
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
    return { plan: planRecord.plan, checkpoint };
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
        && checkpoint.completedCopyCount <= checkpoint.totalCopyCount;
      return {
        required: true,
        sourceRoot: checkpoint.sourceRoot,
        destinationRoot: checkpoint.destinationRoot,
        completedFiles: checkpoint.completedCopyCount,
        totalFiles: checkpoint.totalCopyCount,
        updatedAt: checkpoint.updatedAt,
        needsAttention: !consistent || checkpoint.phase === 'needs-attention',
        paths: checkpoint.phase === 'needs-attention'
          ? checkpoint.current
            ? [checkpoint.current.temporaryPath, checkpoint.current.target]
            : [this.planPath, this.checkpointPath]
          : undefined,
      };
    } catch (error) {
      return {
        required: true,
        needsAttention: true,
        paths: error instanceof IncompleteImportRecoveryRecordError
          ? error.paths
          : [this.planPath, this.checkpointPath],
      };
    }
  }

  async clear(): Promise<void> {
    await Promise.all([
      fs.rm(this.planPath, { force: true }),
      fs.rm(this.checkpointPath, { force: true }),
    ]);
  }
}
