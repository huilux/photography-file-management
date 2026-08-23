# 可挂载介质素材导入 Implementation Plan

日期：2026-08-24

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增独立“素材导入”工作区，让用户从任意已挂载目录递归挑选文件，并安全复制到电脑端拍摄批次目录。

**Architecture:** 渲染器只维护目录选择、文件勾选、计划检查与进度展示；主进程通过独立扫描器、计划构建器、流式复制执行器和恢复存储访问文件系统。素材导入与导入归类不共享执行语义，只通过全局文件操作锁互斥，并在完成页以显式导航交接本地批次目录。

**Tech Stack:** Node.js 22.17.1、Electron 42、TypeScript 7、React 19、Zod 4、Vitest 2、Node `fs/promises`、`crypto` 与流 API

**Spec:** `docs/superpowers/specs/2026-08-23-mounted-media-import-design.md`

## Global Constraints

- 首版只正式支持 Linux 和 Electron 目录选择器可访问的普通文件系统路径。
- 来源目录及其后代始终只读；不得删除、移动、重命名或写入来源。
- 只复制选中文件；保留相对目录和源文件修改时间，不复制空目录。
- 目标存在时不得覆盖或自动改名；同大小目标仅按需计算双方 SHA-256。
- 新复制文件只校验写入成功和大小，不执行例行 SHA-256。
- 半成品使用目标父目录内的隐藏临时名称；正式目标通过同目录硬链接排他发布。
- 失败或停止保留成功项，只清理能够证明属于当前任务的半成品。
- 素材导入与导入归类拥有独立服务、计划和恢复记录。
- 单次稳定处理目标为最多 20,000 个文件、200 GB；内存不得随总字节数增长。
- 不新增运行时依赖；虚拟列表、选择索引和复制协议使用现有 React 与 Node 能力实现。
- 每个任务结束时运行该任务的定向测试和 `npm run typecheck`，文档任务结束时运行完整验证。

## File Structure

### New main-process files

- `src/main/services/file-operation-lock.ts`：协调素材导入复制与导入归类移动的全局互斥，不包含文件操作逻辑。
- `src/main/services/import-scanner.ts`：递归扫描来源、分批发出文件事件并保留主进程扫描快照。
- `src/main/services/import-plan.ts`：验证来源/目标、映射相对路径、按需哈希、空间与硬链接探测、生成及复核计划。
- `src/main/services/import-recovery.ts`：定义、读取、原子更新和清理素材导入恢复记录。
- `src/main/services/import-executor.ts`：固定内存流式复制、停止、排他发布、进度与失败收尾。
- `src/main/services/import-service.ts`：编排扫描、计划、执行和恢复；保存一次性扫描与计划句柄。

### New renderer files

- `src/renderer/lib/import-selection.ts`：构建格式/文件夹选择索引并计算三态、数量和字节数。
- `src/renderer/lib/import-gallery.ts`：把分组文件转换为固定高度虚拟行并计算可见窗口。
- `src/renderer/components/import/ImportPathStep.tsx`：来源与目标选择、隐藏项目开关和扫描启动。
- `src/renderer/components/import/ImportSelectionStep.tsx`：格式选择、文件夹树、虚拟图库与选择汇总。
- `src/renderer/components/import/ImportPreview.tsx`：图片、RAW、视频海报帧和通用文件快速预览。
- `src/renderer/components/import/ImportPlanStep.tsx`：复制计划汇总、目录树、问题筛选和最终确认。
- `src/renderer/components/import/ImportExecutionStep.tsx`：复制进度、停止和完成结果。
- `src/renderer/components/import/VirtualFolderGallery.tsx`：仅挂载可见分组行的滚动容器。
- `src/renderer/screens/ImportWorkspace.tsx`：四步状态机和 IPC 生命周期。
- `src/renderer/screens/ImportRecoveryWorkspace.tsx`：启动恢复、清理半成品和不明确状态。

### New tests

- `tests/import-contracts.test.ts`
- `tests/import-scanner.test.ts`
- `tests/import-plan.test.ts`
- `tests/file-operation-lock.test.ts`
- `tests/import-service.test.ts`
- `tests/import-executor.test.ts`
- `tests/import-recovery.test.ts`
- `tests/import-selection.test.ts`
- `tests/import-gallery.test.tsx`
- `tests/import-workspace.test.tsx`
- `tests/import-performance.test.ts`

### Existing files to modify

- `src/shared/contracts.ts`：素材导入领域类型、偏好和预加载 API。
- `src/shared/ipc-channels.ts`：素材导入扫描、计划、执行、恢复和进度频道。
- `src/main/validation.ts`：所有素材导入 IPC 输入模式。
- `src/main/services/preferences.ts`：素材导入目录选择器起点和隐藏项目偏好。
- `src/main/services/classification.ts`：接入共享文件操作锁，不改变移动与回滚语义。
- `src/main/ipc.ts`：注册素材导入处理器并转发事件。
- `src/main/index.ts`：组装共享锁、素材导入服务、恢复和关闭窗口保护。
- `src/preload/index.ts`：暴露窄化素材导入 API 和事件退订函数。
- `src/renderer/App.tsx`：新增导航、启动恢复分流和归类目录交接。
- `src/renderer/screens/ClassificationWorkspace.tsx`：接受一次性的预填导入目录。
- `src/renderer/styles.css`：新增素材导入布局、三态选择、虚拟图库、计划和进度样式。
- `README.md`、`CONTEXT.md`、`docs/v1-functional-specification.md`、`docs/gui-information-architecture.md`：同步功能和领域边界。
- `docs/adr/0007-separate-mounted-media-import.md`：记录独立计划化复制决策。

---

### Task 1: Define import contracts, preferences, and validation

**Files:**
- Modify: `src/shared/contracts.ts`
- Modify: `src/main/services/preferences.ts`
- Modify: `src/main/validation.ts`
- Create: `tests/import-contracts.test.ts`

**Interfaces:**
- Produces: `ImportScanStartRequest`, `ImportScanStarted`, `ImportScanEvent`, `ImportSourceFile`, `ImportSourceFolderNode`, `ImportPlanRequest`, `ImportPlan`, `ImportProgress`, `ImportExecutionResult`, `ImportRecoverySummary`, `ImportRecoveryResult`.
- Produces: `AppPreferences.importer` and `PreferencesPatch.importer`.
- Produces: `importScanStartSchema`, `importScanCancelSchema`, `importPlanRequestSchema`, and UUID schemas for plan execution.

