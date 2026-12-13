import { createHash } from 'node:crypto';
import { constants, createReadStream, type Stats } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import type { FileDescriptor } from '../../shared/contracts';
import { identitiesEqual, identityFromStats } from './filesystem';

type ContentFile = string | Pick<FileDescriptor, 'path' | 'identity' | 'ctimeMs'>;
export const FINGERPRINT_BYTES = 64 * 1024;

function sameObservation(left: Stats, right: Stats): boolean {
  return right.isFile() && !right.isSymbolicLink() && left.ctimeMs === right.ctimeMs
    && identitiesEqual(identityFromStats(left), identityFromStats(right));
}

async function readFile<T>(file: ContentFile, signal: AbortSignal | undefined, read: (handle: FileHandle, stats: Stats) => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  const filePath = typeof file === 'string' ? file : file.path;
  const handle = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    signal?.throwIfAborted();
    if (!before.isFile()) throw new Error(`不是可用的真实文件：${filePath}`);
    if (typeof file !== 'string' && (!identitiesEqual(file.identity, identityFromStats(before))
      || file.ctimeMs !== undefined && file.ctimeMs !== before.ctimeMs)) throw new Error(`文件在扫描后发生变化：${filePath}`);
    const result = await read(handle, before);
    signal?.throwIfAborted();
    if (!sameObservation(before, await handle.stat()) || !sameObservation(before, await fs.lstat(filePath))) {
      throw new Error(`文件在读取期间发生变化：${filePath}`);
    }
    signal?.throwIfAborted();
    return result;
  } finally { await handle.close(); }
}

async function readBlock(handle: FileHandle, buffer: Buffer, position: number, signal?: AbortSignal): Promise<number> {
  let filled = 0;
  while (filled < buffer.length) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, position + filled);
    signal?.throwIfAborted();
    if (!bytesRead) break;
    filled += bytesRead;
  }
  return filled;
}

export async function readFileBuffer(file: string, maxBytes: number): Promise<Buffer> {
  return readFile(file, undefined, async (handle, stats) => {
    if (stats.size > maxBytes) throw new Error('文件超过读取大小限制');
    const buffer = Buffer.allocUnsafe(stats.size);
    if (await readBlock(handle, buffer, 0) !== buffer.length) throw new Error('文件在内容读取期间缩短');
    return buffer;
  });
}

export async function fingerprintFile(file: ContentFile, signal?: AbortSignal): Promise<string> {
  return readFile(file, signal, async handle => {
    const buffer = Buffer.allocUnsafe(FINGERPRINT_BYTES);
    const bytes = await readBlock(handle, buffer, 0, signal);
    return createHash('sha256').update(buffer.subarray(0, bytes)).digest('hex');
  });
}

export async function hashFile(file: ContentFile, signal?: AbortSignal, onBytes?: (bytes: number) => void): Promise<string> {
  return readFile(file, signal, (handle, stats) => new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    if (!stats.size) { resolve(hash.digest('hex')); return; }
    const filePath = typeof file === 'string' ? file : file.path;
    const stream = createReadStream(filePath, { fd: handle, autoClose: false, start: 0, end: stats.size - 1, signal });
    stream.on('data', chunk => {
      try { hash.update(chunk); onBytes?.(Buffer.byteLength(chunk)); }
      catch (error) { stream.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
    stream.on('error', reject);
    stream.on('end', () => {
      try { signal?.throwIfAborted(); resolve(hash.digest('hex')); } catch (error) { reject(error); }
    });
  }));
}

export async function filesAreByteEqual(left: ContentFile, right: ContentFile, signal?: AbortSignal, onBytes?: (bytesRead: number) => void): Promise<boolean> {
  return readFile(left, signal, (leftHandle, leftStats) => readFile(right, signal, async (rightHandle, rightStats) => {
    if (leftStats.size !== rightStats.size) return false;
    const leftBuffer = Buffer.allocUnsafe(1024 * 1024), rightBuffer = Buffer.allocUnsafe(leftBuffer.length);
    let position = 0, bytesRead = 0;
    while (position < leftStats.size) {
      const length = Math.min(leftBuffer.length, leftStats.size - position);
      const [leftRead, rightRead] = await Promise.allSettled([
        readBlock(leftHandle, leftBuffer.subarray(0, length), position, signal),
        readBlock(rightHandle, rightBuffer.subarray(0, length), position, signal),
      ]);
      if (leftRead.status === 'rejected') throw leftRead.reason;
      if (rightRead.status === 'rejected') throw rightRead.reason;
      const leftBytes = leftRead.value, rightBytes = rightRead.value;
      signal?.throwIfAborted();
      bytesRead += leftBytes + rightBytes;
      if (leftBytes || rightBytes) onBytes?.(bytesRead);
      signal?.throwIfAborted();
      if (leftBytes !== length || rightBytes !== length) throw new Error('文件在内容检查期间缩短');
      if (!leftBuffer.subarray(0, leftBytes).equals(rightBuffer.subarray(0, rightBytes))) return false;
      position += leftBytes;
    }
    return true;
  }));
}
