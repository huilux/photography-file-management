import type { PreparationContext } from './preparation';
import { randomUUID } from 'node:crypto';
import { hashFile } from './file-content';
import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FileIdentity,
  ImportIssue,
  ImportPlan,
  ImportPlanEntry,
  ImportPlanRequest,
  ImportSourceFile,
} from '../../shared/contracts';
import { identitiesEqual, identityFromStats, isWithin, naturalCollator } from './filesystem';
import type { ImportSourceSnapshot } from './import-scanner';

export interface ImportPlanDependencies {
  preparation?: PreparationContext;
  hashFile(filePath: string, signal?: AbortSignal, onBytes?: (bytes: number) => void): Promise<string>;
  freeBytes(directory: string): Promise<number>;
  probeHardLinks(directory: string): Promise<boolean>;
  now(): string;
  uuid(): string;
}

export interface ImportPlanValidationDependencies {
  openSource(filePath: string): Promise<FileHandle>;
  accessDirectory(directory: string): Promise<void>;
  freeBytes(directory: string): Promise<number>;
  probeHardLinks(directory: string): Promise<boolean>;
}

interface RootIdentities {
  source: FileIdentity;
  destination: FileIdentity;
}

const rootIdentities = new WeakMap<ImportPlan, RootIdentities>();

const nodeDependencies: ImportPlanDependencies = {
  hashFile,
  freeBytes: async (directory) => {
    const stats = await fs.statfs(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  },
  probeHardLinks,
  now: () => new Date().toISOString(),
  uuid: randomUUID,
};

const nodeValidationDependencies: ImportPlanValidationDependencies = {
  openSource: (filePath) => fs.open(
    filePath,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ),
  accessDirectory: (directory) => fs.access(
    directory,
    constants.W_OK | constants.X_OK,
  ),
  freeBytes: nodeDependencies.freeBytes,
  probeHardLinks,
};

export async function probeHardLinks(directory: string): Promise<boolean> {
  const token = randomUUID();
  const source = path.join(directory, `.photography-import-probe-${token}`);
  const target = `${source}.link`;
  try {
    await fs.writeFile(source, '', { flag: 'wx', mode: 0o600 });
    await fs.link(source, target);
    return true;
  } catch {
    return false;
  } finally {
    await fs.rm(target, { force: true });
    await fs.rm(source, { force: true });
  }
}

function issue(
  code: ImportIssue['code'],
  message: string,
  target?: string,
): ImportIssue {
  return { id: randomUUID(), severity: 'blocking', code, message, path: target };
}

function safeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || path.isAbsolute(value)) return false;
  if (path.win32.isAbsolute(value)) return false;
  return value.split(/[\\/]/u).every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function targetFor(destinationRoot: string, relativePath: string): string {
  return path.join(destinationRoot, ...relativePath.split('/'));
}

function freezePlan(plan: ImportPlan): ImportPlan {
  for (const entry of plan.entries) {
    if (entry.targetIdentity) Object.freeze(entry.targetIdentity);
    Object.freeze(entry.identity);
    Object.freeze(entry);
  }
  for (const item of plan.issues) Object.freeze(item);
  Object.freeze(plan.entries);
  Object.freeze(plan.foldersToCreate);
  Object.freeze(plan.issues);
  Object.freeze(plan.summary);
  return Object.freeze(plan);
}

async function realDirectory(directory: string): Promise<Stats | null> {
  try {
    const stats = await fs.lstat(directory);
    return !stats.isSymbolicLink() && stats.isDirectory() ? stats : null;
  } catch {
    return null;
  }
}

async function resolvedRealDirectory(directory: string): Promise<{ path: string; stats: Stats } | null> {
  if (!await realDirectory(directory)) return null;
  try {
    const resolved = await fs.realpath(directory);
    const stats = await realDirectory(resolved);
    return stats ? { path: resolved, stats } : null;
  } catch {
    return null;
  }
}