- [ ] **Step 1: Write failing contract and preference tests**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { PreferencesStore } from '../src/main/services/preferences';
import {
  importPlanRequestSchema,
  importScanStartSchema,
  parseOrThrow,
} from '../src/main/validation';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('import contracts', () => {
  test('persists importer chooser roots and hidden preference', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-preferences-'));
    roots.push(root);
    const store = new PreferencesStore(root);
    const saved = await store.update({
      lastWorkspace: 'import',
      importer: {
        sourceRoot: '/run/media/ming/LUMIX/DCIM',
        destinationParent: '/photos/inbox',
        includeHidden: true,
      },
    });
    expect(saved.lastWorkspace).toBe('import');
    expect(saved.importer).toEqual({
      sourceRoot: '/run/media/ming/LUMIX/DCIM',
      destinationParent: '/photos/inbox',
      includeHidden: true,
    });
  });

  test('validates absolute scan roots and at most 20000 selected ids', () => {
    expect(() => parseOrThrow(importScanStartSchema, {
      scanId: crypto.randomUUID(),
      sourceRoot: 'DCIM',
      includeHidden: false,
    })).toThrow('必须使用绝对路径');
    expect(() => parseOrThrow(importPlanRequestSchema, {
      scanId: crypto.randomUUID(),
      destinationRoot: '/photos/batch',
      selectedFileIds: Array.from({ length: 20_001 }, (_, index) => `A/${index}.JPG`),
    })).toThrow();
  });
});
```

- [ ] **Step 2: Run the test and confirm the missing importer contracts fail**

Run: `npm test -- tests/import-contracts.test.ts`

Expected: FAIL because `importScanStartSchema`, `importPlanRequestSchema`, and `AppPreferences.importer` do not exist.

- [ ] **Step 3: Add the complete shared domain types**

Add `import` to `WorkspaceId` and add these exact shape families to `src/shared/contracts.ts`:

```ts
export type ImportIssueSeverity = 'notice' | 'blocking';
export type ImportIssueCode =
  | 'symlink-skipped'
  | 'special-file-skipped'
  | 'unreadable-source'
  | 'invalid-path'
  | 'invalid-selection'
  | 'changed-since-scan'
  | 'changed-since-plan'
  | 'target-conflict'
  | 'unwritable-target'
  | 'insufficient-space'
  | 'hardlink-unsupported';

export interface ImportIssue {
  id: string;
  severity: ImportIssueSeverity;
  code: ImportIssueCode;
  message: string;
  path?: string;
}

export interface ImportSourceFile extends FileDescriptor {
  id: string;
  relativePath: string;
  folderRelativePath: string;
}

export interface ImportSourceFolderNode {
  id: string;
  path: string;
  relativePath: string;
  name: string;
  directFileIds: string[];
  totalFileCount: number;
  totalBytes: number;
  extensions: ExtensionCount[];
  children: ImportSourceFolderNode[];
}

export interface ImportScanStartRequest {
  scanId: string;
  sourceRoot: string;
  includeHidden: boolean;
}

export interface ImportScanStarted {
  scanId: string;
  sourceRoot: string;
}

export type ImportScanEvent =
  | { type: 'progress'; scanId: string; files: ImportSourceFile[]; scannedFiles: number; scannedBytes: number; currentPath?: string }
  | { type: 'complete'; scanId: string; sourceRoot: string; folders: ImportSourceFolderNode[]; extensions: ExtensionCount[]; issues: ImportIssue[]; summary: { files: number; bytes: number; blocking: number } }
  | { type: 'cancelled'; scanId: string }
  | { type: 'failed'; scanId: string; issue: ImportIssue };

export interface ImportPlanRequest {
  scanId: string;
  destinationRoot: string;
  selectedFileIds: string[];
}

export interface ImportPlanEntry {
  id: string;
  fileId: string;
  source: string;
  relativePath: string;
  target: string;
  action: 'copy' | 'skip-identical' | 'conflict' | 'blocked';
  identity: FileIdentity;
  targetIdentity?: FileIdentity;
}

export interface ImportPlan {
  id: string;
  scanId: string;
  sourceRoot: string;
  destinationRoot: string;
  createdAt: string;
  entries: ImportPlanEntry[];
  foldersToCreate: string[];
  issues: ImportIssue[];
  summary: { selected: number; copy: number; skipped: number; conflicts: number; blocking: number; selectedBytes: number; copyBytes: number; sourceFolders: number };
}

export interface ImportProgress {
  phase: 'validating' | 'copying' | 'stopping' | 'complete';
  completedFiles: number;
  totalFiles: number;
  copiedBytes: number;
  totalBytes: number;
  currentRelativePath?: string;
  bytesPerSecond?: number;
}

export interface ImportExecutionResult {
  status: 'completed' | 'stopped' | 'blocked' | 'failed';
  copied: number;
  skipped: number;
  failed: number;
  issues: ImportIssue[];
  message: string;
  destinationRoot: string;
}

export interface ImportRecoverySummary {
  required: boolean;
  sourceRoot?: string;
  destinationRoot?: string;
  completedFiles?: number;
  totalFiles?: number;
  updatedAt?: string;
  needsAttention?: boolean;
  paths?: string[];
}

export interface ImportRecoveryResult {
  status: 'cleared' | 'needs-attention';
  message: string;
  summary: ImportRecoverySummary;
}
```

Add `importer: { sourceRoot?: string; destinationParent?: string; includeHidden: boolean }` to preferences with `includeHidden: false` in `DEFAULT_PREFERENCES` and deep merging in `PreferencesStore.get()` and `update()`.

- [ ] **Step 4: Add strict Zod request schemas**

```ts
const importFileIdSchema = z.string().min(1).max(32_768).refine(
  (value) => !path.isAbsolute(value) && !value.split(/[\\/]/u).includes('..'),
  '文件标识必须是安全的相对路径',
);

export const importScanStartSchema = z.object({
  scanId: z.string().uuid(),
  sourceRoot: absolutePathSchema,
  includeHidden: z.boolean(),
}).strict();

export const importScanCancelSchema = z.string().uuid();

export const importPlanRequestSchema = z.object({
  scanId: z.string().uuid(),
  destinationRoot: absolutePathSchema,
  selectedFileIds: z.array(importFileIdSchema).min(1).max(20_000)
    .transform((values) => [...new Set(values)]),
}).strict();

export const importPlanIdSchema = z.string().uuid();
```

Also add `import` to `workspaceSchema` and `importer` to `preferencesPatchSchema`.

- [ ] **Step 5: Run the contract test and typecheck**

Run: `npm test -- tests/import-contracts.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 6: Commit the contracts slice**

```bash
git add src/shared/contracts.ts src/main/services/preferences.ts src/main/validation.ts tests/import-contracts.test.ts
git commit -m "功能：定义素材导入领域合约"
```

### Task 2: Implement cancellable batched source scanning

**Files:**
- Create: `src/main/services/import-scanner.ts`
- Create: `tests/import-scanner.test.ts`

**Interfaces:**
- Consumes: `ImportScanStartRequest`, `ImportScanEvent`, `ImportSourceFile`, `ImportSourceFolderNode`.
- Produces: `ImportSourceSnapshot` and `scanImportSource(request, emit, signal, fsAdapter?)`.

- [ ] **Step 1: Write failing scanner tests**

Create fixtures with root files, nested files, a hidden directory, an unknown extension, an extensionless file and a symlink. Assert batches contain at most 250 files, IDs equal normalized relative paths, global extensions are uppercase, folder totals include descendants, and a pre-aborted signal emits `cancelled`.

