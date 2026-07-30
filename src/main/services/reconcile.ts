import type {
  FileDescriptor,
  ReconcileRequest,
  ReconcileResult,
  ReconcileRow,
} from '../../shared/contracts';
import {
  comparisonKey,
  normalizeExtensionList,
} from '../../shared/media-formats';
import { naturalCollator, readDirectFiles } from './filesystem';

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

