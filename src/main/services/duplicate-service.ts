import path from 'node:path';
import type {
  DuplicateFile,
  DuplicateScanResult,
  DuplicateScanProgress,
  DuplicateScanStartRequest,
  DuplicateTrashRequest,
  DuplicateTrashResult,
  FileDescriptor,
} from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS, normalizeExtensionList } from '../../shared/media-formats';
import { scanDuplicates } from './duplicates';
import { filesAreByteEqual } from './file-content';
import {
  assertRealDirectory,
  assertRealFile,
  identitiesEqual,
  identityFromStats,
  isWithin,
  readDirectFiles,
} from './filesystem';
import type { CleanupContext } from './cleanup';
import { FileOperationLock } from './file-operation-lock';
import { matchSidecars, type SidecarOwnership } from './sidecars';
import type { TaskReportStore } from './task-reports';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function assertUnchanged(root: string, file: Pick<FileDescriptor, 'path' | 'identity'>): Promise<void> {
  const resolvedRoot = path.resolve(root);
  if (!isWithin(resolvedRoot, file.path) || path.resolve(file.path) === resolvedRoot) {
    throw new Error('文件不在扫描目录内');
  }
  const directories: string[] = [];
  for (let directory = path.dirname(file.path); ; directory = path.dirname(directory)) {
    directories.push(directory);
    if (directory === resolvedRoot) break;
    if (!isWithin(resolvedRoot, directory) || directory === path.dirname(directory)) {
      throw new Error('文件路径已超出扫描目录');
    }
  }
  for (const directory of directories.reverse()) {
    await assertRealDirectory(directory);
  }
  const current = await assertRealFile(file.path);
  if (!identitiesEqual(identityFromStats(current), file.identity)) {
    throw new Error('文件在扫描后发生变化，请重新扫描');
  }
}

function samePaths(left: readonly { path: string }[], right: readonly { path: string }[]): boolean {
  return left.length === right.length
    && left.every((file) => right.some((candidate) => candidate.path === file.path));
}

function checkedSidecars(file: DuplicateFile, ownership: SidecarOwnership): void {
  const current = ownership.attached.get(file.path) ?? [];
  const possible = ownership.ambiguous.get(file.path) ?? [];
  if (!samePaths(file.sidecars, current) || !samePaths(file.possibleSidecars, possible)
    || file.sidecars.some((sidecar) => {
      const found = current.find((candidate) => candidate.path === sidecar.path);
      return !found || !identitiesEqual(found.identity, sidecar.identity);
    })) {
    throw new Error('附属文件或归属在扫描后发生变化，请重新扫描');
  }
}

export class DuplicateService {
  private active: { scanId: string; controller: AbortController; signal: AbortSignal; done: Promise<void> } | null = null;
  private prepared: { scanId: string; result: DuplicateScanResult; sidecarExtensions: string[] } | null = null;
  private trashing = false;

  constructor(private readonly operationLock: FileOperationLock, private readonly reports?: TaskReportStore) {}

  async scan(
    request: DuplicateScanStartRequest,
    onProgress?: (progress: DuplicateScanProgress) => void,
    signal?: AbortSignal,
  ): Promise<DuplicateScanResult> {
    if (this.active?.signal.aborted) await this.active.done;
    signal?.throwIfAborted();
    if (this.active || this.trashing) throw new Error('已有重复检查操作正在运行');
    const controller = new AbortController();
    this.prepared = null;
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let finished!: () => void;
    const active = { scanId: request.scanId, controller, signal: combined, done: new Promise<void>(resolve => { finished = resolve; }) };
    this.active = active;
    let lastProgressAt = 0;
    let lastStage: DuplicateScanProgress['stage'] | null = null;
    let pendingProgress: Omit<DuplicateScanProgress, 'scanId'> | undefined;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    const forward = (progress: Omit<DuplicateScanProgress, 'scanId'>) => {
      clearTimeout(progressTimer); progressTimer = undefined; pendingProgress = undefined;
      if (!onProgress || combined.aborted) return;
      onProgress({ scanId: request.scanId, ...progress });
      lastProgressAt = Date.now(); lastStage = progress.stage;
    };
    try {
      const result = await scanDuplicates(request, combined, (progress) => {
        if (!onProgress || combined.aborted) return;
        const now = Date.now();
        if (progress.stage !== lastStage || now - lastProgressAt >= 100
          || progress.total !== null && progress.completed === progress.total) {
          forward(progress);
        } else {
          pendingProgress = progress;
          progressTimer ??= setTimeout(() => {
            const pending = pendingProgress;
            if (!pending) return;
            try { forward(pending); } catch (error) { controller.abort(error); }
          }, Math.max(0, 100 - (now - lastProgressAt)));
        }
      });
      combined.throwIfAborted();
      this.prepared = {
        scanId: request.scanId,
        result,
        sidecarExtensions: normalizeExtensionList(request.sidecarExtensions ?? DEFAULT_SIDECAR_EXTENSIONS),
      };
      return result;
    } finally {
      clearTimeout(progressTimer); pendingProgress = undefined;
      if (this.active === active) this.active = null;
      finished();
    }
  }

  cancel(scanId: string): void {
    if (this.active?.scanId === scanId) this.active.controller.abort();
    if (this.prepared?.scanId === scanId) this.prepared = null;
  }

  invalidate(): void { this.prepared = null; this.active?.controller.abort(); }