```ts
const events: ImportScanEvent[] = [];
const snapshot = await scanImportSource(
  { scanId, sourceRoot: root, includeHidden: false },
  (event) => events.push(event),
  new AbortController().signal,
);

expect([...snapshot.files.keys()]).toEqual([
  '100_PANA/P1001.RW2',
  '100_PANA/P1001.THM',
  'README',
  'TIMELAPSE/0001.PNG',
]);
expect(events.filter((event) => event.type === 'progress').every(
  (event) => event.type !== 'progress' || event.files.length <= 250,
)).toBe(true);
expect(Object.fromEntries(snapshot.extensions.map((item) => [item.extension, item.count]))).toEqual({
  '（无后缀）': 1,
  PNG: 1,
  RW2: 1,
  THM: 1,
});
```

- [ ] **Step 2: Run the scanner tests and confirm they fail**

Run: `npm test -- tests/import-scanner.test.ts`

Expected: FAIL because `scanImportSource` does not exist.

- [ ] **Step 3: Implement the scanner adapter and snapshot**

```ts
export interface ImportSourceSnapshot {
  id: string;
  sourceRoot: string;
  sourceIdentity: FileIdentity;
  createdAt: string;
  files: Map<string, ImportSourceFile>;
  folders: ImportSourceFolderNode[];
  extensions: ExtensionCount[];
  issues: ImportIssue[];
  summary: { files: number; bytes: number; blocking: number };
}

export interface ImportScannerFs {
  lstat(target: string): Promise<Stats>;
  readdir(target: string): Promise<Dirent[]>;
  access(target: string, mode?: number): Promise<void>;
}

export async function scanImportSource(
  request: ImportScanStartRequest,
  emit: (event: ImportScanEvent) => void,
  signal: AbortSignal,
  scannerFs: ImportScannerFs = nodeScannerFs,
): Promise<ImportSourceSnapshot>;
```

Implement a depth-first traversal that checks `signal.aborted` before every directory and entry, sorts each directory's `Dirent[]` with `naturalCollator` before visiting, uses `lstat` rather than following links, calls `access(file, fs.constants.R_OK)` for real files, accumulates a 250-file batch, and flushes the final partial batch. Build each folder node from direct file IDs plus child totals. Sort extension counts with `naturalCollator` before emitting `complete`; the traversal order already makes emitted file batches stable and natural.

Unreadable directories and real files create blocking `unreadable-source` issues. Hidden entries are silently excluded when the switch is off; symlinks and special files create notice issues without traversal.

- [ ] **Step 4: Add cancellation and batch-order tests**

Use an injected `ImportScannerFs` whose `readdir` returns 501 deterministic file entries. Abort from the first progress callback and assert no `complete` event is emitted. Assert normal scanning emits batches of 250, 250 and 1 in natural path order.

- [ ] **Step 5: Run scanner tests and typecheck**

Run: `npm test -- tests/import-scanner.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 6: Commit the scanner**

```bash
git add src/main/services/import-scanner.ts tests/import-scanner.test.ts
git commit -m "功能：递归扫描素材导入来源"
```

### Task 3: Build immutable copy plans with no-overwrite checks

**Files:**
- Create: `src/main/services/import-plan.ts`
- Create: `tests/import-plan.test.ts`

**Interfaces:**
- Consumes: `ImportSourceSnapshot`, `ImportPlanRequest`.
- Produces: `buildImportPlan(snapshot, request, deps?)`, `validateImportPlan(plan)`, `hashFile(path)` and `probeHardLinks(directory)`.

- [ ] **Step 1: Write failing path mapping and conflict tests**

```ts
const plan = await buildImportPlan(snapshot, {
  scanId: snapshot.id,
  destinationRoot: destination,
  selectedFileIds: ['101_PANA/P1000001.RW2'],
});

expect(plan.entries[0]).toMatchObject({
  relativePath: '101_PANA/P1000001.RW2',
  target: path.join(destination, '101_PANA', 'P1000001.RW2'),
  action: 'copy',
});
expect(plan.foldersToCreate).toContain(path.join(destination, '101_PANA'));
```

Add cases for destination inside source, source inside destination, unknown selected ID, source changed after scan, target with different size, target with equal size/equal hash, target with equal size/different hash, insufficient free bytes, and failed hardlink probe.

- [ ] **Step 2: Run plan tests and confirm they fail**

Run: `npm test -- tests/import-plan.test.ts`

Expected: FAIL because `buildImportPlan` is missing.

- [ ] **Step 3: Implement injectable planning dependencies**

```ts
export interface ImportPlanDependencies {
  hashFile(filePath: string): Promise<string>;
  freeBytes(directory: string): Promise<number>;
  probeHardLinks(directory: string): Promise<boolean>;
  now(): string;
  uuid(): string;
}

export async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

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
```

`freeBytes` uses `fs.statfs()` and `Number(stats.bavail) * Number(stats.bsize)`. The plan builder resolves real source and destination roots, rejects either containment direction, validates every selected snapshot identity, derives targets only from safe relative IDs, calls SHA-256 only for an existing same-size regular target, and sorts entries by natural relative path.

- [ ] **Step 4: Implement execution-time plan validation**

`validateImportPlan(plan)` must re-check root identities, all source identities, target absence for `copy`, target identity for `skip-identical`, parent-directory containment and absence of symlink components. Return blocking `changed-since-plan` issues rather than throwing expected filesystem state changes.

- [ ] **Step 5: Run plan tests and typecheck**

Run: `npm test -- tests/import-plan.test.ts && npm run typecheck`

Expected: PASS, including assertions that the injected hash spy is called only for same-size existing targets.

- [ ] **Step 6: Commit the plan builder**

```bash
git add src/main/services/import-plan.ts tests/import-plan.test.ts
git commit -m "功能：生成安全素材复制计划"
```

### Task 4: Add a shared global file-operation lock

**Files:**
- Create: `src/main/services/file-operation-lock.ts`
- Modify: `src/main/services/classification.ts`
- Create: `tests/file-operation-lock.test.ts`

**Interfaces:**
- Produces: `FileOperationLock.acquire(owner): (() => void) | null`, `FileOperationLock.currentOwner`, and `FileOperationOwner = 'classification' | 'import'`.
- Classification constructor becomes `new ClassificationService(storageDirectory, operationLock?)`.

- [ ] **Step 1: Write failing lock tests**

```ts
test('allows one owner and releases exactly once', () => {
  const lock = new FileOperationLock();
  const release = lock.acquire('import');
  expect(release).toBeTypeOf('function');
  expect(lock.acquire('classification')).toBeNull();
  release?.();
  release?.();
  expect(lock.acquire('classification')).toBeTypeOf('function');
});
```

Also pre-acquire the lock as `import`, create a normal classification plan, call `executePlan`, and assert status `blocked`, zero moved files, and unchanged sources.

- [ ] **Step 2: Run the lock tests and confirm they fail**

Run: `npm test -- tests/file-operation-lock.test.ts`

Expected: FAIL because `FileOperationLock` does not exist.

- [ ] **Step 3: Implement the lock and inject it into classification**

```ts
export type FileOperationOwner = 'classification' | 'import';

