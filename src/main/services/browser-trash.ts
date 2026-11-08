import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppPreferences, BrowserTrashPlan, BrowserTrashPlanRequest, BrowserTrashResult, FileDescriptor } from '../../shared/contracts';
import { normalizeExtensionList } from '../../shared/media-formats';
import { assertRealDirectory, assertRealFile, identitiesEqual, identityFromStats, isWithin, readDirectFiles } from './filesystem';
import { matchSidecars } from './sidecars';
import type { FileOperationLock } from './file-operation-lock';
import type { TaskReportStore } from './task-reports';
import type { PreparationContext } from './preparation';
import type { CleanupContext } from './cleanup';
import { listDirectory } from './browser';

type DirectoryIdentity = { path: string; dev: number; ino: number };
type Prepared = { plan: BrowserTrashPlan; directories: DirectoryIdentity[]; extensions: string[]; undoImpact: string | null };
const sameFile = (left: FileDescriptor, right: FileDescriptor) => left.path === right.path && identitiesEqual(left.identity, right.identity) && left.ctimeMs === right.ctimeMs;
const sameFiles = (left: FileDescriptor[], right: FileDescriptor[]) => left.length === right.length && left.every((file, i) => sameFile(file, right[i]));

/** One explicitly confirmed subject and its frozen, uniquely owned sidecars. */
export class BrowserTrashService {
  private prepared: Prepared | null = null;
  private generation = 0;
  constructor(private readonly lock: FileOperationLock, private readonly reports: TaskReportStore, private readonly deps: {
    preferences(): Promise<AppPreferences>;
    undoImpact(paths: readonly string[]): Promise<string | null>;
    beforeRemove(paths: ReadonlySet<string>): void;
    removed(): void;
  }) {}

  invalidate(): void { this.prepared = null; this.generation += 1; }

  private async settings(root: string): Promise<string[]> {
    const preferences = await this.deps.preferences();
    if (preferences.browser.root !== root) throw new Error('浏览起点已变化或尚未保存，请重新选择目录后重试');
    return normalizeExtensionList(preferences.sidecarExtensions).sort();
  }

  private async directories(root: string, directory: string, expected?: DirectoryIdentity[]): Promise<DirectoryIdentity[]> {
    if (!isWithin(root, directory) || await fs.realpath(root) !== root) throw new Error('清理路径不在真实浏览起点内，请重新选择目录');
    const paths = [root];
    let current = root;
    for (const part of path.relative(root, directory).split(path.sep).filter(Boolean)) { current = path.join(current, part); paths.push(current); }
    const observed: DirectoryIdentity[] = [];
    for (const entry of paths) {
      const stats = await assertRealDirectory(entry);
      const old = expected?.find(item => item.path === entry);
      if (expected && (!old || old.dev !== stats.dev || old.ino !== Number(stats.ino))) throw new Error('浏览目录身份已变化，请刷新后重新确认');
      observed.push({ path: entry, dev: stats.dev, ino: Number(stats.ino) });
    }
    return observed;
  }

  async prepare(request: BrowserTrashPlanRequest, task?: PreparationContext): Promise<BrowserTrashPlan> {
    this.invalidate();
    const generation = this.generation;
    if (this.lock.currentOwner) throw new Error('已有文件操作正在执行，请稍后再移入回收站');
    const directory = path.dirname(request.path);
    const extensions = await this.settings(request.root);
    const directories = await this.directories(request.root, directory);
    const scan = await readDirectFiles(directory, extensions, task?.signal,
      (completed, total, currentPath) => task?.report({ stage: 'checking', completed, total, currentPath }));
    if (scan.warnings.length) throw new Error('目录读取不完整，请刷新并处理读取问题后重试');
    const file = scan.files.find(item => item.path === request.path && item.kind !== 'sidecar');
    if (!file || !identitiesEqual(request.identity, file.identity) || file.ctimeMs !== request.ctimeMs) throw new Error('素材已变化或不在当前目录中，请刷新后重新确认');
    const ownership = matchSidecars(scan.files, extensions);
    const sidecars = ownership.attached.get(file.path) ?? [];
    const retainedSidecars = ownership.ambiguous.get(file.path) ?? [];
    const undoImpact = await this.deps.undoImpact([file.path, ...sidecars.map(item => item.path)]);
    task?.signal.throwIfAborted();
    await this.directories(request.root, directory, directories);
    task?.signal.throwIfAborted();
    if (generation !== this.generation) throw new Error('浏览清理计划已失效，请重新确认');
    const plan = { id: randomUUID(), root: request.root, directory, file, sidecars, retainedSidecars, affectsUndo: undoImpact !== null };
    this.prepared = { plan, directories, extensions, undoImpact };
    return structuredClone(plan);
  }

