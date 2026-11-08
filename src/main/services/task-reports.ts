import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  ClassificationExecutionResult, ClassificationPlan, ImportExecutionResult, ImportPlan,
  TaskFileStatus, TaskReport, TaskReportFile, TaskReportList, TaskReportSummary,
} from '../../shared/contracts';
import { identitiesEqual, identityFromStats, isWithin } from './filesystem';
import { syncDirectory, writeJsonAtomic } from './preferences';
import type { FileOperationLock } from './file-operation-lock';

const REPORT_LIMIT = 10;
const MAX_REPORT_BYTES = 64 * 1024 * 1024;
const MAX_SUMMARY_BYTES = 256 * 1024;
const idSchema = z.string().uuid();
const reportPath = z.string().min(1).max(32768).refine(value => path.isAbsolute(value) && !value.includes('\0'));
const reportFields = {
  id: idSchema, kind: z.enum(['import', 'classification', 'reconcile-cleanup', 'duplicate-cleanup', 'browser-cleanup']),
  deletionMode: z.enum(['trash', 'permanent']).optional(),
  status: z.enum(['completed', 'stopped', 'blocked', 'failed', 'rolled-back']),
  startedAt: z.string().datetime(), finishedAt: z.string().datetime(),
  sourceRoot: reportPath, destinationRoot: reportPath,
  verification: z.enum(['size', 'sha256']).optional(), message: z.string(),
};
const summarySchema: z.ZodType<TaskReportSummary> = z.object({ ...reportFields, fileCount: z.number().int().nonnegative() }).strict();
const reportSchema: z.ZodType<TaskReport> = z.object({
  version: z.literal(1), ...reportFields,
  issues: z.array(z.object({ message: z.string(), path: z.string().optional() }).strict()),
  files: z.array(z.object({
    source: reportPath, target: reportPath.optional(), role: z.enum(['subject', 'sidecar']).optional(),
    status: z.enum(['copied', 'skipped', 'moved', 'unchanged', 'rolled-back', 'failed', 'stopped', 'not-started', 'needs-attention', 'trashed', 'deleted']),
    size: z.number().nonnegative().optional(), verification: z.enum(['size', 'sha256', 'existing-identical']).optional(),
  }).strict()),
}).strict().superRefine((report, context) => {
  const cleanup = report.kind === 'reconcile-cleanup' || report.kind === 'duplicate-cleanup' || report.kind === 'browser-cleanup';
  if (cleanup ? !report.deletionMode || report.files.some(file => !file.role || file.target !== undefined)
    : report.files.some(file => !file.target) || report.deletionMode !== undefined) {
    context.addIssue({ code: 'custom', message: '任务报告文件字段与任务类型不符' });
  }
  if ((report.kind === 'duplicate-cleanup' || report.kind === 'browser-cleanup') && report.deletionMode !== 'trash') {
    context.addIssue({ code: 'custom', message: '浏览与重复清理仅允许回收站方式' });
  }
});

interface SummaryRecord {
  version: 1;
  summary: TaskReportSummary;
  identity: ReturnType<typeof identityFromStats>;
  ctimeMs: number;
}
const summaryRecordSchema: z.ZodType<SummaryRecord> = z.object({
  version: z.literal(1), summary: summarySchema,
  identity: z.object({ size: z.number().nonnegative(), mtimeMs: z.number().nonnegative(), ino: z.number().nonnegative(), dev: z.number().nonnegative() }).strict(),
  ctimeMs: z.number().nonnegative(),
}).strict();
const matches = (record: SummaryRecord, stats: Stats) => stats.isFile() && identitiesEqual(record.identity, identityFromStats(stats)) && record.ctimeMs === stats.ctimeMs;

function summarize(report: TaskReport): TaskReportSummary {
  const { version: _version, files, issues: _issues, ...summary } = report;
  return { ...summary, fileCount: files.length };
}

export class TaskReportStore {
  private readonly directory: string;
  private pending: Promise<unknown> = Promise.resolve();
  private readonly summaries = new Map<string, SummaryRecord>();

  constructor(storageDirectory: string, private readonly operationLock: FileOperationLock) {
    this.directory = path.join(storageDirectory, 'task-reports');
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.pending.then(task);
    this.pending = result.catch(() => undefined);
    return result;
  }