export class FileOperationLock {
  private owner: FileOperationOwner | null = null;

  get currentOwner(): FileOperationOwner | null {
    return this.owner;
  }

  acquire(owner: FileOperationOwner): (() => void) | null {
    if (this.owner) return null;
    this.owner = owner;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.owner === owner) this.owner = null;
    };
  }
}
```

Acquire `classification` at the beginning of `executeMoves()` after the local `running` guard and release it in `finally`. Keep all existing rollback behavior unchanged. Default the constructor parameter to a new lock so existing unit tests remain isolated; the application will inject one shared instance in Task 5.

- [ ] **Step 4: Run the lock test, classification tests, and typecheck**

Run: `npm test -- tests/file-operation-lock.test.ts tests/services.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 5: Commit the lock integration**

```bash
git add src/main/services/file-operation-lock.ts src/main/services/classification.ts tests/file-operation-lock.test.ts
git commit -m "安全：互斥素材复制与归类移动"
```

### Task 5: Orchestrate scans and plans through IPC

**Files:**
- Create: `src/main/services/import-service.ts`
- Modify: `src/shared/contracts.ts`
- Modify: `src/shared/ipc-channels.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/main/index.ts`
- Modify: `src/preload/index.ts`
- Create: `tests/import-service.test.ts`

**Interfaces:**
- Produces: `ImportService.startScan`, `cancelScan`, `createPlan`, `setScanListener`, and `clearPreparedState`.
- Produces renderer API: `startImportScan`, `cancelImportScan`, `createImportPlan`, and `onImportScanEvent`.

- [ ] **Step 1: Write failing orchestration tests**

Start a scan, collect events until `complete`, and assert `createPlan` accepts only the completed active `scanId`. Start a second scan and assert the first snapshot is invalidated. Cancel an active scan and assert a `cancelled` event and no retained snapshot.

```ts
const service = new ImportService(storage, lock);
const events: ImportScanEvent[] = [];
service.setScanListener((event) => events.push(event));
const started = await service.startScan({
  scanId: crypto.randomUUID(),
  sourceRoot: source,
  includeHidden: false,
});
await service.waitForScanForTests(started.scanId);
expect(events.at(-1)).toMatchObject({ type: 'complete', scanId: started.scanId });
const plan = await service.createPlan({
  scanId: started.scanId,
  destinationRoot: destination,
  selectedFileIds: ['A/photo.JPG'],
});
expect(plan.summary.copy).toBe(1);
```

Keep `waitForScanForTests` as a public test helper returning the internally tracked promise; production IPC never calls it.

- [ ] **Step 2: Run the service tests and confirm they fail**

Run: `npm test -- tests/import-service.test.ts`

Expected: FAIL because `ImportService` is missing.

- [ ] **Step 3: Implement scan and plan orchestration**

`ImportService` owns one `AbortController`, one scan promise, one completed `ImportSourceSnapshot`, one prepared `ImportPlan`, and listener callbacks. `startScan` cancels and clears prior state, creates a UUID, starts `scanImportSource` without awaiting completion, and returns `{ scanId, sourceRoot }`. `createPlan` rejects stale IDs and snapshots with blocking errors and stores only the newest plan.

```ts
startScan(request: ImportScanStartRequest): ImportScanStarted {
  this.cancelActiveScan();
  this.snapshot = null;
  this.plan = null;
  const scanId = request.scanId;
  const controller = new AbortController();
  this.scanController = controller;
  this.scanPromise = scanImportSource(
    request,
    (event) => this.scanListener?.(event),
    controller.signal,
  ).then((snapshot) => {
    if (this.scanController === controller) this.snapshot = snapshot;
  }).catch((error: unknown) => {
    if (controller.signal.aborted) return;
    this.scanListener?.({
      type: 'failed',
      scanId,
      issue: {
        id: randomUUID(),
        severity: 'blocking',
        code: 'unreadable-source',
        message: error instanceof Error ? error.message : String(error),
      },
    });
  });
  return { scanId, sourceRoot: path.resolve(request.sourceRoot) };
}
```

- [ ] **Step 4: Add IPC channels, handlers, preload methods, and application assembly**

Add channels `import:scan-start`, `import:scan-cancel`, `import:scan-event`, and `import:plan`. Validate every handler with Task 1 schemas. Forward scan events using the same guarded `window.webContents.send` pattern as classification progress.

Create one `FileOperationLock` in `src/main/index.ts`, inject it into both `ClassificationService` and `ImportService`, and add `importer` to `IpcServices`.

Add these exact methods to `PhotographyApi` and the preload object:

```ts
startImportScan(request: ImportScanStartRequest): Promise<ImportScanStarted>;
cancelImportScan(scanId: string): Promise<void>;
createImportPlan(request: ImportPlanRequest): Promise<ImportPlan>;
onImportScanEvent(listener: (event: ImportScanEvent) => void): () => void;
```

The renderer creates `scanId = crypto.randomUUID()` and stores it before invoking `startImportScan`. This removes the race where a very small scan could emit its first batch before the renderer knows which scan is active. The main process still validates the UUID, owns the snapshot associated with it, and rejects stale IDs.

- [ ] **Step 5: Run service tests and typecheck**

