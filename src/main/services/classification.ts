import type { PreparationContext } from './preparation';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';
import { constants } from 'node:fs';
import { z } from 'zod';
import { validateClassificationFolder as validateFolderName } from '../../shared/classification-rules';
import { classificationExcludedExtensions, DEFAULT_PURPOSE_CONFIG, PURPOSE_LABELS, resolveClassificationPurpose, validatePurposeConfig, validateTimeLapseGroups } from '../../shared/classification-purpose';
import type { TaskReportStore } from './task-reports';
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
  RecoveryProgress,
  ScanWarning,
  TimeLapseGroup,
  UndoSummary,
} from '../../shared/contracts';
import {
  comparisonKey,
  RAW_EXTENSIONS,
  normalizeExtensionList,
} from '../../shared/media-formats';
import {
  assertRealDirectory,
  canWriteDirectory,
  identitiesEqual,
  identityFromStats,
  isWithin,
  pathExists,
  readDirectFiles,
} from './filesystem';
import { FileOperationLock } from './file-operation-lock';
import { readJson, writeJsonAtomic } from './preferences';
import { ClassificationRecoveryStore, moveSchema, removedSourceFolderSchema, type RecoveryRecord, type RemovedSourceFolder } from './classification-recovery';

interface UndoRecord {
  version: 1;
  root: string;
  completedAt: string;
  moves: ClassificationMove[];
  createdFolders: string[];
  removedSourceFolders: RemovedSourceFolder[];
}

const RECOVERY_RECORD_ERROR = '归类恢复记录无法读取、内容不完整或格式不受支持，请核对记录路径后重试；也可仅放弃记录并手动检查素材';

