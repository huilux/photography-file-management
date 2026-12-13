import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ImportExecutionResult,
  ImportPlan,
  ImportPlanRequest,
  ImportProgress,
  ImportRecoveryResult,
  ImportRecoverySummary,
  RecoveryProgress,
  ImportScanEvent,
  ImportScanStarted,
  ImportScanStartRequest,
} from '../../shared/contracts';
import type { FileOperationLock } from './file-operation-lock';
import { isWithin } from './filesystem';
import { ImportExecutor } from './import-executor';
import type { PreparationContext } from './preparation';
import { buildImportPlan, type ImportPlanDependencies } from './import-plan';
import { scanImportSource, type ImportSourceSnapshot } from './import-scanner';
import type { TaskReportStore } from './task-reports';

export interface ImportServiceDependencies {
  buildPlan(
    snapshot: ImportSourceSnapshot,
    request: ImportPlanRequest,
    overrides?: Partial<ImportPlanDependencies>,
  ): Promise<ImportPlan>;
  executor?: ImportExecutor;
}

const nodeDependencies: ImportServiceDependencies = {
  buildPlan: buildImportPlan,
};

async function resolveRealDirectory(directory: string): Promise<string> {
  const input = path.resolve(directory);
  let inputStats;
  try {
    inputStats = await fs.lstat(input);
  } catch {
    throw new Error(`目录不可用：${input}`);
  }
  if (inputStats.isSymbolicLink() || !inputStats.isDirectory()) {
    throw new Error(`目录必须是普通真实目录：${input}`);
  }
  const realPath = await fs.realpath(input);
  const realStats = await fs.lstat(realPath);
  if (realStats.isSymbolicLink() || !realStats.isDirectory()) {
    throw new Error(`目录必须是普通真实目录：${input}`);
  }
  return realPath;
}

export class ImportService {
  private scanController: AbortController | null = null;
  private scanPromise: Promise<void> | null = null;
  private scanId: string | null = null;
  private pendingScanId: string | null = null;
  private scanStartToken = 0;
  private snapshot: ImportSourceSnapshot | null = null;
  private plan: ImportPlan | null = null;
  private planRequestToken = 0;
  private planController: AbortController | null = null;
  private scanListener: ((event: ImportScanEvent) => void) | null = null;
  private readonly executor: ImportExecutor;

  constructor(
    private readonly storageDirectory: string,
    private readonly operationLock: FileOperationLock,
    private readonly dependencies: ImportServiceDependencies = nodeDependencies,
    private readonly reports?: TaskReportStore,
  ) {
    this.executor = dependencies.executor
      ?? new ImportExecutor(storageDirectory, operationLock);
  }

  get isRunning(): boolean {
    return this.executor.isRunning;
  }

  setScanListener(listener: ((event: ImportScanEvent) => void) | null): void {
    this.scanListener = listener;
  }

  setProgressListener(listener: ((progress: ImportProgress) => void) | null): void {
    this.executor.setProgressListener(listener);
  }

