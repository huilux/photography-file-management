import { randomUUID } from 'node:crypto';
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

interface PreparedReconcilePlan {
  files: Map<
    string,
    {
      file: FileDescriptor;
      sidecars: FileDescriptor[];
    }
  >;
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

function uniqueFiles(files: readonly FileDescriptor[]): FileDescriptor[] {
  return [...new Map(files.map((file) => [file.path, file])).values()];
}

function isDarktableVersionOf(sidecarBase: string, candidate: FileDescriptor): boolean {
  const escapedStem = candidate.stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedExtension = candidate.extension.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escapedStem}_[0-9]+\\.${escapedExtension}$`, 'iu').test(sidecarBase);
}

function sidecarsByOwner(
  files: readonly FileDescriptor[],
  sidecarExtensions: Set<string>,
): Map<string, FileDescriptor[]> {
  const mediaFiles = files.filter((file) => !sidecarExtensions.has(file.extension));
  const sidecars = files.filter((file) => sidecarExtensions.has(file.extension));
  const mediaByName = new Map<string, FileDescriptor[]>();
  const mediaByStem = new Map<string, FileDescriptor[]>();
  for (const media of mediaFiles) {
    const nameKey = comparisonKey(media.name);
    const stemKey = comparisonKey(media.stem);
    mediaByName.set(nameKey, [...(mediaByName.get(nameKey) ?? []), media]);
    mediaByStem.set(stemKey, [...(mediaByStem.get(stemKey) ?? []), media]);
  }

  const attached = new Map<string, FileDescriptor[]>();
  for (const sidecar of sidecars) {
    const sidecarBase = sidecar.name.slice(0, -(sidecar.extension.length + 1));
    let candidates = uniqueFiles([
      ...(mediaByName.get(comparisonKey(sidecarBase)) ?? []),
      ...mediaFiles.filter((candidate) => isDarktableVersionOf(sidecarBase, candidate)),
    ]);
    if (candidates.length === 0) {
      const stemCandidates = uniqueFiles(
        mediaByStem.get(comparisonKey(sidecarBase)) ?? [],
      );
      const rawCandidates = stemCandidates.filter((candidate) => candidate.kind === 'raw');
      candidates = rawCandidates.length === 1 ? rawCandidates : stemCandidates;
    }
    if (candidates.length !== 1) {
      continue;
    }
    const ownerPath = candidates[0].path;
    attached.set(ownerPath, [...(attached.get(ownerPath) ?? []), sidecar]);
  }
  return attached;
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

  constructor(
    private readonly operationLock: FileOperationLock = new FileOperationLock(),
    private readonly readDirectory: typeof readDirectFiles = readDirectFiles,
  ) {}

  clearPreparedPlans(): void {
    this.preparedPlans.clear();
  }

  async reconcile(request: ReconcileRequest): Promise<ReconcileResult> {
    this.preparedPlans.clear();
    const [scanA, scanB] = await Promise.all([
      this.readDirectory(request.directoryA, request.sidecarExtensions),
      this.readDirectory(request.directoryB, request.sidecarExtensions),
    ]);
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
    const sidecarSet = new Set(normalizeExtensionList(request.sidecarExtensions));
    const attachedA = sidecarsByOwner(filesA, sidecarSet);
    const attachedB = sidecarsByOwner(filesB, sidecarSet);
    const files = new Map(
      result.rows
        .filter((row) => row.status !== 'matched')
        .flatMap((row) => [...row.filesA, ...row.filesB])
        .map((file) => [
          file.path,
          {
            file,
            sidecars: (isDirectChild(request.directoryA, file.path) ? attachedA : attachedB)
              .get(file.path) ?? [],
          },
        ] as const),
    );
    this.preparedPlans.set(planId, {
      files,
    });
    return result;
  }

  async delete(
    request: ReconcileDeleteRequest,
    deleteFile: (filePath: string) => Promise<void>,
  ): Promise<ReconcileDeleteResult> {
    const releaseOperationLock = this.operationLock.acquire('reconcile');
    if (!releaseOperationLock) {
      throw new Error('已有文件操作正在执行，暂时不能清理对账文件');
    }
    try {
      const plan = this.preparedPlans.get(request.planId);
      if (!plan) {
        throw new Error('对账计划已失效，请重新开始对账');
      }

      const failures: ReconcileDeleteResult['failures'] = [];
      const authorized = [] as Array<{
        file: FileDescriptor;
        sidecars: FileDescriptor[];
      }>;
      for (const filePath of new Set(request.paths)) {
        const planned = plan.files.get(filePath);
        if (!planned) {
          failures.push({ path: filePath, reason: '路径不在当前对账计划中' });
          continue;
        }
        try {
          const current = await assertRealFile(filePath);
          if (!identitiesEqual(identityFromStats(current), planned.file.identity)) {
            failures.push({ path: filePath, reason: '文件在对账后发生变化，请重新对账' });
            continue;
          }
        } catch (error) {
          failures.push({
            path: filePath,
            reason: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        authorized.push(planned);
      }

      if (authorized.length === 0) {
        return { deletedPaths: [], failures };
      }

      const deletedPaths: string[] = [];
      const deletePlannedFile = async (candidate: FileDescriptor): Promise<boolean> => {
        try {
          const current = await assertRealFile(candidate.path);
          if (!identitiesEqual(identityFromStats(current), candidate.identity)) {
            failures.push({
              path: candidate.path,
              reason: '文件在对账后发生变化，请重新对账',
            });
            return false;
          }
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

      for (const entry of authorized) {
        if (!(await deletePlannedFile(entry.file))) {
          continue;
        }
        plan.files.delete(entry.file.path);
        for (const sidecar of entry.sidecars) {
          await deletePlannedFile(sidecar);
        }
      }
      return {
        deletedPaths,
        failures,
      };
    } finally {
      releaseOperationLock();
    }
  }
}
