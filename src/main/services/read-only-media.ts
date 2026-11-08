import { constants } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { VideoPlaybackRequest } from '../../shared/contracts';
import { extensionOf } from '../../shared/media-formats';
import { identitiesEqual, identityFromStats } from './filesystem';

interface StreamOptions { prefix: string; types: Readonly<Record<string, string>>; maxLeases: number; unsupported: string; changed: string }
interface Lease extends VideoPlaybackRequest { ctimeMs: number; streams: Set<Readable> }

function rangeFor(value: string | null, size: number): { start: number; end: number } | null {
  if (value === null) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const first = match[1] ? Number(match[1]) : undefined;
  const last = match[2] ? Number(match[2]) : undefined;
  if ((first !== undefined && !Number.isSafeInteger(first)) || (last !== undefined && !Number.isSafeInteger(last))) return null;
  const start = first ?? Math.max(0, size - last!);
  const end = first === undefined || last === undefined ? size - 1 : Math.min(last, size - 1);
  return start < size && start <= end ? { start, end } : null;
}

/** Short-lived, read-only streams of explicitly requested media files. URLs contain no filesystem path. */
export class ReadOnlyMediaService {
  constructor(private readonly options: StreamOptions) {}
  private leases = new Map<string, Lease>();
  private revision = 0;

  async open(request: VideoPlaybackRequest): Promise<string> {
    const revision = this.revision;
    if (!this.options.types[extensionOf(request.path)]) throw new Error(this.options.unsupported);
    const handle = await fs.open(request.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || !identitiesEqual(request.identity, identityFromStats(stats))
        || (request.ctimeMs !== undefined && request.ctimeMs !== stats.ctimeMs)) throw new Error(this.options.changed);
      if (revision !== this.revision) throw new Error('预览已关闭，请重新播放');
      const url = `${this.options.prefix}${randomUUID()}`;
      this.leases.set(url, { ...request, ctimeMs: stats.ctimeMs, streams: new Set() });
      while (this.leases.size > this.options.maxLeases) this.release(this.leases.keys().next().value!);
      return url;
    } finally { await handle.close(); }
  }

  release(url: string): void {
    const lease = this.leases.get(url);
    if (!lease) return;
    this.leases.delete(url);
    for (const stream of lease.streams) stream.destroy();
  }

  clear(): void {
    this.revision += 1;
    for (const url of this.leases.keys()) this.release(url);
  }

  revokePaths(paths: ReadonlySet<string>): void {
    this.revision += 1;
    for (const [url, lease] of this.leases) if (paths.has(lease.path)) this.release(url);
  }

  async respond(request: Request): Promise<Response> {
    // Exact bearer URLs only: no path decoding, arbitrary file URLs, query strings, or redirects.
    const lease = this.leases.get(request.url);
    if (!lease) return new Response(null, { status: 410 });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    let handle: FileHandle | undefined;
    try {
      handle = await fs.open(lease.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stats = await handle.stat();
      if (this.leases.get(request.url) !== lease || !stats.isFile() || !identitiesEqual(lease.identity, identityFromStats(stats)) || stats.ctimeMs !== lease.ctimeMs) {
        this.release(request.url);
        return new Response(null, { status: 410 });
      }
      const range = rangeFor(request.headers.get('range'), stats.size);
      if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stats.size}` } });
      const partial = request.headers.has('range');
      const headers: Record<string, string> = { 'Content-Type': this.options.types[extensionOf(lease.path)], 'Content-Length': String(Math.max(0, range.end - range.start + 1)), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (partial) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stats.size}`;
      if (request.method === 'HEAD' || stats.size === 0) return new Response(null, { status: partial ? 206 : 200, headers });
      const stream = handle.createReadStream({ ...range, autoClose: true, signal: request.signal });
      handle = undefined; // The stream owns and closes this descriptor, including on cancellation.
      lease.streams.add(stream);
      stream.once('close', () => lease.streams.delete(stream));
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: partial ? 206 : 200, headers });
    } catch {
      this.release(request.url);
      return new Response(null, { status: 410 });
    } finally { await handle?.close(); }
  }
}
