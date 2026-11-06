import fs from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';
import type { FileDescriptor, FileIdentity, ScanWarning } from '../../shared/contracts';
import {
  DEFAULT_SIDECAR_EXTENSIONS,
  extensionOf,
  mediaKindForExtension,
  stemOf,
} from '../../shared/media-formats';

export const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export const FILE_STAT_BATCH_SIZE = 32;

export function identityFromStats(stats: Stats): FileIdentity {
  return {
    size: stats.size,
    mtimeMs: stats.mtimeMs,
    ino: Number(stats.ino),
    dev: Number(stats.dev),
  };
}

export function descriptorFromStats(
  filePath: string,
  stats: Stats,
  sidecarExtensions: readonly string[] = DEFAULT_SIDECAR_EXTENSIONS,
): FileDescriptor {
  const name = path.basename(filePath);
  const extension = extensionOf(name);
  return {
    path: filePath,
    name,
    stem: stemOf(name),
    extension,
    size: stats.size,
    mtimeMs: stats.mtimeMs,
    kind: mediaKindForExtension(extension, sidecarExtensions),
    ctimeMs: stats.ctimeMs,
    identity: identityFromStats(stats),
  };
}

export async function assertRealDirectory(directory: string): Promise<Stats> {
  const stats = await fs.lstat(directory);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error(`不是可用的真实目录：${directory}`);
  }
  return stats;
}

export async function assertRealFile(filePath: string): Promise<Stats> {
  const stats = await fs.lstat(filePath);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`不是可用的真实文件：${filePath}`);
  }
  return stats;
}

export async function readDirectFiles(
  directory: string,
  sidecarExtensions: readonly string[] = DEFAULT_SIDECAR_EXTENSIONS,
  signal?: AbortSignal,
  onProgress?: (completed: number, total: number, currentPath?: string) => void,
): Promise<{ files: FileDescriptor[]; warnings: ScanWarning[] }> {
  signal?.throwIfAborted();
  await assertRealDirectory(directory);
  signal?.throwIfAborted();
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files: FileDescriptor[] = [];
  const warnings: ScanWarning[] = [];
  onProgress?.(0, entries.length, directory);

  for (let start = 0; start < entries.length; start += FILE_STAT_BATCH_SIZE) {
    signal?.throwIfAborted();
    await Promise.all(entries.slice(start, start + FILE_STAT_BATCH_SIZE).map(async (entry) => {
      if (!entry.isFile()) {
        return;
      }
      const filePath = path.join(directory, entry.name);
      try {
        const stats = await fs.lstat(filePath);
        signal?.throwIfAborted();
        if (stats.isFile() && !stats.isSymbolicLink()) {
          files.push(descriptorFromStats(filePath, stats, sidecarExtensions));
        }
      } catch (error) {
        signal?.throwIfAborted();
        warnings.push({
          path: filePath,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }));
    onProgress?.(Math.min(start + FILE_STAT_BATCH_SIZE, entries.length), entries.length,
      path.join(directory, entries[Math.min(start + FILE_STAT_BATCH_SIZE, entries.length) - 1].name));
  }

  signal?.throwIfAborted();
  files.sort((a, b) => naturalCollator.compare(a.name, b.name));
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));
  signal?.throwIfAborted();
  return { files, warnings };
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

export function isDirectChild(parent: string, child: string): boolean {
  return path.dirname(path.resolve(child)) === path.resolve(parent);
}

export function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function identitiesEqual(left: FileIdentity, right: FileIdentity): boolean {
  return (
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ino === right.ino &&
    left.dev === right.dev
  );
}

export async function canWriteDirectory(directory: string): Promise<boolean> {
  try {
    await fs.access(directory, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
