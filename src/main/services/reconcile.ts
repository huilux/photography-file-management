import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import path from 'node:path';
import type {
  FileDescriptor,
  ReconcileDeleteRequest,
  ReconcileDeleteResult,
  ReconcileRequest,
  ReconcileResult,
  ReconcileRow,
} from '../../shared/contracts';
import {
  comparisonKey,
  normalizeExtensionList,
} from '../../shared/media-formats';
import {
  assertRealFile,
  identitiesEqual,
  identityFromStats,
  isDirectChild,
  naturalCollator,
  readDirectFiles,
} from './filesystem';
import { FileOperationLock } from './file-operation-lock';
import { matchSidecars, type SidecarOwnership } from './sidecars';
import type { CleanupContext } from './cleanup';
import type { PreparationContext } from './preparation';
import type { TaskReportStore } from './task-reports';

interface PreparedReconcilePlan {
  directoryA: string;
  directoryB: string;
  sidecarExtensions: string[];
  files: Map<
    string,
    {
      file: FileDescriptor;
      sidecars: FileDescriptor[];
      possibleSidecars: FileDescriptor[];
    }
  >;
}

function samePaths(left: readonly FileDescriptor[], right: readonly FileDescriptor[]): boolean {
  const paths = new Set(left.map(file => file.path));
  return left.length === right.length && right.every(file => paths.has(file.path));
}

function groupByStem(
  files: FileDescriptor[],
  allowedExtensions: readonly string[],
): Map<string, FileDescriptor[]> {
  const allowed = new Set(normalizeExtensionList(allowedExtensions));
  const groups = new Map<string, FileDescriptor[]>();
  for (const file of files) {
    if (!allowed.has(file.extension)) {
      continue;
    }
    const key = comparisonKey(file.stem);
    const existing = groups.get(key);
    if (existing) {
      existing.push(file);
    } else {
      groups.set(key, [file]);
    }
  }
  return groups;
}

function resultFromFiles(
  request: ReconcileRequest,
  filesA: FileDescriptor[],
  filesB: FileDescriptor[],
  planId: string,
): ReconcileResult {
  const groupsA = groupByStem(filesA, request.extensionsA);
  const groupsB = groupByStem(filesB, request.extensionsB);
  const keys = [...new Set([...groupsA.keys(), ...groupsB.keys()])].sort((a, b) =>
    naturalCollator.compare(a, b),
  );

  const rows: ReconcileRow[] = keys.map((key) => {
    const rowA = groupsA.get(key) ?? [];
    const rowB = groupsB.get(key) ?? [];
    const hasConflict = rowA.length > 1 || rowB.length > 1;
    const status = hasConflict
      ? 'conflict'
      : rowA.length === 1 && rowB.length === 1
        ? 'matched'
        : rowA.length === 1
          ? 'only-a'
          : 'only-b';

    return {
      key,
      displayStem: rowA[0]?.stem ?? rowB[0]?.stem ?? key,
      status,
      filesA: rowA,
      filesB: rowB,
    };
  });

  return {
    planId,
    directoryA: request.directoryA,
    directoryB: request.directoryB,
    scannedAt: new Date().toISOString(),
    rows,
    summary: {
      matched: rows.filter((row) => row.status === 'matched').length,
      onlyA: rows.filter((row) => row.status === 'only-a').length,
      onlyB: rows.filter((row) => row.status === 'only-b').length,
      conflicts: rows.filter((row) => row.status === 'conflict').length,
    },
  };
}

export class ReconcileService {
  private readonly preparedPlans = new Map<string, PreparedReconcilePlan>();
  private scanController: AbortController | null = null;

  constructor(
    private readonly operationLock: FileOperationLock = new FileOperationLock(),
    private readonly readDirectory: typeof readDirectFiles = readDirectFiles,
    private readonly reports?: TaskReportStore,
  ) {}

  clearPreparedPlans(): void {
    this.scanController?.abort();
    this.preparedPlans.clear();
  }

