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
const sameFile = (left: Pick<FileDescriptor, 'path' | 'identity' | 'ctimeMs'>, right: FileDescriptor) => left.path === right.path && identitiesEqual(left.identity, right.identity) && left.ctimeMs === right.ctimeMs;
const sameFiles = (left: FileDescriptor[], right: FileDescriptor[]) => left.length === right.length && left.every((file, i) => sameFile(file, right[i]));

/** A confirmed current-directory batch with ownership frozen before any removal. */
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

  private async directories(root: string, directory: string, expected?: DirectoryIdentity[], signal?: AbortSignal): Promise<DirectoryIdentity[]> {
    if (!isWithin(root, directory) || await fs.realpath(root) !== root) throw new Error('清理路径不在真实浏览起点内，请重新选择目录');
    const paths = [root];
    let current = root;
    for (const part of path.relative(root, directory).split(path.sep).filter(Boolean)) { current = path.join(current, part); paths.push(current); }
    const observed: DirectoryIdentity[] = [];
    for (const entry of paths) {
      signal?.throwIfAborted();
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
    const directory = request.files[0] && path.dirname(request.files[0].path);
    if (!directory || new Set(request.files.map(file => file.path)).size !== request.files.length
      || request.files.some(file => path.dirname(file.path) !== directory)) throw new Error('请选择当前目录中不重复的素材');
    const extensions = await this.settings(request.root);
    const directories = await this.directories(request.root, directory, undefined, task?.signal);
    const scan = await readDirectFiles(directory, extensions, task?.signal,
      (completed, total, currentPath) => task?.report({ stage: 'checking', completed, total, currentPath }));
    if (scan.warnings.length) throw new Error('目录读取不完整，请刷新并处理读取问题后重试');
    const byPath = new Map(scan.files.map(file => [file.path, file]));
    const ownership = matchSidecars(scan.files, extensions);
    const retained = new Map<string, FileDescriptor>();
    const groups = request.files.map(observed => {
      task?.signal.throwIfAborted();
      const file = byPath.get(observed.path);
      if (!file || file.kind === 'sidecar' || !sameFile(observed, file)) throw new Error('素材已变化或不在当前目录中，请刷新后重新确认');
      for (const sidecar of ownership.ambiguous.get(file.path) ?? []) retained.set(sidecar.path, sidecar);
      return { file, sidecars: ownership.attached.get(file.path) ?? [] };
    });
    const retainedSidecars = [...retained.values()];
    const undoImpact = await this.deps.undoImpact(groups.flatMap(group => [group.file.path, ...group.sidecars.map(item => item.path)]));
    task?.signal.throwIfAborted();
    await this.directories(request.root, directory, directories, task?.signal);
    task?.signal.throwIfAborted();
    if (generation !== this.generation) throw new Error('浏览清理计划已失效，请重新确认');
    const plan = { id: randomUUID(), root: request.root, directory, groups, retainedSidecars, affectsUndo: undoImpact !== null };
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
    const allFiles = plan.groups.flatMap(group => [group.file, ...group.sidecars]);
    const result: BrowserTrashResult = { removedPaths: [], failures: [] };
    const startedAt = new Date().toISOString();
    const finish = async () => ({ ...result, ...await this.reports.recordCleanup('browser-cleanup', plan.root, plan.directory, 'trash',
      plan.groups.flatMap(group => [group.file, ...group.sidecars].map((file, index) => ({ source: file.path, size: file.size, role: index ? 'sidecar' as const : 'subject' as const }))), result, startedAt) });
    try {
      await this.lock.assertWritesAllowed();
      task?.report({ stage: 'checking', completed: 0, total: plan.groups.length, currentPath: plan.groups[0].file.path });
      try {
        task?.signal.throwIfAborted();
        if (JSON.stringify(await this.settings(plan.root)) !== JSON.stringify(prepared.extensions)) throw new Error('附属文件设置已变化，请重新确认');
        await this.directories(plan.root, plan.directory, prepared.directories, task?.signal);
        const scan = await readDirectFiles(plan.directory, prepared.extensions, task?.signal);
        if (scan.warnings.length) throw new Error('目录读取不完整，请刷新后重新确认');
        const ownership = matchSidecars(scan.files, prepared.extensions);
        const byPath = new Map(scan.files.map(file => [file.path, file]));
        const retained = new Map<string, FileDescriptor>();
        for (const group of plan.groups) {
          task?.signal.throwIfAborted();
          const current = byPath.get(group.file.path);
          if (!current || !sameFile(group.file, current) || !sameFiles(group.sidecars, ownership.attached.get(group.file.path) ?? [])) throw new Error('文件或附属归属已变化，请刷新后重新确认');
          for (const file of ownership.ambiguous.get(group.file.path) ?? []) retained.set(file.path, file);
        }
        if (!sameFiles(plan.retainedSidecars, [...retained.values()])) throw new Error('附属归属已变化，请刷新后重新确认');
        if (await this.deps.undoImpact(allFiles.map(file => file.path)) !== prepared.undoImpact) throw new Error('最近归类撤销记录已变化，请重新确认');
      } catch (error) {
        if (!task?.signal.aborted) throw error;
        result.stopped = true; return await finish();
      }
      if (task?.signal.aborted) { result.stopped = true; return await finish(); }
      if (generation !== this.generation) throw new Error('浏览清理授权已失效，请重新确认');
      let completed = 0;
      for (const group of plan.groups) {
        if (task?.signal.aborted || generation !== this.generation) { result.stopped = true; break; }
        task?.report({ stage: 'cleaning', completed, total: plan.groups.length, currentPath: group.file.path });
        try { this.deps.beforeRemove(new Set([group.file.path, ...group.sidecars.map(file => file.path)])); }
        catch (error) { result.failures.push({ path: group.file.path, reason: error instanceof Error ? error.message : String(error) }); completed += 1; continue; }
        let subjectRemoved = false;
        for (const file of [group.file, ...group.sidecars]) {
          // Finish only the frozen current group after its subject has been removed.
          if (!subjectRemoved && (task?.signal.aborted || generation !== this.generation)) { result.stopped = true; break; }
          try {
            await this.directories(plan.root, plan.directory, prepared.directories);
            const stats = await assertRealFile(file.path);
            if (!identitiesEqual(file.identity, identityFromStats(stats)) || file.ctimeMs !== stats.ctimeMs) throw new Error('文件身份已变化，已保留该文件');
            if (!subjectRemoved && (task?.signal.aborted || generation !== this.generation)) { result.stopped = true; break; }
            await trash(file.path);
            result.removedPaths.push(file.path);
            if (file === group.file) subjectRemoved = true;
          } catch (error) {
            result.failures.push({ path: file.path, reason: `未成功移入回收站：${error instanceof Error ? error.message : String(error)}` });
            if (file === group.file) break;
          }
        }
        completed += 1;
        task?.report({ stage: 'cleaning', completed, total: plan.groups.length, currentPath: group.file.path });
      }
      if (result.removedPaths.length) {
        this.deps.removed();
        try {
          await this.directories(plan.root, plan.directory, prepared.directories);
          result.listing = await listDirectory(plan.directory, prepared.extensions, task?.signal);
        } catch (error) { result.refreshError = `清理结果已保留，但目录刷新未完成：${error instanceof Error ? error.message : String(error)}`; }
      }
      if (task?.signal.aborted) result.stopped = true;
      return await finish();
    } finally { release(); }
  }
}
