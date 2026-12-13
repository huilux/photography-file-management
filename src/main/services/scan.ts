import type { PreparationContext } from './preparation';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DetectExtensionsRequest,
  DetectExtensionsResult,
  ExtensionCount,
  FileDescriptor,
  ScanSourceFoldersRequest,
  ScanSourceFoldersResult,
  ScanWarning,
  SourceFolderNode,
} from '../../shared/contracts';
import { descriptorFromStats, FILE_STAT_BATCH_SIZE, naturalCollator } from './filesystem';

export interface RecursiveScanOptions {
  recursive: boolean;
  includeHidden: boolean;
  signal?: AbortSignal;
  onFileDiscovered?: (count: number) => void;
}

export async function scanRealFiles(
  root: string,
  options: RecursiveScanOptions,
): Promise<{ files: FileDescriptor[]; warnings: ScanWarning[] }> {
  const files: FileDescriptor[] = [];
  const warnings: ScanWarning[] = [];

  async function visit(directory: string): Promise<void> {
    options.signal?.throwIfAborted();
    let entries;
    try {
      const directoryStats = await fs.lstat(directory);
      options.signal?.throwIfAborted();
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        warnings.push({ path: directory, reason: '已跳过符号链接或非目录项目' });
        return;
      }
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      options.signal?.throwIfAborted();
      warnings.push({
        path: directory,
        reason: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const childDirectories: string[] = [];
    for (let start = 0; start < entries.length; start += FILE_STAT_BATCH_SIZE) {
      options.signal?.throwIfAborted();
      await Promise.all(entries.slice(start, start + FILE_STAT_BATCH_SIZE).map(async (entry) => {
        options.signal?.throwIfAborted();
        const entryPath = path.join(directory, entry.name);
        if (!options.includeHidden && entry.name.startsWith('.')) {
          return;
        }
        if (entry.isSymbolicLink()) {
          warnings.push({ path: entryPath, reason: '已跳过符号链接' });
          return;
        }
        if (entry.isDirectory()) {
          if (options.recursive) {
            childDirectories.push(entryPath);
          }
          return;
        }
        if (!entry.isFile()) {
          return;
        }
        try {
          const stats = await fs.lstat(entryPath);
          options.signal?.throwIfAborted();
          if (!stats.isSymbolicLink() && stats.isFile()) {
            files.push(descriptorFromStats(entryPath, stats));
            options.onFileDiscovered?.(files.length);
          }
        } catch (error) {
          options.signal?.throwIfAborted();
          warnings.push({
            path: entryPath,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }));
    }
    for (const childDirectory of childDirectories) {
      await visit(childDirectory);
    }
  }

  await visit(root);
  options.signal?.throwIfAborted();
  files.sort((a, b) => naturalCollator.compare(a.path, b.path));
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));
  return { files, warnings };
}

export async function detectExtensions(
  request: DetectExtensionsRequest,
  task?: PreparationContext,
): Promise<DetectExtensionsResult> {
  task?.signal.throwIfAborted();
  task?.report({ stage: 'listing', completed: 0, total: null, currentPath: request.root });
  const { files, warnings } = await scanRealFiles(request.root, {
    recursive: request.recursive,
    includeHidden: request.includeHidden,
    signal: task?.signal,
    onFileDiscovered: completed => task?.report({ stage: 'listing', completed, total: null, currentPath: request.root }),
  });
  task?.report({ stage: 'listing', completed: files.length, total: files.length, currentPath: request.root });
  const counts = new Map<string, number>();
  for (const file of files) {
    const key = file.extension || '（无后缀）';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    extensions: [...counts.entries()]
      .map(([extension, count]) => ({ extension, count }))
      .sort((a, b) => naturalCollator.compare(a.extension, b.extension)),
    warnings,
  };
}

interface SourceFolderVisit {
  skipped?: boolean;
  counts: Map<string, number>;
  fileCount: number;
  children: SourceFolderNode[];
}

/**
 * 扫描导入目录的来源结构：返回目录树（每个目录只统计其直接文件）以及导入目录
 * 第一层散文件的扩展名计数。隐藏文件/目录与符号链接的处理方式与 scanRealFiles 一致。
 */
export async function scanSourceFolders(
  request: ScanSourceFoldersRequest,
  task?: PreparationContext,
): Promise<ScanSourceFoldersResult> {
  const { root, includeHidden = false } = request;
  const warnings: ScanWarning[] = [];
  let discovered = 0;

  function countInto(counts: Map<string, number>, extension: string): void {
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }

  function toCounts(counts: Map<string, number>): ExtensionCount[] {
    return [...counts.entries()]
      .map(([extension, count]) => ({ extension, count }))
      .sort((a, b) => naturalCollator.compare(a.extension, b.extension));
  }

  async function visit(directory: string, isRoot = false): Promise<SourceFolderVisit> {
    task?.signal.throwIfAborted();
    task?.report({ stage: 'listing', completed: discovered, total: null, currentPath: directory });
    const counts = new Map<string, number>();
    const children: SourceFolderNode[] = [];
    let fileCount = 0;
    let entries;
    try {
      const directoryStats = await fs.lstat(directory);
      task?.signal.throwIfAborted();
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        if (isRoot) throw new Error('素材目录不是可用的真实目录');
        warnings.push(directoryStats.isSymbolicLink()
          ? { path: directory, reason: '已跳过符号链接', code: 'symlink-skipped' }
          : { path: directory, reason: '目录类型在扫描期间发生变化，请重新扫描', code: 'unreadable' });
        return { counts, fileCount, children, skipped: true };
      }
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      task?.signal.throwIfAborted();
      if (isRoot) throw error;
      warnings.push({
        path: directory,
        reason: error instanceof Error ? error.message : String(error),
        code: 'unreadable',
      });
      return { counts, fileCount, children };
    }

    const childDirectories: Array<{ path: string; name: string }> = [];
    for (let start = 0; start < entries.length; start += FILE_STAT_BATCH_SIZE) {
      task?.signal.throwIfAborted();
      await Promise.all(entries.slice(start, start + FILE_STAT_BATCH_SIZE).map(async (entry) => {
        task?.signal.throwIfAborted();
        const entryPath = path.join(directory, entry.name);
        if (!includeHidden && entry.name.startsWith('.')) {
          return;
        }
        if (entry.isSymbolicLink()) {
          warnings.push({ path: entryPath, reason: '已跳过符号链接', code: 'symlink-skipped' });
          return;
        }
        if (entry.isDirectory()) {
          childDirectories.push({ path: entryPath, name: entry.name });
          return;
        }
        if (!entry.isFile()) {
          warnings.push({ path: entryPath, reason: '已跳过特殊文件', code: 'special-file-skipped' });
          return;
        }
        try {
          const stats = await fs.lstat(entryPath);
          task?.signal.throwIfAborted();
          if (!stats.isSymbolicLink() && stats.isFile()) {
            fileCount += 1;
            task?.report({ stage: 'listing', completed: ++discovered, total: null, currentPath: entryPath });
            const extension = descriptorFromStats(entryPath, stats).extension;
            countInto(counts, extension || '（无后缀）');
          } else {
            warnings.push(stats.isSymbolicLink()
              ? { path: entryPath, reason: '已跳过符号链接', code: 'symlink-skipped' }
              : { path: entryPath, reason: '文件类型在扫描期间发生变化，请重新扫描', code: 'unreadable' });
          }
        } catch (error) {
          task?.signal.throwIfAborted();
          warnings.push({
            path: entryPath,
            reason: error instanceof Error ? error.message : String(error),
            code: 'unreadable',
          });
        }
      }));
    }
    for (const childDirectory of childDirectories) {
      const nested = await visit(childDirectory.path);
      if (nested.skipped) continue;
      children.push({
        path: childDirectory.path,
        name: childDirectory.name,
        fileCount: nested.fileCount,
        extensions: toCounts(nested.counts),
        children: nested.children,
      });
    }
    children.sort((a, b) => naturalCollator.compare(a.name, b.name));
    return { counts, fileCount, children };
  }

  const rootVisit = await visit(root, true);
  task?.signal.throwIfAborted();
  task?.report({ stage: 'listing', completed: discovered, total: discovered, currentPath: root });
  const topLevelFolders = [...rootVisit.children].sort((a, b) =>
    naturalCollator.compare(a.name, b.name),
  );
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));
  return {
    root,
    rootExtensions: toCounts(rootVisit.counts),
    topLevelFolders,
    warnings,
  };
}
