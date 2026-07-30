import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DetectExtensionsRequest,
  DetectExtensionsResult,
  FileDescriptor,
  ScanWarning,
} from '../../shared/contracts';
import { descriptorFromStats, naturalCollator } from './filesystem';

export interface RecursiveScanOptions {
  recursive: boolean;
  includeHidden: boolean;
}

export async function scanRealFiles(
  root: string,
  options: RecursiveScanOptions,
): Promise<{ files: FileDescriptor[]; warnings: ScanWarning[] }> {
  const files: FileDescriptor[] = [];
  const warnings: ScanWarning[] = [];

  async function visit(directory: string): Promise<void> {
    let entries;
    try {
      const directoryStats = await fs.lstat(directory);
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        warnings.push({ path: directory, reason: '已跳过符号链接或非目录项目' });
        return;
      }
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      warnings.push({
        path: directory,
        reason: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    await Promise.all(
      entries.map(async (entry) => {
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
          if (!stats.isSymbolicLink() && stats.isFile()) {
            files.push(descriptorFromStats(entryPath, stats));
          }
        } catch (error) {
          warnings.push({
            path: entryPath,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }

  await visit(root);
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

