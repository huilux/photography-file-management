import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ImportExecutionResult,
  ImportIssue,
  ImportPlan,
  ImportPlanEntry,
  ImportProgress,
  ImportRecoveryResult,
  ImportRecoverySummary,
} from '../../shared/contracts';
import type { FileOperationLock } from './file-operation-lock';
import { isWithin } from './filesystem';
import { validateImportPlan } from './import-plan';
import {
  ImportRecoveryStore,
  type ImportRecoveryCheckpoint,
  type ImportRecoveryState,
  isSafeImportTemporary,
} from './import-recovery';

export class ImportStoppedError extends Error {
  constructor() {
    super('用户要求停止素材复制');
  }
}

export interface ImportExecutorDependencies {
  now(): string;
  nowMs(): number;
  uuid(): string;
  writeChunk?(handle: FileHandle, buffer: Buffer): Promise<void>;
  afterChunk?(entry: ImportPlanEntry, copiedBytes: number): Promise<void>;
}

const nodeDependencies: ImportExecutorDependencies = {
  now: () => new Date().toISOString(),
  nowMs: () => performance.now(),
  uuid: randomUUID,
};

export async function copyChunks(
  source: AsyncIterable<Buffer>,
  write: (buffer: Buffer) => Promise<void>,
  onBytes: (copiedBytes: number) => void | Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<number> {
  let copiedBytes = 0;
  for await (const buffer of source) {
    if (shouldStop()) throw new ImportStoppedError();
    await write(buffer);
    copiedBytes += buffer.byteLength;
    await onBytes(copiedBytes);
  }
  return copiedBytes;
}

export function createProgressThrottler(
  intervalMs: number,
  nowMs: () => number,
  emit: (copiedBytes: number) => void,
): (copiedBytes: number) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (copiedBytes) => {
    const current = nowMs();
    if (current - last < intervalMs) return;
    last = current;
    emit(copiedBytes);
  };
}

export async function writeFully(handle: FileHandle, buffer: Buffer): Promise<void> {
  let offset = 0;
  while (offset < buffer.byteLength) {
    const result = await handle.write(buffer, offset, buffer.byteLength - offset);
    if (result.bytesWritten === 0) throw new Error('目标文件写入停滞');
    offset += result.bytesWritten;
  }
}