Run: `npm test -- tests/import-service.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 6: Commit the IPC slice**

```bash
git add src/main/services/import-service.ts src/shared/contracts.ts src/shared/ipc-channels.ts src/main/ipc.ts src/main/index.ts src/preload/index.ts tests/import-service.test.ts
git commit -m "功能：接入素材扫描与复制计划接口"
```

### Task 6: Implement journaled streaming copy and recovery

**Files:**
- Create: `src/main/services/import-recovery.ts`
- Create: `src/main/services/import-executor.ts`
- Modify: `src/main/services/import-service.ts`
- Modify: `src/shared/contracts.ts`
- Modify: `src/shared/ipc-channels.ts`
- Modify: `src/main/validation.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`
- Create: `tests/import-executor.test.ts`
- Create: `tests/import-recovery.test.ts`

**Interfaces:**
- Produces: `ImportExecutor.execute(plan)`, `requestStop()`, `isRunning`, `getRecoverySummary()`, `recover()`, `discardRecovery()`, the fixed-memory `copyChunks()` helper, and `createProgressThrottler(intervalMs, nowMs, emit)`.
- Produces renderer API: `executeImport`, `stopImport`, `getImportRecoverySummary`, `recoverImport`, `discardImportRecovery`, and `onImportProgress`.

- [ ] **Step 1: Write failing successful-copy tests**

Create nested source fixtures and a prepared plan. Execute it and assert target contents, relative structure, modification time within the filesystem timestamp precision, zero source mutations, no `.partial` files, no recovery file, and one progress completion event.

```ts
const before = await fs.lstat(sourceFile);
const result = await executor.execute(plan);
const target = path.join(destination, 'TIMELAPSE', '0001.PNG');
expect(result).toMatchObject({ status: 'completed', copied: 1, skipped: 0 });
await expect(fs.readFile(target, 'utf8')).resolves.toBe('frame');
await expect(fs.readFile(sourceFile, 'utf8')).resolves.toBe('frame');
expect(Math.abs((await fs.lstat(target)).mtimeMs - before.mtimeMs)).toBeLessThan(2_000);
expect((await fs.readdir(path.dirname(target))).some((name) => name.endsWith('.partial'))).toBe(false);
```

- [ ] **Step 2: Write failing stop and failure tests**

Inject an `afterChunk` test hook. Stop during the second file and assert the first final target stays, the second final target never appears, the current temporary file is removed, and status is `stopped`. Inject an `ENOSPC` write failure and assert the same retention rule. Pre-acquire the global lock as `classification` and assert import execution is blocked before creating directories.

- [ ] **Step 3: Run executor tests and confirm they fail**

Run: `npm test -- tests/import-executor.test.ts`

Expected: FAIL because `ImportExecutor` is missing.

- [ ] **Step 4: Implement atomic recovery records**

Use two versioned, Zod-validated files in `import-recovery.ts`: write the immutable plan once to `import-recovery-plan.json`, then atomically replace only the small checkpoint after each state transition. This prevents a 20,000-entry plan from being serialized again after every file.

```ts
export interface ImportRecoveryCheckpoint {
  version: 1;
  planId: string;
  sourceRoot: string;
  destinationRoot: string;
  createdAt: string;
  updatedAt: string;
  completedCopyCount: number;
  totalCopyCount: number;
  createdFolders: string[];
  current: { copyIndex: number; entryId: string; temporaryPath: string; target: string } | null;
  phase: 'copying' | 'stopping' | 'needs-attention';
}
```

`ImportRecoveryStore.start(plan)` writes the immutable plan first and then the initial checkpoint. Use `writeJsonAtomic` on the checkpoint before creating the current temporary file and after every state transition. Because copy entries execute in plan order, `completedCopyCount` identifies the completed prefix without an ever-growing ID array. Recovery cleanup may unlink a temporary file only when its path is inside `destinationRoot`, its basename starts with `.photography-import-`, and it matches the recorded path. If both temporary and final names exist with the same device and inode, unlink only the temporary name and advance `completedCopyCount`. Never unlink a formal target. Successful completion, normal stopped cleanup, successful recovery, and explicit record discard remove both recovery files; discard never removes a temporary or final material file.

- [ ] **Step 5: Implement fixed-memory copy and exclusive publication**

```ts
export class ImportStoppedError extends Error {}

export interface ImportExecutorDependencies {
  now(): string;
  nowMs(): number;
  uuid(): string;
  writeChunk?(handle: FileHandle, buffer: Buffer): Promise<void>;
  afterChunk?(entry: ImportPlanEntry, copiedBytes: number): Promise<void>;
}

export async function copyChunks(
  source: AsyncIterable<Buffer>,
  write: (buffer: Buffer) => Promise<void>,
  onBytes: (copiedBytes: number) => void | Promise<void>,
  shouldStop: () => boolean,
): Promise<number> {
  let copiedBytes = 0;
  for await (const buffer of source) {
    if (shouldStop()) throw new ImportStoppedError();
    await write(buffer);
    copiedBytes += buffer.byteLength;
    await onBytes(copiedBytes);
  }
  return copiedBytes;
}

export function createProgressThrottler(
  intervalMs: number,
  nowMs: () => number,
  emit: (copiedBytes: number) => void,
): (copiedBytes: number) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (copiedBytes) => {
    const current = nowMs();
    if (current - last < intervalMs) return;
    last = current;
    emit(copiedBytes);
  };
}

export async function writeFully(handle: FileHandle, buffer: Buffer): Promise<void> {
  let offset = 0;
  while (offset < buffer.byteLength) {
    const result = await handle.write(buffer, offset, buffer.byteLength - offset);
    if (result.bytesWritten === 0) throw new Error('目标文件写入停滞');
    offset += result.bytesWritten;
  }
}