  async reconcile(request: ReconcileRequest, task?: PreparationContext): Promise<ReconcileResult> {
    this.clearPreparedPlans();
    const controller = new AbortController();
    this.scanController = controller;
    const signal = task ? AbortSignal.any([controller.signal, task.signal]) : controller.signal;
    const scans: Array<{ completed: number; total: number } | undefined> = [];
    const progress = (side: number) => (completed: number, total: number, currentPath?: string) => {
      signal.throwIfAborted();
      scans[side] = { completed, total };
      task?.report({ stage: 'checking', completed: (scans[0]?.completed ?? 0) + (scans[1]?.completed ?? 0),
        total: scans[0] && scans[1] ? scans[0].total + scans[1].total : null, currentPath });
    };
    try {
      signal.throwIfAborted();
      task?.report({ stage: 'listing', completed: 0, total: null, currentPath: request.directoryA });
      const [scanA, scanB] = await Promise.all([
        this.readDirectory(request.directoryA, request.sidecarExtensions, signal, progress(0)),
        this.readDirectory(request.directoryB, request.sidecarExtensions, signal, progress(1)),
      ]);
      signal.throwIfAborted();
      const warnings = [...scanA.warnings, ...scanB.warnings];
      if (warnings.length > 0) {
        throw new Error(
          `目录扫描不完整：${warnings
            .map((warning) => `${warning.path}（${warning.reason}）`)
            .join('；')}`,
        );
      }
      const filesA = scanA.files;
      const filesB = scanB.files;
      const planId = randomUUID();
      const result = resultFromFiles(request, filesA, filesB, planId);
      task?.report({ stage: 'finalizing', completed: 0, total: result.rows.length });
      await setImmediate();
      signal.throwIfAborted();
      const ownershipA = matchSidecars(filesA, request.sidecarExtensions);
      const ownershipB = matchSidecars(filesB, request.sidecarExtensions);
      const companions: NonNullable<ReconcileResult['cleanupCompanions']> = {};
      const files = new Map(
        result.rows
          .filter((row) => row.status !== 'matched')
          .flatMap((row) => [...row.filesA, ...row.filesB])
          .map((file) => {
            const ownership = isDirectChild(request.directoryA, file.path) ? ownershipA : ownershipB;
            const sidecars = ownership.attached.get(file.path) ?? [];
            const possibleSidecars = ownership.ambiguous.get(file.path) ?? [];
            if (sidecars.length || possibleSidecars.length) {
              companions[file.path] = {
                attached: sidecars.map(({ path, size }) => ({ path, size })),
                ambiguous: possibleSidecars.map(item => item.path),
              };
            }
            return [file.path, { file, sidecars, possibleSidecars }] as const;
          }),
      );
      await setImmediate();
      signal.throwIfAborted();
      task?.report({ stage: 'finalizing', completed: result.rows.length, total: result.rows.length });
      signal.throwIfAborted();
      this.preparedPlans.set(planId, {
        directoryA: request.directoryA, directoryB: request.directoryB,
        files,
        sidecarExtensions: [...request.sidecarExtensions],
      });
      return { ...result, cleanupCompanions: companions };
    } finally {
      controller.abort();
      if (this.scanController === controller) this.scanController = null;
    }
  }

