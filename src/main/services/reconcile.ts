import fs from 'node:fs/promises';
import path from 'node:path';
import type { Dirent } from 'node:fs';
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
  extensionOf,
  normalizeExtensionList,
  stemOf,
} from '../../shared/media-formats';
import { isDirectChild, naturalCollator, readDirectFiles } from './filesystem';
import { sidecarOwnerKey } from './browser';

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

async function indexSidecarOwners(
  directories: readonly string[],
  sidecarExtensions: Set<string>,
): Promise<Map<string, Map<string, string[]>>> {
  const indexes = new Map<string, Map<string, string[]>>();
  await Promise.all(
    [...new Set(directories)].map(async (directory) => {
      let entries: Dirent[];
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch {
        return;
      }
      const index = new Map<string, string[]>();
      for (const entry of entries) {
        if (!entry.isFile() || entry.isSymbolicLink()) {
          continue;
        }
        const ownerKey = sidecarOwnerKey(entry.name, sidecarExtensions);
        if (!ownerKey) {
          continue;
        }
        const entryPath = path.join(directory, entry.name);
        const existing = index.get(ownerKey);
        if (existing) {
          existing.push(entryPath);
        } else {
          index.set(ownerKey, [entryPath]);
        }
      }
      indexes.set(directory, index);
    }),
  );
  return indexes;
}

export async function deleteReconcileFiles(
  request: ReconcileDeleteRequest,
  trashFile: (filePath: string) => Promise<void>,
): Promise<ReconcileDeleteResult> {
  const roots = [request.directoryA, request.directoryB];
  const sidecarExtensions = new Set(normalizeExtensionList(request.sidecarExtensions));

  const failures: ReconcileDeleteResult['failures'] = [];
  const targets: { path: string; directory: string; baseName: string }[] = [];
  for (const filePath of new Set(request.paths)) {
    const directory = roots.find((root) => isDirectChild(root, filePath));
    if (!directory) {
      failures.push({ path: filePath, reason: '路径不在参与对账的两个目录中' });
      continue;
    }
    targets.push({ path: filePath, directory, baseName: path.basename(filePath) });
  }

  const sidecarIndexByDirectory = await indexSidecarOwners(
    targets.map((target) => target.directory),
    sidecarExtensions,
  );

  const deletedPaths: string[] = [];
  const attempted = new Set<string>();
  for (const target of targets) {
    if (attempted.has(target.path)) {
      continue;
    }
    attempted.add(target.path);

    const related: string[] = [];
    if (!sidecarExtensions.has(extensionOf(target.baseName))) {
      const index = sidecarIndexByDirectory.get(target.directory);
      if (index) {
        const ownerKeys = [
          comparisonKey(target.baseName),
          comparisonKey(stemOf(target.baseName)),
        ];
        for (const ownerKey of ownerKeys) {
          for (const sidecarPath of index.get(ownerKey) ?? []) {
            if (!attempted.has(sidecarPath)) {
              attempted.add(sidecarPath);
              related.push(sidecarPath);
            }
          }
        }
      }
    }

    for (const candidate of [target.path, ...related]) {
      try {
        await trashFile(candidate);
        deletedPaths.push(candidate);
      } catch (error) {
        failures.push({
          path: candidate,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return { deletedPaths, failures };
}

export async function reconcileDirectories(
  request: ReconcileRequest,
): Promise<ReconcileResult> {
  const [{ files: filesA }, { files: filesB }] = await Promise.all([
    readDirectFiles(request.directoryA),
    readDirectFiles(request.directoryB),
  ]);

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

