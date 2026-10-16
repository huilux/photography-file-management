import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { FileDescriptor, MediaMetadata, TimelapseAuditProgress, TimelapseAuditReport, TimelapseAuditRequest, TimelapseIssue } from '../../shared/contracts';
import { IMAGE_EXTENSIONS, RAW_EXTENSIONS, extensionOf } from '../../shared/media-formats';
import { assertRealDirectory, assertRealFile, descriptorFromStats, identitiesEqual, identityFromStats, naturalCollator } from './filesystem';
import { getMediaMetadata } from './metadata';
import { analyzeTimelapse, type AuditObservation } from './timelapse-analysis';

const LIMIT = 20_000;
const same = (file: FileDescriptor, stats: Awaited<ReturnType<typeof assertRealFile>>) => identitiesEqual(file.identity, identityFromStats(stats)) && file.ctimeMs === stats.ctimeMs;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

async function parallel<T>(items: T[], signal: AbortSignal, task: (item: T) => Promise<void>) {
  let cursor = 0;
  const outcomes = await Promise.allSettled(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (cursor < items.length) { signal.throwIfAborted(); const item = items[cursor++]; await task(item); }
  }));
  signal.throwIfAborted();
  const failure = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
  if (failure) throw failure.reason;
}

/** Stream from a verified descriptor, without following symlinks or buffering whole RAW files. */
async function checksum(file: FileDescriptor, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const handle = await fs.open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!before.isFile() || !same(file, before)) throw new Error('文件已变化');
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(256 * 1024);
    for (let position = 0; position < file.size;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, file.size - position), position);
      if (!bytesRead) throw new Error('文件在内容检查期间缩短');
      hash.update(buffer.subarray(0, bytesRead)); position += bytesRead;
    }
    signal.throwIfAborted();
    if (!same(file, await handle.stat())) throw new Error('文件在内容检查期间发生变化');
    return hash.digest('hex');
  } finally { await handle.close(); }
}

export class TimelapseAuditService {
  private active: { id: string; controller: AbortController } | null = null;
  constructor(private readonly metadataReader: (file: string, signal?: AbortSignal) => Promise<MediaMetadata> = getMediaMetadata) {}
  cancel(id: string) { if (this.active?.id === id) this.active.controller.abort(new Error('延时素材体检已停止')); }
  clear() { if (this.active) this.cancel(this.active.id); }

