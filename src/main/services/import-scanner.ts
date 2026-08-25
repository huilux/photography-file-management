import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { Dirent, Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ExtensionCount,
  FileIdentity,
  ImportIssue,
  ImportScanEvent,
  ImportScanSourceRequest,
  ImportSourceFile,
  ImportSourceFolderNode,
} from '../../shared/contracts';
import { descriptorFromStats, identityFromStats, naturalCollator } from './filesystem';

const SCAN_BATCH_SIZE = 250;
const EMPTY_EXTENSION = '（无后缀）';

export interface ImportSourceSnapshot {
  id: string;
  sourceRoot: string;
  sourceIdentity: FileIdentity;
  createdAt: string;
  files: Map<string, ImportSourceFile>;
  folders: ImportSourceFolderNode[];
  extensions: ExtensionCount[];
  issues: ImportIssue[];
  summary: { files: number; bytes: number; blocking: number };
}

export interface ImportScannerFs {
  lstat(target: string): Promise<Stats>;
  readdir(target: string): Promise<Dirent[]>;
  access(target: string, mode?: number): Promise<void>;
}

const nodeScannerFs: ImportScannerFs = {
  lstat: (target) => fs.lstat(target),
  readdir: (target) => fs.readdir(target, { withFileTypes: true }),
  access: (target, mode) => fs.access(target, mode),
};

interface FolderVisit {
  node: ImportSourceFolderNode;
  extensions: Map<string, number>;
}

function countsFrom(map: Map<string, number>): ExtensionCount[] {
  return [...map.entries()]
    .map(([extension, count]) => ({ extension, count }))
    .sort((left, right) => naturalCollator.compare(left.extension, right.extension));
}

function addCount(counts: Map<string, number>, extension: string, amount = 1): void {
  counts.set(extension, (counts.get(extension) ?? 0) + amount);
}

function mergeCounts(target: Map<string, number>, source: Map<string, number>): void {
  for (const [extension, count] of source) addCount(target, extension, count);
}

function scanIssue(
  severity: ImportIssue['severity'],
  code: ImportIssue['code'],
  message: string,
  target?: string,
): ImportIssue {
  return { id: randomUUID(), severity, code, message, path: target };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizedRelativePath(root: string, target: string): string | null {
  const relative = path.relative(root, target);
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative.split(path.sep).some((segment) => !segment || segment === '..')
  ) {
    return null;
  }
  return relative.split(path.sep).join('/');
}

function emptyIdentity(): FileIdentity {
  return { size: 0, mtimeMs: 0, ino: 0, dev: 0 };
}

