import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  ImportExecutionResult,
  ImportPlan,
  ImportPlanRequest,
  ImportProgress,
  ImportRecoveryResult,
  ImportRecoverySummary,
  ImportScanEvent,
  ImportScanStarted,
  ImportScanStartRequest,
} from '../../shared/contracts';
import type { FileOperationLock } from './file-operation-lock';
import { ImportExecutor } from './import-executor';
import { buildImportPlan } from './import-plan';
import { scanImportSource, type ImportSourceSnapshot } from './import-scanner';

export interface ImportServiceDependencies {
  buildPlan(
    snapshot: ImportSourceSnapshot,
    request: ImportPlanRequest,
  ): Promise<ImportPlan>;
  executor?: ImportExecutor;
}

const nodeDependencies: ImportServiceDependencies = {
  buildPlan: buildImportPlan,
};

export class ImportService {
  private scanController: AbortController | null = null;
  private scanPromise: Promise<void> | null = null;
  private scanId: string | null = null;
  private snapshot: ImportSourceSnapshot | null = null;
  private plan: ImportPlan | null = null;
  private planRequestToken = 0;
  private scanListener: ((event: ImportScanEvent) => void) | null = null;
  private readonly executor: ImportExecutor;

  constructor(
    private readonly storageDirectory: string,
    private readonly operationLock: FileOperationLock,
    private readonly dependencies: ImportServiceDependencies = nodeDependencies,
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

  startScan(request: ImportScanStartRequest): ImportScanStarted {
    this.cancelActiveScan();
    this.snapshot = null;
    this.invalidatePreparedPlan();
    this.scanId = request.scanId;
    const controller = new AbortController();
    this.scanController = controller;
    this.scanPromise = scanImportSource(
      request,
      (event) => this.scanListener?.(event),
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
    return { scanId: request.scanId, sourceRoot: path.resolve(request.sourceRoot) };
  }

  cancelScan(scanId: string): void {
    if (this.scanId !== scanId) return;
    this.scanController?.abort();
    this.snapshot = null;
    this.invalidatePreparedPlan();
  }

  async createPlan(request: ImportPlanRequest): Promise<ImportPlan> {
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

    const planRequestToken = ++this.planRequestToken;
    this.plan = null;
    const plan = await this.dependencies.buildPlan(snapshot, request);
    if (
      this.scanId !== request.scanId
      || this.snapshot !== snapshot
      || this.planRequestToken !== planRequestToken
    ) {
      throw new Error('扫描结果已过期，请重新扫描');
    }
    this.plan = plan;
    return plan;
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
    const result = await this.executor.execute(preparedPlan);
    if (
      this.plan === preparedPlan
      && (result.status === 'completed' || result.status === 'stopped')
    ) {
      this.clearPreparedState();
    }
    return result;
  }

  requestStop(): void {
    this.executor.requestStop();
  }

  getRecoverySummary(): Promise<ImportRecoverySummary> {
    return this.executor.getRecoverySummary();
  }

  recover(): Promise<ImportRecoveryResult> {
    return this.executor.recover();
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
    this.planRequestToken += 1;
    this.plan = null;
  }
}
