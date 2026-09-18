/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { DuplicatesWorkspace } from '../src/renderer/screens/DuplicatesWorkspace';
import type { AppPreferences, DuplicateFile, DuplicateScanProgress, DuplicateScanResult, PhotographyApi } from '../src/shared/contracts';

const preferences: AppPreferences = {
  lastWorkspace: 'duplicates',
  reconcile: { extensionsA: [], extensionsB: [] },
  browser: { sortField: 'name', sortDirection: 'asc' },
  duplicates: { root: '/media/photos', extensions: ['JPG'], includeHidden: false },
  importer: { includeHidden: false },
  sidecarExtensions: ['XMP'],
};

let root: Root | undefined;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')]
    .find((item) => item.textContent?.includes(label));
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

test('stopping a scan cancels its task and discards even a late result', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
  let finishScan: (result: DuplicateScanResult) => void = () => undefined;
  const scanDuplicates = vi.fn(() => new Promise<DuplicateScanResult>((resolve) => {
    finishScan = resolve;
  }));
  const cancelDuplicateScan = vi.fn(async () => undefined);
  let progressListener: ((progress: DuplicateScanProgress) => void) | undefined;
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: 2 }], warnings: [] })),
    scanDuplicates,
    cancelDuplicateScan,
    onDuplicateScanProgress: vi.fn((listener) => { progressListener = listener; return () => { progressListener = undefined; }; }),
    updatePreferences: vi.fn(async () => preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(
    <DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />,
  ));

  await act(async () => button('开始扫描').click());
  expect(scanDuplicates).toHaveBeenCalledWith(expect.objectContaining({
    scanId: '11111111-1111-4111-8111-111111111111',
    root: '/media/photos',
  }));
  await act(async () => progressListener?.({
    scanId: '11111111-1111-4111-8111-111111111111',
    stage: 'fingerprinting', completed: 8, total: 10,
  }));
  expect(document.body.textContent).toContain('8 / 10');
  expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('8');
  await act(async () => button('停止扫描').click());
  expect(cancelDuplicateScan).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');

  await act(async () => finishScan({
    root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 2,
  }));
  expect(document.body.textContent).toContain('扫描已停止');
  expect(document.body.textContent).not.toContain('已扫描文件');
  expect(button('开始扫描').disabled).toBe(false);
});

test('requires a retained copy and confirmation before moving selected duplicates', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  const scanId = '11111111-1111-4111-8111-111111111111';
  vi.stubGlobal('crypto', { randomUUID: () => scanId });
  const file = (name: string): DuplicateFile => ({
    path: `/media/photos/${name}`, name, stem: name.slice(0, -4), extension: 'JPG',
    size: 100, mtimeMs: 1, kind: 'image', identity: { size: 100, mtimeMs: 1, ino: 1, dev: 1 },
    sidecars: [], possibleSidecars: [], sidecarCheckIncomplete: false,
  });
  const files = [file('first.jpg'), file('second.jpg')];
  files[0].sidecars = [{ path: '/media/photos/first.jpg.xmp', name: 'first.jpg.xmp', extension: 'XMP' }];
  const plainFiles = [file('third.jpg'), file('fourth.jpg')];
  const uncertainFiles = [file('fifth.jpg'), file('sixth.jpg')];
  uncertainFiles[0].sidecars = [{ path: '/media/photos/fifth.jpg.xmp', name: 'fifth.jpg.xmp', extension: 'XMP' }];
  uncertainFiles[1].possibleSidecars = [{ path: '/media/photos/sixth.xmp', name: 'sixth.xmp', extension: 'XMP' }];
  const scanResult: DuplicateScanResult = {
    root: '/media/photos', scannedAt: '2026-09-18', scannedFiles: 6, warnings: [],
    groups: [
      { id: 'one', size: 100, wastedBytes: 100, files },
      { id: 'two', size: 100, wastedBytes: 100, files: plainFiles },
      { id: 'three', size: 100, wastedBytes: 100, files: uncertainFiles },
    ],
  };
  const trashDuplicates = vi.fn(async () => ({
    trashedPaths: [files[0].path], failures: [],
    result: { ...scanResult, groups: [] },
  }));
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: 2 }], warnings: [] })),
    scanDuplicates: vi.fn(async () => scanResult),
    cancelDuplicateScan: vi.fn(async () => undefined),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    trashDuplicates,
    updatePreferences: vi.fn(async () => preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(
    <DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />,
  ));
  await act(async () => button('开始扫描').click());

  const first = document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${files[0].path}"]`)!;
  const second = document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${files[1].path}"]`)!;
  expect(document.body.textContent).toContain('有附属 · XMP');
  expect(document.body.textContent).toContain('未发现附属');
  expect(document.body.textContent).toContain('疑似有附属');
  await act(async () => button('优先保留有附属文件').click());
  expect(second.checked).toBe(true);
  expect(first.disabled).toBe(true);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${plainFiles[0].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${plainFiles[1].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[1].path}"]`)?.checked).toBe(false);
  await act(async () => button('清空勾选').click());
  await act(async () => first.click());
  expect(second.disabled).toBe(true);
  expect(trashDuplicates).not.toHaveBeenCalled();

  await act(async () => button('移入回收站').click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(files[0].path);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(files[1].path);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('带有或可能带有附属文件');
  await act(async () => button('确认移入回收站').click());

  expect(trashDuplicates).toHaveBeenCalledWith({ scanId, paths: [files[0].path] });
  expect(document.body.textContent).toContain('已将 1 个文件移入系统回收站');
});