async function regularFile(filePath: string): Promise<Stats | null> {
  try {
    const stats = await fs.lstat(filePath);
    return !stats.isSymbolicLink() && stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

async function selectedFileIsSafe(sourceRoot: string, file: ImportSourceFile): Promise<boolean> {
  if (!safeRelativePath(file.id) || file.id !== file.relativePath || !safeRelativePath(file.relativePath)) {
    return false;
  }
  const expected = targetFor(sourceRoot, file.relativePath);
  try {
    return await fs.realpath(file.path) === expected && isWithin(sourceRoot, expected);
  } catch {
    return false;
  }
}

async function plannedFolders(destinationRoot: string, entries: readonly ImportPlanEntry[], signal?: AbortSignal): Promise<string[]> {
  const folders = new Set<string>();
  for (const entry of entries) {
    signal?.throwIfAborted();
    if (entry.action !== 'copy') continue;
    let folder = path.dirname(entry.target);
    while (folder !== destinationRoot) {
      signal?.throwIfAborted();
      try {
        await fs.lstat(folder);
      } catch (error) {
        signal?.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') folders.add(folder);
      }
      const parent = path.dirname(folder);
      if (parent === folder || !isWithin(destinationRoot, parent)) break;
      folder = parent;
    }
  }
  return [...folders].sort((left, right) => naturalCollator.compare(left, right));
}

function summaryFor(entries: readonly ImportPlanEntry[], issues: readonly ImportIssue[]): ImportPlan['summary'] {
  const selectedBytes = entries.reduce((total, entry) => total + entry.identity.size, 0);
  const copyEntries = entries.filter((entry) => entry.action === 'copy');
  return {
    selected: entries.length,
    copy: copyEntries.length,
    skipped: entries.filter((entry) => entry.action === 'skip-identical').length,
    conflicts: entries.filter((entry) => entry.action === 'conflict').length,
    blocking: issues.filter((item) => item.severity === 'blocking').length,
    selectedBytes,
    copyBytes: copyEntries.reduce((total, entry) => total + entry.identity.size, 0),
    sourceFolders: new Set(entries.map((entry) => path.dirname(entry.relativePath))).size,
  };
}

export async function buildImportPlan(
  snapshot: ImportSourceSnapshot,
  request: ImportPlanRequest,
  overrides: Partial<ImportPlanDependencies> = {},
): Promise<ImportPlan> {
  const deps = { ...nodeDependencies, ...overrides };
  const task = overrides.preparation;
  task?.signal.throwIfAborted();
  const issues: ImportIssue[] = [];
  const entries: ImportPlanEntry[] = [];
  if (request.verification !== undefined && request.verification !== 'size' && request.verification !== 'sha256') {
    throw new Error('导入校验方式无效');
  }
  const sourceRootIsAbsolute = typeof snapshot.sourceRoot === 'string' && path.isAbsolute(snapshot.sourceRoot);
  const destinationRootIsAbsolute = typeof request.destinationRoot === 'string'
    && path.isAbsolute(request.destinationRoot);
  const sourceInput = sourceRootIsAbsolute ? path.resolve(snapshot.sourceRoot) : '';
  const destinationInput = destinationRootIsAbsolute ? path.resolve(request.destinationRoot) : '';
  const sourceDirectory = sourceRootIsAbsolute ? await resolvedRealDirectory(sourceInput) : null;
  const destinationDirectory = destinationRootIsAbsolute
    ? await resolvedRealDirectory(destinationInput)
    : null;
  const sourceRoot = sourceDirectory?.path ?? sourceInput;
  const destinationRoot = destinationDirectory?.path ?? destinationInput;
  const sourceStats = sourceDirectory?.stats ?? null;
  const destinationStats = destinationDirectory?.stats ?? null;
  const snapshotHasBlockingIssues = snapshot.summary.blocking > 0
    || snapshot.issues.some((item) => item.severity === 'blocking');
  issues.push(...snapshot.issues.map((item) => ({ ...item })));

  if (!sourceStats) issues.push(issue('invalid-path', '来源目录不是可用的绝对真实目录', sourceRoot));
  if (!destinationStats) issues.push(issue('invalid-path', '目标目录不是可用的绝对真实目录', destinationRoot));
  if (sourceRootIsAbsolute && destinationRootIsAbsolute
    && (isWithin(sourceRoot, destinationRoot) || isWithin(destinationRoot, sourceRoot))) {
    issues.push(issue('invalid-path', '来源目录和目标目录不能互相包含', destinationRoot));
  }
  if (request.scanId !== snapshot.id) {
    issues.push(issue('invalid-selection', '选择不属于当前扫描结果'));
  }
  if (!sourceStats || !identitiesEqual(identityFromStats(sourceStats), snapshot.sourceIdentity)) {
    issues.push(issue('changed-since-scan', '来源根目录自扫描后已经变化', sourceRoot));
  }

  const fileIds = Array.isArray(request.selectedFileIds) ? request.selectedFileIds : [];
  for (const [index, fileId] of fileIds.entries()) {
    task?.signal.throwIfAborted();
    task?.report({ stage: 'checking', completed: index, total: fileIds.length, currentPath: fileId });
    if (!safeRelativePath(fileId)) {
      issues.push(issue('invalid-selection', '选择包含不安全的相对路径', String(fileId)));
      continue;
    }
    const file = snapshot.files.get(fileId);
    if (!file || !await selectedFileIsSafe(sourceRoot, file)) {
      issues.push(issue('invalid-selection', '选择不属于扫描快照', fileId));
      continue;
    }

    const target = targetFor(destinationRoot, file.relativePath);
    let action: ImportPlanEntry['action'] = 'blocked';
    let targetIdentity: FileIdentity | undefined;
    const source = targetFor(sourceRoot, file.relativePath);
    const sourceFileStats = await regularFile(source);
    if (!await hasOnlyRealDirectoryComponents(sourceRoot, path.dirname(source))
      || !sourceFileStats || !identitiesEqual(identityFromStats(sourceFileStats), file.identity)) {
      issues.push(issue('changed-since-scan', '来源文件自扫描后已经变化', source));
    } else if (!sourceStats || !destinationStats || !sourceRootIsAbsolute || !destinationRootIsAbsolute
      || isWithin(sourceRoot, destinationRoot) || isWithin(destinationRoot, sourceRoot)
      || request.scanId !== snapshot.id || snapshotHasBlockingIssues) {
      // A blocking root or request failure makes the entry deliberately non-executable.
    } else if (!await hasOnlyRealDirectoryComponents(destinationRoot, path.dirname(target))) {
      issues.push(issue('invalid-path', '目标父目录包含符号链接或非目录项目', path.dirname(target)));
    } else {
      const existing = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!existing) {
        action = 'copy';
      } else if (existing.isSymbolicLink() || !existing.isFile()) {
        action = 'conflict';
        issues.push(issue('target-conflict', '目标路径已被非普通文件占用', target));
      } else {
        targetIdentity = identityFromStats(existing);
        if (existing.size !== sourceFileStats.size) {
          action = 'conflict';
          issues.push(issue('target-conflict', '目标文件大小不同，不能覆盖', target));
        } else {
          let bytesRead = 0;
          const onBytes = (bytes: number) => task?.report({ stage: 'hashing', completed: index, total: fileIds.length, currentPath: source, bytesRead: bytesRead += bytes, totalBytes: sourceFileStats.size * 2 });
          task?.report({ stage: 'hashing', completed: index, total: fileIds.length, currentPath: source, bytesRead: 0, totalBytes: sourceFileStats.size * 2 });
          const hashing = new AbortController();
          const signal = task ? AbortSignal.any([task.signal, hashing.signal]) : hashing.signal;
          const [sourceHash, targetHash] = await Promise.allSettled([source, target].map(async file => {
            try { return await deps.hashFile(file, signal, onBytes); }
            catch (error) { hashing.abort(error); throw error; }
          }));
          if (sourceHash.status === 'rejected') throw sourceHash.reason;
          if (targetHash.status === 'rejected') throw targetHash.reason;
          task?.signal.throwIfAborted();
          const [sourceAfter, targetAfter] = await Promise.all([regularFile(source), regularFile(target)]);
          if (!sourceAfter || !targetAfter || !identitiesEqual(identityFromStats(sourceAfter), file.identity)
            || sourceAfter.ctimeMs !== sourceFileStats.ctimeMs || !identitiesEqual(identityFromStats(targetAfter), targetIdentity)
            || targetAfter.ctimeMs !== existing.ctimeMs) throw new Error('内容比较前后文件已变化，请重新生成复制计划');
          if (sourceHash.value === targetHash.value) {
            action = 'skip-identical';
          } else {
            action = 'conflict';
            issues.push(issue('target-conflict', '目标文件内容不同，不能覆盖', target));
          }
        }
      }
    }
    entries.push({
      id: deps.uuid(),
      fileId: file.id,
      source,
      relativePath: file.relativePath,
      target,
      action,
      identity: { ...file.identity },
      targetIdentity,
    });
  }

  task?.signal.throwIfAborted();
  task?.report({ stage: 'finalizing', completed: fileIds.length, total: fileIds.length });
  entries.sort((left, right) => naturalCollator.compare(left.relativePath, right.relativePath));
  const copyEntries = entries.filter((entry) => entry.action === 'copy');
  const copyBytes = copyEntries
    .reduce((total, entry) => total + entry.identity.size, 0);
  if (copyEntries.length > 0 && destinationStats) {
    if (copyBytes > 0 && await deps.freeBytes(destinationRoot) < copyBytes) {
      issues.push(issue('insufficient-space', '目标文件系统可用空间不足', destinationRoot));
    }
    task?.signal.throwIfAborted();
    if (!await deps.probeHardLinks(destinationRoot)) {
      issues.push(issue('hardlink-unsupported', '目标文件系统不支持所需的硬链接操作', destinationRoot));
    }
  }
  const finalDestinationStats = destinationStats ? await realDirectory(destinationRoot) : null;
  if (destinationStats && !finalDestinationStats) {
    issues.push(issue('invalid-path', '目标目录在计划检查期间已经变化', destinationRoot));
  }

  const plan = freezePlan({
    id: deps.uuid(),
    scanId: request.scanId,
    sourceRoot,
    destinationRoot,
    createdAt: deps.now(),
    verification: request.verification ?? 'size',
    entries,
    foldersToCreate: await plannedFolders(destinationRoot, entries, task?.signal),
    issues,
    summary: summaryFor(entries, issues),
  });
  task?.signal.throwIfAborted();
  if (sourceStats && finalDestinationStats) {
    rootIdentities.set(plan, {
      source: identityFromStats(sourceStats),
      destination: identityFromStats(finalDestinationStats),
    });
  }
  return plan;
}

async function hasOnlyRealDirectoryComponents(root: string, target: string): Promise<boolean> {
  if (!isWithin(root, target)) return false;
  let current = root;
  const relative = path.relative(root, target);
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const stats = await fs.lstat(current);
      if (stats.isSymbolicLink() || !stats.isDirectory()) return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
      return false;
    }
  }
  return true;
}

