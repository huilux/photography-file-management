import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';
import { z } from 'zod';
import type {
  ClassificationExecutionResult,
  ClassificationIssue,
  ClassificationMove,
  ClassificationPlan,
  ClassificationPlanRequest,
  ClassificationProgress,
  ClassificationRule,
  FileDescriptor,
  RecoverySummary,
  ScanWarning,
  UndoSummary,
} from '../../shared/contracts';
import {
  comparisonKey,
  normalizeExtensionList,
} from '../../shared/media-formats';
import {
  assertRealDirectory,
  canWriteDirectory,
  identitiesEqual,
  identityFromStats,
  isDirectChild,
  isWithin,
  pathExists,
  readDirectFiles,
} from './filesystem';
import { FileOperationLock } from './file-operation-lock';
import { readJson, writeJsonAtomic } from './preferences';

interface RecoveryRecord {
  version: 1;
  operation: 'classify' | 'undo';
  root: string;
  planId: string;
  createdAt: string;
  updatedAt: string;
  moves: ClassificationMove[];
  completedMoveIds: string[];
  createdFolders: string[];
  phase: 'moving' | 'rolling-back';
}

interface UndoRecord {
  version: 1;
  root: string;
  completedAt: string;
  moves: ClassificationMove[];
}

const identitySchema = z.object({
  size: z.number(),
  mtimeMs: z.number(),
  ino: z.number(),
  dev: z.number(),
});

const moveSchema: z.ZodType<ClassificationMove> = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  targetFolder: z.string(),
  kind: z.enum(['media', 'sidecar']),
  groupId: z.string(),
  follows: z.string().optional(),
  identity: identitySchema,
});

const recoverySchema: z.ZodType<RecoveryRecord> = z.object({
  version: z.literal(1),
  operation: z.enum(['classify', 'undo']),
  root: z.string(),
  planId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  moves: z.array(moveSchema),
  completedMoveIds: z.array(z.string()),
  createdFolders: z.array(z.string()),
  phase: z.enum(['moving', 'rolling-back']),
});

const undoSchema: z.ZodType<UndoRecord> = z.object({
  version: z.literal(1),
  root: z.string(),
  completedAt: z.string(),
  moves: z.array(moveSchema),
});

function issue(
  severity: ClassificationIssue['severity'],
  code: ClassificationIssue['code'],
  message: string,
  pathValue?: string,
  candidates?: string[],
): ClassificationIssue {
  return {
    id: randomUUID(),
    severity,
    code,
    message,
    path: pathValue,
    candidates,
  };
}

function validateFolderName(folderName: string): string | null {
  if (!folderName.trim()) {
    return '文件夹名称不能为空';
  }
  if (folderName === '.' || folderName === '..') {
    return '文件夹名称不能是 . 或 ..';
  }
  if (/[\/\\\0]/u.test(folderName)) {
    return '文件夹名称不能包含路径分隔符';
  }
  if (/[\u0000-\u001f\u007f]/u.test(folderName)) {
    return '文件夹名称不能包含控制字符';
  }
  return null;
}

function makeSummary(plan: Omit<ClassificationPlan, 'summary'>): ClassificationPlan['summary'] {
  return {
    mediaMoves: plan.moves.filter((move) => move.kind === 'media').length,
    sidecarMoves: plan.moves.filter((move) => move.kind === 'sidecar').length,
    staying: plan.staying.length,
    foldersToCreate: plan.foldersToCreate.length,
    warnings: plan.issues.filter((item) => item.severity === 'warning').length,
    blocking: plan.issues.filter((item) => item.severity === 'blocking').length,
  };
}

