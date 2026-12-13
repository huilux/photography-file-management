/**
 * @vitest-environment jsdom
 */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  AppPreferences,
  ImportExecutionResult,
  ImportPlan,
  ImportProgress,
  ImportScanEvent,
  ImportSourceFile,
  ImportSourceFolderNode,
  PhotographyApi,
  PreferencesPatch,
} from '../src/shared/contracts';
import { App } from '../src/renderer/App';
import { ImportWorkspace } from '../src/renderer/screens/ImportWorkspace';
import { ImportExecutionStep } from '../src/renderer/components/import/ImportExecutionStep';
import { forgetCache, thumbnailRevision } from '../src/renderer/lib/thumbnail-store';

const rendererStyleSheet = document.createElement('style');
rendererStyleSheet.textContent = ['styles.css', 'shell.css', 'workbench.css', 'viewer.css', 'ingest.css', 'selection.css']
  .map(file => fs.readFileSync(path.join(process.cwd(), 'src/renderer', file), 'utf8')).join('\n');
document.head.append(rendererStyleSheet);

const scanId = '10101010-1010-4010-8010-101010101010';
let listener: ((event: ImportScanEvent) => void) | undefined;
let progressListener: ((progress: ImportProgress) => void) | undefined;
let root: Root | undefined;
let scrollToMock: ReturnType<typeof vi.fn>;
let openClassification: ReturnType<typeof vi.fn>;

const initialPreferences: AppPreferences = {
  lastWorkspace: 'import',
  reconcile: { extensionsA: [], extensionsB: [] },
  browser: { sortField: 'name', sortDirection: 'asc' },
  duplicates: { extensions: [], includeHidden: false },
  importer: { includeHidden: false },
  sidecarExtensions: ['XMP'],
};

function sourceFile(
  id: string,
  size: number,
  kind: ImportSourceFile['kind'] = 'image',
): ImportSourceFile {
  const slash = id.lastIndexOf('/');
  const name = slash === -1 ? id : id.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  return {
    id,
    relativePath: id,
    folderRelativePath: slash === -1 ? '' : id.slice(0, slash),
    path: `/media/CARD/${id}`,
    name,
    stem: dot === -1 ? name : name.slice(0, dot),
    extension: dot === -1 ? '' : name.slice(dot + 1).toLocaleUpperCase('en-US'),
    size,
    mtimeMs: 1_700_000_000_000,
    kind,
    identity: { size, mtimeMs: 1_700_000_000_000, ino: size, dev: 1 },
  };
}

const files = {
  aVideo: sourceFile('A/clip.MP4', 100, 'video'),
  raw: sourceFile('A/sub/stem.RW2', 200, 'raw'),
  jpeg: sourceFile('A/sub/stem.JPG', 400),
  bVideo: sourceFile('B/second.MP4', 300, 'video'),
};

function folders(): ImportSourceFolderNode[] {
  const child: ImportSourceFolderNode = {
    id: 'A/sub',
    path: '/media/CARD/A/sub',
    relativePath: 'A/sub',
    name: 'sub',
    directFileIds: [files.raw.id, files.jpeg.id],
    totalFileCount: 2,
    totalBytes: 600,
    extensions: [{ extension: 'RW2', count: 1 }, { extension: 'JPG', count: 1 }],
    children: [],
  };
  return [
    {
      id: 'A',
      path: '/media/CARD/A',
      relativePath: 'A',
      name: 'A',
      directFileIds: [files.aVideo.id],
      totalFileCount: 3,
      totalBytes: 700,
      extensions: [
        { extension: 'MP4', count: 1 },
        { extension: 'RW2', count: 1 },
        { extension: 'JPG', count: 1 },
      ],
      children: [child],
    },
    {
      id: 'B',
      path: '/media/CARD/B',
      relativePath: 'B',
      name: 'B',
      directFileIds: [files.bVideo.id],
      totalFileCount: 1,
      totalBytes: 300,
      extensions: [{ extension: 'MP4', count: 1 }],
      children: [],
    },
  ];
}

function completeEvent(): ImportScanEvent {
  return {
    type: 'complete',
    scanId,
    sourceRoot: '/media/CARD',
    folders: folders(),
    extensions: [
      { extension: 'MP4', count: 2 },
      { extension: 'JPG', count: 1 },
      { extension: 'RW2', count: 1 },
    ],
    issues: [],
    summary: { files: 4, bytes: 1_000, blocking: 0 },
  };
}

function importPlan(overrides: Partial<ImportPlan> = {}): ImportPlan {
  const identity = { size: 100, mtimeMs: 1_700_000_000_000, ino: 1, dev: 1 };
  return Object.freeze({
    id: '20202020-2020-4020-8020-202020202020',
    scanId,
    sourceRoot: '/media/CARD',
    destinationRoot: '/photos/2026-08-25-shoot',
    createdAt: '2026-08-25T03:00:00.000Z',
    entries: Object.freeze([
      { id: 'copy', fileId: files.aVideo.id, source: files.aVideo.path, relativePath: files.aVideo.relativePath, target: '/photos/2026-08-25-shoot/A/clip.MP4', action: 'copy' as const, identity },
      { id: 'skip', fileId: files.raw.id, source: files.raw.path, relativePath: files.raw.relativePath, target: '/photos/2026-08-25-shoot/A/sub/stem.RW2', action: 'skip-identical' as const, identity },
      { id: 'conflict', fileId: files.jpeg.id, source: files.jpeg.path, relativePath: files.jpeg.relativePath, target: '/photos/2026-08-25-shoot/A/sub/stem.JPG', action: 'conflict' as const, identity },
    ]),
    foldersToCreate: Object.freeze(['/photos/2026-08-25-shoot/A', '/photos/2026-08-25-shoot/A/sub']),
    issues: Object.freeze([]),
    summary: Object.freeze({
      selected: 3,
      copy: 1,
      skipped: 1,
      conflicts: 1,
      blocking: 0,
      selectedBytes: 700,
      copyBytes: 100,
      sourceFolders: 2,
    }),
    ...overrides,
  });
}

function button(name: string): HTMLButtonElement {
  const match = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.includes(name));
  if (!match) throw new Error(`Button not found: ${name}`);
  return match;
}

function checkbox(label: string): HTMLInputElement {
  const match = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!match) throw new Error(`Checkbox not found: ${label}`);
  return match;
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
}

async function emit(event: ImportScanEvent): Promise<void> {
  await act(async () => {
    listener?.(event);
    await Promise.resolve();
  });
}

async function emitProgress(progress: ImportProgress): Promise<void> {
  await act(async () => {
    progressListener?.(progress);
    await Promise.resolve();
  });
}