  async execute(id: string, trash: (file: string) => Promise<void>, task?: CleanupContext): Promise<BrowserTrashResult> {
    const prepared = this.prepared;
    if (!prepared || prepared.plan.id !== id) throw new Error('浏览清理计划已失效，请重新确认');
    this.invalidate();
    const generation = this.generation;
    const release = this.lock.acquire('browser');
    if (!release) throw new Error('已有文件操作正在执行，请稍后重新确认');
    const { plan } = prepared;
    const group = [plan.file, ...plan.sidecars];
    const result: BrowserTrashResult = { removedPaths: [], failures: [] };
    const startedAt = new Date().toISOString();
    const finish = async () => ({ ...result, ...await this.reports.recordCleanup('browser-cleanup', plan.root, plan.directory, 'trash',
      group.map((file, index) => ({ source: file.path, size: file.size, role: index ? 'sidecar' as const : 'subject' as const })), result, startedAt) });
    try {
      await this.lock.assertWritesAllowed();
      task?.report({ stage: 'checking', completed: 0, total: 1, currentPath: plan.file.path });
      try {
        task?.signal.throwIfAborted();
        if (JSON.stringify(await this.settings(plan.root)) !== JSON.stringify(prepared.extensions)) throw new Error('附属文件设置已变化，请重新确认');
        await this.directories(plan.root, plan.directory, prepared.directories);
        const scan = await readDirectFiles(plan.directory, prepared.extensions, task?.signal);
        if (scan.warnings.length) throw new Error('目录读取不完整，请刷新后重新确认');
        const ownership = matchSidecars(scan.files, prepared.extensions);
        const current = scan.files.find(file => file.path === plan.file.path);
        if (!current || !sameFile(plan.file, current) || !sameFiles(plan.sidecars, ownership.attached.get(plan.file.path) ?? [])
          || !sameFiles(plan.retainedSidecars, ownership.ambiguous.get(plan.file.path) ?? [])) throw new Error('文件或附属归属已变化，请刷新后重新确认');
        if (await this.deps.undoImpact(group.map(file => file.path)) !== prepared.undoImpact) throw new Error('最近归类撤销记录已变化，请重新确认');
      } catch (error) {
        if (!task?.signal.aborted) throw error;
        result.stopped = true; return await finish();
      }
      if (task?.signal.aborted) { result.stopped = true; return await finish(); }
      if (generation !== this.generation) throw new Error('浏览清理授权已失效，请重新确认');
      this.deps.beforeRemove(new Set(group.map(file => file.path)));
      task?.report({ stage: 'cleaning', completed: 0, total: 1, currentPath: plan.file.path });
      for (const file of group) {
        // Once the subject is removed, finish its frozen sidecars at the group boundary.
        if (!result.removedPaths.length && task?.signal.aborted) { result.stopped = true; break; }
        try {
          await this.directories(plan.root, plan.directory, prepared.directories);
          const stats = await assertRealFile(file.path);
          if (!identitiesEqual(file.identity, identityFromStats(stats)) || file.ctimeMs !== stats.ctimeMs) throw new Error('文件身份已变化，已保留该文件');
          if (!result.removedPaths.length && generation !== this.generation) throw new Error('浏览清理授权已失效，请重新确认');
          if (!result.removedPaths.length && task?.signal.aborted) { result.stopped = true; break; }
          await trash(file.path);
          result.removedPaths.push(file.path);
        } catch (error) {
          result.failures.push({ path: file.path, reason: `未成功移入回收站：${error instanceof Error ? error.message : String(error)}` });
          if (file === plan.file) break;
        }
      }
      if (result.removedPaths.length) {
        this.deps.removed();
        try {
          await this.directories(plan.root, plan.directory, prepared.directories);
          result.listing = await listDirectory(plan.directory, prepared.extensions, task?.signal);
        } catch (error) { result.refreshError = `清理结果已保留，但目录刷新未完成：${error instanceof Error ? error.message : String(error)}`; }
      }
      if (task?.signal.aborted) result.stopped = true;
      task?.report({ stage: 'cleaning', completed: 1, total: 1, currentPath: plan.file.path });
      return await finish();
    } finally { release(); }
  }
}
