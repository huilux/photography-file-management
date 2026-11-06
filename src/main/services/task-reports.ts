import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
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
const idSchema = z.string().uuid();
const reportPath = z.string().min(1).max(32768).refine(value => path.isAbsolute(value) && !value.includes('\0'));
const reportSchema: z.ZodType<TaskReport> = z.object({
  version: z.literal(1), id: idSchema, kind: z.enum(['import', 'classification']),
  status: z.enum(['completed', 'stopped', 'blocked', 'failed', 'rolled-back']),
  startedAt: z.string().datetime(), finishedAt: z.string().datetime(),
  sourceRoot: reportPath, destinationRoot: reportPath,
  verification: z.enum(['size', 'sha256']).optional(), message: z.string(),
  issues: z.array(z.object({ message: z.string(), path: z.string().optional() }).strict()),
  files: z.array(z.object({
    source: reportPath, target: reportPath,
    status: z.enum(['copied', 'skipped', 'moved', 'unchanged', 'rolled-back', 'failed', 'stopped', 'not-started', 'needs-attention']),
    size: z.number().nonnegative().optional(), verification: z.enum(['size', 'sha256', 'existing-identical']).optional(),
  }).strict()),
}).strict();

function summarize(report: TaskReport): TaskReportSummary {
  const { version: _version, files, issues: _issues, ...summary } = report;
  return { ...summary, fileCount: files.length };
}

export class TaskReportStore {
  private readonly directory: string;
  private pending: Promise<unknown> = Promise.resolve();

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

  private async read(id: string): Promise<TaskReport> {
    idSchema.parse(id);
    await this.ensureDirectory();
    const handle = await fs.open(path.join(this.directory, `${id}.json`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > MAX_REPORT_BYTES) throw new Error('任务报告不是可读取的普通文件或超过大小限制');
      const buffer = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) throw new Error('任务报告在读取期间被截断');
        offset += bytesRead;
      }
      const report = reportSchema.parse(JSON.parse(buffer.toString('utf8')));
      const after = await handle.stat();
      if (report.id !== id || !identitiesEqual(identityFromStats(before), identityFromStats(after)) || before.ctimeMs !== after.ctimeMs) {
        throw new Error('任务报告在读取期间发生变化');
      }
      return report;
    } finally { await handle.close(); }
  }

  private async scan(): Promise<TaskReportList> {
    await this.ensureDirectory();
    const reports: TaskReportSummary[] = [];
    const warnings: string[] = [];
    for (const name of await fs.readdir(this.directory)) {
      if (!name.endsWith('.json') || !idSchema.safeParse(name.slice(0, -5)).success) continue;
      try { reports.push(summarize(await this.read(name.slice(0, -5)))); }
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
      try {
        const history = await this.scan();
        for (const old of history.reports.filter(item => item.id !== report.id).slice(REPORT_LIMIT - 1)) await fs.unlink(path.join(this.directory, `${old.id}.json`));
      } catch {
        return { reportId: report.id, reportError: '报告已保存，但旧报告清理失败。' };
      }
      return { reportId: report.id };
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