  private async ensureDirectory(): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(this.directory)).isDirectory()) throw new Error('任务报告目录不是普通目录');
  }

  private async readRecord<T>(name: string, limit: number, schema: z.ZodType<T>): Promise<{ value: T; stats: Stats }> {
    await this.ensureDirectory();
    const handle = await fs.open(path.join(this.directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > limit) throw new Error('任务报告不是可读取的普通文件或超过大小限制');
      const buffer = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) throw new Error('任务报告在读取期间被截断');
        offset += bytesRead;
      }
      const value = schema.parse(JSON.parse(buffer.toString('utf8')));
      const after = await handle.stat();
      if (!identitiesEqual(identityFromStats(before), identityFromStats(after)) || before.ctimeMs !== after.ctimeMs) throw new Error('任务报告在读取期间发生变化');
      return { value, stats: after };
    } finally { await handle.close(); }
  }

  private remember(record: SummaryRecord): void {
    this.summaries.delete(record.summary.id); this.summaries.set(record.summary.id, record);
    while (this.summaries.size > REPORT_LIMIT) this.summaries.delete(this.summaries.keys().next().value!);
  }

  private async read(id: string): Promise<TaskReport> {
    idSchema.parse(id);
    const { value: report, stats } = await this.readRecord(`${id}.json`, MAX_REPORT_BYTES, reportSchema);
    if (report.id !== id) throw new Error('任务报告标识不匹配');
    this.remember({ version: 1, summary: summarize(report), identity: identityFromStats(stats), ctimeMs: stats.ctimeMs });
    return report;
  }

  private async readSummary(id: string): Promise<TaskReportSummary> {
    const detail = path.join(this.directory, `${id}.json`);
    const stats = await fs.lstat(detail);
    if (!stats.isFile() || stats.size > MAX_REPORT_BYTES) throw new Error('任务报告不是普通文件或超过大小限制');
    let record = this.summaries.get(id);
    if (record && matches(record, stats)) { this.remember(record); return record.summary; }
    this.summaries.delete(id);
    try {
      record = (await this.readRecord(`${id}.summary.json`, MAX_SUMMARY_BYTES, summaryRecordSchema)).value;
      if (record.summary.id === id && matches(record, stats) && matches(record, await fs.lstat(detail))) {
        this.remember(record); return record.summary;
      }
    } catch { /* Missing or damaged summaries are rebuildable technical data. */ }
    // Legacy and changed reports are parsed once per observation, without writing during list().
    return summarize(await this.read(id));
  }

  private async scan(): Promise<TaskReportList> {
    await this.ensureDirectory();
    const reports: TaskReportSummary[] = [];
    const warnings: string[] = [];
    for (const name of await fs.readdir(this.directory)) {
      if (!name.endsWith('.json') || !idSchema.safeParse(name.slice(0, -5)).success) continue;
      try { reports.push(await this.readSummary(name.slice(0, -5))); }
      catch { warnings.push(`报告 ${name} 无法读取，已保留原文件。`); }
    }
    reports.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt) || b.id.localeCompare(a.id));
    return { reports, warnings };
  }

  list(): Promise<TaskReportList> { return this.serialize(() => this.scan()); }
  get(id: string): Promise<TaskReport> { return this.serialize(() => this.read(id)); }

  private save(report: TaskReport): Promise<{ reportId?: string; reportError?: string }> {
    return this.serialize(async () => {
      await this.ensureDirectory();
      const checked = reportSchema.parse(report);
      if (Buffer.byteLength(`${JSON.stringify(checked, null, 2)}\n`) > MAX_REPORT_BYTES) throw new Error('任务报告过大，未保存');
      await writeJsonAtomic(path.join(this.directory, `${report.id}.json`), checked);
      const warnings: string[] = [];
      try {
        await this.read(report.id);
        const record = this.summaries.get(report.id)!;
        if (Buffer.byteLength(`${JSON.stringify(record, null, 2)}\n`) > MAX_SUMMARY_BYTES) throw new Error('摘要过大');
        await writeJsonAtomic(path.join(this.directory, `${report.id}.summary.json`), record);
      } catch { warnings.push('报告已保存，但历史摘要缓存未保存，可按需读取原报告。'); }
      try {
        const history = await this.scan();
        for (const old of history.reports.filter(item => item.id !== report.id).slice(REPORT_LIMIT - 1)) {
          await fs.unlink(path.join(this.directory, `${old.id}.json`)); this.summaries.delete(old.id);
        }
        const names = new Set(await fs.readdir(this.directory));
        for (const name of names) {
          if (!name.endsWith('.summary.json') || !idSchema.safeParse(name.slice(0, -13)).success || names.has(`${name.slice(0, -13)}.json`)) continue;
          const candidate = path.join(this.directory, name);
          if ((await fs.lstat(candidate)).isFile()) await fs.unlink(candidate);
        }
      } catch { warnings.push('报告已保存，但旧报告清理失败。'); }
      return { reportId: report.id, ...(warnings.length ? { reportError: warnings.join('；') } : {}) };
    }).catch(error => ({ reportError: `任务结果已保留，但任务报告保存失败：${error instanceof Error ? error.message : String(error)}` }));
  }

  async recordImport(plan: ImportPlan, result: ImportExecutionResult, startedAt: string): Promise<{ reportId?: string; reportError?: string }> {
    const storage = await fs.realpath(path.dirname(this.directory)).catch(() => path.dirname(this.directory));
    if (isWithin(plan.sourceRoot, this.directory) || isWithin(plan.sourceRoot, path.join(storage, 'task-reports'))) {
      return { reportError: '任务已结束，但报告保存位置位于只读来源内，未保存报告。' };
    }
    let copyIndex = 0;
    const files: TaskReportFile[] = plan.entries.map(entry => {
      let status: TaskFileStatus = 'not-started';
      let verification: TaskReportFile['verification'];
      if (entry.action === 'skip-identical') { status = 'skipped'; verification = 'existing-identical'; }
      if (entry.action === 'copy') {
        if (copyIndex++ < result.copied) { status = 'copied'; verification = plan.verification ?? 'size'; }
        else if (entry.id === result.currentEntryId) status = result.status === 'stopped' ? 'stopped' : 'failed';
      }
      return { source: entry.source, target: entry.target, size: entry.identity.size, status, verification };
    });
    return this.save({ version: 1, id: randomUUID(), kind: 'import', status: result.status, startedAt,
      finishedAt: new Date().toISOString(), sourceRoot: plan.sourceRoot, destinationRoot: plan.destinationRoot,
      verification: plan.verification ?? 'size', message: result.message,
      issues: result.issues.map(({ message, path }) => ({ message, path })), files });
  }

  recordClassification(plan: ClassificationPlan, result: ClassificationExecutionResult, startedAt: string) {
    const status: TaskFileStatus = result.status === 'completed' ? 'moved' : result.status === 'rolled-back'
      ? 'rolled-back' : result.status === 'blocked' ? 'not-started' : 'needs-attention';
    const files: TaskReportFile[] = plan.moves.map(move => ({ source: move.source, target: move.target, size: move.identity.size, status }));
    files.push(...plan.staying.map(source => ({ source, target: source, status: 'unchanged' as const })));
    return this.save({ version: 1, id: randomUUID(), kind: 'classification', status: result.status, startedAt,
      finishedAt: new Date().toISOString(), sourceRoot: plan.root, destinationRoot: plan.root,
      message: result.message, issues: result.issues.map(({ message, path }) => ({ message, path })), files });
  }

  recordCleanup(
    kind: 'reconcile-cleanup' | 'duplicate-cleanup' | 'browser-cleanup', sourceRoot: string, destinationRoot: string,
    deletionMode: 'trash' | 'permanent', planned: Array<Pick<TaskReportFile, 'source' | 'size' | 'role'>>,
    result: { removedPaths: string[]; failures: Array<{ path: string; reason: string }>; stopped?: boolean }, startedAt: string,
  ) {
    const removed = new Set(result.removedPaths);
    const failed = new Set(result.failures.map(file => file.path));
    const files = [...new Map(planned.map(file => [file.source, file])).values()].map<TaskReportFile>(file => ({
      ...file, status: (removed.has(file.source) ? deletionMode === 'trash' ? 'trashed' : 'deleted'
        : failed.has(file.source) ? 'failed' : 'not-started'),
    }));
    return this.save({ version: 1, id: randomUUID(), kind, deletionMode, sourceRoot, destinationRoot,
      status: result.stopped ? 'stopped' : result.failures.length ? 'failed' : 'completed',
      startedAt, finishedAt: new Date().toISOString(), files,
      message: `${result.stopped ? '清理已安全停止' : '清理结束'}：${removed.size} 个文件已${deletionMode === 'trash' ? '移入回收站' : '永久删除'}，${result.failures.length} 个失败，${files.filter(file => file.status === 'not-started').length} 个未处理。`,
      issues: result.failures.map(file => ({ message: file.reason, path: file.path })),
    });
  }

  async export(id: string, destination: string): Promise<string> {
    const release = this.operationLock.acquire('report');
    if (!release) throw new Error('已有文件操作正在执行，请稍后导出');
    let createdIdentity: ReturnType<typeof identityFromStats> | undefined;
    let output = '';
    try {
      await this.operationLock.assertWritesAllowed();
      const report = await this.get(id);
      if (!path.isAbsolute(destination) || destination.includes('\0')) throw new Error('导出路径无效');
      const parent = await fs.realpath(path.dirname(destination));
      output = path.join(parent, path.basename(destination));
      if (report.kind === 'import') {
        const source = await fs.realpath(report.sourceRoot).catch(() => report.sourceRoot);
        if (isWithin(report.sourceRoot, output) || isWithin(source, output)) throw new Error('报告不能导出到只读导入来源目录');
      }
      const handle = await fs.open(output, 'wx', 0o600);
      try {
        createdIdentity = identityFromStats(await handle.stat());
        await handle.writeFile(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
      await syncDirectory(parent);
      return output;
    } catch (error) {
      if (createdIdentity) {
        const stats = await fs.lstat(output).catch(() => null);
        if (stats?.isFile() && stats.dev === createdIdentity.dev && stats.ino === createdIdentity.ino) await fs.unlink(output).catch(() => undefined);
      }
      throw error;
    } finally { release(); }
  }
}
