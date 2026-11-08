import { matchSidecars } from './sidecars';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrowserFile, DirectoryListing, FileDescriptor, ScanWarning } from '../../shared/contracts';
import { normalizeExtensionList } from '../../shared/media-formats';
import {
  assertRealDirectory,
  descriptorFromStats,
  FILE_STAT_BATCH_SIZE,
  naturalCollator,
} from './filesystem';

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
  const sidecars: FileDescriptor[] = [];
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

      try {
        const stats = await fs.lstat(entryPath);
        signal?.throwIfAborted();
        if (stats.isSymbolicLink() || !stats.isFile()) return;
        const file = descriptorFromStats(entryPath, stats, sidecarExtensions);
        if (sidecarSet.has(file.extension)) sidecars.push(file);
        else files.push({ ...file, sidecars: [] });
      } catch (error) {
        signal?.throwIfAborted();
        warnings.push({
          path: entryPath,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }));
  }

  signal?.throwIfAborted();
  const ownership = matchSidecars([...files, ...sidecars], sidecarExtensions);
  const complete = warnings.length === 0;
  for (const file of files) {
    signal?.throwIfAborted();
    const attached = (ownership.attached.get(file.path) ?? []).map(sidecar => sidecar.path);
    const possible = (ownership.ambiguous.get(file.path) ?? []).map(sidecar => sidecar.path);
    file.sidecars = complete ? attached : [];
    file.possibleSidecars = complete ? possible : [...new Set([...attached, ...possible])].sort(naturalCollator.compare);
    file.sidecarStatus = complete ? 'complete' : 'incomplete';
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
    sidecarCount: sidecars.length,
    warnings,
  };
}
