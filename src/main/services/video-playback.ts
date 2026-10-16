import { constants } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { VideoPlaybackRequest } from '../../shared/contracts';
import { extensionOf, VIDEO_EXTENSIONS } from '../../shared/media-formats';
import { identitiesEqual, identityFromStats } from './filesystem';

export const VIDEO_SCHEME = 'photo-video';
const PREFIX = `${VIDEO_SCHEME}://playback/`;
const MAX_LEASES = 16;
const types: Record<string, string> = { MP4: 'video/mp4', M4V: 'video/mp4', MOV: 'video/quicktime', WEBM: 'video/webm', MKV: 'video/x-matroska', AVI: 'video/x-msvideo', MPEG: 'video/mpeg', MPG: 'video/mpeg', MTS: 'video/mp2t', M2TS: 'video/mp2t', '3GP': 'video/3gpp', MXF: 'application/mxf' };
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

/** Short-lived, read-only streams of explicitly requested video files. URLs contain no filesystem path. */
export class VideoPlaybackService {
  private leases = new Map<string, Lease>();
  private revision = 0;

  async open(request: VideoPlaybackRequest): Promise<string> {
    const revision = this.revision;
    if (!VIDEO_EXTENSIONS.has(extensionOf(request.path))) throw new Error('只能播放视频素材');
    const handle = await fs.open(request.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || !identitiesEqual(request.identity, identityFromStats(stats))
        || (request.ctimeMs !== undefined && request.ctimeMs !== stats.ctimeMs)) throw new Error('视频文件已变化，请刷新素材后重试');
      if (revision !== this.revision) throw new Error('预览已关闭，请重新播放');
      const url = `${PREFIX}${randomUUID()}`;
      this.leases.set(url, { ...request, ctimeMs: stats.ctimeMs, streams: new Set() });
      while (this.leases.size > MAX_LEASES) this.release(this.leases.keys().next().value!);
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
      const headers: Record<string, string> = { 'Content-Type': types[extensionOf(lease.path)], 'Content-Length': String(Math.max(0, range.end - range.start + 1)), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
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
