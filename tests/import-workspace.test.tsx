/**
 * @vitest-environment jsdom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  AppPreferences,
  ImportScanEvent,
  ImportSourceFile,
  ImportSourceFolderNode,
  PhotographyApi,
  PreferencesPatch,
} from '../src/shared/contracts';
import { ImportWorkspace } from '../src/renderer/screens/ImportWorkspace';

const scanId = '10101010-1010-4010-8010-101010101010';
let listener: ((event: ImportScanEvent) => void) | undefined;
let root: Root | undefined;
let scrollToMock: ReturnType<typeof vi.fn>;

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
  listener = undefined;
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
      this.callback([{ target, contentRect: { width: 760, height: 640 } } as ResizeObserverEntry], this);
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
    onImportScanEvent: vi.fn((nextListener: (event: ImportScanEvent) => void) => {
      listener = nextListener;
      return () => { listener = undefined; };
    }),
    updatePreferences: vi.fn(async (patch: PreferencesPatch) => ({
      ...initialPreferences,
      importer: { ...initialPreferences.importer, ...patch.importer },
    })),
    getThumbnail: vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 640,
      height: 480,
      source: 'cache' as const,
    })),
  };
  (window as unknown as { photography: PhotographyApi }).photography = api as unknown as PhotographyApi;

  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <ImportWorkspace
        preferences={initialPreferences}
        setPreferences={() => undefined}
        onOpenClassification={() => undefined}
        onExecutionStateChange={() => undefined}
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
  test('scans batches first, then selects actual formats, folder subtrees, and individual file IDs', async () => {
    const api = window.photography as unknown as {
      chooseDirectory: ReturnType<typeof vi.fn>;
      startImportScan: ReturnType<typeof vi.fn>;
    };
    await choosePathsAndScan(api);

    expect(api.startImportScan).toHaveBeenCalledWith({
      scanId,
      sourceRoot: '/media/CARD',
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
    card.focus();
    expect(document.activeElement).toBe(card);
    await act(async () => {
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await Promise.resolve();
    });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const closeButton = document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]');
    const nextButton = document.querySelector<HTMLButtonElement>('[aria-label="下一个文件"]');
    const background = document.querySelector<HTMLElement>('.import-selection__body');
    expect(dialog?.textContent).toContain('clip.MP4');
    expect(document.activeElement).toBe(closeButton);
    expect(background?.inert).toBe(true);
    expect(background?.getAttribute('aria-hidden')).toBe('true');
    expect(checkbox('选择文件 clip.MP4').checked).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    });
    expect(document.activeElement).toBe(nextButton);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(document.activeElement).toBe(closeButton);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await Promise.resolve();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('stem.JPG');
    expect(api.getThumbnail).toHaveBeenCalledWith('/media/CARD/A/sub/stem.JPG', 1800);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(card);
    expect(background?.inert).toBe(false);
    expect(background?.hasAttribute('aria-hidden')).toBe(false);
    expect(checkbox('选择文件 clip.MP4').checked).toBe(false);
  });
});