async function nearestExistingDirectory(
  root: string,
  target: string,
): Promise<{ path: string; stats: Stats } | null> {
  if (!isWithin(root, target)) return null;
  let current = path.resolve(target);
  while (isWithin(root, current)) {
    try {
      const stats = await fs.lstat(current);
      if (stats.isSymbolicLink() || !stats.isDirectory()) return null;
      return { path: current, stats };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    }
    if (current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export async function validateImportPlan(
  plan: ImportPlan,
  overrides: Partial<ImportPlanValidationDependencies> = {},
): Promise<ImportIssue[]> {
  const deps = { ...nodeValidationDependencies, ...overrides };
  const issues: ImportIssue[] = [];
  const writableParents = new Set<string>();
  const targetFilesystems = new Map<number, { directory: string; bytes: number }>();
  const sourceInput = path.resolve(plan.sourceRoot);
  const destinationInput = path.resolve(plan.destinationRoot);
  const sourceDirectory = await resolvedRealDirectory(sourceInput);
  const destinationDirectory = await resolvedRealDirectory(destinationInput);
  const sourceRoot = sourceDirectory?.path ?? sourceInput;
  const destinationRoot = destinationDirectory?.path ?? destinationInput;
  const expectedRoots = rootIdentities.get(plan);
  const sourceRootStats = sourceDirectory?.stats ?? null;
  const destinationRootStats = destinationDirectory?.stats ?? null;
  if (!sourceRootStats || !destinationRootStats
    || !expectedRoots
    || !identitiesEqual(identityFromStats(sourceRootStats), expectedRoots.source)
    || !identitiesEqual(identityFromStats(destinationRootStats), expectedRoots.destination)
    || isWithin(sourceRoot, destinationRoot)
    || isWithin(destinationRoot, sourceRoot)) {
    issues.push(issue('changed-since-plan', '来源或目标根目录自生成计划后已经变化'));
  }

  for (const entry of plan.entries) {
    const expectedSource = targetFor(sourceRoot, entry.relativePath);
    if (path.resolve(entry.source) !== expectedSource || !safeRelativePath(entry.relativePath)) {
      issues.push(issue('changed-since-plan', '来源文件不在计划的相对路径内', entry.source));
      continue;
    }
    if (!await hasOnlyRealDirectoryComponents(sourceRoot, path.dirname(entry.source))) {
      issues.push(issue('changed-since-plan', '来源父目录已变化或包含符号链接', entry.source));
      continue;
    }
    let sourceReadable = false;
    try {
      const sourceHandle = await deps.openSource(entry.source);
      try {
        const sourceStats = await sourceHandle.stat();
        sourceReadable = sourceStats.isFile()
          && identitiesEqual(identityFromStats(sourceStats), entry.identity);
      } finally {
        await sourceHandle.close();
      }
    } catch {
      sourceReadable = false;
    }
    if (!sourceReadable) {
      issues.push(issue('changed-since-plan', '来源文件自生成计划后已经变化', entry.source));
    }

    if (!isWithin(destinationRoot, entry.target)
      || path.resolve(entry.target) !== targetFor(destinationRoot, entry.relativePath)
      || !await hasOnlyRealDirectoryComponents(destinationRoot, path.dirname(entry.target))) {
      issues.push(issue('changed-since-plan', '目标父目录已变化或包含符号链接', entry.target));
      continue;
    }
    if (entry.action === 'copy') {
      try {
        await fs.lstat(entry.target);
        issues.push(issue('changed-since-plan', '计划复制目标已被占用', entry.target));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          issues.push(issue('changed-since-plan', '无法重新检查计划复制目标', entry.target));
        }
      }
      const existingParent = await nearestExistingDirectory(
        destinationRoot,
        path.dirname(entry.target),
      );
      if (!existingParent) {
        issues.push(issue('unwritable-target', '无法找到可用的目标父目录', path.dirname(entry.target)));
      } else {
        writableParents.add(existingParent.path);
        const device = Number(existingParent.stats.dev);
        const group = targetFilesystems.get(device);
        if (group) group.bytes += entry.identity.size;
        else targetFilesystems.set(device, {
          directory: existingParent.path,
          bytes: entry.identity.size,
        });
      }
    } else if (entry.action === 'skip-identical') {
      const targetStats = await regularFile(entry.target);
      if (!targetStats || !entry.targetIdentity
        || !identitiesEqual(identityFromStats(targetStats), entry.targetIdentity)) {
        issues.push(issue('changed-since-plan', '计划跳过的目标文件已变化', entry.target));
      }
    }
  }

  const inaccessibleParents = new Set<string>();
  for (const directory of writableParents) {
    try {
      await deps.accessDirectory(directory);
    } catch {
      inaccessibleParents.add(directory);
      issues.push(issue('unwritable-target', '目标父目录不可写', directory));
    }
  }
  for (const filesystem of targetFilesystems.values()) {
    if (inaccessibleParents.has(filesystem.directory)) continue;
    try {
      if (filesystem.bytes > 0 && await deps.freeBytes(filesystem.directory) < filesystem.bytes) {
        issues.push(issue('insufficient-space', '目标文件系统可用空间不足', filesystem.directory));
      }
    } catch {
      issues.push(issue('insufficient-space', '无法重新确认目标文件系统可用空间', filesystem.directory));
    }
    try {
      if (!await deps.probeHardLinks(filesystem.directory)) {
        issues.push(issue('hardlink-unsupported', '目标文件系统不支持所需的硬链接操作', filesystem.directory));
      }
    } catch {
      issues.push(issue('hardlink-unsupported', '无法重新确认目标文件系统的硬链接能力', filesystem.directory));
    }
  }
  return issues;
}