  async trash(
    request: DuplicateTrashRequest,
    trashFile: (filePath: string) => Promise<void>,
    task?: CleanupContext,
  ): Promise<DuplicateTrashResult> {
    const startedAt = new Date().toISOString();
    const release = this.operationLock.acquire('duplicates');
    if (!release) throw new Error('已有文件操作正在执行，暂时不能清理重复文件');
    this.trashing = true;
    try {
      await this.operationLock.assertWritesAllowed();
      const prepared = this.prepared;
      if (!prepared || prepared.scanId !== request.scanId) {
        throw new Error('扫描结果已失效，请重新扫描');
      }
      const selected = new Set(request.paths);
      let completed = 0;
      const report = (stage: 'checking' | 'comparing' | 'cleaning', currentPath?: string, bytesRead?: number, totalBytes?: number) => task?.report({ stage, completed, total: selected.size, currentPath, bytesRead, totalBytes });
      report('checking', request.paths[0]);
      const filesByPath = new Map(prepared.result.groups.flatMap((group) =>
        group.files.map((file) => [file.path, file] as const)));
      if ([...selected].some((filePath) => !filesByPath.has(filePath))) {
        throw new Error('所选路径不在当前重复扫描结果中');
      }
      for (const group of prepared.result.groups) {
        if (group.files.some((file) => selected.has(file.path))
          && group.files.every((file) => selected.has(file.path))) {
          throw new Error('每组重复文件至少保留一份');
        }
      }

      // Freeze each affected directory's current ownership before moving any photo.
      const sidecarOwnership = new Map<string, SidecarOwnership | Error>();
      const selectedDirectories = new Set([...selected].map((filePath) => path.dirname(filePath)));
      for (const directory of selectedDirectories) {
        if (task?.signal.aborted) break;
        report('checking', directory);
        try {
          const scan = await readDirectFiles(directory, prepared.sidecarExtensions, task?.signal, () => report('checking', directory));
          if (scan.warnings.length > 0) throw new Error('目录读取不完整，请重新扫描');
          sidecarOwnership.set(directory, matchSidecars(scan.files, prepared.sidecarExtensions));
        } catch (error) {
          sidecarOwnership.set(directory, error instanceof Error ? error : new Error(String(error)));
        }
      }

      const failures: DuplicateTrashResult['failures'] = [];
      const trashedPaths: string[] = [];
      const trashedSidecarPaths: string[] = [];
      for (const group of prepared.result.groups) {
        if (task?.signal.aborted) break;
        const candidates = group.files.filter((file) => selected.has(file.path));
        if (candidates.length === 0) continue;
        let retained: FileDescriptor | null = null;
        for (const file of group.files) {
          if (task?.signal.aborted) break;
          if (selected.has(file.path)) continue;
          try {
            await assertUnchanged(prepared.result.root, file);
            retained = file;
            break;
          } catch {
            // Another unselected copy may still provide a valid retained file.
          }
        }
        if (task?.signal.aborted) break;
        if (!retained) {
          completed += candidates.length;
          for (const file of candidates) {
            failures.push({ path: file.path, reason: '没有可验证的保留副本，请重新扫描' });
          }
          continue;
        }
        for (const file of candidates) {
          if (task?.signal.aborted) break;
          try {
            const ownership = sidecarOwnership.get(path.dirname(file.path));
            if (!ownership || ownership instanceof Error) {
              throw ownership ?? new Error('无法核对附属文件，请重新扫描');
            }
            checkedSidecars(file, ownership);
            await assertUnchanged(prepared.result.root, retained);
            await assertUnchanged(prepared.result.root, file);
            if (task?.signal.aborted) break;
            report('comparing', file.path, 0, file.size * 2);
            if (!(await filesAreByteEqual(retained, file, task?.signal, bytes => report('comparing', file.path, bytes, file.size * 2)))) {
              throw new Error('与保留文件的内容不一致，请重新扫描');
            }
            await assertUnchanged(prepared.result.root, retained);
            await assertUnchanged(prepared.result.root, file);
            for (const sidecar of file.sidecars) {
              await assertUnchanged(prepared.result.root, sidecar);
            }
            report('cleaning', file.path);
            if (task?.signal.aborted) break;
            await trashFile(file.path);
            trashedPaths.push(file.path);
            for (const sidecar of file.sidecars) {
              try {
                await assertUnchanged(prepared.result.root, sidecar);
                await trashFile(sidecar.path);
                trashedSidecarPaths.push(sidecar.path);
              } catch (error) {
                failures.push({ path: sidecar.path, reason: reasonOf(error) });
              }
            }
          } catch (error) {
            if (task?.signal.aborted && error === task.signal.reason) break;
            failures.push({ path: file.path, reason: reasonOf(error) });
          }
          completed += 1; report('cleaning', file.path);
        }
      }

      const trashed = new Set(trashedPaths);
      const result: DuplicateScanResult = {
        ...prepared.result,
        groups: prepared.result.groups.flatMap((group) => {
          const files = group.files.filter((file) => !trashed.has(file.path));
          return files.length > 1
            ? [{ ...group, files, wastedBytes: group.size * (files.length - 1) }]
            : [];
        }),
      };
      if (this.prepared === prepared) this.prepared = { ...prepared, result };
      const outcome = { trashedPaths, trashedSidecarPaths, failures, result, ...(task?.signal.aborted ? { stopped: true } : {}) };
      if (!this.reports) return outcome;
      const planned = [...selected].flatMap(source => {
        const file = filesByPath.get(source)!;
        return [{ source, size: file.size, role: 'subject' as const },
          ...file.sidecars.map(sidecar => ({ source: sidecar.path, size: sidecar.size, role: 'sidecar' as const }))];
      });
      return { ...outcome, ...await this.reports.recordCleanup('duplicate-cleanup', prepared.result.root, prepared.result.root, 'trash', planned,
        { removedPaths: [...trashedPaths, ...trashedSidecarPaths], failures, stopped: outcome.stopped }, startedAt) };
    } finally {
      this.trashing = false;
      release();
    }
  }
}
