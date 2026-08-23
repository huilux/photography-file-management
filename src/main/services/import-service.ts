import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  ImportPlan,
  ImportPlanRequest,
  ImportScanEvent,
  ImportScanStarted,
  ImportScanStartRequest,
} from '../../shared/contracts';
import type { FileOperationLock } from './file-operation-lock';
import { buildImportPlan } from './import-plan';
import { scanImportSource, type ImportSourceSnapshot } from './import-scanner';

export interface ImportServiceDependencies {
  buildPlan(
    snapshot: ImportSourceSnapshot,
    request: ImportPlanRequest,
  ): Promise<ImportPlan>;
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

  constructor(
    private readonly storageDirectory: string,
    private readonly operationLock: FileOperationLock,
    private readonly dependencies: ImportServiceDependencies = nodeDependencies,
  ) {}

  setScanListener(listener: ((event: ImportScanEvent) => void) | null): void {
    this.scanListener = listener;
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