const throttled = createProgressThrottler(
  100,
  this.dependencies.nowMs,
  (copiedBytes) => this.emitCopyProgress(entry.relativePath, copiedBytes),
);
const copiedBytes = await copyChunks(
  createReadStream(entry.source, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>,
  (buffer) => (this.dependencies.writeChunk ?? writeFully)(handle, buffer),
  async (total) => {
    throttled(total);
    await this.dependencies.afterChunk?.(entry, total);
  },
  () => this.stopRequested,
);
await handle.close();
const written = await fs.lstat(temporaryPath);
if (written.size !== entry.identity.size) throw new Error('复制后文件大小不一致');
await fs.utimes(temporaryPath, new Date(), new Date(entry.identity.mtimeMs));
await fs.link(temporaryPath, entry.target);
checkpoint.completedCopyCount = copyIndex + 1;
await recoveryStore.writeCheckpoint(checkpoint);
await fs.unlink(temporaryPath);
checkpoint.current = null;
await recoveryStore.writeCheckpoint(checkpoint);
```

Before the loop, acquire the `import` lock, call `validateImportPlan`, derive `copyEntries = plan.entries.filter((entry) => entry.action === 'copy')`, and iterate them with `for (const [copyIndex, entry] of copyEntries.entries())`. Implement `copyChunks(source, write, onBytes)` as the one-chunk-at-a-time helper used by the file loop and the performance test. Implement `createProgressThrottler` with an injectable monotonic clock; it emits at most once per 100 ms while explicit phase transitions bypass it. On expected stop or filesystem failure, close the handle, remove the current verified temporary path, remove only empty directories created by this execution, retain completed targets, and return a structured result.

- [ ] **Step 6: Write and pass recovery tests**

Cover temporary-only crash state, temporary-plus-final hardlink state, missing source, ambiguous temporary identity, recovery record discard, and completed target retention.

Run: `npm test -- tests/import-executor.test.ts tests/import-recovery.test.ts`

Expected: PASS.

- [ ] **Step 7: Wire execution and recovery IPC**

Add channels for execute, stop, progress, recovery summary, recovery cleanup and recovery discard. Add matching validated handlers and preload methods. `ImportService` delegates to one executor and clears prepared scan/plan after complete or stopped execution.

Add these exact methods to `PhotographyApi` and the preload object:

```ts
executeImport(planId: string): Promise<ImportExecutionResult>;
stopImport(): Promise<void>;
getImportRecoverySummary(): Promise<ImportRecoverySummary>;
recoverImport(): Promise<ImportRecoveryResult>;
discardImportRecovery(): Promise<void>;
onImportProgress(listener: (progress: ImportProgress) => void): () => void;
```

- [ ] **Step 8: Run import service tests, typecheck, and commit**

Run: `npm test -- tests/import-service.test.ts tests/import-executor.test.ts tests/import-recovery.test.ts && npm run typecheck`

Expected: PASS.

```bash
git add src/main/services/import-recovery.ts src/main/services/import-executor.ts src/main/services/import-service.ts src/shared/contracts.ts src/shared/ipc-channels.ts src/main/validation.ts src/main/ipc.ts src/preload/index.ts tests/import-executor.test.ts tests/import-recovery.test.ts
git commit -m "安全：实现可恢复的素材流式复制"
```

### Task 7: Build indexed selection and virtual gallery models

**Files:**
- Create: `src/renderer/lib/import-selection.ts`
- Create: `src/renderer/lib/import-gallery.ts`
- Create: `tests/import-selection.test.ts`
- Create: `tests/import-gallery.test.tsx`

**Interfaces:**
- Produces: `createImportSelectionIndex(files, folders)`, `setSelected`, `selectionState`, `selectionSummary`.
- Produces: `buildGalleryRows(files, folders, columns)` and `visibleGalleryRows(rows, scrollTop, viewportHeight, overscan)`.

- [ ] **Step 1: Write failing three-level selection tests**

```ts
const index = createImportSelectionIndex(files, folders);
let selected = new Set<string>();
selected = setSelected(selected, index.byExtension.get('MP4') ?? [], true);
expect([...selected]).toEqual(['A/one.MP4', 'B/two.MP4']);
selected = setSelected(selected, index.byFolderSubtree.get('A') ?? [], true);
expect(selectionState(selected, index.byFolderSubtree.get('A') ?? [])).toBe('all');
selected = setSelected(selected, ['A/one.MP4'], false);
expect(selectionState(selected, index.byFolderSubtree.get('A') ?? [])).toBe('partial');
expect(selectionSummary(selected, index.filesById)).toEqual({ files: 2, bytes: 30 });
```

Assert a parent folder index includes direct files and every descendant file. Assert same-stem RAW/JPG IDs remain independent.

- [ ] **Step 2: Write failing virtual row tests**

Build three folder groups at four columns. Assert each folder receives a fixed-height header row and the correct number of file rows. For a 600 px viewport, assert returned rows intersect only the viewport plus overscan and preserve absolute `top` offsets.

- [ ] **Step 3: Run model tests and confirm they fail**

Run: `npm test -- tests/import-selection.test.ts tests/import-gallery.test.tsx`

Expected: FAIL because both model modules are missing.

- [ ] **Step 4: Implement immutable indexed selection**

```ts
export type SelectionState = 'none' | 'partial' | 'all';

export function setSelected(
  current: ReadonlySet<string>,
  ids: readonly string[],
  checked: boolean,
): Set<string> {
  const next = new Set(current);
  for (const id of ids) checked ? next.add(id) : next.delete(id);
  return next;
}

export function selectionState(current: ReadonlySet<string>, ids: readonly string[]): SelectionState {
  if (ids.length === 0) return 'none';
  let count = 0;
  for (const id of ids) if (current.has(id)) count += 1;
  return count === 0 ? 'none' : count === ids.length ? 'all' : 'partial';
}
```

Build extension arrays in natural file order. Build each folder-subtree array recursively from its `directFileIds` and children. Never infer groups from stems.

- [ ] **Step 5: Implement fixed-height virtual rows**

Use row unions with exact heights: folder header `42`, file row `thumbSize + 44`, and group gap `16`. Precompute cumulative offsets once per files/folders/column-count change. Find the start and end row with binary search; return only intersecting rows plus two viewport heights of overscan.

- [ ] **Step 6: Run model tests and typecheck**

Run: `npm test -- tests/import-selection.test.ts tests/import-gallery.test.tsx && npm run typecheck`

Expected: PASS.

- [ ] **Step 7: Commit the renderer models**

```bash
git add src/renderer/lib/import-selection.ts src/renderer/lib/import-gallery.ts tests/import-selection.test.ts tests/import-gallery.test.tsx
git commit -m "功能：建立素材选择与虚拟图库模型"
```

### Task 8: Build path selection, scanning, grouped gallery, and quick preview UI

**Files:**
- Create: `src/renderer/components/import/ImportPathStep.tsx`
- Create: `src/renderer/components/import/ImportSelectionStep.tsx`
- Create: `src/renderer/components/import/ImportPreview.tsx`
- Create: `src/renderer/components/import/VirtualFolderGallery.tsx`
- Create: `src/renderer/screens/ImportWorkspace.tsx`
- Modify: `src/renderer/App.tsx`
- Modify: `src/renderer/styles.css`
- Create: `tests/import-workspace.test.tsx`

**Interfaces:**
- Consumes: Task 5 scan API, Task 7 selection and gallery models, existing `Thumbnail`, `PathPicker`, `Button`, `Notice`, and `Spinner`.
- Produces: `ImportWorkspace({ preferences, setPreferences, onOpenClassification, onExecutionStateChange })` with path and selection steps; the execution callback is introduced now and remains `false` until Task 9 adds execution.

- [ ] **Step 1: Write failing workspace scanning and selection tests**

In jsdom, mock `chooseDirectory`, `startImportScan`, `cancelImportScan`, `onImportScanEvent`, and `updatePreferences`. Mount the workspace, select source and target, click scan, assert the request UUID is already the active ID, deliver two progress batches and a complete event, and assert:

- all checkboxes start unchecked;
- the MP4 format control shows the actual count and selects MP4 files across folders;
- selecting a parent folder includes nested files;
- a single file can be removed without affecting same-stem peers;
- toggling hidden items cancels the current scan, clears selection and starts a new scan only after explicit confirmation;
- selected count and bytes update.

- [ ] **Step 2: Run the workspace test and confirm it fails**

Run: `npm test -- tests/import-workspace.test.tsx`

Expected: FAIL because `ImportWorkspace` is missing.

- [ ] **Step 3: Add navigation and the path step**

Add `FolderDown` icon navigation entry “素材导入 / 从介质安全复制” between browser and classification. Shift keyboard shortcuts so import is Alt+3, classification Alt+4, duplicates Alt+5 and settings Alt+6. Render safety copy “来源只读 / 确认后复制到电脑”.

`ImportPathStep` uses two `PathPicker` controls. Source chooser starts at `preferences.importer.sourceRoot`; target chooser starts at `destinationParent`. Persist only chooser roots and `includeHidden`. Disable scanning until both paths exist.

- [ ] **Step 4: Implement scan event lifecycle in `ImportWorkspace`**

Use a reducer with explicit states `paths`, `scanning`, `selection`, `planning`, `plan`, `executing`, and `result`. Subscribe once to `onImportScanEvent`, ignore events whose `scanId` is not active, append progress batches by file ID, and enable selection only on `complete`. Cleanup cancels only an active scan, never an active copy.

- [ ] **Step 5: Implement folder tree, format controls, and virtual gallery**

`ImportSelectionStep` renders tri-state native checkboxes with `ref.current.indeterminate`, extension buttons from the complete event, left folder tree, and the virtual gallery. `VirtualFolderGallery` observes container width to calculate columns, uses Task 7 offsets, and absolutely positions visible rows inside one total-height spacer.

Each card shows checkbox, thumbnail or generic icon, filename, extension and formatted size. Selection only changes from the checkbox or explicit select action; opening preview never toggles selection.

- [ ] **Step 6: Implement quick preview**

`ImportPreview` receives current ordered file IDs, renders existing `Thumbnail` at size 1800 for image/RAW/video poster, uses a generic file panel for other kinds, and supports Escape, ArrowLeft, ArrowRight and Enter. Preserve the gallery scroll position because the overlay does not unmount the selection step.

- [ ] **Step 7: Add scoped styles**

Append `import-*` classes to `styles.css` for the four-step shell, source tree, extension chips, selected/partial states, fixed gallery rows, preview overlay and sticky selection summary. Reuse current color variables, focus rings, button tones and 1080 px minimum window assumptions. Do not restyle existing workspaces.

- [ ] **Step 8: Run renderer tests and typecheck**

Run: `npm test -- tests/import-workspace.test.tsx tests/import-selection.test.ts tests/import-gallery.test.tsx && npm run typecheck`

Expected: PASS.

- [ ] **Step 9: Commit the selection UI**

```bash
git add src/renderer/components/import src/renderer/screens/ImportWorkspace.tsx src/renderer/App.tsx src/renderer/styles.css tests/import-workspace.test.tsx
git commit -m "功能：新增素材导入挑选工作区"
```

### Task 9: Add plan review, execution, results, and classification handoff

**Files:**
- Create: `src/renderer/components/import/ImportPlanStep.tsx`
- Create: `src/renderer/components/import/ImportExecutionStep.tsx`
- Modify: `src/renderer/screens/ImportWorkspace.tsx`
- Modify: `src/renderer/App.tsx`
- Modify: `src/renderer/screens/ClassificationWorkspace.tsx`
- Modify: `src/renderer/styles.css`
- Modify: `tests/import-workspace.test.tsx`

**Interfaces:**
- Consumes: plan/execution/progress APIs from Tasks 5 and 6.
- Produces: explicit `onOpenClassification(destinationRoot)` handoff.

- [ ] **Step 1: Extend failing UI tests for plan and execution**

Assert clicking “检查复制计划” sends exactly the selected IDs. Render plan summaries for copy, skip and conflict. Assert any blocking issue disables the final button. For a safe plan, open the final confirmation, assert the button says `复制 258 个文件`, start execution, deliver progress, click stop, and render an incomplete result without removing copied counts.

Add a completed-result assertion that “前往导入归类” calls `onOpenClassification(destinationRoot)` exactly once.

- [ ] **Step 2: Run the extended workspace test and confirm it fails**

Run: `npm test -- tests/import-workspace.test.tsx`

Expected: FAIL because plan and execution components are missing.

- [ ] **Step 3: Implement plan review and final confirmation**

`ImportPlanStep` shows source, target, source-folder count, selected/copy/skipped/conflict counts, selected/copy bytes, folders to create and issues. Group entries by target parent. Filters are `all`, `copy`, `skip-identical`, `conflict`, and `blocking`. The final modal repeats the source/target and explicitly says the source is retained and targets are never overwritten.

- [ ] **Step 4: Implement locked execution and result rendering**

On final confirmation, set state to `executing` before awaiting `executeImport`. Unmount the selection gallery so it issues no new thumbnail requests. Subscribe to `onImportProgress`, show file and byte progress, speed and estimated remaining time, and expose only “停止导入”. Disable navigation buttons in `App` while import execution is active via `onExecutionStateChange` from the workspace.

`ImportExecutionStep` renders completed, stopped, blocked and failed results with separate copied, skipped, failed and unstarted totals. Offer “打开批次目录”; offer “前往导入归类” on completed results and on stopped/failed results only after the user clicks “接受当前结果”.

- [ ] **Step 5: Implement explicit handoff**

In `App`, keep `classificationHandoffRoot` state. `onOpenClassification(root)` sets that state and calls `switchWorkspace('classify')`. Add optional `initialRoot` to `ClassificationWorkspace`, extract its existing directory scan into `loadRoot(directory)`, and call `loadRoot(initialRoot)` once on mount. This automatic local rescan is read-only and is allowed by the handoff; it must not generate rules, create a classification plan, or move files.

- [ ] **Step 6: Run UI tests and typecheck**

Run: `npm test -- tests/import-workspace.test.tsx && npm run typecheck`

Expected: PASS.

- [ ] **Step 7: Commit the execution UI**

```bash
git add src/renderer/components/import/ImportPlanStep.tsx src/renderer/components/import/ImportExecutionStep.tsx src/renderer/screens/ImportWorkspace.tsx src/renderer/App.tsx src/renderer/screens/ClassificationWorkspace.tsx src/renderer/styles.css tests/import-workspace.test.tsx
git commit -m "功能：完成素材复制计划与执行界面"
```

### Task 10: Add startup recovery and close-window protection

**Files:**
- Create: `src/renderer/screens/ImportRecoveryWorkspace.tsx`
- Modify: `src/renderer/App.tsx`
- Modify: `src/main/index.ts`
- Modify: `tests/import-recovery.test.ts`
- Modify: `tests/import-workspace.test.tsx`

**Interfaces:**
- Consumes: `ImportRecoverySummary`, recovery API, `ImportService.isRunning`, and `requestStop`.
- Produces: startup recovery gate and Electron close confirmation.

- [ ] **Step 1: Write failing recovery screen tests**

Mock a required recovery with completed counts and a clear temporary state. Assert the screen shows source, target, counts, timestamp, “检查并清理半成品”, and “放弃恢复记录”. Mock `needsAttention: true` and assert every path is shown and automatic completion remains disabled until a recheck returns clear.

- [ ] **Step 2: Run recovery UI tests and confirm they fail**

Run: `npm test -- tests/import-workspace.test.tsx tests/import-recovery.test.ts`

Expected: FAIL because `ImportRecoveryWorkspace` is missing from startup flow.

- [ ] **Step 3: Add recovery priority in `App`**

Load preferences, classification recovery and import recovery together. If classification recovery is required, render the existing classification recovery first because incomplete moves can alter sources. Otherwise render import recovery when required. Successful import recovery returns to normal navigation with the import workspace selected and prior source/target paths available only as chooser defaults.

- [ ] **Step 4: Implement the recovery workspace**

Render the summary and call `recoverImport()` only from the explicit cleanup button. A clear result removes the gate. A needs-attention result keeps the gate, lists paths, and provides “重新检查”. “放弃恢复记录” calls `discardImportRecovery()` and clearly states that it only removes the application record.

- [ ] **Step 5: Guard Electron window closing while copying**

Keep the assembled `ImportService` reachable by `createWindow`. On `BrowserWindow` `close`, prevent default when `importService.isRunning`. Show a two-button message box:

```ts
const result = await dialog.showMessageBox(window, {
  type: 'warning',
  title: '素材仍在复制',
  message: '关闭窗口前需要先停止当前素材导入。',
  detail: '继续导入会保持窗口打开；停止导入会清理当前半成品并保留已完成文件。',
  buttons: ['继续导入', '停止导入'],
  defaultId: 0,
  cancelId: 0,
});
if (result.response === 1) importService.requestStop();
```

Do not close automatically after requesting stop; the result page must appear first, and the user can close again after cleanup completes. Forced process termination remains covered by the recovery record.

- [ ] **Step 6: Run recovery tests and typecheck**

Run: `npm test -- tests/import-recovery.test.ts tests/import-workspace.test.tsx && npm run typecheck`

Expected: PASS.

- [ ] **Step 7: Commit recovery UI and close protection**

```bash
git add src/renderer/screens/ImportRecoveryWorkspace.tsx src/renderer/App.tsx src/main/index.ts tests/import-recovery.test.ts tests/import-workspace.test.tsx
git commit -m "安全：接入素材导入恢复与关闭保护"
```

### Task 11: Prove 20,000-file responsiveness and bounded memory behavior

**Files:**
- Create: `tests/import-performance.test.ts`
- Modify: `src/main/services/import-scanner.ts`
- Modify: `src/main/services/import-executor.ts`
- Modify: `src/renderer/components/import/VirtualFolderGallery.tsx`

**Interfaces:**
- Consumes: scanner filesystem adapter, gallery row model, and executor `copyChunks()` helper.
- Produces: repeatable regression tests without creating 20,000 real files or a 200 GB fixture.

- [ ] **Step 1: Write a failing synthetic 20,000-file scan test**

Use an in-memory `ImportScannerFs` that returns 100 folders with 200 files each. Assert 80 progress batches of at most 250 files, one complete event, 20,000 snapshot entries and no event-loop starvation by racing a `setTimeout(0)` marker against scan progress.

- [ ] **Step 2: Write a failing 20,000-file selection and gallery test**

Build the complete event model without DOM media. Assert format selection returns all 20,000 IDs, folder subtree selection returns exact descendants, gallery row construction completes under 1,000 ms on the test machine, and a 900 px viewport returns fewer than 100 mounted row descriptors.

- [ ] **Step 3: Write a failing bounded-copy-buffer test**

Pass a generated async source of 512 one-megabyte chunks to `copyChunks()` and use a counting writer that releases each chunk before requesting the next. Assert peak in-flight chunk count is one and counted output is 512 MB without creating a 512 MB fixture. Separately pass every chunk's cumulative count through `createProgressThrottler(100, fakeClock, emit)`, advance the fake clock by 10 ms per chunk, and assert fewer than 60 throttled events. Mark this case with a 30-second Vitest timeout.

- [ ] **Step 4: Run performance tests and capture failures**

Run: `npm test -- tests/import-performance.test.ts`

Expected: Initial FAIL on at least one batching, virtualization or throttling assertion.

- [ ] **Step 5: Apply bounded batching and throttling corrections**

Yield to the event loop after each 250-file scanner batch with `await new Promise<void>((resolve) => setImmediate(resolve))`. Memoize folder subtree indexes and gallery offsets. Keep only visible rows plus two viewport heights. Throttle byte progress to 100 ms while emitting validation, current-file changes, stop and completion immediately.

- [ ] **Step 6: Run performance and regression tests**

Run: `npm test -- tests/import-performance.test.ts tests/import-scanner.test.ts tests/import-selection.test.ts tests/import-gallery.test.tsx tests/import-executor.test.ts && npm run typecheck`

Expected: PASS.

- [ ] **Step 7: Commit performance safeguards**

```bash
git add tests/import-performance.test.ts src/main/services/import-scanner.ts src/main/services/import-executor.ts src/renderer/components/import/VirtualFolderGallery.tsx
git commit -m "性能：保障大型素材批次响应性"
```

### Task 12: Synchronize documentation and run full verification

**Files:**
- Modify: `README.md`
- Modify: `CONTEXT.md`
- Modify: `docs/v1-functional-specification.md`
- Modify: `docs/gui-information-architecture.md`
- Create: `docs/adr/0007-separate-mounted-media-import.md`

**Interfaces:**
- Consumes: completed behavior from Tasks 1–11 and the approved spec.
- Produces: user-facing documentation, domain language and architectural rationale matching shipped code.

- [ ] **Step 1: Update domain language and product documentation**

Add exact definitions for “素材来源”“拍摄批次目录”“素材导入”“素材导入计划”“素材导入恢复记录” to `CONTEXT.md`. Update README current capabilities and safety boundary to say source is read-only, target is no-overwrite, and import/classification are separate.

- [ ] **Step 2: Update functional and GUI specifications**

Add the four-step workflow, dynamic format selection, folder subtree semantics, hidden toggle, preview, plan states, stop behavior, recovery and explicit classification handoff. Update navigation order and Alt shortcuts. Remove any old statement implying all import work starts from files already copied locally while retaining that definition specifically for “导入归类”.

- [ ] **Step 3: Record ADR 0007**

The ADR title is “素材导入采用独立计划化只读来源复制”. Record context, decision, consequences, rejected shared transfer engine and rejected `rsync` wrapper. State that the shared file-operation lock coordinates only mutual exclusion.

- [ ] **Step 4: Run static checks**

Run: `git diff --check && npm run typecheck`

Expected: no whitespace errors and typecheck PASS.

- [ ] **Step 5: Run the complete automated test suite**

Run: `npm test`

Expected: all existing and new tests PASS.

- [ ] **Step 6: Package the Linux application**

Run: `npm run package`

Expected: exit code 0 and an unpacked application under `out/摄影素材管理-linux-x64/`.

- [ ] **Step 7: Perform the real-mounted-media smoke checklist**

On a disposable source under `/run/media/...` and a disposable local batch directory:

1. Scan visible files with hidden items off and on.
2. Select one actual extension globally, one folder subtree and one individual adjustment.
3. Open image/RAW/video quick previews.
4. Review the plan and copy at least one nested directory.
5. Confirm source file content, names and count are unchanged.
6. Confirm target relative paths and modification times.
7. Repeat into the same batch and confirm identical items skip.
8. Stop during one large file and confirm only its hidden temporary file is removed.
9. Start again and confirm completed items skip after the on-demand hashes.
10. Use “前往导入归类” and confirm it only pre-fills the local batch directory.

- [ ] **Step 8: Commit the completed feature documentation**

```bash
git add README.md CONTEXT.md docs/v1-functional-specification.md docs/gui-information-architecture.md docs/adr/0007-separate-mounted-media-import.md
git commit -m "文档：同步素材导入工作流"
```

- [ ] **Step 9: Record final evidence**

Run: `git status --short --branch && git log -12 --oneline`

Expected: only user-owned pre-existing untracked files remain; the task commits appear in order and no feature file is left unstaged.