function isDarktableVersionOf(sidecarBase: string, candidate: FileDescriptor): boolean {
  const escapedStem = candidate.stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedExtension = candidate.extension.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escapedStem}_[0-9]+\\.${escapedExtension}$`, 'iu').test(sidecarBase);
}

function uniqueFiles(files: readonly FileDescriptor[]): FileDescriptor[] {
  return [...new Map(files.map((file) => [file.path, file])).values()];
}

export class ClassificationService {
  readonly recoveryPath: string;
  readonly undoPath: string;
  private readonly preparedPlans = new Map<string, ClassificationPlan>();
  private running = false;
  private stopRequested = false;
  private progressListener: ((progress: ClassificationProgress) => void) | null = null;

  constructor(
    storageDirectory: string,
    private readonly operationLock: FileOperationLock = new FileOperationLock(),
  ) {
    this.recoveryPath = path.join(storageDirectory, 'classification-recovery.json');
    this.undoPath = path.join(storageDirectory, 'classification-undo.json');
  }

  setProgressListener(
    listener: ((progress: ClassificationProgress) => void) | null,
  ): void {
    this.progressListener = listener;
  }

  clearPreparedPlans(): void {
    this.preparedPlans.clear();
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  private emit(progress: ClassificationProgress): void {
    this.progressListener?.(progress);
  }

  async createPlan(request: ClassificationPlanRequest): Promise<ClassificationPlan> {
    const rootStats = await assertRealDirectory(request.root);
    const issues: ClassificationIssue[] = [];
    const normalizedSidecars = normalizeExtensionList(request.sidecarExtensions);
    const sidecarSet = new Set(normalizedSidecars);
    const normalizedRules: ClassificationRule[] = [];
    const claimedExtensions = new Map<string, string>();

    for (const rule of request.rules) {
      const folderError = validateFolderName(rule.folderName);
      const extensions = normalizeExtensionList(rule.extensions);
      if (folderError) {
        issues.push(
          issue(
            'blocking',
            'invalid-rule',
            `${rule.folderName || '未命名规则'}：${folderError}`,
          ),
        );
      }
      if (extensions.length === 0) {
        issues.push(
          issue('blocking', 'invalid-rule', `${rule.folderName || '未命名规则'}：至少选择一个后缀`),
        );
      }
      for (const extension of extensions) {
        const previous = claimedExtensions.get(extension);
        if (previous) {
          issues.push(
            issue(
              'blocking',
              'invalid-rule',
              `后缀 ${extension} 同时出现在“${previous}”和“${rule.folderName}”中`,
            ),
          );
        } else {
          claimedExtensions.set(extension, rule.folderName);
        }
        if (sidecarSet.has(extension)) {
          issues.push(
            issue(
              'blocking',
              'invalid-rule',
              `附属后缀 ${extension} 不需要配置归类规则，它会跟随主体素材移动`,
            ),
          );
        }
      }
      normalizedRules.push({ ...rule, extensions });
    }

    const sourceFolders = await this.resolveSourceFolders(
      request.root,
      rootStats,
      request.sourceFolders ?? [],
      normalizedRules,
      issues,
    );

    const ruleByExtension = new Map<string, ClassificationRule>();
    for (const rule of normalizedRules) {
      for (const extension of rule.extensions) {
        ruleByExtension.set(extension, rule);
      }
    }

    const foldersToCreate: string[] = [];
    const moves: ClassificationMove[] = [];
    const staying: string[] = [];
    const checkedFolders = new Map<string, { path: string; exists: boolean; usable: boolean }>();

    for (const rule of normalizedRules) {
      if (validateFolderName(rule.folderName)) {
        continue;
      }
      const folderPath = path.join(request.root, rule.folderName);
      let exists = false;
      let usable = true;
      try {
        const targetStats = await fs.lstat(folderPath);
        exists = true;
        if (targetStats.isSymbolicLink()) {
          usable = false;
          issues.push(
            issue(
              'blocking',
              'target-is-symlink',
              `目标“${rule.folderName}”是符号链接，不能作为归类目录`,
              folderPath,
            ),
          );
        } else if (!targetStats.isDirectory()) {
          usable = false;
          issues.push(
            issue(
              'blocking',
              'target-not-directory',
              `目标“${rule.folderName}”已存在但不是目录`,
              folderPath,
            ),
          );
        } else {
          if (Number(targetStats.dev) !== Number(rootStats.dev)) {
            usable = false;
            issues.push(
              issue(
                'blocking',
                'cross-device',
                `目标“${rule.folderName}”与导入目录不在同一文件系统`,
                folderPath,
              ),
            );
          }
          if (!(await canWriteDirectory(folderPath))) {
            usable = false;
            issues.push(
              issue(
                'blocking',
                'unwritable-target',
                `目标“${rule.folderName}”不可写`,
                folderPath,
              ),
            );
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          foldersToCreate.push(folderPath);
          if (!(await canWriteDirectory(request.root))) {
            usable = false;
            issues.push(
              issue(
                'blocking',
                'unwritable-target',
                '导入目录不可写，无法创建目标文件夹',
                request.root,
              ),
            );
          }
        } else {
          usable = false;
          issues.push(
            issue(
              'blocking',
              'unwritable-target',
              error instanceof Error ? error.message : String(error),
              folderPath,
            ),
          );
        }
      }
      checkedFolders.set(rule.id, { path: folderPath, exists, usable });
    }

    for (const directory of [request.root, ...sourceFolders]) {
      await this.collectSourcePlan(
        directory,
        {
          root: request.root,
          sidecarSet,
          sidecarResolutions: request.sidecarResolutions,
          ruleByExtension,
          checkedFolders,
        },
        moves,
        staying,
        issues,
      );
    }

    const movesByTarget = new Map<string, ClassificationMove[]>();
    for (const move of moves) {
      movesByTarget.set(move.target, [...(movesByTarget.get(move.target) ?? []), move]);
    }
    for (const [target, duplicates] of movesByTarget) {
      if (duplicates.length > 1) {
        issues.push(
          issue('blocking', 'duplicate-target', `多个来源会产生相同目标路径：${target}`, target),
        );
      }
    }

    const partialPlan: Omit<ClassificationPlan, 'summary'> = {
      id: randomUUID(),
      root: request.root,
      createdAt: new Date().toISOString(),
      rules: normalizedRules,
      sidecarExtensions: normalizedSidecars,
      sourceFolders,
      foldersToCreate: [...new Set(foldersToCreate)],
      moves,
      staying: [...new Set(staying)],
      issues,
    };
    const plan: ClassificationPlan = {
      ...partialPlan,
      summary: makeSummary(partialPlan),
    };
    this.preparedPlans.clear();
    this.preparedPlans.set(plan.id, plan);
    return plan;
  }

  private async resolveSourceFolders(
    root: string,
    rootStats: Stats,
    rawFolders: readonly string[],
    rules: readonly ClassificationRule[],
    issues: ClassificationIssue[],
  ): Promise<string[]> {
    const resolvedRoot = path.resolve(root);
    const candidates = new Set<string>();
    for (const raw of rawFolders) {
      const folder = path.resolve(raw);
      if (folder === resolvedRoot) {
        continue; // 导入目录第一层散文件始终参与，无需显式列出
      }
      if (candidates.has(folder)) {
        continue;
      }
      if (!isWithin(resolvedRoot, folder)) {
        issues.push(
          issue('blocking', 'unreadable-source', `来源文件夹不在导入目录内：${folder}`, folder),
        );
        continue;
      }
      candidates.add(folder);
    }

    const valid: string[] = [];
    for (const folder of candidates) {
      try {
        const stats = await assertRealDirectory(folder);
        if (Number(stats.dev) !== Number(rootStats.dev)) {
          issues.push(
            issue('blocking', 'cross-device', `来源文件夹与导入目录不在同一文件系统：${folder}`, folder),
          );
          continue;
        }
      } catch {
        issues.push(
          issue('blocking', 'unreadable-source', `来源文件夹不可用：${folder}`, folder),
        );
        continue;
      }
      let isTarget = false;
      for (const rule of rules) {
        if (validateFolderName(rule.folderName)) {
          continue;
        }
        if (folder === path.join(resolvedRoot, rule.folderName)) {
          isTarget = true;
          break;
        }
      }
      if (isTarget) {
        issues.push(
          issue('blocking', 'source-is-target', `来源文件夹与目标文件夹相同：${folder}`, folder),
        );
        continue;
      }
      valid.push(folder);
    }
    return valid;
  }

  private async collectSourcePlan(
    directory: string,
    params: {
      root: string;
      sidecarSet: Set<string>;
      sidecarResolutions?: Record<string, string | null>;
      ruleByExtension: Map<string, ClassificationRule>;
      checkedFolders: Map<string, { path: string; exists: boolean; usable: boolean }>;
    },
    moves: ClassificationMove[],
    staying: string[],
    issues: ClassificationIssue[],
  ): Promise<void> {
    let allDirectFiles: FileDescriptor[];
    let readWarnings: ScanWarning[];
    try {
      const result = await readDirectFiles(directory, [...params.sidecarSet]);
      allDirectFiles = result.files;
      readWarnings = result.warnings;
    } catch (error) {
      issues.push(
        issue(
          'blocking',
          'unreadable-source',
          `来源目录不可读：${error instanceof Error ? error.message : String(error)}`,
          directory,
        ),
      );
      return;
    }
    for (const warning of readWarnings) {
      issues.push(issue('blocking', 'unreadable-source', warning.reason, warning.path));
    }
    const visibleFiles = allDirectFiles.filter((file) => !file.name.startsWith('.'));
    const sidecars = visibleFiles.filter((file) => params.sidecarSet.has(file.extension));
    const mediaFiles = visibleFiles.filter((file) => !params.sidecarSet.has(file.extension));
    const mediaByName = new Map<string, FileDescriptor[]>();
    const mediaByStem = new Map<string, FileDescriptor[]>();

    for (const file of mediaFiles) {
      const nameKey = comparisonKey(file.name);
      const stemKey = comparisonKey(file.stem);
      mediaByName.set(nameKey, [...(mediaByName.get(nameKey) ?? []), file]);
      mediaByStem.set(stemKey, [...(mediaByStem.get(stemKey) ?? []), file]);
    }

    const attached = new Map<string, FileDescriptor[]>();
    const handledSidecars = new Set<string>();

    for (const sidecar of sidecars) {
      const manual = params.sidecarResolutions?.[sidecar.path];
      if (manual === null) {
        handledSidecars.add(sidecar.path);
        continue;
      }
      if (manual) {
        const selected = mediaFiles.find((candidate) => candidate.path === manual);
        if (selected) {
          attached.set(selected.path, [...(attached.get(selected.path) ?? []), sidecar]);
          handledSidecars.add(sidecar.path);
          continue;
        }
      }

      const suffixLength = sidecar.extension.length + 1;
      const sidecarBase = sidecar.name.slice(0, -suffixLength);
      const exactCandidates = uniqueFiles([
        ...(mediaByName.get(comparisonKey(sidecarBase)) ?? []),
        ...mediaFiles.filter((candidate) => isDarktableVersionOf(sidecarBase, candidate)),
      ]);
      let candidates = exactCandidates;

      if (candidates.length === 0) {
        const stemCandidates = uniqueFiles(
          mediaByStem.get(comparisonKey(sidecarBase)) ?? [],
        );
        const rawCandidates = stemCandidates.filter((candidate) => candidate.kind === 'raw');
        candidates =
          rawCandidates.length === 1
            ? rawCandidates
            : stemCandidates.length === 1
              ? stemCandidates
              : stemCandidates;
      }

      if (candidates.length === 1) {
        const owner = candidates[0];
        attached.set(owner.path, [...(attached.get(owner.path) ?? []), sidecar]);
        handledSidecars.add(sidecar.path);
      } else if (candidates.length === 0) {
        issues.push(
          issue(
            'warning',
            'orphan-sidecar',
            `找不到 ${sidecar.name} 对应的主体素材，将保持原位`,
            sidecar.path,
          ),
        );
      } else {
        issues.push(
          issue(
            'blocking',
            'ambiguous-sidecar',
            `${sidecar.name} 可以匹配多个主体素材，需要明确选择`,
            sidecar.path,
            candidates.map((candidate) => candidate.path),
          ),
        );
      }
    }

    for (const media of mediaFiles) {
      const rule = params.ruleByExtension.get(media.extension);
      const mediaSidecars = attached.get(media.path) ?? [];
      if (!rule) {
        staying.push(media.path, ...mediaSidecars.map((item) => item.path));
        continue;
      }
      const folder = params.checkedFolders.get(rule.id);
      if (!folder?.usable) {
        staying.push(media.path, ...mediaSidecars.map((item) => item.path));
        continue;
      }

      const groupId = randomUUID();
      const groupFiles: Array<{ file: FileDescriptor; kind: 'media' | 'sidecar' }> = [
        { file: media, kind: 'media' },
        ...mediaSidecars.map((file) => ({ file, kind: 'sidecar' as const })),
      ];
      for (const groupFile of groupFiles) {
        const target = path.join(folder.path, groupFile.file.name);
        if (await pathExists(target)) {
          issues.push(
            issue(
              'blocking',
              'target-conflict',
              `目标已存在同名文件：${target}`,
              target,
            ),
          );
        }
        moves.push({
          id: randomUUID(),
          source: groupFile.file.path,
          target,
          targetFolder: folder.path,
          kind: groupFile.kind,
          groupId,
          follows: groupFile.kind === 'sidecar' ? media.path : undefined,
          identity: groupFile.file.identity,
        });
      }
    }

    for (const sidecar of sidecars) {
      if (!handledSidecars.has(sidecar.path)) {
        staying.push(sidecar.path);
      } else if (![...attached.values()].flat().some((item) => item.path === sidecar.path)) {
        staying.push(sidecar.path);
      }
    }
  }

  private async validateMoves(
    root: string,
    moves: ClassificationMove[],
    foldersToCreate: readonly string[],
    sourceFolders: readonly string[],
    operation: 'classify' | 'undo',
  ): Promise<ClassificationIssue[]> {
    const issues: ClassificationIssue[] = [];
    const rootStats = await assertRealDirectory(root);
    const plannedFolders = new Set(foldersToCreate);

    for (const folder of new Set(moves.map((move) => move.targetFolder))) {
      const targetInScope =
        operation === 'classify'
          ? folder === root || isDirectChild(root, folder)
          : folder === root || isWithin(root, folder);
      if (!targetInScope) {
        issues.push(
          issue(
            'blocking',
            'target-not-directory',
            operation === 'classify'
              ? '目标目录不在导入目录第一层'
              : '目标目录不在导入目录内',
            folder,
          ),
        );
        continue;
      }
      try {
        const stats = await fs.lstat(folder);
        if (stats.isSymbolicLink()) {
          issues.push(issue('blocking', 'target-is-symlink', '目标目录变成了符号链接', folder));
        } else if (!stats.isDirectory()) {
          issues.push(issue('blocking', 'target-not-directory', '目标路径不再是目录', folder));
        } else if (Number(stats.dev) !== Number(rootStats.dev)) {
          issues.push(issue('blocking', 'cross-device', '目标目录不在同一文件系统', folder));
        }
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== 'ENOENT' ||
          !plannedFolders.has(folder)
        ) {
          issues.push(issue('blocking', 'target-not-directory', '目标目录状态已经变化', folder));
        }
      }
    }

    const sourceScope = new Set([root, ...sourceFolders]);
    for (const parent of new Set(moves.map((move) => path.dirname(move.source)))) {
      try {
        const parentStats = await fs.lstat(parent);
        if (parentStats.isSymbolicLink() || !parentStats.isDirectory()) {
          issues.push(issue('blocking', 'changed-since-plan', '来源文件夹不再是真实目录', parent));
        }
      } catch {
        issues.push(issue('blocking', 'changed-since-plan', '来源文件夹已不存在', parent));
      }
    }

    for (const move of moves) {
      const sourceParent = path.dirname(move.source);
      const sourceInScope =
        operation === 'classify'
          ? sourceScope.has(sourceParent)
          : sourceParent === root || isDirectChild(root, sourceParent);
      if (!sourceInScope) {
        issues.push(
          issue('blocking', 'changed-since-plan', '来源文件不在预期目录中', move.source),
        );
        continue;
      }
      if (path.dirname(move.target) !== move.targetFolder) {
        issues.push(
          issue('blocking', 'changed-since-plan', '目标文件路径不属于目标文件夹', move.target),
        );
        continue;
      }
      try {
        const sourceStats = await fs.lstat(move.source);
        if (
          sourceStats.isSymbolicLink() ||
          !sourceStats.isFile() ||
          !identitiesEqual(identityFromStats(sourceStats), move.identity)
        ) {
          issues.push(
            issue('blocking', 'changed-since-plan', '来源文件自生成计划后已经变化', move.source),
          );
        } else if (Number(sourceStats.dev) !== Number(rootStats.dev)) {
          issues.push(
            issue('blocking', 'cross-device', '来源文件与导入目录不在同一文件系统', move.source),
          );
        }
      } catch {
        issues.push(
          issue('blocking', 'changed-since-plan', '来源文件已不存在', move.source),
        );
      }
      if (await pathExists(move.target)) {
        issues.push(
          issue('blocking', 'target-conflict', '目标路径已经被占用', move.target),
        );
      }
    }
    return issues;
  }

  async executePlan(planId: string): Promise<ClassificationExecutionResult> {
    const plan = this.preparedPlans.get(planId);
    if (!plan) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [
          issue(
            'blocking',
            'changed-since-plan',
            '归类计划已失效，请重新生成并检查计划',
          ),
        ],
        message: '归类计划已失效',
      };
    }
    if (plan.summary.blocking > 0) {
      return {
        status: 'blocked',
        moved: 0,
        issues: plan.issues.filter((item) => item.severity === 'blocking'),
        message: '计划存在阻止项，未移动任何文件',
      };
    }
    return this.executeMoves(
      'classify',
      plan.root,
      plan.id,
      plan.moves,
      plan.foldersToCreate,
      plan.sourceFolders,
    );
  }

  private async executeMoves(
    operation: 'classify' | 'undo',
    root: string,
    planId: string,
    moves: ClassificationMove[],
    foldersToCreate: string[],
    sourceFolders: readonly string[],
  ): Promise<ClassificationExecutionResult> {
    if (this.running) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [
          issue('blocking', 'changed-since-plan', '已有文件移动操作正在执行'),
        ],
        message: '已有操作正在执行',
      };
    }
    const releaseOperationLock = this.operationLock.acquire('classification');
    if (!releaseOperationLock) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [
          issue('blocking', 'changed-since-plan', '已有文件操作正在执行'),
        ],
        message: '已有文件操作正在执行',
      };
    }
    this.running = true;
    this.stopRequested = false;

    try {
      this.emit({
        operation,
        phase: 'validating',
        completed: 0,
        total: moves.length,
      });
      const validationIssues = await this.validateMoves(
        root,
        moves,
        foldersToCreate,
        sourceFolders,
        operation,
      );
      if (validationIssues.length > 0) {
        return {
          status: 'blocked',
          moved: 0,
          issues: validationIssues,
          message: '磁盘状态已变化，未移动任何文件',
        };
      }

      const now = new Date().toISOString();
      const record: RecoveryRecord = {
        version: 1,
        operation,
        root,
        planId,
        createdAt: now,
        updatedAt: now,
        moves,
        completedMoveIds: [],
        createdFolders: [],
        phase: 'moving',
      };
      await writeJsonAtomic(this.recoveryPath, record);

      for (const folder of foldersToCreate) {
        await fs.mkdir(folder);
        record.createdFolders.push(folder);
        record.updatedAt = new Date().toISOString();
        await writeJsonAtomic(this.recoveryPath, record);
      }

      try {
        for (const [index, move] of moves.entries()) {
          if (this.stopRequested) {
            throw new Error('用户要求停止并回滚');
          }
          this.emit({
            operation,
            phase: 'moving',
            completed: index,
            total: moves.length,
            source: move.source,
            target: move.target,
          });
          await fs.rename(move.source, move.target);
          record.completedMoveIds.push(move.id);
          record.updatedAt = new Date().toISOString();
          await writeJsonAtomic(this.recoveryPath, record);
        }
      } catch (error) {
        const rollbackSucceeded = await this.rollbackRecord(record);
        return {
          status: rollbackSucceeded ? 'rolled-back' : 'failed',
          moved: record.completedMoveIds.length,
          issues: [],
          message: rollbackSucceeded
            ? `归类已停止并完整回滚：${error instanceof Error ? error.message : String(error)}`
            : '移动失败，且部分文件无法自动回滚；下次启动会进入恢复页面',
        };
      }

      if (operation === 'classify') {
        const undo: UndoRecord = {
          version: 1,
          root,
          completedAt: new Date().toISOString(),
          moves,
        };
        await writeJsonAtomic(this.undoPath, undo);
      } else {
        await fs.rm(this.undoPath, { force: true });
      }
      await fs.rm(this.recoveryPath, { force: true });
      this.preparedPlans.clear();
      this.emit({
        operation,
        phase: 'complete',
        completed: moves.length,
        total: moves.length,
      });
      return {
        status: 'completed',
        moved: moves.length,
        issues: [],
        message: operation === 'classify' ? '归类完成' : '撤销完成',
      };
    } finally {
      this.running = false;
      this.stopRequested = false;
      releaseOperationLock();
    }
  }

  private async rollbackRecord(record: RecoveryRecord): Promise<boolean> {
    record.phase = 'rolling-back';
    record.updatedAt = new Date().toISOString();
    await writeJsonAtomic(this.recoveryPath, record);
    const completed = new Set(record.completedMoveIds);
    const moves = record.moves.filter((move) => completed.has(move.id)).reverse();

    for (const [index, move] of moves.entries()) {
      this.emit({
        operation: 'rollback',
        phase: 'rolling-back',
        completed: index,
        total: moves.length,
        source: move.target,
        target: move.source,
      });
      try {
        if (!(await pathExists(move.target)) || (await pathExists(move.source))) {
          return false;
        }
        await fs.rename(move.target, move.source);
        record.completedMoveIds = record.completedMoveIds.filter((id) => id !== move.id);
        record.updatedAt = new Date().toISOString();
        await writeJsonAtomic(this.recoveryPath, record);
      } catch {
        return false;
      }
    }

    for (const folder of [...record.createdFolders].reverse()) {
      try {
        await fs.rmdir(folder);
      } catch {
        // Only directories created by this operation are considered; non-empty ones stay.
      }
    }
    await fs.rm(this.recoveryPath, { force: true });
    return true;
  }

  async getUndoSummary(): Promise<UndoSummary> {
    const undo = await readJson(this.undoPath, undoSchema);
    if (!undo) {
      return { available: false };
    }
    return {
      available: true,
      completedAt: undo.completedAt,
      root: undo.root,
      moveCount: undo.moves.length,
    };
  }

  async undoLast(): Promise<ClassificationExecutionResult> {
    const undo = await readJson(this.undoPath, undoSchema);
    if (!undo) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [],
        message: '没有可撤销的归类',
      };
    }
    const reversedMoves: ClassificationMove[] = [];
    for (const original of [...undo.moves].reverse()) {
      let identity = original.identity;
      try {
        identity = identityFromStats(await fs.lstat(original.target));
      } catch {
        // Validation will provide the precise blocking result.
      }
      reversedMoves.push({
        ...original,
        id: randomUUID(),
        source: original.target,
        target: original.source,
        targetFolder: path.dirname(original.source),
        identity,
      });
    }
    return this.executeMoves('undo', undo.root, randomUUID(), reversedMoves, [], []);
  }

  async discardUndo(): Promise<void> {
    await fs.rm(this.undoPath, { force: true });
  }

  async getRecoverySummary(): Promise<RecoverySummary> {
    const recovery = await readJson(this.recoveryPath, recoverySchema);
    if (!recovery) {
      return { required: false };
    }
    return {
      required: true,
      root: recovery.root,
      operation: recovery.operation,
      completedMoves: recovery.completedMoveIds.length,
      totalMoves: recovery.moves.length,
      updatedAt: recovery.updatedAt,
    };
  }

  async rollbackRecovery(): Promise<ClassificationExecutionResult> {
    if (this.running) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [],
        message: '已有文件移动操作正在执行',
      };
    }
    const releaseOperationLock = this.operationLock.acquire('classification');
    if (!releaseOperationLock) {
      return {
        status: 'blocked',
        moved: 0,
        issues: [],
        message: '已有文件操作正在执行',
      };
    }
    this.running = true;
    try {
      const recovery = await readJson(this.recoveryPath, recoverySchema);
      if (!recovery) {
        return {
          status: 'completed',
          moved: 0,
          issues: [],
          message: '没有需要恢复的操作',
        };
      }
      const moved = recovery.completedMoveIds.length;
      const succeeded = await this.rollbackRecord(recovery);
      return {
        status: succeeded ? 'rolled-back' : 'failed',
        moved,
        issues: [],
        message: succeeded
          ? '未完成的文件移动已全部回滚'
          : '部分文件状态无法自动判断，请检查来源和目标路径',
      };
    } finally {
      this.running = false;
      releaseOperationLock();
    }
  }

  async discardRecovery(): Promise<void> {
    if (this.running) {
      throw new Error('文件移动操作正在执行，不能清除恢复记录');
    }
    await fs.rm(this.recoveryPath, { force: true });
  }
}