async function choosePathsAndScan(api: {
  chooseDirectory: ReturnType<typeof vi.fn>;
}): Promise<void> {
  await click(document.querySelectorAll('.path-picker button')[0]);
  await click(document.querySelectorAll('.path-picker button')[1]);
  expect(api.chooseDirectory).toHaveBeenCalledTimes(2);
  await click(button('开始扫描'));
}

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.removeItem('photography.importPreview.showInspector');
  window.localStorage.removeItem('photography.preview.showInspector');
  listener = undefined;
  progressListener = undefined;
  openClassification = vi.fn();
  vi.stubGlobal('crypto', { randomUUID: () => scanId });
  scrollToMock = vi.fn(function (this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? this.scrollTop;
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value: scrollToMock,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      const width = target.classList.contains('import-selection__body') ? 1080 : 760;
      this.callback([{ target, contentRect: { width, height: 640 } } as ResizeObserverEntry], this);
    }
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this);
    }
    disconnect() {}
    unobserve() {}
    takeRecords() { return []; }
    root = null;
    rootMargin = '';
    thresholds = [0];
  });

  const choices = [
    { path: '/media/CARD', name: 'CARD' },
    { path: '/photos/2026-08-25-shoot', name: '2026-08-25-shoot' },
  ];
  let savedPreferences = structuredClone(initialPreferences);
  const api = {
    chooseDirectory: vi.fn(async () => choices.shift() ?? null),
    startImportScan: vi.fn(async (request: { scanId: string; sourceRoot: string }) => {
      expect(request.scanId).toBe(scanId);
      listener?.({
        type: 'progress',
        scanId: request.scanId,
        files: [files.aVideo],
        scannedFiles: 1,
        scannedBytes: files.aVideo.size,
      });
      return { scanId: request.scanId, sourceRoot: request.sourceRoot };
    }),
    cancelImportScan: vi.fn(async () => undefined),
    invalidateImportPlan: vi.fn(async () => undefined),
    onImportScanEvent: vi.fn((nextListener: (event: ImportScanEvent) => void) => {
      listener = nextListener;
      return () => { listener = undefined; };
    }),
    createImportPlan: vi.fn(async () => importPlan()),
    executeImport: vi.fn(async (): Promise<ImportExecutionResult> => ({
      status: 'completed',
      copied: 1,
      skipped: 1,
      failed: 0,
      issues: [],
      message: '素材复制完成',
      destinationRoot: '/photos/2026-08-25-shoot',
    })),
    stopImport: vi.fn(async () => undefined),
    getPreferences: vi.fn(async () => initialPreferences),
    getRecoverySummary: vi.fn(async () => ({ required: false })),
    getFileTask: vi.fn().mockResolvedValue(null),
    getImportRecoverySummary: vi.fn(async () => ({ required: false })),
    recoverImport: vi.fn(async () => ({
      status: 'cleared' as const,
      message: '没有需要清理的素材复制',
      summary: { required: false },
    })),
    discardImportRecovery: vi.fn(async () => undefined),
    rollbackRecovery: vi.fn(async () => ({
      status: 'completed' as const,
      moved: 0,
      skipped: 0,
      failed: 0,
      message: '恢复完成',
    })),
    discardRecovery: vi.fn(async () => undefined),
    openPath: vi.fn(async () => ''),
    showInFolder: vi.fn(async () => undefined),
    onImportProgress: vi.fn((nextListener: (progress: ImportProgress) => void) => {
      progressListener = nextListener;
      return () => { progressListener = undefined; };
    }),
    updatePreferences: vi.fn(async (patch: PreferencesPatch) => {
      savedPreferences = {
        ...savedPreferences,
        ...patch,
        reconcile: { ...savedPreferences.reconcile, ...patch.reconcile },
        browser: { ...savedPreferences.browser, ...patch.browser },
        duplicates: { ...savedPreferences.duplicates, ...patch.duplicates },
        importer: { ...savedPreferences.importer, ...patch.importer },
      };
      return savedPreferences;
    }),
    getThumbnail: vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 640,
      height: 480,
      source: 'cache' as const,
    })),
    getMetadata: vi.fn(async (filePath: string) => ({
      path: filePath,
      source: 'ffprobe' as const,
      summary: [{ group: '视频', label: '时长', value: '01:23' }],
      fields: [],
    })),
    scanSourceFolders: vi.fn(async (request: { root: string }) => ({
      root: request.root,
      topLevelFolders: [],
      rootExtensions: [],
      warnings: [],
    })),
    listDirectory: vi.fn(async (directory: string) => ({ directory, parent: '/photos', sidecarCount: 0, directories: [], files: [], warnings: [] })),
    getUndoSummary: vi.fn(async () => ({ available: false })),
    onClassificationProgress: vi.fn(() => () => undefined),
  };
  (window as unknown as { photography: PhotographyApi }).photography = api as unknown as PhotographyApi;

  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <ImportWorkspace
        preferences={initialPreferences}
        setPreferences={() => undefined}
        onOpenClassification={openClassification}
        onExecutionStateChange={() => undefined}
        onImportRecoveryChange={() => undefined}
      />,
    );
    await Promise.resolve();
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
  vi.unstubAllGlobals();
});