  async run(request: TimelapseAuditRequest, progress: (progress: TimelapseAuditProgress) => void): Promise<TimelapseAuditReport> {
    if (this.active) throw new Error('已有延时素材体检正在运行，请先停止');
    const job = { id: request.id, controller: new AbortController() }; this.active = job;
    const signal = job.controller.signal;
    let lastPhase = '', lastProgressAt = 0;
    const notify = (phase: TimelapseAuditProgress['phase'], completed: number, total: number) => { signal.throwIfAborted(); const now = Date.now(); if (phase !== lastPhase || completed === 0 || completed === total || now - lastProgressAt >= 80) { lastPhase = phase; lastProgressAt = now; progress({ id: request.id, phase, completed, total }); } };
    const issues: TimelapseIssue[] = [];
    const emit = (code: TimelapseIssue['code'], text: string, paths: string[], severity: TimelapseIssue['severity'] = 'warning') => issues.push({ code, severity, message: text, paths });
    try {
      const files: FileDescriptor[] = [];
      const seenFolders = new Set<string>();
      const folders: Array<{ path: string; dev: number; ino: number; mtimeMs: number }> = [];
      for (const directory of request.folders) {
        signal.throwIfAborted();
        const stats = await assertRealDirectory(directory);
        const real = await fs.realpath(directory);
        if (seenFolders.has(real)) throw new Error('同一个真实文件夹不能重复加入');
        seenFolders.add(real); folders.push({ path: directory, dev: stats.dev, ino: Number(stats.ino), mtimeMs: stats.mtimeMs });
        const direct: FileDescriptor[] = [];
        const entries = await fs.opendir(directory);
        for await (const entry of entries) {
          signal.throwIfAborted();
          if (entry.name.startsWith('.') || (!IMAGE_EXTENSIONS.has(extensionOf(entry.name)) && !RAW_EXTENSIONS.has(extensionOf(entry.name)))) continue;
          const filePath = path.join(directory, entry.name);
          if (entry.isDirectory()) continue;
          try {
            const observed = await assertRealFile(filePath);
            if (files.length + direct.length >= LIMIT) throw new Error(`一次最多体检 ${LIMIT} 个图片文件，请缩小范围`);
            direct.push(descriptorFromStats(filePath, observed));
          } catch (error) {
            if (files.length + direct.length >= LIMIT) throw error;
            emit('unreadable', `未读取：${message(error)}`, [filePath]);
          }
        }
        direct.sort((a, b) => naturalCollator.compare(a.name, b.name) || a.name.localeCompare(b.name)); files.push(...direct);
        if (!direct.length) emit('empty-folder', '此文件夹没有直接图片或 RAW；子文件夹不会自动递归。', [directory], 'info');
        notify('scan', folders.length, request.folders.length);
      }
      signal.throwIfAborted();
      const observations = new Map<string, AuditObservation>();
      let metadataFailures = 0, completed = 0;
      notify('metadata', 0, files.length);
      await parallel(files, signal, async file => {
        try {
          if (!same(file, await assertRealFile(file.path))) throw new Error('扫描后文件已变化');
          signal.throwIfAborted();
          const metadata = await this.metadataReader(file.path, signal);
          signal.throwIfAborted();
          if (!same(file, await assertRealFile(file.path)) || (metadata.fileInfo && (!identitiesEqual(file.identity, metadata.fileInfo.identity) || file.ctimeMs !== metadata.fileInfo.ctimeMs))) throw new Error('元数据观察与扫描文件不一致');
          if (metadata.warning) throw new Error(metadata.warning);
          // Retain only analysis fields, not entire vendor metadata for thousands of images.
          observations.set(file.path, { file, metadata: { path: file.path, source: metadata.source,
            summary: metadata.summary.filter(field => ['拍摄时间', '快门', '光圈', 'ISO', '白平衡'].includes(field.label)),
            fields: metadata.fields.filter(field => ['Exif.Photo.DateTimeOriginal', 'Exif.Photo.SubSecTimeOriginal', 'Exif.Photo.OffsetTimeOriginal'].includes(field.label)) } });
        } catch (error) {
          signal.throwIfAborted(); metadataFailures++; emit('metadata', `元数据未完整读取：${message(error)}`, [file.path]);
        }
        notify('metadata', ++completed, files.length);
      });
      const hashes = new Map<string, string>();
      const sizes = new Map<number, FileDescriptor[]>();
      for (const file of files) { const bucket = sizes.get(file.size) ?? []; bucket.push(file); sizes.set(file.size, bucket); }
      const candidates = request.checkDuplicates ? [...sizes.values()].filter(bucket => bucket.length > 1).flat() : [];
      if (request.checkDuplicates) {
        completed = 0; notify('hash', 0, candidates.length);
        await parallel(candidates, signal, async file => {
          try { hashes.set(file.path, await checksum(file, signal)); }
          catch (error) { signal.throwIfAborted(); emit('unreadable', `内容未完整检查：${message(error)}`, [file.path]); }
          notify('hash', ++completed, candidates.length);
        });
      }
      const valid = new Set<string>(); completed = 0; notify('verify', 0, files.length);
      await parallel(files, signal, async file => {
        try { if (!same(file, await assertRealFile(file.path))) throw new Error('文件已变化，请重新体检'); valid.add(file.path); }
        catch (error) { emit('unreadable', message(error), [file.path]); observations.delete(file.path); hashes.delete(file.path); }
        notify('verify', ++completed, files.length);
      });
      for (const folder of folders) {
        signal.throwIfAborted();
        try {
          const current = await assertRealDirectory(folder.path);
          if (current.dev !== folder.dev || Number(current.ino) !== folder.ino || current.mtimeMs !== folder.mtimeMs) throw new Error('文件夹在体检期间发生变化，请重新体检');
        } catch (error) { emit('unreadable', message(error), [folder.path]); }
      }
      const analyzed = analyzeTimelapse(files.map(file => observations.get(file.path) ?? { file }), request.expectedIntervalSeconds);
      issues.push(...analyzed.issues);
      const content = new Map<string, FileDescriptor[]>();
      for (const file of files) if (valid.has(file.path) && hashes.has(file.path)) {
        const key = `${file.size}:${hashes.get(file.path)}`; const group = content.get(key) ?? []; group.push(file); content.set(key, group);
      }
      let duplicateCandidates = 0;
      for (const group of content.values()) if (group.length > 1) { duplicateCandidates += group.length; emit('duplicate-content', `${group.length} 个文件内容哈希相同（SHA-256），请人工确认是否为重复素材。`, group.map(file => file.path)); }
      const issueCounts: TimelapseAuditReport['issueCounts'] = {};
      for (const issue of issues) issueCounts[issue.code] = (issueCounts[issue.code] ?? 0) + 1;
      signal.throwIfAborted();
      return { id: request.id, folders: request.folders, files, ...analyzed, issues: issues.slice(0, 5000), issueCounts, omittedIssues: Math.max(0, issues.length - 5000),
        duplicatesChecked: request.checkDuplicates, duplicateCandidates, metadataFailures, completedAt: new Date().toISOString() };
    } finally { if (this.active === job) this.active = null; }
  }
}