  async startScan(request: ImportScanStartRequest): Promise<ImportScanStarted> {
    const startToken = ++this.scanStartToken;
    this.pendingScanId = request.scanId;
    let sourceRoot: string;
    let destinationRoot: string;
    try {
      [sourceRoot, destinationRoot] = await Promise.all([
        resolveRealDirectory(request.sourceRoot),
        resolveRealDirectory(request.destinationRoot),
      ]);
    } catch (error) {
      if (this.scanStartToken === startToken && this.pendingScanId === request.scanId) {
        this.pendingScanId = null;
      }
      throw error;
    }
    if (this.scanStartToken !== startToken || this.pendingScanId !== request.scanId) {
      throw new Error('素材扫描已取消');
    }
    this.pendingScanId = null;
    if (isWithin(sourceRoot, destinationRoot) || isWithin(destinationRoot, sourceRoot)) {
      throw new Error('来源目录和目标目录不能互相包含');
    }
    this.cancelActiveScan();
    this.snapshot = null;
    this.invalidatePreparedPlan();
    this.scanId = request.scanId;
    const controller = new AbortController();
    this.scanController = controller;
    this.scanPromise = scanImportSource(
      {
        scanId: request.scanId,
        sourceRoot,
        includeHidden: request.includeHidden,
      },
      (event) => {
        if (this.scanStartToken === startToken && this.scanController === controller) this.scanListener?.(event);
      },
      controller.signal,
    ).then((snapshot) => {
      if (this.scanController === controller && !controller.signal.aborted) {
        this.snapshot = snapshot;
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      this.scanListener?.({
        type: 'failed',
        scanId: request.scanId,
        issue: {
          id: randomUUID(),
          severity: 'blocking',
          code: 'unreadable-source',
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }).finally(() => {
      if (this.scanController === controller) {
        this.scanController = null;
      }
    });
    return { scanId: request.scanId, sourceRoot };
  }

  cancelScan(scanId: string): void {
    if (this.pendingScanId === scanId) {
      this.pendingScanId = null;
      this.scanStartToken += 1;
    }
    if (this.scanId !== scanId) return;
    this.scanController?.abort();
    this.snapshot = null;
    this.invalidatePreparedPlan();
  }

  async createPlan(request: ImportPlanRequest, task?: PreparationContext): Promise<ImportPlan> {
    if (request.scanId !== this.scanId) {
      throw new Error('扫描结果已过期，请重新扫描');
    }
    const snapshot = this.snapshot;
    if (!snapshot) {
      throw new Error('扫描尚未完成，无法创建复制计划');
    }
    if (snapshot.id !== request.scanId) {
      throw new Error('扫描快照已过期，请重新扫描');
    }

    this.invalidatePreparedPlan();
    const planRequestToken = this.planRequestToken;
    const controller = new AbortController();
    this.planController = controller;
    const signal = task ? AbortSignal.any([task.signal, controller.signal]) : controller.signal;
    const preparation: PreparationContext = { signal, report: task?.report ?? (() => undefined) };
    try {
      signal.throwIfAborted();
      const plan = await this.dependencies.buildPlan(snapshot, request, { preparation });
      if (
        this.scanId !== request.scanId
        || this.snapshot !== snapshot
        || this.planRequestToken !== planRequestToken
      ) {
        throw new Error('扫描结果已过期，请重新扫描');
      }
      signal.throwIfAborted();
      this.plan = plan;
      return plan;
    } finally { controller.abort(); if (this.planController === controller) this.planController = null; }
  }

  async executePlan(planId: string): Promise<ImportExecutionResult> {
    const preparedPlan = this.plan;
    if (!preparedPlan || preparedPlan.id !== planId || !Object.isFrozen(preparedPlan)) {
      return {
        status: 'blocked',
        copied: 0,
        skipped: 0,
        failed: 0,
        issues: [{
          id: randomUUID(),
          severity: 'blocking',
          code: 'changed-since-plan',
          message: '素材导入计划已过期，请重新生成',
        }],
        message: '素材导入计划已过期，请重新生成',
        destinationRoot: preparedPlan?.destinationRoot ?? '',
      };
    }
    this.invalidatePreparedPlan();
    const startedAt = new Date().toISOString();
    const result = await this.executor.execute(preparedPlan);
    if (result.status === 'completed' || result.status === 'stopped') {
      this.clearPreparedState();
    }
    return this.reports ? { ...result, ...await this.reports.recordImport(preparedPlan, result, startedAt) } : result;
  }

  invalidatePlan(): void {
    this.invalidatePreparedPlan();
  }

  async assertClassificationWritesAllowed(): Promise<void> {
    await this.assertNoPendingRecovery();
  }

  async assertNoPendingRecovery(): Promise<void> {
    const recovery = await this.getRecoverySummary();
    if (recovery.required) {
      throw new Error('素材导入恢复状态尚未处理，请先完成恢复再开始文件操作');
    }
  }

  requestStop(): void {
    this.executor.requestStop();
  }

  getRecoverySummary(): Promise<ImportRecoverySummary> {
    return this.executor.getRecoverySummary();
  }

  recover(onProgress?: (progress: RecoveryProgress) => void): Promise<ImportRecoveryResult> {
    return this.executor.recover(onProgress);
  }

  discardRecovery(): Promise<void> {
    return this.executor.discardRecovery();
  }

  clearPreparedState(): void {
    this.cancelActiveScan();
    this.scanController = null;
    this.scanPromise = null;
    this.scanId = null;
    this.snapshot = null;
    this.invalidatePreparedPlan();
  }

  waitForScanForTests(scanId: string): Promise<void> {
    if (scanId !== this.scanId || !this.scanPromise) {
      return Promise.reject(new Error('扫描结果已过期'));
    }
    return this.scanPromise;
  }

  private cancelActiveScan(): void {
    this.scanController?.abort();
  }

  private invalidatePreparedPlan(): void {
    this.planController?.abort();
    this.planController = null;
    this.planRequestToken += 1;
    this.plan = null;
  }
}
