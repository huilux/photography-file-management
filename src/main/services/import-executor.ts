import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FileIdentity,
  ImportExecutionResult,
  ImportIssue,
  ImportPlan,
  ImportPlanEntry,
  ImportProgress,
  ImportRecoveryResult,
  ImportRecoverySummary,
  RecoveryProgress,
} from '../../shared/contracts';
import type { FileOperationLock } from './file-operation-lock';
import { identitiesEqual, identityFromStats, isWithin } from './filesystem';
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
  syncFile(handle: FileHandle, filePath: string): Promise<void>;
  link(source: string, target: string): Promise<void>;
  unlink(filePath: string): Promise<void>;
  syncDirectory(directory: string): Promise<void>;
}

const nodeDependencies: ImportExecutorDependencies = {
  now: () => new Date().toISOString(),
  nowMs: () => performance.now(),
  uuid: randomUUID,
  syncFile: async (handle) => handle.sync(),
  link: async (source, target) => fs.link(source, target),
  unlink: async (filePath) => fs.unlink(filePath),
  syncDirectory: async (directory) => {
    const handle = await fs.open(directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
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

async function lstatIfPresent(filePath: string): Promise<Stats | null> {
  try {
    return await fs.lstat(filePath, { bigint: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function sameInode(
  left: Stats,
  right: Stats,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameObjectIdentity(stats: Stats, identity: FileIdentity): boolean {
  return Number(stats.dev) === identity.dev && Number(stats.ino) === identity.ino;
}

interface RecordedDirectory {
  path: string;
  realPath: string;
  identity: FileIdentity;
}

async function recordDirectory(directory: string): Promise<RecordedDirectory> {
  const resolved = path.resolve(directory);
  const stats = await fs.lstat(resolved);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`目录已被替换：${resolved}`);
  }
  return {
    path: resolved,
    realPath: await fs.realpath(resolved),
    identity: identityFromStats(stats),
  };
}

function directoryChain(root: string, target: string): string[] {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (!isWithin(resolvedRoot, resolvedTarget)) return [];
  const chain = [resolvedRoot];
  let current = resolvedRoot;
  for (const part of path.relative(resolvedRoot, resolvedTarget).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    chain.push(current);
  }
  return chain;
}

async function captureExistingDirectories(
  root: string,
  target: string,
  requireComplete: boolean,
): Promise<Map<string, FileIdentity>> {
  const chain = directoryChain(root, target);
  if (chain.length === 0) throw new Error(`目录不在根目录内：${target}`);
  const result = new Map<string, FileIdentity>();
  for (const directory of chain) {
    let stats: Stats;
    try {
      stats = await fs.lstat(directory);
    } catch (error) {
      if (!requireComplete && (error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`目录祖先已被替换：${directory}`);
    }
    result.set(path.resolve(directory), identityFromStats(stats));
  }
  if (requireComplete && result.size !== chain.length) {
    throw new Error(`目录祖先不完整：${target}`);
  }
  return result;
}

async function verifyDirectoryChain(
  root: RecordedDirectory,
  target: string,
  expected: ReadonlyMap<string, FileIdentity>,
): Promise<boolean> {
  const chain = directoryChain(root.path, target);
  if (chain.length === 0) return false;
  for (const directory of chain) {
    let stats: Stats;
    try {
      stats = await fs.lstat(directory);
    } catch {
      return false;
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) return false;
    const recorded = directory === root.path ? root.identity : expected.get(directory);
    if (recorded && !sameObjectIdentity(stats, recorded)) return false;
  }
  try {
    const [rootRealPath, targetRealPath] = await Promise.all([
      fs.realpath(root.path),
      fs.realpath(target),
    ]);
    return path.resolve(rootRealPath) === path.resolve(root.realPath)
      && path.resolve(targetRealPath) === path.resolve(target)
      && isWithin(root.realPath, targetRealPath);
  } catch {
    return false;
  }
}

async function targetIsAbsent(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

async function hashHandle(
  handle: FileHandle,
  size: number,
  shouldStop: () => boolean,
  onBytes: (bytes: number) => void,
): Promise<string> {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let position = 0;
  while (position < size) {
    if (shouldStop()) throw new ImportStoppedError();
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position);
    if (!bytesRead) throw new Error('完整校验期间文件提前结束');
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
    onBytes(bytesRead);
  }
  if (shouldStop()) throw new ImportStoppedError();
  return hash.digest('hex');
}

function sameObservation(current: Stats, expected: Stats): boolean {
  return current.isFile() && !current.isSymbolicLink()
    && identitiesEqual(identityFromStats(current), identityFromStats(expected))
    && current.ctimeMs === expected.ctimeMs;
}

export class ImportExecutor {
  private running = false;
  private stopRequested = false;
  private progressStartedAtMs: number | null = null;
  private progressListener: ((progress: ImportProgress) => void) | null = null;
  private readonly dependencies: ImportExecutorDependencies;
  private readonly recoveryStore: ImportRecoveryStore;

  constructor(
    storageDirectory: string,
    private readonly operationLock: FileOperationLock,
    overrides: Partial<ImportExecutorDependencies> = {},
  ) {
    this.dependencies = { ...nodeDependencies, ...overrides };
    this.recoveryStore = new ImportRecoveryStore(storageDirectory, this.dependencies.now, {
      atomicWrite: {
        syncFile: this.dependencies.syncFile,
        syncDirectory: this.dependencies.syncDirectory,
      },
      syncFile: this.dependencies.syncFile,
      syncDirectory: this.dependencies.syncDirectory,
    });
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
    const elapsedMs = this.progressStartedAtMs === null
      ? 0
      : Math.max(0, this.dependencies.nowMs() - this.progressStartedAtMs);
    const bytesPerSecond = copiedBytes > 0 && elapsedMs > 0
      ? copiedBytes / (elapsedMs / 1_000)
      : undefined;
    return {
      phase,
      completedFiles,
      totalFiles,
      copiedBytes,
      totalBytes,
      currentRelativePath,
      bytesPerSecond,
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
      verification: plan.verification ?? 'size',
      verified: 0,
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
    let recoveryState: ImportRecoveryState | null = null;
    let handle: FileHandle | null = null;
    let sourceHandle: FileHandle | null = null;
    let completedBytes = 0;
    let verifiedBytes = 0;
    let verificationInProgress = false;
    let currentEntryId: string | undefined;

    try {
      try { await this.operationLock.assertWritesAllowed(); } catch (error) {
        return this.blocked(plan, [this.issue('changed-since-plan', error instanceof Error ? error.message : String(error))], '请先处理未完成的恢复状态');
      }
      if (this.stopRequested) throw new ImportStoppedError();
      this.emit({
        ...this.progress('validating', 0, copyEntries.length, 0, plan.summary.copyBytes),
        scope: { sourceRoot: plan.sourceRoot, destinationRoot: plan.destinationRoot },
      });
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
      if (this.stopRequested) throw new ImportStoppedError();

      const sourceRoot = await recordDirectory(plan.sourceRoot);
      const sourceDirectories = new Map<string, FileIdentity>();
      const destinationDirectories = new Map<string, FileIdentity>();
      for (const entry of copyEntries) {
        if (this.stopRequested) throw new ImportStoppedError();
        for (const [directory, identity] of await captureExistingDirectories(
          plan.sourceRoot,
          path.dirname(entry.source),
          true,
        )) sourceDirectories.set(directory, identity);
        for (const [directory, identity] of await captureExistingDirectories(
          plan.destinationRoot,
          path.dirname(entry.target),
          false,
        )) destinationDirectories.set(directory, identity);
      }
      if (this.stopRequested) throw new ImportStoppedError();
      recoveryState = await this.recoveryStore.startState(plan);
      checkpoint = recoveryState.checkpoint;
      const destinationRoot = recoveryState.destinationRoot;
      for (const [folderIndex, folder] of plan.foldersToCreate.entries()) {
        if (this.stopRequested) throw new ImportStoppedError();
        if (!await verifyDirectoryChain(
          destinationRoot,
          path.dirname(folder),
          destinationDirectories,
        ) || !await targetIsAbsent(folder)) {
          throw new Error(`计划创建目录的祖先已变化：${folder}`);
        }
        await fs.mkdir(folder);
        await this.dependencies.syncDirectory(path.dirname(folder));
        const folderStats = await fs.lstat(folder);
        if (folderStats.isSymbolicLink() || !folderStats.isDirectory()) {
          throw new Error(`计划创建目录不是安全目录：${folder}`);
        }
        const record = await this.recoveryStore.recordCreatedFolder(
          checkpoint,
          folderIndex,
          folder,
          identityFromStats(folderStats),
        );
        recoveryState.createdFolders.push(record);
        destinationDirectories.set(path.resolve(folder), record.identity);
      }

      this.progressStartedAtMs = this.dependencies.nowMs();
      let progressEntry: ImportPlanEntry | null = null;
      let progressIndex = 0;
      const throttledBytes = createProgressThrottler(
        100,
        this.dependencies.nowMs,
        (copiedBytes) => {
          if (!progressEntry) return;
          this.emit(this.progress(
            'copying',
            progressIndex,
            copyEntries.length,
            copiedBytes,
            plan.summary.copyBytes,
            progressEntry.relativePath,
          ));
        },
      );
      for (const [copyIndex, entry] of copyEntries.entries()) {
        if (this.stopRequested) throw new ImportStoppedError();
        currentEntryId = entry.id;
        progressEntry = entry;
        progressIndex = copyIndex;
        this.emit(this.progress(
          'copying',
          copyIndex,
          copyEntries.length,
          completedBytes,
          plan.summary.copyBytes,
          entry.relativePath,
        ));
        const expectedSource = path.join(
          plan.sourceRoot,
          ...entry.relativePath.split('/'),
        );
        const expectedTarget = path.join(
          plan.destinationRoot,
          ...entry.relativePath.split('/'),
        );
        if (path.resolve(entry.source) !== path.resolve(expectedSource)
          || path.resolve(entry.target) !== path.resolve(expectedTarget)
          || !await verifyDirectoryChain(
            sourceRoot,
            path.dirname(entry.source),
            sourceDirectories,
          )
          || !await verifyDirectoryChain(
            destinationRoot,
            path.dirname(entry.target),
            destinationDirectories,
          )
          || !await targetIsAbsent(entry.target)) {
          throw new Error(`复制前文件状态已变化：${entry.relativePath}`);
        }
        sourceHandle = await fs.open(
          entry.source,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const sourceStats = await sourceHandle.stat();
        if (!sourceStats.isFile()
          || !identitiesEqual(identityFromStats(sourceStats), entry.identity)
          || !await verifyDirectoryChain(
            sourceRoot,
            path.dirname(entry.source),
            sourceDirectories,
          )) {
          throw new Error(`复制来源自计划后已经变化：${entry.source}`);
        }
        const temporaryPath = path.join(
          path.dirname(entry.target),
          `.photography-import-${this.dependencies.uuid()}.partial`,
        );
        checkpoint.current = {
          copyIndex,
          entryId: entry.id,
          temporaryPath,
          temporaryIdentity: null,
          target: entry.target,
        };
        await this.recoveryStore.writeCheckpoint(checkpoint);
        handle = await fs.open(temporaryPath, 'wx', 0o600);
        checkpoint.current.temporaryIdentity = identityFromStats(await handle.stat());
        await this.recoveryStore.writeCheckpoint(checkpoint);
        const copiedBytes = await copyChunks(
          sourceHandle.createReadStream({
            autoClose: false,
            highWaterMark: 1024 * 1024,
          }) as AsyncIterable<Buffer>,
          (buffer) => (this.dependencies.writeChunk ?? writeFully)(handle as FileHandle, buffer),
          async (total) => {
            throttledBytes(completedBytes + total);
            await this.dependencies.afterChunk?.(entry, total);
          },
          () => this.stopRequested,
        );
        if (this.stopRequested) throw new ImportStoppedError();
        await handle.utimes(new Date(), new Date(entry.identity.mtimeMs));
        await this.dependencies.syncFile(handle, temporaryPath);
        const written = await handle.stat();
        await handle.close();
        handle = null;
        if (!written.isFile() || written.isSymbolicLink() || written.size !== entry.identity.size) {
          throw new Error('复制后文件大小不一致');
        }
        if (plan.verification === 'sha256') {
          verificationInProgress = true;
          const emitVerification = () => this.emit({
            ...this.progress('verifying', copyIndex, copyEntries.length,
              completedBytes + copiedBytes, plan.summary.copyBytes, entry.relativePath),
            verifiedBytes,
            totalVerificationBytes: plan.summary.copyBytes * 2,
          });
          emitVerification();
          const verifiedProgress = createProgressThrottler(100, this.dependencies.nowMs, () => emitVerification());
          const onBytes = (bytes: number) => { verifiedBytes += bytes; verifiedProgress(verifiedBytes); };
          if (!sameObservation(await sourceHandle.stat(), sourceStats)) throw new Error('完整校验前来源文件已变化');
          const sourceHash = await hashHandle(sourceHandle, entry.identity.size, () => this.stopRequested, onBytes);
          const targetHandle = await fs.open(temporaryPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          try {
            if (!sameObservation(await targetHandle.stat(), written)) throw new Error('完整校验前副本已变化');
            const targetHash = await hashHandle(targetHandle, entry.identity.size, () => this.stopRequested, onBytes);
            if (!sameObservation(await targetHandle.stat(), written)
              || !sameObservation(await fs.lstat(temporaryPath), written)) throw new Error('完整校验期间副本已变化');
            if (sourceHash !== targetHash) throw new Error('SHA-256 完整校验失败：来源与副本内容不一致');
          } finally { await targetHandle.close(); }
          if (!sameObservation(await sourceHandle.stat(), sourceStats)
            || !sameObservation(await fs.lstat(entry.source), sourceStats)
            || !await verifyDirectoryChain(sourceRoot, path.dirname(entry.source), sourceDirectories)) {
            throw new Error('完整校验期间来源文件已变化');
          }
          emitVerification();
          verificationInProgress = false;
        }
        await sourceHandle.close();
        sourceHandle = null;
        if (!await verifyDirectoryChain(
          destinationRoot,
          path.dirname(entry.target),
          destinationDirectories,
        ) || !await targetIsAbsent(entry.target)) {
          throw new Error(`发布前目标状态已变化：${entry.target}`);
        }
        if (!sameObservation(await fs.lstat(temporaryPath), written)) throw new Error('发布前副本已变化');
        if (this.stopRequested) throw new ImportStoppedError();
        await this.dependencies.link(temporaryPath, entry.target);
        await this.dependencies.syncDirectory(path.dirname(entry.target));
        checkpoint.completedCopyCount = copyIndex + 1;
        await this.recoveryStore.writeCheckpoint(checkpoint);
        await this.dependencies.unlink(temporaryPath);
        await this.dependencies.syncDirectory(path.dirname(temporaryPath));
        checkpoint.current = null;
        await this.recoveryStore.writeCheckpoint(checkpoint);
        completedBytes += copiedBytes;
        currentEntryId = undefined;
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
        verification: plan.verification ?? 'size',
        verified: plan.verification === 'sha256' ? copyEntries.length : 0,
      };
    } catch (error) {
      await sourceHandle?.close().catch(() => undefined);
      sourceHandle = null;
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
        cleanupPaths = recoveryState
          ? await this.cleanupState(recoveryState, true)
          : [
            checkpoint.current?.temporaryPath,
            this.recoveryStore.planPath,
            this.recoveryStore.checkpointPath,
            this.recoveryStore.folderJournalPath,
          ].filter((item): item is string => Boolean(item));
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
      const code = verificationInProgress ? 'verification-failed' : (error as NodeJS.ErrnoException).code === 'ENOSPC'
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
        verification: plan.verification ?? 'size',
        verified: plan.verification === 'sha256' ? checkpoint?.completedCopyCount ?? 0 : 0,
        currentEntryId,
      };
    } finally {
      this.running = false;
      this.stopRequested = false;
      this.progressStartedAtMs = null;
      releaseOperationLock();
    }
  }

  async getRecoverySummary(): Promise<ImportRecoverySummary> {
    return this.recoveryStore.getSummary();
  }

  async recover(onProgress?: (progress: RecoveryProgress) => void): Promise<ImportRecoveryResult> {
    if (this.running) throw new Error('素材复制正在执行，不能清理恢复状态');
    const releaseOperationLock = this.operationLock.acquire('import');
    if (!releaseOperationLock) throw new Error('已有文件操作正在执行');
    this.running = true;
    try {
      onProgress?.({ operation: 'recovery', phase: 'checking', completed: 0, total: null });
      await this.operationLock.assertWritesAllowed('import');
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
      const attentionPaths = await this.cleanupState(state, false, onProgress);
      if (attentionPaths.length > 0) {
        state.checkpoint.phase = 'needs-attention';
        const materialAndRecordPaths = [...attentionPaths];
        try {
          await this.recoveryStore.writeCheckpoint(state.checkpoint);
        } catch {
          materialAndRecordPaths.push(
            this.recoveryStore.planPath,
            this.recoveryStore.checkpointPath,
            this.recoveryStore.folderJournalPath,
          );
        }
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
            paths: uniquePaths(materialAndRecordPaths),
          },
        };
      }
      try {
        onProgress?.({ operation: 'recovery', phase: 'finalizing', completed: 0, total: null });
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
            paths: [
              this.recoveryStore.planPath,
              this.recoveryStore.checkpointPath,
              this.recoveryStore.folderJournalPath,
            ],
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
      await this.operationLock.assertWritesAllowed('import');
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
    if (path.resolve(state.destinationRoot.path) !== destinationRoot
      || path.resolve(state.destinationRoot.realPath) !== destinationRoot) {
      paths.push(state.destinationRoot.path);
    }
    if (state.createdFolders.length !== checkpoint.createdFolderCount) {
      paths.push(this.recoveryStore.folderJournalPath);
    }
    for (const [folderIndex, folder] of state.createdFolders.entries()) {
      const resolvedFolder = path.resolve(folder.path);
      if (folder.folderIndex !== folderIndex
        || path.resolve(plan.foldersToCreate[folderIndex] ?? '') !== resolvedFolder
        || resolvedFolder === destinationRoot
        || !isWithin(destinationRoot, resolvedFolder)
        || !plannedFolders.has(resolvedFolder)) {
        paths.push(folder.path);
      }
    }
    for (const entry of copyEntries) {
      const expectedTarget = path.join(destinationRoot, ...entry.relativePath.split('/'));
      if (path.resolve(entry.target) !== path.resolve(expectedTarget)
        || !isWithin(destinationRoot, entry.target)) {
        paths.push(entry.target);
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

  private async validatePlannedTarget(
    state: ImportRecoveryState,
    entry: ImportPlanEntry,
    directoryIdentities: ReadonlyMap<string, FileIdentity>,
  ): Promise<boolean> {
    if (!await verifyDirectoryChain(
      state.destinationRoot,
      path.dirname(entry.target),
      directoryIdentities,
    )) return false;
    const stats = await lstatIfPresent(entry.target).catch(() => null);
    return Boolean(stats
      && !stats.isSymbolicLink()
      && stats.isFile()
      && stats.size === entry.identity.size
      && Math.abs(stats.mtimeMs - entry.identity.mtimeMs) < 2_000);
  }

  private async unlinkRecordedTemporary(
    state: ImportRecoveryState,
    temporaryPath: string,
    temporaryIdentity: FileIdentity,
    directoryIdentities: ReadonlyMap<string, FileIdentity>,
  ): Promise<boolean> {
    const parent = path.dirname(temporaryPath);
    if (!await verifyDirectoryChain(state.destinationRoot, parent, directoryIdentities)) {
      return false;
    }
    const stats = await lstatIfPresent(temporaryPath).catch(() => null);
    if (!stats || stats.isSymbolicLink() || !stats.isFile()
      || !sameObjectIdentity(stats, temporaryIdentity)) return false;
    try {
      await this.dependencies.unlink(temporaryPath);
      await this.dependencies.syncDirectory(parent);
      return true;
    } catch {
      return false;
    }
  }

  private async cleanupState(
    state: ImportRecoveryState,
    activeExecution = false,
    onProgress?: (progress: RecoveryProgress) => void,
  ): Promise<string[]> {
    const attentionPaths = this.validateRecoveryState(state);
    if (attentionPaths.length > 0) return attentionPaths;
    const { checkpoint, plan } = state;
    const copyEntries = plan.entries.filter((entry) => entry.action === 'copy');
    const totalChecks = state.createdFolders.length + checkpoint.completedCopyCount + (checkpoint.current ? 1 : 0);
    onProgress?.({
      operation: 'recovery', phase: 'checking', completed: 0, total: totalChecks,
      scope: { sourceRoot: checkpoint.sourceRoot, destinationRoot: checkpoint.destinationRoot },
    });
    let checked = 0;
    const checking = (currentPath: string) => onProgress?.({ operation: 'recovery', phase: 'checking', completed: checked++, total: totalChecks, currentPath });
    const directoryIdentities = new Map(
      state.createdFolders.map((folder) => [path.resolve(folder.path), folder.identity]),
    );
    if (!await verifyDirectoryChain(
      state.destinationRoot,
      state.destinationRoot.path,
      directoryIdentities,
    )) return [state.destinationRoot.path];

    // Validate every owned directory and every completed target before the first mutation.
    for (const folder of state.createdFolders) {
      checking(folder.path);
      const stats = await lstatIfPresent(folder.path).catch(() => null);
      if (!stats) continue;
      if (stats.isSymbolicLink() || !stats.isDirectory()
        || !sameObjectIdentity(stats, folder.identity)
        || !await verifyDirectoryChain(
          state.destinationRoot,
          folder.path,
          directoryIdentities,
        )) attentionPaths.push(folder.path);
    }
    for (let copyIndex = 0; copyIndex < checkpoint.completedCopyCount; copyIndex += 1) {
      const entry = copyEntries[copyIndex];
      checking(entry?.target ?? this.recoveryStore.checkpointPath);
      if (!entry || !await this.validatePlannedTarget(state, entry, directoryIdentities)) {
        attentionPaths.push(entry?.target ?? this.recoveryStore.checkpointPath);
      }
    }

    const current = checkpoint.current;
    let temporaryStats: Stats | null = null;
    let targetStats: Stats | null = null;
    if (current) {
      checking(current.temporaryPath);
      try {
        [temporaryStats, targetStats] = await Promise.all([
          lstatIfPresent(current.temporaryPath),
          lstatIfPresent(current.target),
        ]);
      } catch {
        return [current.temporaryPath, current.target];
      }
      if ((temporaryStats || targetStats) && !await verifyDirectoryChain(
        state.destinationRoot,
        path.dirname(current.target),
        directoryIdentities,
      )) attentionPaths.push(path.dirname(current.target));
      if (temporaryStats?.isSymbolicLink() || (temporaryStats && !temporaryStats.isFile())) {
        attentionPaths.push(current.temporaryPath);
      } else if (temporaryStats && (!current.temporaryIdentity
        || !sameObjectIdentity(temporaryStats, current.temporaryIdentity))) {
        attentionPaths.push(current.temporaryPath);
      }
      if (targetStats?.isSymbolicLink() || (targetStats && !targetStats.isFile())) {
        attentionPaths.push(current.target);
      }
      if (temporaryStats && targetStats && sameInode(temporaryStats, targetStats)) {
        const entry = copyEntries[current.copyIndex];
        if (!entry || !await this.validatePlannedTarget(state, entry, directoryIdentities)) {
          attentionPaths.push(current.target);
        }
      } else if (temporaryStats && targetStats && !activeExecution) {
        attentionPaths.push(current.temporaryPath, current.target);
      } else if (temporaryStats && checkpoint.completedCopyCount > current.copyIndex) {
        attentionPaths.push(current.temporaryPath, current.target);
      } else if (!temporaryStats && targetStats
        && checkpoint.completedCopyCount !== current.copyIndex + 1) {
        attentionPaths.push(current.target);
      } else if (!temporaryStats && !targetStats
        && checkpoint.completedCopyCount === current.copyIndex + 1) {
        attentionPaths.push(current.target);
      }
    }
    onProgress?.({ operation: 'recovery', phase: 'checking', completed: totalChecks, total: totalChecks });
    if (attentionPaths.length > 0) return uniquePaths(attentionPaths);

    if (current) {
      onProgress?.({ operation: 'recovery', phase: 'cleaning', completed: 0, total: 1, currentPath: current.temporaryPath });
      if (temporaryStats && targetStats) {
        if (!sameInode(temporaryStats, targetStats)) {
          if (!current.temporaryIdentity || !await this.unlinkRecordedTemporary(
            state,
            current.temporaryPath,
            current.temporaryIdentity,
            directoryIdentities,
          )) return [current.temporaryPath];
        } else {
          if (!current.temporaryIdentity || !await this.unlinkRecordedTemporary(
            state,
            current.temporaryPath,
            current.temporaryIdentity,
            directoryIdentities,
          )) return [current.temporaryPath];
          checkpoint.completedCopyCount = Math.max(
            checkpoint.completedCopyCount,
            current.copyIndex + 1,
          );
        }
      } else if (temporaryStats) {
        if (!current.temporaryIdentity || !await this.unlinkRecordedTemporary(
          state,
          current.temporaryPath,
          current.temporaryIdentity,
          directoryIdentities,
        )) return [current.temporaryPath];
      }
      checkpoint.current = null;
      await this.recoveryStore.writeCheckpoint(checkpoint).catch(() => undefined);
    }

    for (const [index, folder] of [...state.createdFolders].reverse().entries()) {
      onProgress?.({ operation: 'recovery', phase: 'cleaning', completed: index, total: state.createdFolders.length, currentPath: folder.path });
      const stats = await lstatIfPresent(folder.path).catch(() => null);
      if (!stats) continue;
      if (stats.isSymbolicLink() || !stats.isDirectory()
        || !sameObjectIdentity(stats, folder.identity)
        || !await verifyDirectoryChain(
          state.destinationRoot,
          folder.path,
          directoryIdentities,
        )) {
        attentionPaths.push(folder.path);
        continue;
      }
      try {
        await fs.rmdir(folder.path);
        await this.dependencies.syncDirectory(path.dirname(folder.path));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') {
          attentionPaths.push(folder.path);
        }
      }
    }
    onProgress?.({ operation: 'recovery', phase: 'cleaning', completed: state.createdFolders.length, total: state.createdFolders.length });
    return uniquePaths(attentionPaths);
  }
}