const undoSchema: z.ZodType<UndoRecord> = z.object({
  version: z.literal(1),
  root: z.string(),
  completedAt: z.string(),
  moves: z.array(moveSchema),
  createdFolders: z.array(z.string()).default([]),
  removedSourceFolders: z.array(removedSourceFolderSchema).default([]),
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

function directoryChain(root: string, folder: string): string[] {
  if (!isWithin(root, folder)) throw new Error('目录必须位于素材目录内');
  const relative = path.relative(root, folder);
  if (!relative) return [];
  const parts = relative.split(path.sep);
  return parts.map((_, index) => path.join(root, ...parts.slice(0, index + 1)));
}

async function assertSourceChain(root: string, folder: string): Promise<void> {
  const rootStats = await assertRealDirectory(root);
  for (const current of directoryChain(root, folder)) {
    const stats = await assertRealDirectory(current);
    if (stats.dev !== rootStats.dev) throw new Error('来源目录不在同一文件系统');
  }
}

async function readRecoveryFile(root: string, file: string): Promise<Stats | null> {
  if (path.resolve(file) === path.resolve(root) || !isWithin(root, file)) throw new Error('恢复路径不在素材目录内');
  const rootStats = await assertRealDirectory(root);
  for (const directory of directoryChain(root, path.dirname(file))) {
    try {
      const stats = await fs.lstat(directory);
      if (stats.isSymbolicLink() || !stats.isDirectory() || stats.dev !== rootStats.dev) throw new Error(`恢复路径包含已变化的目录：${directory}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

interface RollbackResult {
  succeeded: boolean;
  moved: number;
  issues: ClassificationIssue[];
}

async function inspectTargetDirectory(root: string, folder: string, allowedMissing?: ReadonlySet<string>) {
  const rootStats = await assertRealDirectory(root);
  const missing: string[] = [];
  const issues: ClassificationIssue[] = [];
  for (const current of [root, ...directoryChain(root, folder)]) {
    try {
      const stats = await fs.lstat(current);
      if (stats.isSymbolicLink()) {
        issues.push(issue('blocking', 'target-is-symlink', '目标路径包含符号链接', current));
      } else if (!stats.isDirectory()) {
        issues.push(issue('blocking', 'target-not-directory', '目标路径包含非目录项目', current));
      } else if (stats.dev !== rootStats.dev) {
        issues.push(issue('blocking', 'cross-device', '目标目录不在同一文件系统', current));
      } else if (!(await canWriteDirectory(current))) {
        issues.push(issue('blocking', 'unwritable-target', '目标目录不可写', current));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && (!allowedMissing || allowedMissing.has(current))) {
        missing.push(current);
      } else {
        issues.push(issue('blocking', 'target-not-directory', '目标目录状态已经变化或无法访问', current));
      }
    }
    if (issues.length) break;
  }
  return { missing, issues };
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
  private readonly recovery: ClassificationRecoveryStore;
  private planController: AbortController | null = null;
  private readonly preparedPlans = new Map<string, ClassificationPlan>();
  private running = false;
  private undoPreparing = false;
  private stopRequested = false;
  private progressListener: ((progress: ClassificationProgress) => void) | null = null;

  constructor(
    storageDirectory: string,
    private readonly operationLock: FileOperationLock = new FileOperationLock(),
    private readonly reports?: TaskReportStore,
  ) {
    this.recovery = new ClassificationRecoveryStore(storageDirectory);
    this.recoveryPath = this.recovery.checkpointPath;
    this.undoPath = path.join(storageDirectory, 'classification-undo.json');
  }

  get isRunning(): boolean { return this.running || this.undoPreparing; }

  async assertNoPendingRecovery(): Promise<void> {
    if (await pathExists(this.recoveryPath)) throw new Error('归类恢复状态尚未处理，请先完成恢复再开始文件操作');
  }

  setProgressListener(
    listener: ((progress: ClassificationProgress) => void) | null,
  ): void {
    this.progressListener = listener;
  }

  clearPreparedPlans(): void {
    this.planController?.abort();
    this.planController = null;
    this.preparedPlans.clear();
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  private emit(progress: ClassificationProgress): void {
    this.progressListener?.(progress);
  }

  private stoppedBeforeMoving(operation: 'classify' | 'undo'): ClassificationExecutionResult {
    return { status: 'rolled-back', moved: 0, issues: [], message: `${operation === 'undo' ? '撤销' : '归类'}已停止，未移动任何文件` };
  }

  async createPlan(request: ClassificationPlanRequest, task?: PreparationContext): Promise<ClassificationPlan> {
    this.clearPreparedPlans();
    const controller = new AbortController();
    this.planController = controller;
    const context: PreparationContext = {
      signal: task ? AbortSignal.any([task.signal, controller.signal]) : controller.signal,
      report: task?.report ?? (() => undefined),
    };
    try { return await this.buildPlan(request, context); }
    finally { controller.abort(); if (this.planController === controller) this.planController = null; }
  }

  private async buildPlan(request: ClassificationPlanRequest, task: PreparationContext): Promise<ClassificationPlan> {
    task.signal.throwIfAborted();
    task.report({ stage: 'checking', completed: 0, total: null, currentPath: request.root });
    const rootStats = await assertRealDirectory(request.root);
    const issues: ClassificationIssue[] = [];
    const exclusions = request.exclusions ?? [];
    for (const exclusion of exclusions) {
      if (!isWithin(request.root, exclusion.path)) issues.push(issue('blocking', 'invalid-rule', '后缀排除范围必须位于素材目录内', exclusion.path));
    }
    const excludedByDirectory = new Map<string, Set<string>>();
    const excludedIn = (directory: string) => {
      if (!excludedByDirectory.has(directory)) excludedByDirectory.set(directory, classificationExcludedExtensions(directory, exclusions));
      return excludedByDirectory.get(directory)!;
    };
    const config = request.purposeConfig ?? DEFAULT_PURPOSE_CONFIG;
    const groups = request.timeLapseGroups ?? [];
    const assignments = request.assignments ?? [];
    const configError = validatePurposeConfig(config) || validateTimeLapseGroups(groups);
    if (configError) issues.push(issue('blocking', 'invalid-rule', configError));
    for (const group of groups) {
      const seen = new Set<string>();
      for (const folder of group.sourceOrder ?? []) {
        if (!isWithin(request.root, folder) || seen.has(folder)) {
          issues.push(issue('blocking', 'invalid-rule', '延时组来源顺序包含重复或素材目录外的路径', folder));
        }
        seen.add(folder);
      }
    }
    const assignmentKeys = new Set<string>();
    for (const assignment of assignments) {
      const key = `${assignment.scope}:${assignment.path}`;
      if (!isWithin(request.root, assignment.path) || assignmentKeys.has(key)
        || (assignment.purpose === 'timelapse' && !groups.some((group) => group.id === assignment.timeLapseGroupId))) {
        issues.push(issue('blocking', 'invalid-rule', '用途指定冲突、超出素材目录或缺少延时组', assignment.path));
      }
      assignmentKeys.add(key);
    }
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
      task.signal,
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
      task.signal.throwIfAborted();
      if (validateFolderName(rule.folderName)) {
        continue;
      }
      const folderPath = path.join(request.root, rule.folderName);
      const inspected = await inspectTargetDirectory(request.root, folderPath);
      issues.push(...inspected.issues);
      foldersToCreate.push(...inspected.missing);
      checkedFolders.set(rule.id, {
        path: folderPath,
        exists: !inspected.missing.includes(folderPath),
        usable: inspected.issues.length === 0,
      });
    }

    const specialFolders = new Map<string, boolean>();
    const checkedGroups = new Set<string>();
    const destination = async (media: FileDescriptor) => {
      task.signal.throwIfAborted();
      const directory = path.dirname(media.path);
      if (excludedIn(directory).has(media.extension)) return null;
      const resolved = resolveClassificationPurpose(request.root, directory, media.path, assignments, config);
      const purposeLabel = resolved.purpose === 'timelapse'
        ? `延时 · ${groups.find((group) => group.id === resolved.timeLapseGroupId)?.name ?? '未指定组'}`
        : PURPOSE_LABELS[resolved.purpose];
      if (resolved.purpose === 'skip') return null;
      if (resolved.purpose === 'ordinary') {
        const rule = ruleByExtension.get(media.extension);
        const folder = rule && checkedFolders.get(rule.id);
        return folder?.usable ? { path: folder.path, purpose: resolved.purpose, purposeLabel, purposeReason: resolved.reason } : null;
      }
      if (configError) return null;
      let targetFolder: string;
      if (resolved.purpose === 'proxy') {
        targetFolder = path.join(request.root, config.proxyTarget, path.relative(resolved.base, directory));
      } else {
        const group = groups.find((item) => item.id === resolved.timeLapseGroupId);
        if (!group) return null;
        const groupFolder = path.join(request.root, config.timeLapseTarget, group.name);
        if (!checkedGroups.has(group.id)) {
          checkedGroups.add(group.id);
          if (await pathExists(groupFolder)) issues.push(issue('blocking', 'target-conflict', '同名延时组目录已存在，请修改组名；不会自动合并拍摄组', groupFolder));
        }
        const formatFolder = group.splitFormats
          ? ['JPG', 'JPEG', 'JPE'].includes(media.extension) ? 'JPG' : RAW_EXTENSIONS.has(media.extension) ? 'RAW' : ''
          : '';
        targetFolder = path.join(groupFolder, formatFolder, group.layout === 'preserve' ? path.relative(request.root, directory) : '');
      }
      if (!specialFolders.has(targetFolder)) {
        const inspected = await inspectTargetDirectory(request.root, targetFolder);
        issues.push(...inspected.issues);
        foldersToCreate.push(...inspected.missing);
        specialFolders.set(targetFolder, inspected.issues.length === 0);
      }
      return specialFolders.get(targetFolder) ? { path: targetFolder, purpose: resolved.purpose, purposeLabel, purposeReason: resolved.reason, timeLapseGroupId: resolved.timeLapseGroupId } : null;
    };

    const directories = [...(request.includeRootFiles === false ? [] : [request.root]), ...sourceFolders];
    for (const [index, directory] of directories.entries()) {
      task.signal.throwIfAborted();
      task.report({ stage: 'checking', completed: index, total: directories.length, currentPath: directory });
      await this.collectSourcePlan(
        directory,
        {
          root: request.root,
          task,
          sidecarSet,
          excludedExtensions: excludedIn(directory),
          sidecarResolutions: request.sidecarResolutions,
          destination,
        },
        moves,
        staying,
        issues,
      );
    }

    task.signal.throwIfAborted();
    task.report({ stage: 'finalizing', completed: 0, total: moves.length });
    await this.numberTimeLapseMoves(request.root, groups, moves, issues, task.signal);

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
      includeRootFiles: request.includeRootFiles ?? true,
      exclusions,
      cleanupSourceFolders: sourceFolders.filter((folder) => resolveClassificationPurpose(request.root, folder, undefined, assignments, config).purpose !== 'skip'),
      keepEmptySourceFolders: request.keepEmptySourceFolders ?? true,
      foldersToCreate: [...new Set(foldersToCreate)].sort((a, b) => a.split(path.sep).length - b.split(path.sep).length),
      moves,
      staying: [...new Set(staying)],
      issues,
    };
    const plan: ClassificationPlan = {
      ...partialPlan,
      summary: makeSummary(partialPlan),
    };
    task.signal.throwIfAborted();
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
    signal?: AbortSignal,
  ): Promise<string[]> {
    const resolvedRoot = path.resolve(root);
    const candidates = new Set<string>();
    for (const raw of rawFolders) {
      const folder = path.resolve(raw);
      if (folder === resolvedRoot) {
        continue; // 素材目录第一层由 includeRootFiles 单独决定，不在子目录列表中重复列出
      }
      if (candidates.has(folder)) {
        continue;
      }
      if (!isWithin(resolvedRoot, folder)) {
        issues.push(
          issue('blocking', 'unreadable-source', `来源文件夹不在素材目录内：${folder}`, folder),
        );
        continue;
      }
      candidates.add(folder);
    }

    const valid: string[] = [];
    for (const folder of candidates) {
      signal?.throwIfAborted();
      try {
        await assertSourceChain(resolvedRoot, folder);
        const stats = await assertRealDirectory(folder);
        if (Number(stats.dev) !== Number(rootStats.dev)) {
          issues.push(
            issue('blocking', 'cross-device', `来源文件夹与素材目录不在同一文件系统：${folder}`, folder),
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

  private async numberTimeLapseMoves(
    root: string,
    groups: readonly TimeLapseGroup[],
    moves: ClassificationMove[],
    issues: ClassificationIssue[],
    signal?: AbortSignal,
  ): Promise<void> {
    const numberedGroups = groups.filter((item) => item.sequenceNaming);
    if (numberedGroups.length === 0) return;
    const numberedIds = new Set(numberedGroups.map((item) => item.id));
    const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    const paired = new Map<string, ClassificationMove[]>();
    for (const move of moves) paired.set(move.groupId, [...(paired.get(move.groupId) ?? []), move]);
    for (const group of numberedGroups) {
      const media = moves.filter((move) => move.kind === 'media' && move.timeLapseGroupId === group.id
        && (['JPG', 'JPEG', 'JPE'].includes(path.extname(move.source).slice(1).toLocaleUpperCase('en-US'))
          || RAW_EXTENSIONS.has(path.extname(move.source).slice(1).toLocaleUpperCase('en-US'))));
      const byExtension = new Map<string, ClassificationMove[]>();
      for (const move of media) {
        const extension = path.extname(move.source).toLocaleUpperCase('en-US');
        const existing = byExtension.get(extension);
        if (existing) existing.push(move); else byExtension.set(extension, [move]);
      }
      for (const extensionMoves of byExtension.values()) {
        const ordered = extensionMoves.sort((left, right) => {
          const rank = (value: ClassificationMove) => {
            const directory = path.dirname(value.source);
            let index = Number.MAX_SAFE_INTEGER;
            let depth = -1;
            for (const [candidate, folder] of (group.sourceOrder ?? []).entries()) {
              if (folder.length > depth && isWithin(folder, directory)) { index = candidate; depth = folder.length; }
            }
            return index;
          };
          return rank(left) - rank(right)
            || collator.compare(path.relative(root, path.dirname(left.source)), path.relative(root, path.dirname(right.source)))
            || collator.compare(path.basename(left.source), path.basename(right.source))
            || left.source.localeCompare(right.source);
        });
        const width = Math.max(6, String(ordered.length).length);
        for (const [index, move] of ordered.entries()) {
          const oldName = path.basename(move.source);
          const oldStem = path.parse(oldName).name;
          const newStem = `frame_${String(index + 1).padStart(width, '0')}`;
          const newName = `${newStem}${path.extname(move.source).toLocaleUpperCase('en-US')}`;
          move.target = path.join(move.targetFolder, newName);
          for (const sidecar of paired.get(move.groupId) ?? []) {
            if (sidecar.kind !== 'sidecar') continue;
            const oldSidecarName = path.basename(sidecar.source);
            const lower = oldSidecarName.toLocaleLowerCase('en-US');
            let newSidecarName: string | null = null;
            if (lower.startsWith(`${oldName.toLocaleLowerCase('en-US')}.`) || lower.startsWith(`${oldName.toLocaleLowerCase('en-US')}_`)) {
              newSidecarName = newName + oldSidecarName.slice(oldName.length);
            } else if (lower.startsWith(`${oldStem.toLocaleLowerCase('en-US')}.`) || lower.startsWith(`${oldStem.toLocaleLowerCase('en-US')}_`)) {
              newSidecarName = newStem + oldSidecarName.slice(oldStem.length);
            }
            if (newSidecarName === null) {
              issues.push(issue('blocking', 'invalid-rule', `无法安全地给附属文件连续编号：${sidecar.source}`, sidecar.source));
              continue;
            }
            sidecar.target = path.join(sidecar.targetFolder, newSidecarName);
          }
        }
      }
    }
    for (const move of moves) {
      signal?.throwIfAborted();
      if (move.timeLapseGroupId && numberedIds.has(move.timeLapseGroupId)
        && await pathExists(move.target)) {
        issues.push(issue('blocking', 'target-conflict', `连续编号目标已存在：${move.target}`, move.target));
      }
    }
  }

  private async collectSourcePlan(
    directory: string,
    params: {
      root: string;
      task?: PreparationContext;
      sidecarSet: Set<string>;
      excludedExtensions: Set<string>;
      sidecarResolutions?: Record<string, string | null>;
      destination: (file: FileDescriptor) => Promise<{ path: string; purpose: ClassificationMove['purpose']; purposeLabel: string; purposeReason: string; timeLapseGroupId?: string } | null>;
    },
    moves: ClassificationMove[],
    staying: string[],
    issues: ClassificationIssue[],
  ): Promise<void> {
    let allDirectFiles: FileDescriptor[];
    let readWarnings: ScanWarning[];
    try {
      const result = await readDirectFiles(directory, [...params.sidecarSet], params.task?.signal);
      allDirectFiles = result.files;
      readWarnings = result.warnings;
    } catch (error) {
      params.task?.signal.throwIfAborted();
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
    const allSidecars = visibleFiles.filter((file) => params.sidecarSet.has(file.extension));
    const sidecars = allSidecars.filter((file) => !params.excludedExtensions.has(file.extension));
    staying.push(...allSidecars.filter((file) => params.excludedExtensions.has(file.extension)).map((file) => file.path));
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

    for (const [index, sidecar] of sidecars.entries()) {
      params.task?.signal.throwIfAborted();
      if (params.task && index % 128 === 0) await yieldToEventLoop(undefined, { signal: params.task.signal });
      params.task?.report({ stage: 'checking', completed: index, total: sidecars.length, currentPath: sidecar.path });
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
        const destinations = await Promise.all(candidates.map((candidate) => params.destination(candidate)));
        if (destinations.every((destination) => !destination || destination.path === directory)) continue;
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

    for (const [index, media] of mediaFiles.entries()) {
      params.task?.signal.throwIfAborted();
      if (params.task && index % 128 === 0) await yieldToEventLoop(undefined, { signal: params.task.signal });
      params.task?.report({ stage: 'checking', completed: index, total: mediaFiles.length, currentPath: media.path });
      const mediaSidecars = attached.get(media.path) ?? [];
      const folder = await params.destination(media);
      if (!folder || folder.path === path.dirname(media.path)) {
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
          purpose: folder.purpose,
          timeLapseGroupId: folder.timeLapseGroupId,
          purposeLabel: folder.purposeLabel,
          purposeReason: folder.purposeReason,
          kind: groupFile.kind,
          groupId,
          follows: groupFile.kind === 'sidecar' ? media.path : undefined,
          identity: groupFile.file.identity,
        });
      }
    }

    for (const [index, sidecar] of sidecars.entries()) {
      params.task?.signal.throwIfAborted();
      if (params.task && index % 128 === 0) await yieldToEventLoop(undefined, { signal: params.task.signal });
      params.task?.report({ stage: 'checking', completed: index, total: sidecars.length, currentPath: sidecar.path });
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

    for (const folder of new Set([...foldersToCreate, ...moves.map((move) => move.targetFolder)])) {
      if (this.stopRequested) return issues;
      if (!isWithin(root, folder)) {
        issues.push(issue('blocking', 'target-not-directory', '目标目录不在素材目录内', folder));
        continue;
      }
      const inspected = await inspectTargetDirectory(root, folder, plannedFolders);
      issues.push(...inspected.issues);
    }

    const sourceScope = new Set([root, ...sourceFolders]);
    for (const parent of new Set(moves.map((move) => path.dirname(move.source)))) {
      if (this.stopRequested) return issues;
      try {
        await assertSourceChain(root, parent);
        const parentStats = await fs.lstat(parent);
        if (parentStats.isSymbolicLink() || !parentStats.isDirectory()) {
          issues.push(issue('blocking', 'changed-since-plan', '来源文件夹不再是真实目录', parent));
        }
      } catch {
        issues.push(issue('blocking', 'changed-since-plan', '来源文件夹已不存在', parent));
      }
    }

    for (const move of moves) {
      if (this.stopRequested) return issues;
      const sourceParent = path.dirname(move.source);
      const sourceInScope =
        operation === 'classify'
          ? sourceScope.has(sourceParent)
          : isWithin(root, sourceParent);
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
            issue('blocking', 'cross-device', '来源文件与素材目录不在同一文件系统', move.source),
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
    if (this.undoPreparing) return { status: 'blocked', moved: 0, issues: [], message: '撤销操作正在准备，请等待操作结束' };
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
    const startedAt = new Date().toISOString();
    const result = await this.executeMoves(
      'classify',
      plan.root,
      plan.id,
      plan.moves,
      plan.foldersToCreate,
      plan.sourceFolders,
      plan.keepEmptySourceFolders ?? true,
      [],
      plan.cleanupSourceFolders,
    );
    return this.reports ? { ...result, ...await this.reports.recordClassification(plan, result, startedAt) } : result;
  }

  private async executeMoves(
    operation: 'classify' | 'undo',
    root: string,
    planId: string,
    moves: ClassificationMove[],
    foldersToCreate: string[],
    sourceFolders: readonly string[],
    keepEmptySourceFolders = true,
    restoredFolders: readonly RemovedSourceFolder[] = [],
    cleanupSourceFolders: readonly string[] = sourceFolders,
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
      try { await this.operationLock.assertWritesAllowed(); } catch (error) {
        return { status: 'blocked', moved: 0,
          issues: [issue('blocking', 'changed-since-plan', error instanceof Error ? error.message : String(error))],
          message: '请先处理未完成的恢复状态' };
      }
      if (await pathExists(this.recoveryPath)) {
        return { status: 'blocked', moved: 0,
          issues: [issue('blocking', 'changed-since-plan', '存在未处理的归类恢复记录，请先检查恢复状态', this.recoveryPath)],
          message: '请先处理上次归类的恢复记录' };
      }
      if (this.stopRequested) return this.stoppedBeforeMoving(operation);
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
      if (this.stopRequested) return this.stoppedBeforeMoving(operation);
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
        currentMoveId: null,
        createdFolders: [],
        removedSourceFolders: [],
        phase: 'moving',
      };
      await this.recovery.start(record);

      const cleanupWarnings: ClassificationIssue[] = [];
      const moveIssues: ClassificationIssue[] = [];
      try {
        for (const folder of foldersToCreate) {
          if (this.stopRequested) throw new Error('用户要求停止并回滚');
          await assertSourceChain(root, path.dirname(folder));
          if (this.stopRequested) throw new Error('用户要求停止并回滚');
          await fs.mkdir(folder, { mode: restoredFolders.find((item) => item.path === folder)?.mode });
          record.createdFolders.push(folder);
          record.updatedAt = new Date().toISOString();
          await this.recovery.write(record);
        }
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
          record.currentMoveId = move.id;
          record.updatedAt = new Date().toISOString();
          await this.recovery.write(record);
          const changed = await this.validateMoves(root, [move], [], [path.dirname(move.source)], operation);
          if (this.stopRequested) {
            record.currentMoveId = null;
            throw new Error('用户要求停止并回滚');
          }
          if (changed.length > 0) {
            record.currentMoveId = null;
            moveIssues.push(...changed);
            throw new Error('当前文件或目标路径已经变化');
          }
          await fs.rename(move.source, move.target);
          record.completedMoveIds.push(move.id);
          record.currentMoveId = null;
        }
        record.updatedAt = new Date().toISOString();
        await this.recovery.write(record);
        if (this.stopRequested) throw new Error('用户要求停止并回滚');
        if (!keepEmptySourceFolders) {
          const targets = moves.map((move) => move.targetFolder).concat(foldersToCreate);
          const candidates = [...cleanupSourceFolders].sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
          for (const folder of candidates) {
            if (this.stopRequested) throw new Error('用户要求停止并回滚');
            if (folder === root || targets.some((target) => isWithin(folder, target))) continue;
            let stats: Stats;
            try {
              await assertSourceChain(root, folder);
              stats = await fs.lstat(folder);
              if ((await fs.readdir(folder)).length > 0) continue;
            } catch {
              cleanupWarnings.push(issue('warning', 'source-cleanup-failed', operation === 'undo' ? '归类新建目录状态已变化，已保留该目录' : '来源目录状态已变化，已保留该目录', folder));
              continue;
            }
            // Persist intent before rmdir so recovery can restore a directory after a crash.
            record.removedSourceFolders.push({ path: folder, mode: stats.mode & 0o777 });
            await this.recovery.write(record);
            try {
              await fs.rmdir(folder);
            } catch (error) {
              record.removedSourceFolders.pop();
              if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) {
                cleanupWarnings.push(issue('warning', 'source-cleanup-failed', operation === 'undo' ? '归类新建的空目录无法清理，已保留' : '空来源目录无法清理，已保留', folder));
              }
            }
            await this.recovery.write(record);
          }
        }
        await this.syncMovedDirectories(record);
        if (this.stopRequested) throw new Error('用户要求停止并回滚');
      } catch (error) {
        const rollback = await this.rollbackRecord(record);
        return {
          status: rollback.succeeded ? 'rolled-back' : 'failed',
          moved: rollback.moved,
          issues: [...moveIssues, ...rollback.issues],
          message: rollback.succeeded
            ? `归类已停止并完整回滚：${error instanceof Error ? error.message : String(error)}`
            : '移动失败，且部分文件无法自动回滚；下次启动会进入恢复页面',
        };
      }

      try {
        this.emit({ operation, phase: 'finalizing', completed: moves.length, total: moves.length });
        record.phase = 'committed';
        record.committedAt = new Date().toISOString();
        record.updatedAt = record.committedAt;
        await this.recovery.write(record);
        await this.finishCommittedRecord(record);
      } catch (error) {
        this.preparedPlans.clear();
        return { status: 'failed', moved: moves.length,
          issues: [issue('blocking', 'changed-since-plan', `安全记录收尾未完成：${error instanceof Error ? error.message : String(error)}`, this.recoveryPath)],
          message: '素材移动已结束，请先检查恢复记录以完成安全收尾' };
      }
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
        issues: cleanupWarnings,
        message: operation === 'classify'
          ? `归类完成${record.removedSourceFolders.length ? `，已清理 ${record.removedSourceFolders.length} 个空来源文件夹` : ''}${cleanupWarnings.length ? '；部分来源目录已保留，请查看提示' : ''}`
          : `撤销完成${record.removedSourceFolders.length ? `，已清理 ${record.removedSourceFolders.length} 个归类新建的空文件夹` : ''}${cleanupWarnings.length ? '；部分目录已保留，请查看提示' : ''}`,
      };
    } finally {
      this.running = false;
      this.stopRequested = false;
      releaseOperationLock();
    }
  }

  private async syncMovedDirectories(record: RecoveryRecord): Promise<void> {
    const directories = new Set([record.root,
      ...record.moves.flatMap((move) => [path.dirname(move.source), path.dirname(move.target)]),
      ...record.createdFolders.flatMap((folder) => [folder, path.dirname(folder)]),
      ...record.removedSourceFolders.map((folder) => path.dirname(folder.path)),
    ]);
    for (const directory of directories) {
      if (!await pathExists(directory)) continue;
      await assertSourceChain(record.root, directory);
      await this.syncDirectory(directory);
    }
  }

  private async syncDirectory(directory: string): Promise<void> {
    const handle = await fs.open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { await handle.sync(); } finally { await handle.close(); }
  }

  private async finishCommittedRecord(record: RecoveryRecord): Promise<void> {
    if (record.phase !== 'committed' || !record.committedAt) throw new Error('归类完成标记不完整');
    if (record.operation === 'classify') {
      const undo: UndoRecord = { version: 1, root: record.root, completedAt: record.committedAt,
        moves: record.moves, createdFolders: record.createdFolders, removedSourceFolders: record.removedSourceFolders };
      await writeJsonAtomic(this.undoPath, undo);
    } else {
      await fs.rm(this.undoPath, { force: true });
      await this.syncDirectory(path.dirname(this.undoPath));
    }
    await this.recovery.clear(record);
  }

  private async recoveryMoveState(root: string, move: ClassificationMove): Promise<'returned' | 'moved' | ClassificationIssue> {
    try {
      const source = await readRecoveryFile(root, move.source);
      const matches = (stats: Stats | null) => stats?.isFile() && !stats.isSymbolicLink()
        && identitiesEqual(identityFromStats(stats), move.identity);
      if (matches(source)) return 'returned';
      const target = await readRecoveryFile(root, move.target);
      if (!source && matches(target)) return 'moved';
      return issue('blocking', 'changed-since-plan', source
        ? '原位置已被其他文件占用或文件身份已变化，请核对来源和目标'
        : target ? '目标文件身份与原片不符，请核对来源和目标'
          : '来源与目标均未找到原片，请核对文件位置', source ? move.source : move.target, [move.source, move.target]);
    } catch (error) {
      return issue('blocking', 'unreadable-source', `无法安全检查恢复路径：${error instanceof Error ? error.message : String(error)}`, move.source, [move.source, move.target]);
    }
  }

  private async rollbackRecord(record: RecoveryRecord, onProgress?: (progress: RecoveryProgress) => void): Promise<RollbackResult> {
    const result: RollbackResult = { succeeded: false, moved: 0, issues: [] };
    try {
      record.phase = 'rolling-back';
      record.updatedAt = new Date().toISOString();
      await this.recovery.start(record);
      for (const folder of [...record.removedSourceFolders].sort((a, b) => a.path.split(path.sep).length - b.path.split(path.sep).length)) {
        onProgress?.({ operation: 'recovery', phase: 'restoring', completed: 0, total: null, currentPath: folder.path });
        await assertSourceChain(record.root, path.dirname(folder.path));
        if (!(await pathExists(folder.path))) await fs.mkdir(folder.path, { mode: folder.mode });
        await assertSourceChain(record.root, folder.path);
      }
      // New journals persist one pending move before rename. Legacy journals have
      // no intent marker, so every planned inode remains a recovery candidate.
      const pending: ClassificationMove[] = [];
      const completedIds = new Set(record.completedMoveIds);
      const candidates = record.currentMoveId === undefined ? record.moves : record.moves.filter((move) =>
        completedIds.has(move.id) || move.id === record.currentMoveId);
      for (const [index, move] of candidates.entries()) {
        onProgress?.({ operation: 'recovery', phase: 'checking', completed: index, total: candidates.length, currentPath: move.source });
        const state = await this.recoveryMoveState(record.root, move);
        if (state === 'moved') pending.push(move);
        else if (state !== 'returned') result.issues.push(state);
      }
      onProgress?.({ operation: 'recovery', phase: 'checking', completed: candidates.length, total: candidates.length });
      if (result.issues.length > 0) return result;
      record.completedMoveIds = pending.map((move) => move.id);
      record.currentMoveId = null;
      record.updatedAt = new Date().toISOString();
      await this.recovery.write(record, true);
      const moves = pending.reverse();

      for (const [index, move] of moves.entries()) {
        this.emit({
          operation: 'rollback', phase: 'rolling-back', completed: index,
          total: moves.length, source: move.target, target: move.source,
        });
        onProgress?.({ operation: 'recovery', phase: 'restoring', completed: index, total: moves.length, currentPath: move.target });
        const state = await this.recoveryMoveState(record.root, move);
        if (typeof state !== 'string') {
          result.issues.push(state);
          return result;
        }
        if (state === 'moved') {
          await fs.rename(move.target, move.source);
          result.moved += 1;
        }
        record.completedMoveIds.pop();
        record.updatedAt = new Date().toISOString();
        await this.recovery.write(record);
      }
      onProgress?.({ operation: 'recovery', phase: 'restoring', completed: moves.length, total: moves.length });

      for (const folder of [...record.createdFolders].reverse()) {
        onProgress?.({ operation: 'recovery', phase: 'cleaning', completed: 0, total: null, currentPath: folder });
        try {
          await assertSourceChain(record.root, path.dirname(folder));
          await fs.rmdir(folder);
        } catch {
          // Only directories created by this operation are considered; non-empty ones stay.
        }
      }
      onProgress?.({ operation: 'recovery', phase: 'finalizing', completed: 0, total: null });
      await this.syncMovedDirectories(record);
      await this.recovery.clear(record);
      result.succeeded = true;
    } catch (error) {
      result.issues.push(issue('blocking', 'changed-since-plan', `恢复未完成：${error instanceof Error ? error.message : String(error)}`, this.recoveryPath));
    }
    return result;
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
    if (this.undoPreparing || this.operationLock.currentOwner) {
      return {
        status: 'blocked', moved: 0, issues: [], message: '已有文件操作正在执行',
      };
    }
    this.undoPreparing = true;
    this.stopRequested = false;
    try {
      const undo = await readJson(this.undoPath, undoSchema);
      if (this.stopRequested) return this.stoppedBeforeMoving('undo');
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
        reversedMoves.push({
          ...original,
          id: randomUUID(),
          source: original.target,
          target: original.source,
          targetFolder: path.dirname(original.source),
          identity: original.identity,
        });
      }
      const foldersToRestore: string[] = [];
      for (const folder of undo.removedSourceFolders) {
        if (this.stopRequested) return this.stoppedBeforeMoving('undo');
        if (!(await pathExists(folder.path))) foldersToRestore.push(folder.path);
      }
      foldersToRestore.sort((a, b) => a.split(path.sep).length - b.split(path.sep).length);
      if (this.stopRequested) return this.stoppedBeforeMoving('undo');
      return await this.executeMoves('undo', undo.root, randomUUID(), reversedMoves, foldersToRestore, [], false, undo.removedSourceFolders, undo.createdFolders);
    } finally {
      this.undoPreparing = false;
      this.stopRequested = false;
    }
  }

  async discardUndo(): Promise<void> {
    if (this.undoPreparing) throw new Error('撤销操作正在准备，无法放弃撤销记录');
    const releaseOperationLock = this.operationLock.acquire('classification');
    if (!releaseOperationLock) throw new Error('文件操作正在执行，无法放弃撤销记录');
    try {
      await this.operationLock.assertWritesAllowed();
      if (await pathExists(this.recoveryPath)) throw new Error('请先处理归类恢复记录，再放弃撤销记录');
      await fs.rm(this.undoPath, { force: true });
    } finally {
      releaseOperationLock();
    }
  }

  async getRecoverySummary(): Promise<RecoverySummary> {
    let recovery: RecoveryRecord | null;
    try { recovery = await this.recovery.load(); } catch {
      return { required: true, needsAttention: true, reason: RECOVERY_RECORD_ERROR, paths: [this.recoveryPath] };
    }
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
      phase: recovery.phase,
    };
  }

  async rollbackRecovery(onProgress?: (progress: RecoveryProgress) => void): Promise<ClassificationExecutionResult> {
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
      onProgress?.({ operation: 'recovery', phase: 'checking', completed: 0, total: null });
      await this.operationLock.assertWritesAllowed('classification');
      let recovery: RecoveryRecord | null;
      try { recovery = await this.recovery.load(); } catch {
        return { status: 'failed', moved: 0, message: RECOVERY_RECORD_ERROR,
          issues: [issue('blocking', 'unreadable-source', RECOVERY_RECORD_ERROR, this.recoveryPath)] };
      }
      if (!recovery) {
        return {
          status: 'completed',
          moved: 0,
          issues: [],
          message: '没有需要恢复的操作',
        };
      }
      if (recovery.phase === 'committed') {
        try {
          onProgress?.({ operation: 'recovery', phase: 'finalizing', completed: 0, total: null });
          await this.finishCommittedRecord(recovery);
          return { status: 'completed', moved: 0, issues: [], message: '已完成的文件移动已完成安全收尾，素材位置保持不变' };
        } catch (error) {
          return { status: 'failed', moved: 0,
            issues: [issue('blocking', 'changed-since-plan', `安全收尾失败：${error instanceof Error ? error.message : String(error)}`, this.recoveryPath)],
            message: '安全收尾仍未完成，请检查恢复记录后重试' };
        }
      }
      const rollback = await this.rollbackRecord(recovery, onProgress);
      return {
        status: rollback.succeeded ? 'rolled-back' : 'failed',
        moved: rollback.moved,
        issues: rollback.issues,
        message: rollback.succeeded
          ? '未完成的文件移动已全部回滚'
          : '部分文件状态无法自动判断，请检查来源和目标路径',
      };
    } finally {
      this.running = false;
      releaseOperationLock();
    }
  }

  async discardRecovery(): Promise<void> {
    if (this.running || this.undoPreparing) {
      throw new Error('文件移动操作正在执行，不能清除恢复记录');
    }
    const releaseOperationLock = this.operationLock.acquire('classification');
    if (!releaseOperationLock) throw new Error('已有文件操作正在执行，不能清除恢复记录');
    try {
      await this.operationLock.assertWritesAllowed('classification');
      await this.recovery.discard();
    } finally { releaseOperationLock(); }
  }
}
