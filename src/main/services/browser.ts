import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrowserFile, DirectoryListing, ScanWarning } from '../../shared/contracts';
import { comparisonKey, normalizeExtensionList } from '../../shared/media-formats';
import {
  assertRealDirectory,
  descriptorFromStats,
  FILE_STAT_BATCH_SIZE,
  naturalCollator,
} from './filesystem';

export function sidecarOwnerKey(
  fileName: string,
  sidecarExtensions: Set<string>,
): string | null {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0) {
    return null;
  }
  const extension = fileName.slice(lastDot + 1).toLocaleUpperCase('en-US');
  if (!sidecarExtensions.has(extension)) {
    return null;
  }
  return comparisonKey(fileName.slice(0, lastDot));
}

export async function listDirectory(
  directory: string,
  sidecarExtensions: readonly string[],
  signal?: AbortSignal,
): Promise<DirectoryListing> {
  signal?.throwIfAborted();
  await assertRealDirectory(directory);
  signal?.throwIfAborted();
  const entries = await fs.readdir(directory, { withFileTypes: true });
  signal?.throwIfAborted();
  const directories: DirectoryListing['directories'] = [];
  const files: BrowserFile[] = [];
  const warnings: ScanWarning[] = [];
  const sidecars = new Map<string, string[]>();
  const sidecarSet = new Set(normalizeExtensionList(sidecarExtensions));

  for (let start = 0; start < entries.length; start += FILE_STAT_BATCH_SIZE) {
    signal?.throwIfAborted();
    await Promise.all(entries.slice(start, start + FILE_STAT_BATCH_SIZE).map(async (entry) => {
      signal?.throwIfAborted();
      const entryPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        return;
      }
      if (entry.isDirectory()) {
        directories.push({ path: entryPath, name: entry.name });
        return;
      }
      if (!entry.isFile()) {
        return;
      }

      const sidecarKey = sidecarOwnerKey(entry.name, sidecarSet);
      if (sidecarKey) {
        const existing = sidecars.get(sidecarKey);
        if (existing) {
          existing.push(entryPath);
        } else {
          sidecars.set(sidecarKey, [entryPath]);
        }
        return;
      }

      try {
        const stats = await fs.lstat(entryPath);
        signal?.throwIfAborted();
        if (stats.isSymbolicLink() || !stats.isFile()) return;
        files.push({
          ...descriptorFromStats(entryPath, stats, sidecarExtensions),
          sidecars: [],
        });
      } catch (error) {
        signal?.throwIfAborted();
        warnings.push({
          path: entryPath,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }));
  }

  for (const file of files) {
    signal?.throwIfAborted();
    const exact = sidecars.get(comparisonKey(file.name)) ?? [];
    const stemOnly = sidecars.get(comparisonKey(file.stem)) ?? [];
    file.sidecars = [...new Set([...exact, ...stemOnly])].sort(naturalCollator.compare);
  }

  directories.sort((a, b) => naturalCollator.compare(a.name, b.name));
  files.sort((a, b) => naturalCollator.compare(a.name, b.name));
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));
  signal?.throwIfAborted();

  const resolved = path.resolve(directory);
  const parentCandidate = path.dirname(resolved);
  return {
    directory: resolved,
    parent: parentCandidate === resolved ? null : parentCandidate,
    directories,
    files,
    warnings,
  };
}