export async function scanImportSource(
  request: ImportScanSourceRequest,
  emit: (event: ImportScanEvent) => void,
  signal: AbortSignal,
  scannerFs: ImportScannerFs = nodeScannerFs,
): Promise<ImportSourceSnapshot> {
  const sourceRoot = path.resolve(request.sourceRoot);
  const files = new Map<string, ImportSourceFile>();
  const globalExtensions = new Map<string, number>();
  const issues: ImportIssue[] = [];
  let batch: ImportSourceFile[] = [];
  let scannedBytes = 0;
  let cancellationEmitted = false;

  const makeSnapshot = (
    sourceIdentity: FileIdentity,
    folders: ImportSourceFolderNode[],
  ): ImportSourceSnapshot => ({
    id: request.scanId,
    sourceRoot,
    sourceIdentity,
    createdAt: new Date().toISOString(),
    files,
    folders,
    extensions: countsFrom(globalExtensions),
    issues,
    summary: {
      files: files.size,
      bytes: scannedBytes,
      blocking: issues.filter((item) => item.severity === 'blocking').length,
    },
  });

  const emitCancelled = (): void => {
    if (!cancellationEmitted) {
      cancellationEmitted = true;
      emit({ type: 'cancelled', scanId: request.scanId });
    }
  };

  const isCancelled = (): boolean => {
    if (!signal.aborted) return false;
    emitCancelled();
    return true;
  };

  const flushBatch = (currentPath?: string): void => {
    if (batch.length === 0) return;
    emit({
      type: 'progress',
      scanId: request.scanId,
      files: batch,
      scannedFiles: files.size,
      scannedBytes,
      currentPath,
    });
    batch = [];
  };

  if (isCancelled()) return makeSnapshot(emptyIdentity(), []);

  let rootStats: Stats;
  try {
    rootStats = await scannerFs.lstat(sourceRoot);
  } catch (error) {
    if (isCancelled()) return makeSnapshot(emptyIdentity(), []);
    issues.push(scanIssue('blocking', 'unreadable-source', errorMessage(error), sourceRoot));
    const snapshot = makeSnapshot(emptyIdentity(), []);
    emit({
      type: 'complete',
      scanId: request.scanId,
      sourceRoot,
      folders: snapshot.folders,
      extensions: snapshot.extensions,
      issues: snapshot.issues,
      summary: snapshot.summary,
    });
    return snapshot;
  }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error(`不是可用的真实目录：${sourceRoot}`);
  }
  const sourceIdentity = identityFromStats(rootStats);

  const visitDirectory = async (
    directory: string,
    relativePath: string,
    name: string,
  ): Promise<FolderVisit | null> => {
    if (isCancelled()) return null;

    let directoryStats: Stats;
    try {
      directoryStats = await scannerFs.lstat(directory);
    } catch (error) {
      issues.push(scanIssue('blocking', 'unreadable-source', errorMessage(error), directory));
      return null;
    }
    if (directoryStats.isSymbolicLink()) {
      issues.push(scanIssue('notice', 'symlink-skipped', '已跳过符号链接', directory));
      return null;
    }
    if (!directoryStats.isDirectory()) {
      issues.push(scanIssue('notice', 'special-file-skipped', '已跳过非目录特殊项目', directory));
      return null;
    }

    const extensionCounts = new Map<string, number>();
    const directFileIds: string[] = [];
    const children: ImportSourceFolderNode[] = [];
    let totalFileCount = 0;
    let totalBytes = 0;
    let entries: Dirent[];
    try {
      entries = await scannerFs.readdir(directory);
    } catch (error) {
      issues.push(scanIssue('blocking', 'unreadable-source', errorMessage(error), directory));
      return {
        node: {
          id: relativePath,
          path: directory,
          relativePath,
          name,
          directFileIds,
          totalFileCount,
          totalBytes,
          extensions: [],
          children,
        },
        extensions: extensionCounts,
      };
    }

    entries.sort((left, right) => naturalCollator.compare(left.name, right.name));
    for (const entry of entries) {
      if (isCancelled()) return null;
      if (!request.includeHidden && entry.name.startsWith('.')) continue;

      const entryPath = path.join(directory, entry.name);
      const entryRelativePath = normalizedRelativePath(sourceRoot, entryPath);
      if (!entryRelativePath) {
        issues.push(scanIssue('blocking', 'invalid-path', '来源路径不在扫描根目录内', entryPath));
        continue;
      }

      let entryStats: Stats;
      try {
        entryStats = await scannerFs.lstat(entryPath);
      } catch (error) {
        issues.push(scanIssue('blocking', 'unreadable-source', errorMessage(error), entryPath));
        continue;
      }

      if (entryStats.isSymbolicLink()) {
        issues.push(scanIssue('notice', 'symlink-skipped', '已跳过符号链接', entryPath));
        continue;
      }
      if (entryStats.isDirectory()) {
        const child = await visitDirectory(entryPath, entryRelativePath, entry.name);
        if (!child) {
          if (signal.aborted) return null;
          continue;
        }
        children.push(child.node);
        totalFileCount += child.node.totalFileCount;
        totalBytes += child.node.totalBytes;
        mergeCounts(extensionCounts, child.extensions);
        continue;
      }
      if (!entryStats.isFile()) {
        issues.push(scanIssue('notice', 'special-file-skipped', '已跳过特殊文件', entryPath));
        continue;
      }

      try {
        await scannerFs.access(entryPath, constants.R_OK);
      } catch (error) {
        issues.push(scanIssue('blocking', 'unreadable-source', errorMessage(error), entryPath));
        continue;
      }
      if (isCancelled()) return null;

      const descriptor = descriptorFromStats(entryPath, entryStats);
      const file: ImportSourceFile = {
        ...descriptor,
        id: entryRelativePath,
        relativePath: entryRelativePath,
        folderRelativePath: path.posix.dirname(entryRelativePath) === '.'
          ? ''
          : path.posix.dirname(entryRelativePath),
      };
      files.set(file.id, file);
      batch.push(file);
      directFileIds.push(file.id);
      totalFileCount += 1;
      totalBytes += file.size;
      scannedBytes += file.size;
      const extension = file.extension || EMPTY_EXTENSION;
      addCount(extensionCounts, extension);
      addCount(globalExtensions, extension);
      if (batch.length === SCAN_BATCH_SIZE) {
        flushBatch(file.path);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      if (isCancelled()) return null;
    }

    return {
      node: {
        id: relativePath,
        path: directory,
        relativePath,
        name,
        directFileIds,
        totalFileCount,
        totalBytes,
        extensions: countsFrom(extensionCounts),
        children,
      },
      extensions: extensionCounts,
    };
  };

  const root = await visitDirectory(sourceRoot, '', path.basename(sourceRoot));
  if (isCancelled() || !root) return makeSnapshot(sourceIdentity, root?.node.children ?? []);

  flushBatch();
  if (isCancelled()) return makeSnapshot(sourceIdentity, root.node.children);

  const snapshot = makeSnapshot(sourceIdentity, root.node.children);
  emit({
    type: 'complete',
    scanId: request.scanId,
    sourceRoot,
    folders: snapshot.folders,
    extensions: snapshot.extensions,
    issues: snapshot.issues,
    summary: snapshot.summary,
  });
  return snapshot;
}