  async delete(
    request: ReconcileDeleteRequest,
    deleteFile: (filePath: string) => Promise<void>,
    task?: CleanupContext,
  ): Promise<ReconcileDeleteResult> {
    const startedAt = new Date().toISOString();
    const releaseOperationLock = this.operationLock.acquire('reconcile');
    if (!releaseOperationLock) {
      throw new Error('已有文件操作正在执行，暂时不能清理对账文件');
    }
    try {
      await this.operationLock.assertWritesAllowed();
      const plan = this.preparedPlans.get(request.planId);
      if (!plan) {
        throw new Error('对账计划已失效，请重新开始对账');
      }

      const failures: ReconcileDeleteResult['failures'] = [];
      const paths = new Set(request.paths);
      const planned = [...paths].flatMap(source => {
        const entry = plan.files.get(source);
        return [{ source, size: entry?.file.size, role: 'subject' as const },
          ...(entry?.sidecars ?? []).map(file => ({ source: file.path, size: file.size, role: 'sidecar' as const }))];
      });
      const finish = async (result: ReconcileDeleteResult): Promise<ReconcileDeleteResult> => this.reports
        ? { ...result, ...await this.reports.recordCleanup('reconcile-cleanup', plan.directoryA, plan.directoryB, request.mode ?? 'trash', planned,
          { ...result, removedPaths: result.deletedPaths }, startedAt) } : result;
      let checked = 0, completed = 0;
      const report = (stage: 'checking' | 'cleaning', currentPath?: string) => task?.report({ stage, completed: stage === 'checking' ? checked : completed, total: paths.size, currentPath });
      report('checking', request.paths[0]);
      // Freeze ownership before any deletion so this batch cannot claim newly orphaned sidecars.
      const ownershipByDirectory = new Map<string, SidecarOwnership | Error>();
      const authorized = [] as Array<{
        file: FileDescriptor;
        sidecars: FileDescriptor[];
      }>;
      for (const filePath of paths) {
        if (task?.signal.aborted) break;
        const planned = plan.files.get(filePath);
        if (!planned) {
          failures.push({ path: filePath, reason: '路径不在当前对账计划中' });
          checked += 1; report('checking', filePath);
          continue;
        }
        report('checking', filePath);
        if (task?.signal.aborted) break;
        try {
          const directory = path.dirname(filePath);
          if (!ownershipByDirectory.has(directory)) {
            try {
              const scan = await this.readDirectory(directory, plan.sidecarExtensions, task?.signal, () => report('checking', directory));
              if (scan.warnings.length) throw new Error('目录读取不完整，请重新对账');
              ownershipByDirectory.set(directory, matchSidecars(scan.files, plan.sidecarExtensions));
            } catch (error) {
              if (task?.signal.aborted) break;
              ownershipByDirectory.set(directory, error instanceof Error ? error : new Error(String(error)));
            }
          }
          const ownership = ownershipByDirectory.get(directory)!;
          if (ownership instanceof Error) throw ownership;
          if (!samePaths(planned.sidecars, ownership.attached.get(filePath) ?? [])
            || !samePaths(planned.possibleSidecars, ownership.ambiguous.get(filePath) ?? [])) {
            throw new Error('附属文件归属在对账后发生变化，请重新对账');
          }
          const current = await assertRealFile(filePath);
          if (!identitiesEqual(identityFromStats(current), planned.file.identity)) {
            failures.push({ path: filePath, reason: '文件在对账后发生变化，请重新对账' });
            continue;
          }
        } catch (error) {
          if (task?.signal.aborted) break;
          failures.push({
            path: filePath,
            reason: error instanceof Error ? error.message : String(error),
          });
          continue;
        } finally {
          checked += 1; report('checking', filePath);
        }
        authorized.push(planned);
      }

      if (authorized.length === 0) {
        return await finish({ deletedPaths: [], failures, ...(task?.signal.aborted ? { stopped: true } : {}) });
      }

      const deletedPaths: string[] = [];
      const deletePlannedFile = async (candidate: FileDescriptor, canStop = false): Promise<boolean> => {
        try {
          const current = await assertRealFile(candidate.path);
          if (!identitiesEqual(identityFromStats(current), candidate.identity)) {
            failures.push({
              path: candidate.path,
              reason: '文件在对账后发生变化，请重新对账',
            });
            return false;
          }
          if (canStop && task?.signal.aborted) return false;
          await deleteFile(candidate.path);
          deletedPaths.push(candidate.path);
          return true;
        } catch (error) {
          failures.push({
            path: candidate.path,
            reason: error instanceof Error ? error.message : String(error),
          });
          return false;
        }
      };

      completed = paths.size - authorized.length;
      for (const entry of authorized) {
        if (task?.signal.aborted) break;
        report('cleaning', entry.file.path);
        if (task?.signal.aborted) break;
        if (await deletePlannedFile(entry.file, true)) {
          plan.files.delete(entry.file.path);
          // Finish attached files once the subject has been removed, even after stop.
          for (const sidecar of entry.sidecars) await deletePlannedFile(sidecar);
        }
        completed += 1; report('cleaning', entry.file.path);
      }
      return await finish({
        deletedPaths,
        failures,
        ...(task?.signal.aborted ? { stopped: true } : {}),
      });
    } finally {
      releaseOperationLock();
    }
  }
}
