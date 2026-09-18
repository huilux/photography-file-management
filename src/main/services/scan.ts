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
import { descriptorFromStats, naturalCollator } from './filesystem';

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

    for (let start = 0; start < entries.length; start += 32) {
      options.signal?.throwIfAborted();
      await Promise.all(entries.slice(start, start + 32).map(async (entry) => {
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
            await visit(entryPath);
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
  }

  await visit(root);
  options.signal?.throwIfAborted();
  files.sort((a, b) => naturalCollator.compare(a.path, b.path));
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));
  return { files, warnings };
}

export async function detectExtensions(
  request: DetectExtensionsRequest,
): Promise<DetectExtensionsResult> {
  const { files, warnings } = await scanRealFiles(request.root, {
    recursive: request.recursive,
    includeHidden: request.includeHidden,
  });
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
): Promise<ScanSourceFoldersResult> {
  const { root, includeHidden = false } = request;
  const warnings: ScanWarning[] = [];

  function countInto(counts: Map<string, number>, extension: string): void {
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }

  function toCounts(counts: Map<string, number>): ExtensionCount[] {
    return [...counts.entries()]
      .map(([extension, count]) => ({ extension, count }))
      .sort((a, b) => naturalCollator.compare(a.extension, b.extension));
  }

  async function visit(directory: string): Promise<SourceFolderVisit> {
    const counts = new Map<string, number>();
    const children: SourceFolderNode[] = [];
    let fileCount = 0;
    let entries;
    try {
      const directoryStats = await fs.lstat(directory);
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        warnings.push({ path: directory, reason: '已跳过符号链接或非目录项目' });
        return { counts, fileCount, children };
      }
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      warnings.push({
        path: directory,
        reason: error instanceof Error ? error.message : String(error),
      });
      return { counts, fileCount, children };
    }

    await Promise.all(
      entries.map(async (entry) => {
        const entryPath = path.join(directory, entry.name);
        if (!includeHidden && entry.name.startsWith('.')) {
          return;
        }
        if (entry.isSymbolicLink()) {
          warnings.push({ path: entryPath, reason: '已跳过符号链接' });
          return;
        }
        if (entry.isDirectory()) {
          const nested = await visit(entryPath);
          children.push({
            path: entryPath,
            name: entry.name,
            fileCount: nested.fileCount,
            extensions: toCounts(nested.counts),
            children: nested.children,
          });
          return;
        }
        if (!entry.isFile()) {
          return;
        }
        try {
          const stats = await fs.lstat(entryPath);
          if (!stats.isSymbolicLink() && stats.isFile()) {
            fileCount += 1;
            const extension = descriptorFromStats(entryPath, stats).extension;
            countInto(counts, extension || '（无后缀）');
          }
        } catch (error) {
          warnings.push({
            path: entryPath,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
    return { counts, fileCount, children };
  }

  const rootVisit = await visit(root);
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