describe('mounted-media import workspace', () => {
  test('leaving while a rescan waits for invalidation cannot start a background source scan', async () => {
    const api = vi.mocked(window.photography);
    await choosePathsAndScan(api);
    await emit(completeEvent());
    await click(button('更改路径'));
    let release!: () => void;
    api.invalidateImportPlan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await click(button('重新扫描'));
    await act(async () => root?.render(<div>left workspace</div>));
    await act(async () => release());
    expect(api.startImportScan).toHaveBeenCalledOnce();
    expect(document.body.textContent).toBe('left workspace');
  });

  test('changing hidden scope during rescan startup prevents the old request from reopening the source', async () => {
    const api = vi.mocked(window.photography);
    await choosePathsAndScan(api);
    await emit(completeEvent());
    await click(button('更改路径'));
    let release!: () => void;
    api.invalidateImportPlan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await click(button('重新扫描'));
    await click(checkbox('显示隐藏项目'));
    await act(async () => release());
    expect(api.startImportScan).toHaveBeenCalledOnce();
    expect(checkbox('显示隐藏项目').checked).toBe(true);
    expect(document.querySelector('.import-workspace--paths')).not.toBeNull();
  });

  test.each(['cancel', 'continue'])('rescan startup accepts one request while clearing the old plan: %s', async action => {
    const api = vi.mocked(window.photography);
    await choosePathsAndScan(api);
    await emit(completeEvent());
    await click(button('更改路径'));
    let release!: () => void;
    api.invalidateImportPlan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const rescan = button('重新扫描');
    await act(async () => { rescan.click(); rescan.click(); });
    expect(api.startImportScan).toHaveBeenCalledOnce();
    if (action === 'cancel') await click(button('取消扫描'));
    await act(async () => release());
    expect(api.startImportScan).toHaveBeenCalledTimes(action === 'cancel' ? 1 : 2);
    expect(document.querySelector(action === 'cancel' ? '.import-workspace--paths' : '.import-workspace--scanning')).not.toBeNull();
  });

  test.each([
    [0, undefined, '失败0未开始2'],
    [1, 'copy', '失败0未开始1'],
    [1, 'second', '失败1未开始0'],
  ] as const)('任务错误和失败文件分开计数，已发布 %i 份，当前条目 %s', async (copied, currentEntryId, expected) => {
    const source = importPlan();
    const plan = importPlan({
      entries: [source.entries[0], { ...source.entries[0], id: 'second', relativePath: 'B/second.MP4' }],
      summary: { ...source.summary, copy: 2, skipped: 0, conflicts: 0, selected: 2 },
    });
    root ??= createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root!.render(<ImportExecutionStep plan={plan} progress={null} recoverySummary={null}
      stopping={false} onStop={vi.fn()} onOpenDestination={vi.fn()} onOpenClassification={vi.fn()} onReplan={vi.fn()}
      result={{ status: 'failed', message: '复制流程出错', destinationRoot: plan.destinationRoot,
        copied, currentEntryId, skipped: 0, failed: 1, issues: [] }} />));
    expect(document.querySelector('.import-result__counts')?.textContent).toContain(expected);
    expect(document.body.textContent).toContain('复制流程出错');
  });

  test('locks full verification into the plan and shows cancellable verification progress', async () => {
    const api = window.photography as unknown as { chooseDirectory: ReturnType<typeof vi.fn>; createImportPlan: ReturnType<typeof vi.fn>; executeImport: ReturnType<typeof vi.fn>; stopImport: ReturnType<typeof vi.fn> };
    const plan = importPlan({
      verification: 'sha256',
      entries: [importPlan().entries[0]],
      summary: { ...importPlan().summary, selected: 1, copy: 1, skipped: 0, conflicts: 0, blocking: 0, selectedBytes: 100, sourceFolders: 1 },
    });
    api.createImportPlan.mockResolvedValueOnce(plan);
    let finish!: (result: ImportExecutionResult) => void;
    api.executeImport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(checkbox('完整内容校验（SHA-256）'));
    await click(button('检查复制计划'));
    expect(api.createImportPlan).toHaveBeenCalledWith(expect.objectContaining({ verification: 'sha256' }));
    await click(button('最终确认'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('SHA-256 完整内容校验');
    await click(button('复制 1 个文件'));
    await emitProgress({ phase: 'verifying', completedFiles: 0, totalFiles: 1, copiedBytes: 4, totalBytes: 4, verifiedBytes: 4, totalVerificationBytes: 8 });
    expect(document.querySelector<HTMLProgressElement>('[aria-label="素材完整校验进度"]')?.value).toBe(4);
    expect(document.body.textContent).toContain('正在进行 SHA-256 完整校验');
    await click(button('停止导入'));
    expect(api.stopImport).toHaveBeenCalledTimes(1);
    await act(async () => finish({ status: 'stopped', copied: 0, skipped: 0, failed: 0, issues: [], currentEntryId: plan.entries[0].id, message: '已停止', destinationRoot: plan.destinationRoot, verification: 'sha256', verified: 0 }));
    expect(document.body.textContent).toContain('完整校验通过：0 个');
    expect(document.querySelector('.import-result__counts')?.textContent).toContain('中途停止1未开始0');
    expect(document.querySelector('.import-result__issue')?.textContent).toContain(plan.entries[0].relativePath);
  });
  test('路径偏好保存晚到的失败不把正在扫描的页面退回选择路径', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      updatePreferences: ReturnType<typeof vi.fn>;
    };
    let rejectSave!: (reason: Error) => void;
    api.updatePreferences.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSave = reject; }));
    await choosePathsAndScan(api);
    expect(document.querySelector('.import-workspace--scanning')).not.toBeNull();
    await act(async () => rejectSave(new Error('设置文件不可写')));
    expect(document.querySelector('.import-workspace--scanning')).not.toBeNull();
    expect(document.body.textContent).toContain('导入设置未保存');
    expect(document.body.textContent).toContain('设置文件不可写');
    await emit(completeEvent());
    expect(document.querySelector('.import-workspace--selection')).not.toBeNull();
  });

  test('旧计划失效请求晚到的失败不打断新扫描', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      invalidateImportPlan: ReturnType<typeof vi.fn>;
    };
    let rejectInvalidation!: (reason: Error) => void;
    api.invalidateImportPlan.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectInvalidation = reject; }));
    await choosePathsAndScan(api);
    expect(document.querySelector('.import-workspace--scanning')).not.toBeNull();
    await act(async () => rejectInvalidation(new Error('旧计划已不可读')));
    expect(document.querySelector('.import-workspace--scanning')).not.toBeNull();
    expect(document.body.textContent).toContain('旧导入计划未能清除');
  });

  test('旧选择失效请求晚到的失败不撤销新生成的复制计划', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      invalidateImportPlan: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit(completeEvent());
    let rejectInvalidation!: (reason: Error) => void;
    api.invalidateImportPlan.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectInvalidation = reject; }));
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    expect(document.querySelector('.import-workspace--plan')).not.toBeNull();
    await act(async () => rejectInvalidation(new Error('旧选择失效失败')));
    expect(document.querySelector('.import-workspace--plan')).not.toBeNull();
    expect(document.body.textContent).not.toContain('旧选择失效失败');
  });

  test('来源路径保存回包不覆盖其他工作区的较新偏好', async () => {
    let current = { ...initialPreferences, lastWorkspace: 'browser' as const };
    await act(async () => root?.render(
      <ImportWorkspace
        preferences={initialPreferences}
        setPreferences={(next) => {
          current = (typeof next === 'function' ? next(current) : next) as typeof current;
        }}
        onOpenClassification={openClassification}
        onExecutionStateChange={() => undefined}
        onImportRecoveryChange={() => undefined}
      />,
    ));
    await click(document.querySelectorAll<HTMLButtonElement>('.path-picker button')[0]);
    expect(current.lastWorkspace).toBe('browser');
    expect(current.importer.sourceRoot).toBe('/media/CARD');
  });

  test('目录对账工作区明确提示选择删除方式后确认', async () => {
    const api = window.photography as unknown as {
      getPreferences: ReturnType<typeof vi.fn>;
    };
    api.getPreferences.mockResolvedValueOnce({
      ...initialPreferences,
      lastWorkspace: 'reconcile',
    });
    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const safety = document.querySelector('.workspace-heading__safety');
    expect(safety?.textContent).toContain('选择删除方式后确认');
    expect(safety?.textContent).not.toContain('只读检查');
  });

  test('keeps recovery actions reachable in a small viewport with many attention paths', async () => {
    const api = window.photography as unknown as {
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
    };
    const paths = Array.from(
      { length: 60 },
      (_, index) => `/photos/recovery-batch/folder-${index}/material-${index}.partial`,
    );
    vi.stubGlobal('innerHeight', 480);
    api.getImportRecoverySummary.mockResolvedValueOnce({
      required: true,
      sourceRoot: '/media/CARD',
      destinationRoot: '/photos/recovery-batch',
      completedFiles: 20,
      totalFiles: 80,
      updatedAt: '2026-08-25T03:05:00.000Z',
      needsAttention: true,
      paths,
    });

    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const card = document.querySelector<HTMLElement>('.recovery-card');
    const pathList = document.querySelector<HTMLElement>('.recovery-paths');
    if (!card || !pathList) throw new Error('recovery layout was not rendered');
    expect(pathList.dataset.listCount).toBe('60');
    expect(pathList.querySelectorAll('li').length).toBeLessThan(60);
    await act(async () => pathList.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(pathList.querySelector('[data-list-index="59"]')).not.toBeNull();
    expect(pathList.tabIndex).toBe(0);
    expect(getComputedStyle(pathList).overflowY).toBe('auto');
    expect(getComputedStyle(pathList).maxHeight).not.toBe('');
    expect(getComputedStyle(pathList).maxHeight).not.toBe('none');
    expect(getComputedStyle(card).overflowY).toBe('auto');
    expect(getComputedStyle(card).maxHeight).not.toBe('');
    expect(getComputedStyle(card).maxHeight).not.toBe('none');
    expect(button('重新检查').disabled).toBe(false);
    expect(button('放弃恢复记录').disabled).toBe(false);
  });

  test('gates startup on import recovery, preserves attention paths, and clears only after a clear recheck', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      getPreferences: ReturnType<typeof vi.fn>;
      getRecoverySummary: ReturnType<typeof vi.fn>;
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
      recoverImport: ReturnType<typeof vi.fn>;
      updatePreferences: ReturnType<typeof vi.fn>;
    };
    api.getPreferences.mockResolvedValueOnce({
      ...initialPreferences,
      lastWorkspace: 'browser',
      importer: { includeHidden: false },
    });
    api.getImportRecoverySummary.mockResolvedValueOnce({
      required: true,
      sourceRoot: '/media/CARD-RECOVERY',
      destinationRoot: '/photos/recovery-batch',
      completedFiles: 80,
      totalFiles: 258,
      updatedAt: '2026-08-25T03:05:00.000Z',
      needsAttention: false,
      paths: ['/photos/recovery-batch/.photography-import-current.partial'],
    });
    api.recoverImport
      .mockResolvedValueOnce({
        status: 'needs-attention',
        message: '部分文件状态无法自动判断，请检查列出的路径',
        summary: {
          required: true,
          sourceRoot: '/media/CARD-RECOVERY',
          destinationRoot: '/photos/recovery-batch',
          completedFiles: 80,
          totalFiles: 258,
          updatedAt: '2026-08-25T03:06:00.000Z',
          needsAttention: true,
          paths: [
            '/photos/recovery-batch/.photography-import-current.partial',
            '/photos/recovery-batch/A/0001.JPG',
            '/app-data/import-recovery-checkpoint.json',
          ],
        },
      })
      .mockResolvedValueOnce({
        status: 'cleared',
        message: '未完成的素材复制已安全清理，已完成文件保留不变',
        summary: { required: false },
      });

    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain('检测到未完成的素材复制');
    expect(document.body.textContent).toContain('/media/CARD-RECOVERY');
    expect(document.body.textContent).toContain('/photos/recovery-batch');
    expect(document.body.textContent).toContain('80 / 258');
    expect(document.body.textContent).toContain('2026');
    expect(document.body.textContent).toContain('检查并清理半成品');
    expect(document.body.textContent).toContain('放弃恢复记录');
    expect(api.recoverImport).not.toHaveBeenCalled();

    await click(button('检查并清理半成品'));

    expect(api.recoverImport).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('需要人工检查');
    expect(document.body.textContent).toContain('/photos/recovery-batch/.photography-import-current.partial');
    expect(document.body.textContent).toContain('/photos/recovery-batch/A/0001.JPG');
    expect(document.body.textContent).toContain('/app-data/import-recovery-checkpoint.json');
    expect(document.body.textContent).toContain('重新检查');
    expect(document.body.textContent).not.toContain('目录对账');

    await click(button('重新检查'));

    expect(api.recoverImport).toHaveBeenCalledTimes(2);
    expect(api.updatePreferences).toHaveBeenCalledWith({
      lastWorkspace: 'import',
      importer: {
        sourceRoot: '/media/CARD-RECOVERY',
        destinationParent: '/photos/recovery-batch',
      },
    });
    expect(document.body.textContent).toContain('素材导入');
    expect(document.querySelector('.workspace--import')).not.toBeNull();
    expect(document.querySelectorAll('.path-picker .is-empty')).toHaveLength(2);
    await click(document.querySelectorAll('.path-picker button')[0]);
    expect(api.chooseDirectory).toHaveBeenLastCalledWith(
      '选择素材来源',
      '/media/CARD-RECOVERY',
    );
    await click(document.querySelectorAll('.path-picker button')[1]);
    expect(api.chooseDirectory).toHaveBeenLastCalledWith(
      '选择拍摄批次目录',
      '/photos/recovery-batch',
    );
  });

  test('keeps classification recovery ahead of import recovery and discards only the import record explicitly', async () => {
    const api = window.photography as unknown as {
      getPreferences: ReturnType<typeof vi.fn>;
      getRecoverySummary: ReturnType<typeof vi.fn>;
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
      discardRecovery: ReturnType<typeof vi.fn>;
      discardImportRecovery: ReturnType<typeof vi.fn>;
    };
    api.getRecoverySummary.mockResolvedValueOnce({
      required: true,
      root: '/photos/classification-first',
      operation: 'classify',
      completedMoves: 2,
      totalMoves: 4,
      updatedAt: '2026-08-25T03:00:00.000Z',
    });
    api.getImportRecoverySummary.mockResolvedValue({
      required: true,
      sourceRoot: '/media/CARD',
      destinationRoot: '/photos/import-second',
      completedFiles: 1,
      totalFiles: 3,
      updatedAt: '2026-08-25T03:05:00.000Z',
      needsAttention: true,
      paths: ['/photos/import-second/.photography-import-current.partial'],
    });

    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain('检测到未完成的文件移动');
    expect(document.body.textContent).not.toContain('检测到未完成的素材复制');
    await click(button('放弃恢复记录'));
    expect(api.discardRecovery).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('检测到未完成的素材复制');
    expect(document.body.textContent).toContain('仅移除应用恢复记录');
    api.getImportRecoverySummary.mockResolvedValue({ required: false });
    await click(button('放弃恢复记录'));
    expect(api.discardImportRecovery).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.workspace--import')).not.toBeNull();
  });

  test('scans batches first, then selects actual formats, folder subtrees, and individual file IDs', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      startImportScan: ReturnType<typeof vi.fn>;
    };
    expect(document.querySelector('.workflow-stepper')).toBeNull();
    expect(document.querySelector('.import-path-step .entry-task h2')?.textContent).toContain('复制素材');
    await choosePathsAndScan(api);

    expect(api.startImportScan).toHaveBeenCalledWith({
      scanId,
      sourceRoot: '/media/CARD',
      destinationRoot: '/photos/2026-08-25-shoot',
      includeHidden: false,
    });
    expect(document.body.textContent).toContain('已发现 1 个文件');

    await emit({
      type: 'progress',
      scanId,
      files: [files.raw, files.jpeg, files.bVideo],
      scannedFiles: 4,
      scannedBytes: 1_000,
    });
    await emit({ ...completeEvent(), scanId: '20202020-2020-4020-8020-202020202020' });
    expect(document.querySelector('.import-selection')).toBeNull();
    await emit(completeEvent());
    const route = document.querySelector('.import-selection-toolbar .copy-route')!;
    expect(route.textContent).toContain('/media/CARD');
    expect(route.textContent).toContain('/photos/2026-08-25-shoot');
    expect(route.querySelector('.import-path-toggle')?.getAttribute('aria-expanded')).toBe('false');

    const mp4Control = [...document.querySelectorAll<HTMLElement>('.import-extension-chip')]
      .find((item) => item.textContent?.includes('MP4'));
    expect(mp4Control?.textContent).toContain('2');
    const selectionChecks = [...document.querySelectorAll<HTMLInputElement>('.import-selection input[type="checkbox"]')];
    expect(selectionChecks.every((item) => !item.checked)).toBe(true);

    await click(checkbox('选择格式 MP4（2 个文件）'));
    expect(document.body.textContent).toContain('已选 2 个文件');
    expect(document.body.textContent).toContain('400 B');

    await click(checkbox('选择文件夹 A'));
    expect(document.body.textContent).toContain('已选 4 个文件');
    expect(document.body.textContent).toContain('1000 B');

    await click(checkbox('选择文件 stem.JPG'));
    expect(checkbox('选择文件 stem.JPG').checked).toBe(false);
    expect(checkbox('选择文件 stem.RW2').checked).toBe(true);
    expect(document.body.textContent).toContain('已选 3 个文件');
    expect(document.body.textContent).toContain('600 B');
  });

  test('导入图库支持空格、Shift 跨文件夹连选与取消，批量选择会清除连选起点', async () => {
    const api = vi.mocked(window.photography);
    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    const card = document.querySelector<HTMLElement>('[data-file-id="A/clip.MP4"]')!;
    const shiftClick = async (name: string) => act(async () => {
      checkbox(`选择文件 ${name}`).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    await act(async () => {
      card.focus();
      card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(checkbox('选择文件 clip.MP4').checked).toBe(true);
    await shiftClick('stem.RW2');
    expect(checkbox('选择文件 stem.JPG').checked).toBe(true);
    expect(checkbox('选择文件 second.MP4').checked).toBe(false);
    expect(checkbox('选择文件夹 A').checked).toBe(true);
    await shiftClick('stem.JPG');
    expect(checkbox('选择文件 clip.MP4').checked).toBe(false);
    expect(checkbox('选择文件 stem.JPG').checked).toBe(false);
    expect(checkbox('选择文件 stem.RW2').checked).toBe(true);

    await click(button('全选来源'));
    expect(checkbox('选择文件夹 来源根目录').checked).toBe(true);
    await click(button('清空选择'));
    expect(button('检查复制计划').disabled).toBe(true);
    await shiftClick('second.MP4');
    expect(document.querySelector('.import-selection-summary')?.textContent).toContain('已选 1 个文件 · 300 B');
    await click(button('检查复制计划'));
    expect(api.createImportPlan).toHaveBeenCalledWith(expect.objectContaining({ selectedFileIds: [files.bVideo.id] }));
    expect(api.executeImport).not.toHaveBeenCalled();
  });

  test('图库可跨目录定位及移动焦点，定位不改变勾选、连选顺序或预览文件', async () => {
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files).map(file => ({ ...file, ctimeMs: 301 })), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    const field = document.querySelector<HTMLInputElement>('[aria-label="定位来源文件或相对路径"] input')!;
    const press = (key: string, ctrlKey = false) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    });
    await click(checkbox('选择文件 clip.MP4'));
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true })));
    expect(document.activeElement).toBe(field);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'A/sub/STEM');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.querySelector('.file-locator')?.textContent).toContain('1 / 2');
    await press('ArrowDown');
    expect(document.querySelector('[data-located]')?.getAttribute('data-file-id')).toBe(files.raw.id);
    await press('Enter');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.raw.id);
    await press('ArrowRight');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.bVideo.id);
    await press('Home');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.aVideo.id);
    await press('End');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.bVideo.id);
    await press('ArrowUp');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.jpeg.id);
    await press('Enter');
    expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe(files.jpeg.name);
    await press('f', true);
    expect(document.activeElement).not.toBe(field);
    await press('Escape');
    expect(document.querySelector('.import-selection-summary')?.textContent).toContain('已选 1 个文件 · 100 B');
    await act(async () => checkbox('选择文件 stem.RW2').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
    expect(document.querySelector('.import-selection-summary')?.textContent).toContain('已选 3 个文件');
  });

  test('目录方向键跳过折叠项，进入单图并换片后不重复旧的目录跳转', async () => {
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    const [source, a, sub, b] = document.querySelectorAll<HTMLButtonElement>('.import-folders [data-folder-open]');
    const key = (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    source.focus();
    await key('ArrowRight');
    expect(document.activeElement).toBe(a);
    await key('ArrowLeft');
    expect(sub.closest('[hidden]')).not.toBeNull();
    await key('ArrowDown');
    expect(document.activeElement).toBe(b);
    await key('ArrowUp');
    await key('ArrowRight');
    await key('ArrowRight');
    expect(document.activeElement).toBe(sub);
    expect(scrollToMock).not.toHaveBeenCalled();
    await click(sub);
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    await key('e');
    await key('End');
    await key('g');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.bVideo.id);
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.import-selection-summary')?.textContent).toContain('已选 0 个文件');
  });

  test('切换视图不改变勾选，F9 保留已收起的一侧，筛选后可只追加当前格式', async () => {
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    const control = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const key = (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    const count = () => document.querySelector('.import-selection-summary strong')?.textContent;
    await click(checkbox('选择文件 clip.MP4'));
    await click(control('列表视图'));
    expect(document.querySelectorAll('.import-gallery [tabindex="0"]')).toHaveLength(2);
    const raw = document.querySelector<HTMLElement>('[data-file-id="A/sub/stem.RW2"]')!;
    await act(async () => raw.focus());
    expect(document.querySelector('.import-gallery.is-list')?.getAttribute('data-columns')).toBe('1');
    await key('e');
    expect(document.activeElement).toBe(document.querySelector('.browser-single-view'));
    expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe('stem.RW2');
    expect(document.querySelector('[aria-label="移入回收站"]')).toBeNull();
    expect(count()).toContain('已选 1 个文件');
    await key(' ');
    expect(count()).toContain('已选 2 个文件');
    await click(control('收起检查器'));
    await key('F9');
    expect(document.querySelector('.browser-layout--no-folders.browser-layout--no-inspector')).not.toBeNull();
    await key('F9');
    expect(document.querySelector('.browser-layout--no-folders')).toBeNull();
    expect(document.querySelector<HTMLElement>('#import-inspector')?.hidden).toBe(true);
    await key('g');
    expect(document.activeElement?.getAttribute('data-file-id')).toBe(files.raw.id);
    await click(document.querySelector('[data-kind="image"]')!);
    expect(document.querySelector('.import-selection-count')?.textContent).toContain('筛选外勾选 2');
    await click(button('全选当前结果'));
    await click(button('检查复制计划'));
    expect(window.photography.createImportPlan).toHaveBeenCalledWith(expect.objectContaining({
      selectedFileIds: [files.aVideo.id, files.raw.id, files.jpeg.id],
    }));
  });

  test('冲突筛选只预览原件，右侧保留核对说明，不能从筛选绕过确认阻止项', async () => {
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件夹 A'));
    await click(button('检查复制计划'));
    await click(document.querySelector('.import-plan__filters button[aria-label="冲突"]')!);
    expect(document.querySelectorAll('.plan-content .move-line-preview')).toHaveLength(1);
    expect(document.querySelector('.plan-inspector')?.textContent).toContain('不会覆盖');
    await click(document.querySelector('[aria-label="预览原文件 A/sub/stem.JPG"]')!);
    expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe('stem.JPG');
    expect(document.querySelector('.file-preview__position')?.textContent).toBe('1 / 1');
    expect(document.querySelector('.preview-destination')?.getAttribute('title')).toBe(importPlan().entries[2].target);
    expect(vi.mocked(window.photography.getMetadata).mock.calls.every(([path]) => path.startsWith('/media/CARD/'))).toBe(true);
    await click(document.querySelector('[aria-label="关闭快速预览"]')!);
    await click(document.querySelector('.import-plan__filters button[aria-label="复制"]')!);
    expect(button('最终确认').disabled).toBe(true);
    expect(window.photography.executeImport).not.toHaveBeenCalled();
  });

  test('导入图库重排后焦点仍在原文件或它的复选框，不改变选择或抢走其他控件焦点', async () => {
    let resize!: (width: number) => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.classList.contains('import-gallery')) {
          resize = width => this.callback([{ target, contentRect: { width, height: 500 } } as ResizeObserverEntry], this);
        }
      }
      disconnect() {}
      unobserve() {}
    });
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    const card = () => document.querySelector<HTMLElement>('[data-file-id="A/sub/stem.RW2"]')!;
    await act(async () => card().focus());
    await act(async () => resize(300));
    expect(document.activeElement).toBe(card());
    await act(async () => checkbox('选择文件 stem.RW2').focus());
    await act(async () => resize(760));
    expect(document.activeElement).toBe(checkbox('选择文件 stem.RW2'));
    expect(checkbox('选择文件 stem.RW2').checked).toBe(false);
    await act(async () => {
      card().focus();
      card().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => resize(300));
    expect(document.activeElement?.closest('[role=dialog]')).toBeTruthy();
    await click(document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!);
    expect(document.activeElement).toBe(card());
    const all = button('全选来源');
    await act(async () => all.focus());
    await act(async () => resize(760));
    expect(document.activeElement).toBe(all);
  });

  test('selection gives gallery space back when paths are hidden and lets the file tree resize', async () => {
    const api = window.photography as unknown as { chooseDirectory: ReturnType<typeof vi.fn> };
    await choosePathsAndScan(api);
    await emit(completeEvent());

    expect(document.querySelector('.import-path-step')).toBeNull();
    const pathToggle = button('更改路径');
    expect(pathToggle.getAttribute('aria-expanded')).toBe('false');
    await click(pathToggle);
    expect(document.querySelectorAll('.import-path-step .path-picker')).toHaveLength(2);
    expect(button('收起路径').getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.copy-route')).toBeNull();
    expect(document.activeElement).toBe(button('收起路径'));
    await click(button('收起路径'));
    expect(document.querySelector('.import-path-step')).toBeNull();
    expect(document.querySelectorAll('.copy-route')).toHaveLength(1);
    expect(document.activeElement).toBe(button('更改路径'));

    const separator = document.querySelector<HTMLElement>('[role="separator"][aria-label="调整文件树宽度"]');
    expect(separator?.getAttribute('aria-valuenow')).toBe('216');
    await act(async () => {
      separator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(separator?.getAttribute('aria-valuenow')).toBe('236');
    const body = document.querySelector<HTMLElement>('.import-selection__body');
    expect(body?.style.getPropertyValue('--browser-tree-width')).toBe('236px');
    if (!separator || !body) throw new Error('Expected the resizable file tree');
    separator.setPointerCapture = vi.fn();
    separator.hasPointerCapture = vi.fn(() => false);
    body.getBoundingClientRect = vi.fn(() => ({ left: 100 }) as DOMRect);
    await act(async () => {
      separator.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 330 }));
      separator.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 390 }));
      separator.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    expect(body.style.getPropertyValue('--browser-tree-width')).toBe('290px');

    await click(checkbox('选择文件 clip.MP4'));
    await click(button('收起文件夹'));
    expect(button('展开文件夹').getAttribute('aria-expanded')).toBe('false');
    expect(checkbox('选择文件 clip.MP4').checked).toBe(true);
    await click(button('展开文件夹'));
    expect(separator.getAttribute('aria-valuenow')).toBe('290');
    expect(checkbox('选择文件夹 A').checked).toBe(true);
    await click(button('检查复制计划'));
    await click(button('返回挑选'));
    expect(document.querySelector<HTMLElement>('.import-selection__body')?.style.getPropertyValue('--browser-tree-width')).toBe('290px');
  });

  test('selection summary stays in its own bottom row when there are no scan issues', async () => {
    const api = window.photography as unknown as { chooseDirectory: ReturnType<typeof vi.fn> };
    await choosePathsAndScan(api);
    await emit(completeEvent());

    const galleryBody = document.querySelector<HTMLElement>('.import-selection__body');
    const summary = document.querySelector<HTMLElement>('.import-selection-summary');
    expect(galleryBody).not.toBeNull();
    expect(summary).not.toBeNull();
    expect(document.querySelector('.import-selection > .notice')).toBeNull();
    expect(getComputedStyle(galleryBody!).gridRow).toBe('3');
    expect(getComputedStyle(summary!).gridRow).toBe('4');
    expect(getComputedStyle(document.querySelector('.import-selection')!).gridTemplateRows).toContain('minmax(54px, auto)');

    await emit({
      ...completeEvent(),
      issues: [{ id: 'skipped-link', severity: 'notice', code: 'symlink-skipped', message: '已跳过符号链接' }],
    });
    const notice = document.querySelector<HTMLElement>('.import-selection > .notice');
    expect(notice).not.toBeNull();
    expect(notice?.querySelector('summary')?.textContent).toContain('扫描注意事项 · 1 项');
    expect(notice?.querySelector('.continuous-list')?.textContent).toContain('已跳过符号链接');
    expect(getComputedStyle(notice!).gridRow).toBe('2');
    expect(getComputedStyle(document.querySelector<HTMLElement>('.import-selection__body')!).gridRow).toBe('3');
    expect(getComputedStyle(document.querySelector<HTMLElement>('.import-selection-summary')!).gridRow).toBe('4');
  });

  test('changing hidden scope cancels the old scan, clears selection, and waits for an explicit rescan', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      startImportScan: ReturnType<typeof vi.fn>;
      cancelImportScan: ReturnType<typeof vi.fn>;
      updatePreferences: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit(completeEvent());
    await click(checkbox('选择格式 MP4（2 个文件）'));

    await click(button('更改路径'));
    await click(checkbox('显示隐藏项目'));

    expect(api.cancelImportScan).toHaveBeenCalledWith(scanId);
    expect(api.updatePreferences).toHaveBeenCalledWith({ importer: { includeHidden: true } });
    expect(api.startImportScan).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.import-selection')).toBeNull();
    expect(button('重新扫描')).toBeTruthy();

    await click(button('重新扫描'));
    expect(api.startImportScan).toHaveBeenCalledTimes(2);
    expect(api.startImportScan.mock.calls[1][0]).toMatchObject({ includeHidden: true });
  });

  test('invalidates the prepared main-process plan when selection changes, returning, or unmounting', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      invalidateImportPlan: ReturnType<typeof vi.fn>;
      cancelImportScan: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    api.invalidateImportPlan.mockClear();

    await click(checkbox('选择文件 clip.MP4'));
    expect(api.invalidateImportPlan).toHaveBeenCalledTimes(1);
    await click(button('检查复制计划'));
    await click(button('返回挑选'));
    expect(api.invalidateImportPlan).toHaveBeenCalledTimes(2);

    await act(async () => root?.unmount());
    root = undefined;
    expect(api.invalidateImportPlan).toHaveBeenCalledTimes(3);
    expect(api.cancelImportScan).toHaveBeenCalledWith(scanId);
  });

  test('renders the source root as a selectable subtree including root-level files and child folders', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
    };
    const rootFile = sourceFile('README.TXT', 50, 'other');
    await choosePathsAndScan(api);
    await emit({
      type: 'progress',
      scanId,
      files: [rootFile, files.raw, files.jpeg, files.bVideo],
      scannedFiles: 5,
      scannedBytes: 1_050,
    });
    const complete = completeEvent();
    await emit({
      ...complete,
      extensions: [...complete.extensions, { extension: 'TXT', count: 1 }],
      summary: { files: 5, bytes: 1_050, blocking: 0 },
    });

    await click(checkbox('选择文件夹 来源根目录'));

    expect(checkbox('选择文件 README.TXT').checked).toBe(true);
    expect(checkbox('选择文件 clip.MP4').checked).toBe(true);
    expect(checkbox('选择文件 stem.RW2').checked).toBe(true);
    expect(checkbox('选择文件 second.MP4').checked).toBe(true);
    expect(document.body.textContent).toContain('已选 5 个文件');

    const genericCard = document.querySelector<HTMLElement>('[data-file-id="README.TXT"]');
    await act(async () => {
      genericCard?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(document.querySelector('.file-preview__generic-layout')).not.toBeNull();
    expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('README.TXT');
    await click(document.querySelector<HTMLButtonElement>('.file-preview__generic-bar [aria-label="更多操作"]')!);
    expect(document.querySelector('.preview-actions-menu [aria-label="复制路径"]')).not.toBeNull();
    expect(document.querySelector('.preview-actions-menu [aria-label="选择打开应用"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="上一项"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="下一项"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="关闭快速预览"]')).not.toBeNull();
  });

  test('re-activating a folder scrolls again and reduced motion requests an immediate jump', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit({
      type: 'progress',
      scanId,
      files: [files.raw, files.jpeg, files.bVideo],
      scannedFiles: 4,
      scannedBytes: 1_000,
    });
    await emit(completeEvent());

    const folderA = [...document.querySelectorAll<HTMLButtonElement>('.import-folder-node > button')]
      .find((item) => item.textContent?.includes('A'));
    if (!folderA) throw new Error('Expected folder A navigation');
    await click(folderA);
    await click(checkbox('选择文件 clip.MP4'));
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    const gallery = document.querySelector<HTMLElement>('.import-gallery');
    if (!gallery) throw new Error('Expected gallery');
    gallery.scrollTop = 500;
    await click(folderA);

    expect(scrollToMock).toHaveBeenCalledTimes(2);
    expect(scrollToMock.mock.calls[1][0]).toMatchObject({ behavior: 'smooth' });

    (window.matchMedia as ReturnType<typeof vi.fn>).mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    const folderB = [...document.querySelectorAll<HTMLButtonElement>('.import-folder-node > button')]
      .find((item) => item.textContent?.includes('B'));
    if (!folderB) throw new Error('Expected folder B navigation');
    await click(folderB);
    expect(scrollToMock.mock.calls[2][0]).toMatchObject({ behavior: 'auto' });
  });

  test('quick preview is modal, traps focus, restores its opener, and navigates without changing selection', async () => {
    // This assertion exercises a cold full-size request even if a plan preview
    // previously opened the same file in this test process.
    forgetCache(thumbnailRevision(files.jpeg.path, files.jpeg.identity) + 2048);
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      getThumbnail: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit({
      type: 'progress',
      scanId,
      files: [files.raw, files.jpeg, files.bVideo],
      scannedFiles: 4,
      scannedBytes: 1_000,
    });
    await emit(completeEvent());

    const card = document.querySelector<HTMLElement>('[data-file-id="A/clip.MP4"]');
    if (!card) throw new Error('Expected first gallery card');
    await act(async () => card.focus());
    expect(document.activeElement).toBe(card);
    await act(async () => {
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const closeButton = document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]');
    const background = document.querySelector<HTMLElement>('.import-selection__body');
    expect(dialog?.textContent).toContain('clip.MP4');
    expect(dialog?.textContent).toContain('播放视频');
    expect(dialog?.querySelector('.file-preview__identity code')?.textContent).toBe('A/clip.MP4');
    expect(dialog?.querySelector('.compare-preview__panel.is-compact')).not.toBeNull();
    const previousButton = dialog?.querySelector<HTMLButtonElement>('[aria-label="上一项"]');
    const nextButton = dialog?.querySelector<HTMLButtonElement>('[aria-label="下一项"]');
    expect(previousButton?.disabled).toBe(true);
    expect(nextButton?.disabled).toBe(false);
    expect([...dialog!.querySelectorAll<HTMLButtonElement>('.single-file-preview__controls > button, .single-file-preview__controls > div > button')]
      .map((item) => item.getAttribute('aria-label') ?? item.textContent?.trim())).toEqual([
      '显示元数据', '更多操作', '关闭快速预览',
    ]);
    expect(dialog?.querySelector('.single-file-preview__bar')?.contains(closeButton!)).toBe(true);
    expect(dialog?.querySelector('aside[aria-label="元数据"]')).toBeNull();
    expect(dialog?.querySelector('[aria-label="显示元数据"]')).not.toBeNull();
    expect(getComputedStyle(dialog!.querySelector('.file-preview-dialog__body')!).padding).toBe('0px');
    expect(getComputedStyle(dialog!.querySelector('.compare-preview__canvas')!).padding).toBe('0px');
    expect(dialog?.querySelector('[aria-label="更多操作"]')).not.toBeNull();
    expect(document.activeElement).toBe(closeButton);
    expect(background?.inert).toBe(true);
    expect(background?.getAttribute('aria-hidden')).toBe('true');
    expect(dialog!.querySelector('[aria-hidden="true"][tabindex="0"]')).toBeNull();
    expect(checkbox('选择文件 clip.MP4').checked).toBe(false);

    await act(async () => {
      dialog!.querySelector<HTMLElement>('[data-preview-focus-guard="end"]')!.focus();
    });
    expect(document.activeElement).toBe(nextButton);
    await act(async () => {
      dialog!.querySelector<HTMLElement>('[data-preview-focus-guard="start"]')!.focus();
    });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('播放视频');

    await click(nextButton!);
    expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('A/sub/stem.JPG');
    await click(document.querySelector<HTMLButtonElement>('[aria-label="上一项"]')!);
    expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('A/clip.MP4');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await Promise.resolve();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('stem.JPG');
    expect(api.getThumbnail).toHaveBeenCalledWith('/media/CARD/A/sub/stem.JPG', 2048, false, expect.any(String));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭快速预览');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('A/clip.MP4');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(card);
    expect(background?.inert).toBe(false);
    expect(background?.hasAttribute('aria-hidden')).toBe(false);
    expect(checkbox('选择文件 clip.MP4').checked).toBe(false);
  });

  test('rotates the current preview in 90-degree steps while keeping fit controls and file navigation usable', async () => {
    const api = window.photography as unknown as { chooseDirectory: ReturnType<typeof vi.fn> };
    await choosePathsAndScan(api);
    await emit({
      type: 'progress',
      scanId,
      files: [files.raw, files.jpeg, files.bVideo],
      scannedFiles: 4,
      scannedBytes: 1_000,
    });
    await emit(completeEvent());

    const card = document.querySelector<HTMLElement>('[data-file-id="A/sub/stem.JPG"]');
    await act(async () => {
      card?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    const rotateClockwise = () => click(document.querySelector<HTMLButtonElement>('[aria-label="顺时针旋转 90°"]')!);
    const rotateCounterClockwise = () => act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'R', shiftKey: true, bubbles: true }));
    });

    await rotateCounterClockwise();
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(270deg)');
    expect(document.querySelector('.compare-preview__media')?.classList.contains('is-quarter-turn')).toBe(true);
    await rotateClockwise();
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(0deg)');
    await rotateClockwise();
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
    expect(document.querySelector('.compare-preview__media')?.classList.contains('is-quarter-turn')).toBe(true);
    expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('90°');
    await click(button('100%'));
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
    await click(button('适应窗口'));
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');

    await rotateClockwise();
    await rotateClockwise();
    await rotateClockwise();
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(0deg)');
    expect(document.querySelector('.compare-preview__media')?.classList.contains('is-quarter-turn')).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    });
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'R', shiftKey: true, bubbles: true }));
    });
    expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(0deg)');
    await rotateClockwise();
    await click(document.querySelector<HTMLButtonElement>('[aria-label="上一项"]')!);
    expect(document.querySelector('.compare-preview__media')).toBeNull();
    expect(document.querySelector('[aria-label="播放视频"]')).not.toBeNull();
  });

  test('quick preview remembers metadata visibility after closing and opening another file', async () => {
    const api = window.photography as unknown as { chooseDirectory: ReturnType<typeof vi.fn> };
    await choosePathsAndScan(api);
    await emit({
      type: 'progress',
      scanId,
      files: [files.raw, files.jpeg, files.bVideo],
      scannedFiles: 4,
      scannedBytes: 1_000,
    });
    await emit(completeEvent());

    const openCard = async (fileId: string) => {
      const card = document.querySelector<HTMLElement>(`[data-file-id="${fileId}"]`);
      if (!card) throw new Error(`Missing gallery card: ${fileId}`);
      await act(async () => {
        card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });
    };

    await openCard('A/clip.MP4');
    expect(document.querySelector('aside[aria-label="元数据"]')).toBeNull();
    await click(document.querySelector<HTMLButtonElement>('[aria-label="显示元数据"]')!);
    expect(document.querySelector('aside[aria-label="元数据"]')).not.toBeNull();
    await click(document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!);

    await openCard('A/sub/stem.JPG');
    expect(document.querySelector('aside[aria-label="元数据"]')).not.toBeNull();
    await click(document.querySelector<HTMLButtonElement>('[aria-label="收起元数据"]')!);
    await click(document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!);

    await openCard('A/clip.MP4');
    expect(document.querySelector('aside[aria-label="元数据"]')).toBeNull();
    expect(document.querySelector('[aria-label="显示元数据"]')).not.toBeNull();
  });

  test('loads video duration only for visible gallery cards and the opened preview', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      getMetadata: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const videoCard = document.querySelector<HTMLElement>('[data-file-id="A/clip.MP4"]');
    expect(videoCard?.textContent).toContain('01:23');
    expect(api.getMetadata).toHaveBeenCalledWith('/media/CARD/A/clip.MP4', expect.any(String), false);

    await act(async () => {
      videoCard?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('时长 01:23');
  });

  test('reviews exactly the selected IDs and blocks final confirmation when the immutable plan has blocking issues', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
    };
    const blockedPlan = importPlan({
      issues: Object.freeze([{
        id: 'blocking-space',
        severity: 'blocking',
        code: 'insufficient-space',
        message: '目标磁盘空间不足，至少还需要 2 GB',
        path: '/photos/2026-08-25-shoot',
      }]),
      summary: Object.freeze({
        selected: 3,
        copy: 1,
        skipped: 1,
        conflicts: 1,
        blocking: 1,
        selectedBytes: 700,
        copyBytes: 100,
        sourceFolders: 2,
      }),
    });
    api.createImportPlan.mockResolvedValueOnce(blockedPlan);

    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(checkbox('选择文件 stem.RW2'));
    await click(checkbox('选择文件 stem.JPG'));
    await click(button('检查复制计划'));

    expect(api.createImportPlan).toHaveBeenCalledWith({ taskId: expect.any(String),
      scanId,
      destinationRoot: '/photos/2026-08-25-shoot',
      selectedFileIds: ['A/clip.MP4', 'A/sub/stem.RW2', 'A/sub/stem.JPG'],
      verification: 'size',
    });
    expect(document.body.textContent).toContain('复制1');
    expect(document.body.textContent).toContain('相同跳过1');
    expect(document.body.textContent).toContain('冲突1');
    expect(document.body.textContent).toContain('目标磁盘空间不足，至少还需要 2 GB');
    expect(button('最终确认').disabled).toBe(true);
  });

  test('locks selection during copy and blocks acceptance while stopped-copy recovery needs attention', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
      stopImport: ReturnType<typeof vi.fn>;
      getThumbnail: ReturnType<typeof vi.fn>;
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
      openPath: ReturnType<typeof vi.fn>;
    };
    const safePlan = importPlan({
      entries: Object.freeze([{ ...importPlan().entries[0], id: 'copy-258' }]),
      summary: Object.freeze({
        selected: 260,
        copy: 258,
        skipped: 2,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 1_048_576_000,
        copyBytes: 943_718_400,
        sourceFolders: 7,
      }),
    });
    api.createImportPlan.mockResolvedValueOnce(safePlan);
    let finishExecution: ((result: ImportExecutionResult) => void) | undefined;
    api.executeImport.mockImplementationOnce(() => new Promise((resolve) => {
      finishExecution = resolve;
    }));
    api.getImportRecoverySummary.mockResolvedValueOnce({
      required: true,
      sourceRoot: '/media/CARD',
      destinationRoot: '/photos/recovered-batch',
      completedFiles: 80,
      totalFiles: 258,
      updatedAt: '2026-08-25T03:05:00.000Z',
      needsAttention: true,
      paths: [
        '/photos/recovered-batch/.photography-import-partial',
        '/app-data/import-recovery-checkpoint.json',
      ],
    });

    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.textContent).toContain('/media/CARD');
    expect(dialog?.textContent).toContain('/photos/2026-08-25-shoot');
    expect(dialog?.textContent).toContain('来源文件会保留');
    expect(dialog?.textContent).toContain('绝不覆盖');
    expect(dialog?.querySelector('[data-confirmation-cancel]')).toBe(document.activeElement);
    await click(button('复制 258 个文件'));

    expect(api.executeImport).toHaveBeenCalledWith(safePlan.id);
    expect(document.querySelector('.import-selection')).toBeNull();
    const thumbnailCallsAtExecution = api.getThumbnail.mock.calls.length;
    await emitProgress({
      phase: 'copying',
      completedFiles: 80,
      totalFiles: 258,
      copiedBytes: 314_572_800,
      totalBytes: 943_718_400,
      currentRelativePath: 'A/clip.MP4',
      bytesPerSecond: 52_428_800,
    });
    expect(document.body.textContent).toContain('80 / 258');
    expect(document.body.textContent).toContain('50.0 MB/s');
    expect(api.getThumbnail).toHaveBeenCalledTimes(thumbnailCallsAtExecution);
    expect(document.querySelectorAll('.import-execution .button').length).toBe(1);
    api.stopImport.mockRejectedValueOnce(new Error('停止请求未发送'));
    await click(button('停止导入'));
    expect(api.stopImport).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.import-workspace--executing')).not.toBeNull();
    expect(document.body.textContent).toContain('停止导入失败');
    expect(document.body.textContent).toContain('停止请求未发送');

    await act(async () => {
      finishExecution?.({
        status: 'stopped',
        copied: 80,
        skipped: 2,
        failed: 0,
        issues: [],
        message: '素材复制已停止；已完成文件保留，当前半成品已清理',
        destinationRoot: '/photos/recovered-batch',
      });
      await Promise.resolve();
    });
    expect(api.getImportRecoverySummary).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已复制80');
    expect(document.body.textContent).toContain('未开始178');
    expect(document.body.textContent).toContain('已跳过2');
    expect(document.body.textContent).toContain('源文件仍在原处');
    expect(document.body.textContent).toContain('需要人工检查恢复状态');
    expect(document.body.textContent).toContain('/photos/recovered-batch');
    expect(document.body.textContent).toContain('/photos/recovered-batch/.photography-import-partial');
    expect(document.body.textContent).toContain('/app-data/import-recovery-checkpoint.json');
    expect(document.body.textContent).not.toContain('前往导入归类');
    api.openPath.mockResolvedValueOnce('目录不可访问');
    await click(button('打开批次目录'));
    expect(api.openPath).toHaveBeenCalledWith('/photos/recovered-batch');
    expect(document.body.textContent).toContain('无法打开批次目录：目录不可访问');
    expect(document.body.textContent).toContain('请先处理恢复状态');
    expect(document.body.textContent).not.toContain('接受当前结果');
    expect(document.body.textContent).not.toContain('前往导入归类');
    expect(openClassification).not.toHaveBeenCalled();
  });

  test('allows a safe incomplete result to be accepted before classification handoff', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
    };
    const safePlan = importPlan({
      entries: Object.freeze([importPlan().entries[0]]),
      summary: Object.freeze({
        selected: 2,
        copy: 2,
        skipped: 0,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 200,
        copyBytes: 200,
        sourceFolders: 1,
      }),
    });
    api.createImportPlan.mockResolvedValueOnce(safePlan);
    api.executeImport.mockResolvedValueOnce({
      status: 'stopped',
      copied: 1,
      skipped: 0,
      failed: 0,
      issues: [],
      message: '素材复制已停止；已完成文件保留，当前半成品已清理',
      destinationRoot: '/photos/safe-incomplete',
    });
    api.getImportRecoverySummary.mockResolvedValueOnce({
      required: false,
      destinationRoot: '/photos/safe-incomplete',
      needsAttention: false,
      paths: [],
    });

    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 2 个文件'));

    expect(document.body.textContent).not.toContain('前往导入归类');
    await click(button('接受当前结果'));
    await click(button('前往导入归类'));
    expect(openClassification).toHaveBeenCalledTimes(1);
    expect(openClassification).toHaveBeenCalledWith('/photos/safe-incomplete');
  });

  test('lifts a required stopped-copy recovery gate to App before navigation can resume', async () => {
    const api = window.photography as unknown as {
      getPreferences: ReturnType<typeof vi.fn>;
      getRecoverySummary: ReturnType<typeof vi.fn>;
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
    };
    api.createImportPlan.mockResolvedValueOnce(importPlan({
      entries: Object.freeze([importPlan().entries[0]]),
      summary: Object.freeze({
        selected: 1,
        copy: 1,
        skipped: 0,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 100,
        copyBytes: 100,
        sourceFolders: 1,
      }),
    }));
    api.getImportRecoverySummary
      .mockResolvedValueOnce({ required: false })
      .mockResolvedValueOnce({
        required: true,
        sourceRoot: '/media/CARD',
        destinationRoot: '/photos/requires-recovery',
        completedFiles: 1,
        totalFiles: 2,
        needsAttention: true,
        paths: ['/photos/requires-recovery/A/clip.partial'],
      });
    api.executeImport.mockResolvedValueOnce({
      status: 'stopped',
      copied: 1,
      skipped: 0,
      failed: 0,
      issues: [],
      message: '素材复制已停止',
      destinationRoot: '/photos/requires-recovery',
    });

    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await choosePathsAndScan(api as unknown as { chooseDirectory: ReturnType<typeof vi.fn> });
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 1 个文件'));

    expect(document.body.textContent).toContain('检测到未完成的素材复制');
    expect(document.body.textContent).toContain('/photos/requires-recovery/A/clip.partial');
    expect(document.querySelector('.sidebar')).toBeNull();
    expect(document.querySelector('.workspace--classify')).toBeNull();
  });

  test('复制完成后可以继续选择路径，不自动重扫或携带上一批计划', async () => {
    vi.mocked(window.photography.createImportPlan).mockResolvedValueOnce(importPlan({
      entries: [importPlan().entries[0]],
      summary: { ...importPlan().summary, selected: 1, skipped: 0, conflicts: 0, selectedBytes: 100, sourceFolders: 1 },
    }));
    await choosePathsAndScan(vi.mocked(window.photography));
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 1 个文件'));
    await click(button('返回路径选择'));
    expect(document.querySelector('.import-path-step')?.textContent).toContain('/media/CARD');
    expect(document.querySelector('.import-path-step')?.textContent).toContain('/photos/2026-08-25-shoot');
    expect(document.querySelector('.import-plan,.import-result,.import-gallery')).toBeNull();
    expect(window.photography.startImportScan).toHaveBeenCalledOnce();
    expect(window.photography.executeImport).toHaveBeenCalledOnce();
    expect(openClassification).not.toHaveBeenCalled();
  });

  test('completed copy focuses and announces the result, then hands off its authoritative destination exactly once', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
    };
    api.createImportPlan.mockResolvedValueOnce(importPlan({
      entries: Object.freeze([importPlan().entries[0]]),
      summary: Object.freeze({
        selected: 1,
        copy: 1,
        skipped: 0,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 100,
        copyBytes: 100,
        sourceFolders: 1,
      }),
    }));
    api.executeImport.mockResolvedValueOnce({
      status: 'completed',
      copied: 1,
      skipped: 0,
      failed: 0,
      issues: [],
      message: '素材复制完成',
      destinationRoot: '/photos/authoritative-result',
    });
    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 1 个文件'));
    const announcedResult = document.querySelector<HTMLElement>('.import-result');
    expect(announcedResult?.getAttribute('role')).toBe('status');
    expect(announcedResult?.getAttribute('aria-live')).toBe('polite');
    expect(announcedResult?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(announcedResult);
    expect(announcedResult?.textContent).toContain('/photos/authoritative-result');
    await click(button('前往导入归类'));

    expect(openClassification).toHaveBeenCalledTimes(1);
    expect(openClassification).toHaveBeenCalledWith('/photos/authoritative-result');
  });

  test('consumes a classification handoff once and revalidates its draft on later workspace remounts', async () => {
    const api = window.photography as unknown as {
      getImportRecoverySummary: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
      scanSourceFolders: ReturnType<typeof vi.fn>;
    };
    api.createImportPlan.mockResolvedValueOnce(importPlan({
      entries: Object.freeze([importPlan().entries[0]]),
      summary: Object.freeze({
        selected: 1,
        copy: 1,
        skipped: 0,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 100,
        copyBytes: 100,
        sourceFolders: 1,
      }),
    }));
    api.getImportRecoverySummary.mockResolvedValue({ required: false });
    api.executeImport.mockResolvedValueOnce({
      status: 'completed',
      copied: 1,
      skipped: 0,
      failed: 0,
      issues: [],
      message: '素材复制完成',
      destinationRoot: '/photos/one-shot-handoff',
    });

    await act(async () => root?.unmount());
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await choosePathsAndScan(api as unknown as { chooseDirectory: ReturnType<typeof vi.fn> });
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 1 个文件'));
    await click(button('前往导入归类'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api.scanSourceFolders).toHaveBeenCalledTimes(1);
    expect(api.scanSourceFolders).toHaveBeenCalledWith({ taskId: expect.any(String),
      root: '/photos/one-shot-handoff',
      includeHidden: false,
    });

    await click(button('素材导入'));
    await click(button('导入归类'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.scanSourceFolders).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('已恢复本次归类草稿');
  });

  test('a blocked execution discards the stale prepared plan and returns to selection for replanning', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      createImportPlan: ReturnType<typeof vi.fn>;
      executeImport: ReturnType<typeof vi.fn>;
    };
    const safePlan = importPlan({
      entries: Object.freeze([importPlan().entries[0]]),
      summary: Object.freeze({
        selected: 1,
        copy: 1,
        skipped: 0,
        conflicts: 0,
        blocking: 0,
        selectedBytes: 100,
        copyBytes: 100,
        sourceFolders: 1,
      }),
    });
    api.createImportPlan.mockResolvedValue(safePlan);
    api.executeImport.mockResolvedValueOnce({
      status: 'blocked',
      copied: 0,
      skipped: 0,
      failed: 0,
      issues: [{
        id: 'changed',
        severity: 'blocking',
        code: 'changed-since-plan',
        message: '磁盘状态已变化，必须重新检查计划',
      }],
      message: '磁盘状态已变化，未复制任何文件',
      destinationRoot: '/photos/2026-08-25-shoot',
    });

    await choosePathsAndScan(api);
    await emit({ type: 'progress', scanId, files: Object.values(files), scannedFiles: 4, scannedBytes: 1_000 });
    await emit(completeEvent());
    await click(checkbox('选择文件 clip.MP4'));
    await click(button('检查复制计划'));
    await click(button('最终确认'));
    await click(button('复制 1 个文件'));

    expect(document.body.textContent).toContain('复制未开始');
    expect(document.body.textContent).not.toContain('前往导入归类');
    await click(button('返回挑选并重新检查'));
    expect(document.querySelector('.import-selection')).not.toBeNull();
    expect(button('检查复制计划')).toBeTruthy();
    await click(button('检查复制计划'));
    expect(api.createImportPlan).toHaveBeenCalledTimes(2);
  });
});