async function lstatIfPresent(filePath: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function sameInode(
  left: Awaited<ReturnType<typeof fs.lstat>>,
  right: Awaited<ReturnType<typeof fs.lstat>>,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

export class ImportExecutor {
  private running = false;
  private stopRequested = false;
  private progressListener: ((progress: ImportProgress) => void) | null = null;
  private readonly dependencies: ImportExecutorDependencies;
  private readonly recoveryStore: ImportRecoveryStore;

  constructor(
    storageDirectory: string,
    private readonly operationLock: FileOperationLock,
    overrides: Partial<ImportExecutorDependencies> = {},
  ) {
    this.dependencies = { ...nodeDependencies, ...overrides };
    this.recoveryStore = new ImportRecoveryStore(storageDirectory, this.dependencies.now);
  }

  get isRunning(): boolean {
    return this.running;
  }

  setProgressListener(listener: ((progress: ImportProgress) => void) | null): void {
    this.progressListener = listener;
  }

  requestStop(): void {
    if (this.running) this.stopRequested = true;
  }

  private emit(progress: ImportProgress): void {
    this.progressListener?.(progress);
  }

  private progress(
    phase: ImportProgress['phase'],
    completedFiles: number,
    totalFiles: number,
    copiedBytes: number,
    totalBytes: number,
    currentRelativePath?: string,
  ): ImportProgress {
    return {
      phase,
      completedFiles,
      totalFiles,
      copiedBytes,
      totalBytes,
      currentRelativePath,
    };
  }

  private issue(
    code: ImportIssue['code'],
    message: string,
    pathValue?: string,
  ): ImportIssue {
    return {
      id: this.dependencies.uuid(),
      severity: 'blocking',
      code,
      message,
      path: pathValue,
    };
  }

  private blocked(
    plan: ImportPlan,
    issues: ImportIssue[],
    message = '磁盘状态已变化，未复制任何文件',
  ): ImportExecutionResult {
    return {
      status: 'blocked',
      copied: 0,
      skipped: plan.summary.skipped,
      failed: 0,
      issues,
      message,
      destinationRoot: plan.destinationRoot,
    };
  }

  async execute(plan: ImportPlan): Promise<ImportExecutionResult> {
    if (this.running) {
      return this.blocked(plan, [
        this.issue('changed-since-plan', '已有素材复制操作正在执行'),
      ], '已有素材复制操作正在执行');
    }
    const releaseOperationLock = this.operationLock.acquire('import');
    if (!releaseOperationLock) {
      return this.blocked(plan, [
        this.issue('changed-since-plan', '已有文件操作正在执行'),
      ], '已有文件操作正在执行');
    }

    this.running = true;
    this.stopRequested = false;
    const copyEntries = plan.entries.filter((entry) => entry.action === 'copy');
    let checkpoint: ImportRecoveryCheckpoint | null = null;
    let handle: FileHandle | null = null;
    let completedBytes = 0;

    try {
      this.emit(this.progress(
        'validating',
        0,
        copyEntries.length,
        0,
        plan.summary.copyBytes,
      ));
      const existingRecovery = await this.recoveryStore.getSummary();
      if (existingRecovery.required) {
        return this.blocked(plan, [
          this.issue('changed-since-plan', '存在尚未处理的素材导入恢复记录'),
        ], '请先处理上次未完成的素材导入');
      }
      if (!Object.isFrozen(plan) || !Object.isFrozen(plan.entries)) {
        return this.blocked(plan, [
          this.issue('changed-since-plan', '素材导入计划不是已准备的不可变计划'),
        ]);
      }
      const validationIssues = [
        ...plan.issues.filter((item) => item.severity === 'blocking'),
        ...await validateImportPlan(plan),
      ];
      if (validationIssues.length > 0) return this.blocked(plan, validationIssues);

      checkpoint = await this.recoveryStore.start(plan);
      for (const folder of plan.foldersToCreate) {
        if (this.stopRequested) throw new ImportStoppedError();
        await fs.mkdir(folder);
        checkpoint.createdFolders.push(folder);
        await this.recoveryStore.writeCheckpoint(checkpoint);
      }

      for (const [copyIndex, entry] of copyEntries.entries()) {
        if (this.stopRequested) throw new ImportStoppedError();
        this.emit(this.progress(
          'copying',
          copyIndex,
          copyEntries.length,
          completedBytes,
          plan.summary.copyBytes,
          entry.relativePath,
        ));
        const temporaryPath = path.join(
          path.dirname(entry.target),
          `.photography-import-${this.dependencies.uuid()}.partial`,
        );
        checkpoint.current = {
          copyIndex,
          entryId: entry.id,
          temporaryPath,
          target: entry.target,
        };
        await this.recoveryStore.writeCheckpoint(checkpoint);
        handle = await fs.open(temporaryPath, 'wx', 0o600);
        const throttled = createProgressThrottler(
          100,
          this.dependencies.nowMs,
          (copiedBytes) => this.emit(this.progress(
            'copying',
            copyIndex,
            copyEntries.length,
            completedBytes + copiedBytes,
            plan.summary.copyBytes,
            entry.relativePath,
          )),
        );
        const copiedBytes = await copyChunks(
          createReadStream(entry.source, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>,
          (buffer) => (this.dependencies.writeChunk ?? writeFully)(handle as FileHandle, buffer),
          async (total) => {
            throttled(total);
            await this.dependencies.afterChunk?.(entry, total);
          },
          () => this.stopRequested,
        );
        if (this.stopRequested) throw new ImportStoppedError();
        await handle.close();
        handle = null;
        const written = await fs.lstat(temporaryPath);
        if (!written.isFile() || written.isSymbolicLink() || written.size !== entry.identity.size) {
          throw new Error('复制后文件大小不一致');
        }
        await fs.utimes(temporaryPath, new Date(), new Date(entry.identity.mtimeMs));
        await fs.link(temporaryPath, entry.target);
        checkpoint.completedCopyCount = copyIndex + 1;
        await this.recoveryStore.writeCheckpoint(checkpoint);
        await fs.unlink(temporaryPath);
        checkpoint.current = null;
        await this.recoveryStore.writeCheckpoint(checkpoint);
        completedBytes += copiedBytes;
      }

      await this.recoveryStore.clear();
      this.emit(this.progress(
        'complete',
        copyEntries.length,
        copyEntries.length,
        plan.summary.copyBytes,
        plan.summary.copyBytes,
      ));
      return {
        status: 'completed',
        copied: copyEntries.length,
        skipped: plan.summary.skipped,
        failed: 0,
        issues: [],
        message: '素材复制完成',
        destinationRoot: plan.destinationRoot,
      };
    } catch (error) {
      await handle?.close().catch(() => undefined);
      handle = null;
      const stopped = error instanceof ImportStoppedError || this.stopRequested;
      let cleanupPaths: string[] = [];
      if (stopped) {
        this.emit(this.progress(
          'stopping',
          checkpoint?.completedCopyCount ?? 0,
          copyEntries.length,
          completedBytes,
          plan.summary.copyBytes,
          checkpoint?.current
            ? copyEntries[checkpoint.current.copyIndex]?.relativePath
            : undefined,
        ));
      }
      if (checkpoint) {
        checkpoint.phase = stopped ? 'stopping' : 'needs-attention';
        await this.recoveryStore.writeCheckpoint(checkpoint).catch(() => undefined);
        cleanupPaths = await this.cleanupState({ plan, checkpoint }, true);
        if (cleanupPaths.length === 0) {
          try {
            await this.recoveryStore.clear();
          } catch {
            cleanupPaths = [
              this.recoveryStore.planPath,
              this.recoveryStore.checkpointPath,
            ];
          }
        }
        if (cleanupPaths.length > 0) {
          checkpoint.phase = 'needs-attention';
          await this.recoveryStore.writeCheckpoint(checkpoint).catch(() => undefined);
        }
      }
      const code = (error as NodeJS.ErrnoException).code === 'ENOSPC'
        ? 'insufficient-space'
        : 'unwritable-target';
      const issues = stopped ? [] : [
        this.issue(
          code,
          error instanceof Error ? error.message : String(error),
          cleanupPaths[0] ?? checkpoint?.current?.target,
        ),
      ];
      return {
        status: stopped ? 'stopped' : 'failed',
        copied: checkpoint?.completedCopyCount ?? 0,
        skipped: plan.summary.skipped,
        failed: stopped ? 0 : 1,
        issues,
        message: stopped
          ? cleanupPaths.length === 0
            ? '素材复制已停止；已完成文件保留，当前半成品已清理'
            : '素材复制已停止，但部分清理状态需要人工检查'
          : cleanupPaths.length === 0
            ? '素材复制失败；已完成文件保留，当前半成品已清理'
            : '素材复制失败，部分文件状态需要人工检查',
        destinationRoot: plan.destinationRoot,
      };
    } finally {
      this.running = false;
      this.stopRequested = false;
      releaseOperationLock();
    }
  }

  async getRecoverySummary(): Promise<ImportRecoverySummary> {
    return this.recoveryStore.getSummary();
  }

  async recover(): Promise<ImportRecoveryResult> {
    if (this.running) throw new Error('素材复制正在执行，不能清理恢复状态');
    const releaseOperationLock = this.operationLock.acquire('import');
    if (!releaseOperationLock) throw new Error('已有文件操作正在执行');
    this.running = true;
    try {
      let state: ImportRecoveryState | null;
      try {
        state = await this.recoveryStore.load();
      } catch {
        const summary = await this.recoveryStore.getSummary();
        return {
          status: 'needs-attention',
          message: '素材导入恢复记录不完整，需要人工检查',
          summary,
        };
      }
      if (!state) {
        return {
          status: 'cleared',
          message: '没有需要清理的素材复制',
          summary: { required: false },
        };
      }
      const attentionPaths = await this.cleanupState(state);
      if (attentionPaths.length > 0) {
        state.checkpoint.phase = 'needs-attention';
        await this.recoveryStore.writeCheckpoint(state.checkpoint);
        return {
          status: 'needs-attention',
          message: '部分文件状态无法自动判断，请检查列出的路径',
          summary: {
            required: true,
            sourceRoot: state.checkpoint.sourceRoot,
            destinationRoot: state.checkpoint.destinationRoot,
            completedFiles: state.checkpoint.completedCopyCount,
            totalFiles: state.checkpoint.totalCopyCount,
            updatedAt: state.checkpoint.updatedAt,
            needsAttention: true,
            paths: uniquePaths(attentionPaths),
          },
        };
      }
      try {
        await this.recoveryStore.clear();
      } catch {
        return {
          status: 'needs-attention',
          message: '半成品已清理，但恢复记录无法移除，请重新检查',
          summary: {
            required: true,
            sourceRoot: state.checkpoint.sourceRoot,
            destinationRoot: state.checkpoint.destinationRoot,
            completedFiles: state.checkpoint.completedCopyCount,
            totalFiles: state.checkpoint.totalCopyCount,
            updatedAt: state.checkpoint.updatedAt,
            needsAttention: true,
            paths: [this.recoveryStore.planPath, this.recoveryStore.checkpointPath],
          },
        };
      }
      return {
        status: 'cleared',
        message: '未完成的素材复制已安全清理，已完成文件保留不变',
        summary: { required: false },
      };
    } finally {
      this.running = false;
      releaseOperationLock();
    }
  }

  async discardRecovery(): Promise<void> {
    if (this.running) throw new Error('素材复制正在执行，不能清除恢复记录');
    const releaseOperationLock = this.operationLock.acquire('import');
    if (!releaseOperationLock) throw new Error('已有文件操作正在执行');
    try {
      await this.recoveryStore.clear();
    } finally {
      releaseOperationLock();
    }
  }

  private validateRecoveryState(state: ImportRecoveryState): string[] {
    const { plan, checkpoint } = state;
    const paths: string[] = [];
    const copyEntries = plan.entries.filter((entry) => entry.action === 'copy');
    const destinationRoot = path.resolve(plan.destinationRoot);
    const plannedFolders = new Set(plan.foldersToCreate.map((folder) => path.resolve(folder)));
    if (checkpoint.planId !== plan.id
      || path.resolve(checkpoint.sourceRoot) !== path.resolve(plan.sourceRoot)
      || path.resolve(checkpoint.destinationRoot) !== path.resolve(plan.destinationRoot)
      || checkpoint.totalCopyCount !== copyEntries.length
      || checkpoint.completedCopyCount > copyEntries.length) {
      paths.push(this.recoveryStore.planPath, this.recoveryStore.checkpointPath);
    }
    for (const folder of checkpoint.createdFolders) {
      const resolvedFolder = path.resolve(folder);
      if (resolvedFolder === destinationRoot
        || !isWithin(destinationRoot, resolvedFolder)
        || !plannedFolders.has(resolvedFolder)) {
        paths.push(folder);
      }
    }
    const current = checkpoint.current;
    if (current) {
      const entry = copyEntries[current.copyIndex];
      if (!entry
        || current.entryId !== entry.id
        || path.resolve(current.target) !== path.resolve(entry.target)
        || !isSafeImportTemporary(plan.destinationRoot, current.temporaryPath, current.target)
        || (checkpoint.completedCopyCount !== current.copyIndex
          && checkpoint.completedCopyCount !== current.copyIndex + 1)) {
        paths.push(current.temporaryPath, current.target);
      }
    }
    return uniquePaths(paths);
  }

  private async cleanupState(
    state: ImportRecoveryState,
    trustedCurrentTemporary = false,
  ): Promise<string[]> {
    const attentionPaths = this.validateRecoveryState(state);
    if (attentionPaths.length > 0) return attentionPaths;
    const { checkpoint } = state;
    const current = checkpoint.current;
    if (current) {
      let temporaryStats: Awaited<ReturnType<typeof fs.lstat>> | null;
      let targetStats: Awaited<ReturnType<typeof fs.lstat>> | null;
      try {
        [temporaryStats, targetStats] = await Promise.all([
          lstatIfPresent(current.temporaryPath),
          lstatIfPresent(current.target),
        ]);
      } catch {
        return [current.temporaryPath, current.target];
      }
      if (temporaryStats?.isSymbolicLink() || (temporaryStats && !temporaryStats.isFile())) {
        return [current.temporaryPath];
      }
      if (targetStats?.isSymbolicLink() || (targetStats && !targetStats.isFile())) {
        return [current.target];
      }
      if (temporaryStats && targetStats) {
        if (!sameInode(temporaryStats, targetStats)) {
          if (!trustedCurrentTemporary) {
            return [current.temporaryPath, current.target];
          }
          try {
            await fs.unlink(current.temporaryPath);
          } catch {
            return [current.temporaryPath];
          }
        } else {
          try {
            await fs.unlink(current.temporaryPath);
          } catch {
            return [current.temporaryPath];
          }
          checkpoint.completedCopyCount = Math.max(
            checkpoint.completedCopyCount,
            current.copyIndex + 1,
          );
        }
      } else if (temporaryStats) {
        if (checkpoint.completedCopyCount > current.copyIndex) {
          return [current.temporaryPath, current.target];
        }
        try {
          await fs.unlink(current.temporaryPath);
        } catch {
          return [current.temporaryPath];
        }
      } else if (targetStats) {
        if (checkpoint.completedCopyCount !== current.copyIndex + 1) {
          return [current.target];
        }
      } else if (checkpoint.completedCopyCount === current.copyIndex + 1) {
        return [current.target];
      }
      checkpoint.current = null;
      await this.recoveryStore.writeCheckpoint(checkpoint).catch(() => undefined);
    }

    for (const folder of [...checkpoint.createdFolders].reverse()) {
      try {
        await fs.rmdir(folder);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') {
          attentionPaths.push(folder);
        }
      }
    }
    return uniquePaths(attentionPaths);
  }
}
