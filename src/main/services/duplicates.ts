import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DuplicateGroup,
  DuplicateScanProgress,
  DuplicateScanRequest,
  DuplicateScanResult,
  FileDescriptor,
  ScanWarning,
} from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS, normalizeExtensionList } from '../../shared/media-formats';
import { naturalCollator } from './filesystem';
import { scanRealFiles } from './scan';
import { matchSidecars } from './sidecars';

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < values.length) {
      signal?.throwIfAborted();
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, () => worker()),
  );
  signal?.throwIfAborted();
  return results;
}

const FINGERPRINT_BYTES = 64 * 1024;

async function fingerprintFile(filePath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const handle = await fs.open(filePath, 'r');
  try {
    signal?.throwIfAborted();
    const buffer = Buffer.allocUnsafe(FINGERPRINT_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    signal?.throwIfAborted();
    return createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex');
  } finally {
    await handle.close();
  }
}

function hashFile(filePath: string, signal?: AbortSignal, onBytes?: (bytes: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      signal?.throwIfAborted();
    } catch (error) {
      reject(error);
      return;
    }
    const hash = createHash('sha256');
    const stream = createReadStream(filePath, { signal });
    stream.on('data', (chunk) => {
      try { hash.update(chunk); onBytes?.(Buffer.byteLength(chunk)); }
      catch (error) { stream.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
    stream.on('error', reject);
    stream.on('end', () => {
      try {
        signal?.throwIfAborted();
        resolve(hash.digest('hex'));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function filesAreByteEqual(left: string, right: string, signal?: AbortSignal, onBytes?: (bytesRead: number) => void): Promise<boolean> {
  signal?.throwIfAborted();
  const leftHandle = await fs.open(left, 'r');
  let rightHandle: Awaited<ReturnType<typeof fs.open>> | null = null;
  const blockSize = 1024 * 1024;
  const leftBuffer = Buffer.allocUnsafe(blockSize);
  const rightBuffer = Buffer.allocUnsafe(blockSize);
  let position = 0;
  let bytesRead = 0;

  try {
    rightHandle = await fs.open(right, 'r');
    while (true) {
      signal?.throwIfAborted();
      const [leftRead, rightRead] = await Promise.all([
        leftHandle.read(leftBuffer, 0, blockSize, position),
        rightHandle.read(rightBuffer, 0, blockSize, position),
      ]);
      signal?.throwIfAborted();
      bytesRead += leftRead.bytesRead + rightRead.bytesRead;
      if (leftRead.bytesRead || rightRead.bytesRead) onBytes?.(bytesRead);
      signal?.throwIfAborted();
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
      signal?.throwIfAborted();
    }
  } finally {
    await Promise.all([leftHandle.close(), rightHandle?.close()]);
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

export async function scanDuplicates(
  request: DuplicateScanRequest,
  signal?: AbortSignal,
  onProgress?: (progress: Omit<DuplicateScanProgress, 'scanId'>) => void,
): Promise<DuplicateScanResult> {
  signal?.throwIfAborted();
  const emit = (stage: DuplicateScanProgress['stage'], completed: number, total: number | null,
    reading?: Pick<DuplicateScanProgress, 'bytesRead' | 'totalBytes' | 'currentPath'>): void => {
    if (!signal?.aborted) onProgress?.({ stage, completed, total, ...reading });
  };
  emit('listing', 0, null);
  const scan = await scanRealFiles(request.root, {
    recursive: true,
    includeHidden: request.includeHidden,
    signal,
    onFileDiscovered: (count) => emit('listing', count, null),
  });
  emit('listing', scan.files.length, scan.files.length);
  const warnings: ScanWarning[] = [...scan.warnings];
  const allowed = new Set(normalizeExtensionList(request.extensions));
  const candidates = scan.files.filter((file) => allowed.has(file.extension));
  const sizeGroups = [...groupBy(candidates, (file) => String(file.size)).values()].filter(
    (group) => group.length > 1,
  );
  const fingerprintCandidates = sizeGroups.flat();
  let fingerprinted = 0;
  emit('fingerprinting', 0, fingerprintCandidates.length);
  const warn = (file: FileDescriptor, error: unknown): void => {
    signal?.throwIfAborted();
    warnings.push({
      path: file.path,
      reason: error instanceof Error ? error.message : String(error),
    });
  };

  // The short prefix only filters candidates. Pairs get one direct comparison;
  // larger candidate sets get one complete SHA-256 pass per file.
  const fingerprints = await mapWithConcurrency(fingerprintCandidates, 4, async (file) => {
    try {
      return { file, fingerprint: await fingerprintFile(file.path, signal) };
    } catch (error) {
      warn(file, error);
      return null;
    } finally {
      emit('fingerprinting', ++fingerprinted, fingerprintCandidates.length);
    }
  }, signal);
  const fingerprintGroups = [...groupBy(
    fingerprints.filter(
      (entry): entry is { file: FileDescriptor; fingerprint: string } => entry !== null,
    ),
    (entry) => `${entry.file.size}:${entry.fingerprint}`,
  ).values()].filter((group) => group.length > 1);

  // For two candidates a direct comparison can stop at the first differing block.
  const needsHash = fingerprintGroups
    .filter((group) => group.length > 2 && group[0].file.size > FINGERPRINT_BYTES)
    .flat();
  let hashedCount = 0;
  let hashedBytes = 0;
  const hashBytes = needsHash.reduce((sum, entry) => sum + entry.file.size, 0);
  const reportHash = (currentPath?: string) => emit('hashing', hashedCount, needsHash.length,
    { bytesRead: hashedBytes, totalBytes: hashBytes, currentPath });
  if (needsHash.length > 0) reportHash();
  const hashed = await mapWithConcurrency(needsHash, 4, async ({ file }) => {
    try {
      return { file, hash: await hashFile(file.path, signal, bytes => { hashedBytes += bytes; reportHash(file.path); }) };
    } catch (error) {
      warn(file, error);
      return null;
    } finally {
      hashedCount += 1; reportHash(file.path);
    }
  }, signal);
  const hashesByPath = new Map(
    hashed.filter((entry): entry is { file: FileDescriptor; hash: string } => entry !== null)
      .map((entry) => [entry.file.path, entry.hash] as const),
  );

  const pairCount = fingerprintGroups.filter((group) => group.length === 2).length;
  let compared = 0;
  let comparedBytes = 0;
  const pairBytes = fingerprintGroups.reduce((sum, group) => sum + (group.length === 2 ? group[0].file.size * 2 : 0), 0);
  const reportPair = (currentPath?: string) => emit('comparing', compared, pairCount,
    { bytesRead: comparedBytes, totalBytes: pairBytes, currentPath });
  if (pairCount > 0) reportPair();
  const matchedGroups = await mapWithConcurrency(fingerprintGroups, 4, async (fingerprintGroup) => {
    const matches: { files: FileDescriptor[]; key: string }[] = [];
    if (fingerprintGroup.length === 2) {
      const files = fingerprintGroup.map((entry) => entry.file);
      let previousBytes = 0;
      try {
        if (await filesAreByteEqual(files[0].path, files[1].path, signal, bytes => {
          comparedBytes += bytes - previousBytes; previousBytes = bytes; reportPair(files[0].path);
        })) {
          matches.push({ files, key: fingerprintGroup[0].fingerprint });
        }
      } catch (error) {
        signal?.throwIfAborted();
        for (const file of files) warn(file, error);
      } finally {
        compared += 1; reportPair(files[0].path);
      }
    } else {
      const valid = fingerprintGroup.flatMap(({ file }) => {
        const hash = file.size <= FINGERPRINT_BYTES
          ? fingerprintGroup[0].fingerprint
          : hashesByPath.get(file.path);
        return hash ? [{ file, hash }] : [];
      });
      for (const hashGroup of groupBy(valid, (entry) => entry.hash).values()) {
        if (hashGroup.length > 1) {
          matches.push({ files: hashGroup.map((entry) => entry.file), key: hashGroup[0].hash });
        }
      }
    }
    return matches;
  }, signal);
  signal?.throwIfAborted();
  emit('finalizing', 0, null);
  const sidecars = matchSidecars(scan.files, request.sidecarExtensions ?? DEFAULT_SIDECAR_EXTENSIONS);
  const warningDirectories = new Set(scan.warnings.map((warning) => path.dirname(warning.path)));
  const toSidecars = (filePath: string, kind: 'attached' | 'ambiguous') =>
    (sidecars[kind].get(filePath) ?? []).map(({ path, name, extension, size, identity }) =>
      ({ path, name, extension, size, identity }));
  const groups: DuplicateGroup[] = matchedGroups.flat().map(({ files, key }, index) => {
    files.sort((a, b) => naturalCollator.compare(a.path, b.path));
    return {
      id: `${key}:${files[0].size}:${index}`,
      size: files[0].size,
      wastedBytes: files[0].size * (files.length - 1),
      files: files.map((file) => ({
        ...file,
        sidecars: toSidecars(file.path, 'attached'),
        possibleSidecars: toSidecars(file.path, 'ambiguous'),
        sidecarCheckIncomplete: warningDirectories.has(path.dirname(file.path)),
      })),
    };
  });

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
