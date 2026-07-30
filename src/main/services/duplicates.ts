import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import type {
  DuplicateGroup,
  DuplicateScanRequest,
  DuplicateScanResult,
  FileDescriptor,
  ScanWarning,
} from '../../shared/contracts';
import { normalizeExtensionList } from '../../shared/media-formats';
import { naturalCollator } from './filesystem';
import { scanRealFiles } from './scan';

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, () => worker()),
  );
  return results;
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function filesAreByteEqual(left: string, right: string): Promise<boolean> {
  const [leftHandle, rightHandle] = await Promise.all([fs.open(left, 'r'), fs.open(right, 'r')]);
  const blockSize = 1024 * 1024;
  const leftBuffer = Buffer.allocUnsafe(blockSize);
  const rightBuffer = Buffer.allocUnsafe(blockSize);
  let position = 0;

  try {
    while (true) {
      const [leftRead, rightRead] = await Promise.all([
        leftHandle.read(leftBuffer, 0, blockSize, position),
        rightHandle.read(rightBuffer, 0, blockSize, position),
      ]);
      if (leftRead.bytesRead !== rightRead.bytesRead) {
        return false;
      }
      if (leftRead.bytesRead === 0) {
        return true;
      }
      if (
        !leftBuffer
          .subarray(0, leftRead.bytesRead)
          .equals(rightBuffer.subarray(0, rightRead.bytesRead))
      ) {
        return false;
      }
      position += leftRead.bytesRead;
    }
  } finally {
    await Promise.all([leftHandle.close(), rightHandle.close()]);
  }
}

function groupBy<T>(values: readonly T[], keyOf: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    const existing = groups.get(key);
    if (existing) {
      existing.push(value);
    } else {
      groups.set(key, [value]);
    }
  }
  return groups;
}

async function partitionByExactBytes(files: FileDescriptor[]): Promise<FileDescriptor[][]> {
  const partitions: FileDescriptor[][] = [];
  for (const file of files) {
    let placed = false;
    for (const partition of partitions) {
      if (await filesAreByteEqual(partition[0].path, file.path)) {
        partition.push(file);
        placed = true;
        break;
      }
    }
    if (!placed) {
      partitions.push([file]);
    }
  }
  return partitions;
}

export async function scanDuplicates(
  request: DuplicateScanRequest,
): Promise<DuplicateScanResult> {
  const scan = await scanRealFiles(request.root, {
    recursive: true,
    includeHidden: request.includeHidden,
  });
  const warnings: ScanWarning[] = [...scan.warnings];
  const allowed = new Set(normalizeExtensionList(request.extensions));
  const candidates = scan.files.filter((file) => allowed.has(file.extension));
  const sizeGroups = [...groupBy(candidates, (file) => String(file.size)).values()].filter(
    (group) => group.length > 1,
  );
  const groups: DuplicateGroup[] = [];

  for (const sizeGroup of sizeGroups) {
    const hashed = await mapWithConcurrency(sizeGroup, 4, async (file) => {
      try {
        return { file, hash: await hashFile(file.path) };
      } catch (error) {
        warnings.push({
          path: file.path,
          reason: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    });
    const validHashes = hashed.filter(
      (entry): entry is { file: FileDescriptor; hash: string } => entry !== null,
    );
    const hashGroups = [...groupBy(validHashes, (entry) => entry.hash).values()].filter(
      (group) => group.length > 1,
    );

    for (const hashGroup of hashGroups) {
      let exactPartitions: FileDescriptor[][];
      try {
        exactPartitions = await partitionByExactBytes(hashGroup.map((entry) => entry.file));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        for (const entry of hashGroup) {
          warnings.push({ path: entry.file.path, reason });
        }
        continue;
      }
      for (const files of exactPartitions.filter((partition) => partition.length > 1)) {
        files.sort((a, b) => naturalCollator.compare(a.path, b.path));
        groups.push({
          id: `${hashGroup[0].hash}:${files[0].size}:${groups.length}`,
          size: files[0].size,
          wastedBytes: files[0].size * (files.length - 1),
          files,
        });
      }
    }
  }

  groups.sort(
    (a, b) =>
      b.wastedBytes - a.wastedBytes ||
      b.files.length - a.files.length ||
      naturalCollator.compare(a.files[0].name, b.files[0].name),
  );
  warnings.sort((a, b) => naturalCollator.compare(a.path, b.path));

  return {
    root: request.root,
    scannedAt: new Date().toISOString(),
    groups,
    warnings,
    scannedFiles: candidates.length,
  };
}

