/** @vitest-environment jsdom */
import { act } from 'react';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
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

async function renderPagedResult(groupSizes: number[], vim = false) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} });
  const groups = groupSizes.map((size, groupIndex) => {
    const files: DuplicateFile[] = Array.from({ length: size }, (_, index) => ({
      path: `/media/photos/group-${groupIndex}/${String(index).padStart(4, '0')}.jpg`,
      name: `${String(index).padStart(4, '0')}.jpg`, stem: String(index), extension: 'JPG',
      size: 100, mtimeMs: index + 1, kind: 'image',
      identity: { size: 100, mtimeMs: index + 1, ino: index + 1, dev: 1 },
      sidecars: [], possibleSidecars: [], sidecarCheckIncomplete: false,
    }));
    return { id: `group-${groupIndex}`, files, size: 100, wastedBytes: 100 * (size - 1) };
  });
  const result: DuplicateScanResult = { root: '/media/photos', scannedAt: '2026-11-06', scannedFiles: groupSizes.reduce((sum, value) => sum + value, 0), groups, warnings: [] };
  const cleanupListeners = new Set<(progress: import('../src/shared/contracts').CleanupProgress) => void>();
  const trashDuplicates = vi.fn().mockResolvedValue({ result: { ...result, groups: [] }, trashedPaths: [], trashedSidecarPaths: [], failures: [] });
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: result.scannedFiles }], warnings: [] })),
    scanDuplicates: vi.fn(async () => result),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(async () => preferences),
    trashDuplicates,
    cancelCleanup: vi.fn().mockResolvedValue(undefined),
    onCleanupProgress: vi.fn(listener => { cleanupListeners.add(listener); return () => { cleanupListeners.delete(listener); }; }),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<KeyboardModeContext value={vim ? 'vim' : 'standard'}><DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} /></KeyboardModeContext>));
  await act(async () => button('开始扫描').click());
  return { result, trashDuplicates, cleanupListeners };
}

test('result pagination bounds file rows even within a huge group and keeps cross-page cleanup selections', async () => {
  const { result, trashDuplicates } = await renderPagedResult([205]);
  expect(document.querySelectorAll('.duplicate-paths__row')).toHaveLength(100);
  expect(document.querySelector('.duplicate-pagination')?.textContent).toContain('第 1 / 3 页');
  const select = async (path: string) => act(async () => document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${path}"]`)!.click());
  await select(result.groups[0].files[0].path);
  await act(async () => button('下一页重复结果').click());
  expect(document.activeElement?.getAttribute('aria-label')).toBe('查重结果分页');
  await select(result.groups[0].files[100].path);
  await act(async () => button('上一页重复结果').click());
  expect(document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${result.groups[0].files[0].path}"]`)?.checked).toBe(true);
  await act(async () => button('下一页重复结果').click());
  await act(async () => button('下一页重复结果').click());
  expect(document.querySelectorAll('.duplicate-paths__row')).toHaveLength(5);
  expect(button('下一页重复结果').disabled).toBe(true);
  expect(document.querySelector('.duplicate-selection__footer')?.textContent).toContain('含其他页的 2 个重复文件');
  expect(document.querySelector('.duplicate-group__selected')?.textContent).toContain('待清理 2 份（其他页 2 份）');
  expect(document.querySelector('.duplicate-group__content header')?.textContent).toContain('保留 203 份');
  await act(async () => button('移入回收站').click());
  const confirmation = document.querySelector('[role="dialog"]')!;
  expect(confirmation.textContent).toContain('其他页勾选的 2 个重复文件');
  expect(confirmation.textContent).toContain(result.groups[0].files[0].path);
  expect(confirmation.querySelectorAll('.is-kept,.is-trashed')).toHaveLength(100);
  expect(document.activeElement).toBe(button('返回检查'));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="重复清理明细下一页"]')!.click());
  expect(confirmation.textContent).toContain(result.groups[0].files[100].path);
  expect(confirmation.querySelectorAll('.is-kept,.is-trashed')).toHaveLength(100);
  expect(trashDuplicates).not.toHaveBeenCalled();
  await act(async () => button('确认移入回收站').click());
  expect(trashDuplicates).toHaveBeenCalledWith(expect.objectContaining({ paths: [result.groups[0].files[0].path, result.groups[0].files[100].path] }));
  expect(document.querySelector('.duplicate-pagination')).toBeNull();
});

test('查重范围可收起和展开，单纯查看配置不重扫或重置勾选', async () => {
  const { result, trashDuplicates } = await renderPagedResult([2]);
  const scope = document.querySelector<HTMLElement>('#duplicate-scope')!;
  expect(scope.hidden).toBe(true);
  const path = result.groups[0].files[0].path;
  const selected = document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${path}"]`)!;
  await act(async () => selected.click());
  expect([...document.querySelectorAll('.duplicate-paths__modified strong')].map(node => node.textContent)).toEqual(['待清理', '保留']);
  await act(async () => button('展开扫描范围').click());
  expect(scope.hidden).toBe(false);
  await act(async () => button('收起扫描范围').click());
  expect(scope.hidden).toBe(true);
  expect(selected.checked).toBe(true);
  expect(window.photography.detectExtensions).toHaveBeenCalledOnce();
  expect(window.photography.scanDuplicates).toHaveBeenCalledOnce();
  expect(trashDuplicates).not.toHaveBeenCalled();
});

test('同名副本在结果行展示相对目录，悬停与清理确认显示完整路径', async () => {
  const { result } = await renderPagedResult([2]);
  const [first, second] = result.groups[0].files;
  const subfolder = '中文归档/外拍/第一天/卡 A';
  const files = [
    { ...first, name: '照片.jpg', path: `${result.root}/${subfolder}/照片.jpg` },
    { ...second, name: '照片.jpg', path: `${result.root}/照片.jpg` },
  ];
  vi.mocked(window.photography.scanDuplicates).mockResolvedValueOnce({
    ...result, groups: [{ ...result.groups[0], files }],
  });
  await act(async () => button('开始扫描').click());
  const labels = [...document.querySelectorAll<HTMLButtonElement>('.duplicate-paths__identity')];
  expect(labels.map(button => button.parentElement?.querySelector('.path-picker__path bdi')?.textContent)).toEqual([`./${subfolder}/`, './']);
  expect(labels[0].title).toContain(files[0].path);
  const disclosure = document.querySelector<HTMLElement>('.duplicate-paths__row summary')!;
  await act(async () => { disclosure.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(document.querySelector<HTMLTextAreaElement>('.path-details-popover textarea')?.value).toBe(files[0].path);
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.activeElement).toBe(disclosure);
  await act(async () => document.querySelector<HTMLInputElement>('.duplicate-paths input')!.click());
  await act(async () => button('移入回收站').click());
  expect(document.querySelector('.is-trashed code')?.textContent).toBe(files[0].path);
  expect(document.querySelector('.is-kept code')?.textContent).toBe(files[1].path);
});

test('改变查重后缀范围清空旧结果，批量勾选不包含无后缀文件', async () => {
  const { trashDuplicates } = await renderPagedResult([2]);
  await act(async () => document.querySelector<HTMLInputElement>('.duplicate-paths input')!.click());
  await act(async () => button('展开扫描范围').click());
  vi.mocked(window.photography.detectExtensions).mockResolvedValueOnce({
    extensions: [{ extension: 'JPG', count: 2 }, { extension: 'RAW', count: 3 }, { extension: '（无后缀）', count: 1 }],
    warnings: [],
  });
  await act(async () => button('重新统计后缀').click());
  expect(document.querySelector('.duplicates-results')).toBeNull();
  await act(async () => button('全选后缀').click());
  expect(document.querySelector('.matching-controls')?.textContent).toContain('2 种后缀 · 5 个文件');
  await act(async () => button('清空后缀').click());
  expect(button('开始扫描').disabled).toBe(true);
  await act(async () => button('全选后缀').click());
  await act(async () => button('开始扫描').click());
  expect(window.photography.scanDuplicates).toHaveBeenLastCalledWith(expect.objectContaining({ extensions: ['JPG', 'RAW'] }));
  expect(button('移入回收站').disabled).toBe(true);
  expect(trashDuplicates).not.toHaveBeenCalled();
});

test('keep rules cover all pages, preserve a copy across page boundaries, and sorting resets pagination', async () => {
  const { result } = await renderPagedResult([205, 2]);
  const rule = document.querySelector<HTMLSelectElement>('.duplicate-keep-rule select')
    ?? [...document.querySelectorAll<HTMLSelectElement>('select')].find(select => [...select.options].some(option => option.value === 'oldest'))!;
  await act(async () => { rule.value = 'oldest'; rule.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => button('勾选待清理副本').click());
  expect(document.body.textContent).toContain('205 个待清理副本');
  // The final page is selected too, but its attachments must not be recounted on every page turn.
  const offPage = result.groups[0].files[204];
  const readAttachments = vi.fn().mockReturnValue(offPage.sidecars);
  Object.defineProperty(offPage, 'sidecars', { get: readAttachments });
  await act(async () => button('下一页重复结果').click());
  expect([...document.querySelectorAll<HTMLInputElement>('.duplicate-paths input')].every(input => input.checked)).toBe(true);
  expect(readAttachments).not.toHaveBeenCalled();
  await act(async () => button('上一页重复结果').click());
  const keeper = document.querySelector<HTMLInputElement>('.duplicate-paths input')!;
  expect(keeper.checked).toBe(false);
  expect(keeper.disabled).toBe(true);
  await act(async () => button('下一页重复结果').click());
  const sort = [...document.querySelectorAll<HTMLSelectElement>('select')].find(select => [...select.options].some(option => option.value === 'waste'))!;
  await act(async () => { sort.value = 'name'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(document.querySelector('.duplicate-pagination')?.textContent).toContain('第 1 / 3 页');
  expect(document.querySelectorAll('.duplicate-paths__row')).toHaveLength(100);
});

test('cleanup on the last page clamps pagination when some duplicate groups remain', async () => {
  const { result, trashDuplicates } = await renderPagedResult([100, 100, 2]);
  trashDuplicates.mockResolvedValue({
    result: { ...result, groups: result.groups.slice(0, 2) },
    trashedPaths: [result.groups[2].files[0].path], trashedSidecarPaths: [], failures: [],
  });
  await act(async () => button('下一页重复结果').click());
  await act(async () => button('下一页重复结果').click());
  await act(async () => document.querySelector<HTMLInputElement>('.duplicate-paths input')!.click());
  await act(async () => button('移入回收站').click());
  await act(async () => button('确认移入回收站').click());
  expect(document.querySelector('.duplicate-pagination')?.textContent).toContain('第 2 / 2 页');
  expect(document.querySelectorAll('.duplicate-paths__row')).toHaveLength(100);
  expect(button('下一页重复结果').disabled).toBe(true);
  expect(button('上一页重复结果').disabled).toBe(false);
});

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
  const scanId = '11111111-1111-4111-8111-111111111111';
  await act(async () => progressListener?.({ scanId, stage: 'hashing', completed: 0, total: 3,
    bytesRead: 1024, totalBytes: 4096, currentPath: '/media/很长的素材目录/视频.MOV' }));
  expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('1024');
  expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuemax')).toBe('4096');
  expect(document.querySelector('[role="progressbar"] span')?.getAttribute('style')).toContain('25%');
  expect(document.body.textContent).toContain('本阶段已读取');
  expect(document.body.textContent).toContain('/media/很长的素材目录/视频.MOV');
  expect(document.body.textContent).toContain('0 / 3');
  await act(async () => progressListener?.({ scanId, stage: 'finalizing', completed: 0, total: null }));
  expect(document.querySelector('.duplicates-pending__bytes')).toBeNull();
  expect(document.querySelector('.duplicates-pending__progress code')).toBeNull();
  await act(async () => button('停止扫描').click());
  expect(cancelDuplicateScan).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');

  await act(async () => finishScan({
    root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 2,
  }));
  expect(document.body.textContent).toContain('扫描已停止');
  expect(document.body.textContent).not.toContain('已扫描文件');
  expect(button('开始扫描').disabled).toBe(false);
});

test('重复扫描保存回包只更新扫描范围，不覆盖较新的工作区偏好', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: 1 }], warnings: [] })),
    scanDuplicates: vi.fn(async () => ({ root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 1 })),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(async () => preferences),
  } as unknown as PhotographyApi;
  let current: AppPreferences = { ...preferences, lastWorkspace: 'browser' };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(<DuplicatesWorkspace preferences={preferences} setPreferences={(next) => {
    current = (typeof next === 'function' ? next(current) : next) ?? current;
  }} />));
  await act(async () => button('开始扫描').click());
  expect(current.lastWorkspace).toBe('browser');
  expect(current.duplicates.root).toBe('/media/photos');
});

test('扫描完成后偏好保存失败仍提示用户，保留扫描结果', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
  let failSave!: (reason: Error) => void;
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: 1 }], warnings: [] })),
    scanDuplicates: vi.fn(async () => ({ root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 1 })),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(() => new Promise((_resolve, reject) => { failSave = reject; })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(<DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => button('开始扫描').click());
  expect(document.body.textContent).toContain('本次扫描了 1 个参与文件');
  await act(async () => failSave(new Error('设置文件不可写')));
  expect(document.body.textContent).toContain('扫描范围未能保存');
  expect(document.body.textContent).toContain('本次扫描了 1 个参与文件');
});

test('更换扫描目录后若后缀统计失败，不沿用旧目录的格式选项', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = {
    chooseDirectory: vi.fn().mockResolvedValue({ path: '/unreadable' }),
    detectExtensions: vi.fn().mockImplementation(async ({ root: directory }) => {
      if (directory === '/unreadable') throw new Error('目录不可读');
      return { extensions: [{ extension: 'JPG', count: 2 }], warnings: [] };
    }),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(async () => preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(<DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.extension-checks')?.textContent).toContain('JPG');
  await act(async () => document.querySelector<HTMLButtonElement>('.duplicates-setup .path-picker button')!.click());
  expect(document.body.textContent).toContain('目录不可读');
  expect(document.querySelector('.extension-checks')).toBeNull();
  expect(button('开始扫描').disabled).toBe(true);
});

test('后缀统计跳过的路径会在开始扫描前提示', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = {
    detectExtensions: vi.fn().mockResolvedValue({
      extensions: [{ extension: 'JPG', count: 2 }],
      warnings: [{ path: '/media/photos/link', reason: '已跳过符号链接' }],
    }),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(async () => preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(<DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.body.textContent).toContain('后缀统计跳过 1 项');
  expect(document.body.textContent).toContain('/media/photos/link');
});

test('重复文件列表的文件操作提供复制反馈并报告外部操作失败', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
  const file = (name: string): DuplicateFile => ({
    path: `/media/photos/${name}`, name, stem: name.slice(0, -4), extension: 'JPG',
    size: 100, mtimeMs: 1, kind: 'image',
    identity: { size: 100, mtimeMs: 1, ino: 1, dev: 1 },
    sidecars: [], possibleSidecars: [], sidecarCheckIncomplete: false,
  });
  const files = [file('first.jpg'), file('second.jpg')];
  const scanResult: DuplicateScanResult = {
    root: '/media/photos', scannedAt: '2026-09-18', scannedFiles: 2, warnings: [],
    groups: [{ id: 'one', size: 100, wastedBytes: 100, files }],
  };
  window.photography = {
    detectExtensions: vi.fn(async () => ({ extensions: [{ extension: 'JPG', count: 2 }], warnings: [] })),
    scanDuplicates: vi.fn(async () => scanResult),
    onDuplicateScanProgress: vi.fn(() => () => undefined),
    updatePreferences: vi.fn(async () => preferences),
    copyPath: vi.fn(async () => undefined),
    showInFolder: vi.fn(async () => { throw new Error('文件已经移走'); }),
    openPath: vi.fn(async () => '没有默认打开程序'),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(<DuplicatesWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => button('开始扫描').click());

  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="复制 first.jpg 路径"]')!.click());
  expect(document.querySelector('button[aria-label="已复制 first.jpg 路径"]')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="在文件管理器中显示 first.jpg"]')!.click());
  expect(document.body.textContent).toContain('无法定位文件：文件已经移走');
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="用默认应用打开 first.jpg"]')!.click());
  expect(document.body.textContent).toContain('无法打开文件：没有默认打开程序');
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
  const file = (relativePath: string, mtimeMs: number): DuplicateFile => ({
    path: `/media/photos/${relativePath}`, name: relativePath.split('/').at(-1)!,
    stem: relativePath.split('/').at(-1)!.slice(0, -4), extension: 'JPG',
    size: 100, mtimeMs, kind: 'image', identity: { size: 100, mtimeMs, ino: 1, dev: 1 },
    sidecars: [], possibleSidecars: [], sidecarCheckIncomplete: false,
  });
  const sidecar = (name: string) => ({
    path: `/media/photos/${name}`, name, extension: 'XMP', size: 10,
    identity: { size: 10, mtimeMs: 1, ino: 2, dev: 1 },
  });
  const files = [file('first.jpg', 1), file('second.jpg', 2)];
  files[0].sidecars = [sidecar('first.jpg.xmp')];
  const plainFiles = [file('keep/third.jpg', 3), file('copies/fourth.jpg', 4)];
  const uncertainFiles = [file('fifth.jpg', 5), file('sixth.jpg', 6), file('ninth.jpg', 8), file('twelfth.jpg', 12)];
  uncertainFiles[0].sidecars = [sidecar('fifth.jpg.xmp')];
  uncertainFiles[1].possibleSidecars = [sidecar('sixth.xmp')];
  uncertainFiles[3].sidecars = [sidecar('twelfth.jpg.xmp')];
  uncertainFiles[3].possibleSidecars = [sidecar('twelfth.xmp')];
  const tiedFiles = [file('seventh.jpg', 7), file('eighth.jpg', 7)];
  const incompleteFiles = [file('tenth.jpg', 9), file('eleventh.jpg', 10)];
  incompleteFiles[0].sidecars = [sidecar('tenth.jpg.xmp')];
  incompleteFiles[1].sidecarCheckIncomplete = true;
  const scanResult: DuplicateScanResult = {
    root: '/media/photos', scannedAt: '2026-09-18', scannedFiles: 12, warnings: [],
    groups: [
      { id: 'one', size: 100, wastedBytes: 100, files },
      { id: 'two', size: 100, wastedBytes: 100, files: plainFiles },
      { id: 'three', size: 100, wastedBytes: 300, files: uncertainFiles },
      { id: 'four', size: 100, wastedBytes: 100, files: tiedFiles },
      { id: 'five', size: 100, wastedBytes: 100, files: incompleteFiles },
    ],
  };
  const trashDuplicates = vi.fn(async () => ({
    trashedPaths: [files[0].path], trashedSidecarPaths: [files[0].sidecars[0].path], failures: [],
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
  expect(document.body.textContent).toContain('有附属 · XMP · 待确认');
  expect(document.body.textContent).toContain('未发现附属');
  expect(document.body.textContent).toContain('疑似有附属');
  const ruleHelp = document.querySelector<HTMLElement>('.duplicate-selection__rule p')!;
  expect(ruleHelp.textContent).toContain('保留');
  expect(ruleHelp.textContent).toContain('待清理');
  await act(async () => button('勾选待清理副本').click());
  expect(second.checked).toBe(true);
  expect(first.disabled).toBe(true);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${plainFiles[0].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${plainFiles[1].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[1].path}"]`)?.checked).toBe(false);
  const rule = document.querySelector<HTMLSelectElement>('.duplicate-selection__rule select')!;
  await act(async () => {
    rule.value = 'oldest';
    rule.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(ruleHelp.textContent).toContain('待清理');
  await act(async () => button('勾选待清理副本').click());
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${plainFiles[1].path}"]`)?.checked).toBe(true);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[1].path}"]`)?.checked).toBe(true);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${tiedFiles[0].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${tiedFiles[1].path}"]`)?.checked).toBe(false);
  await act(async () => button('移入回收站').click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('附属状态待确认');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(uncertainFiles[1].possibleSidecars[0].path);
  expect(document.querySelector('.duplicate-trash-dialog__warning')?.textContent).toContain('明确归属的附属文件仍会随主体移动');
  await act(async () => button('返回检查').click());
  await act(async () => {
    rule.value = 'newest';
    rule.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => button('勾选待清理副本').click());
  expect(first.checked).toBe(true);
  expect(second.checked).toBe(false);
  await act(async () => {
    rule.value = 'withoutSidecars';
    rule.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(ruleHelp.textContent).toContain('保留');
  expect(ruleHelp.textContent).toContain('待清理');
  await act(async () => button('勾选待清理副本').click());
  expect(first.checked).toBe(true);
  expect(second.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[0].path}"]`)?.checked).toBe(true);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[1].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[2].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${uncertainFiles[3].path}"]`)?.checked).toBe(false);
  expect(document.querySelector<HTMLInputElement>(`input[aria-label="选择清理 ${incompleteFiles[0].path}"]`)?.checked).toBe(false);
  expect([...rule.options].map((option) => option.textContent)).not.toContain('指定目录中的文件');
  await act(async () => button('清空勾选').click());
  await act(async () => first.click());
  expect(second.disabled).toBe(true);
  expect(trashDuplicates).not.toHaveBeenCalled();

  await act(async () => button('移入回收站').click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(files[0].path);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(files[1].path);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(files[0].sidecars[0].path);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('能够唯一归属的附属文件会随主体移动');
  expect(document.activeElement).toBe(button('返回检查'));
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(trashDuplicates).not.toHaveBeenCalled();
  await act(async () => button('移入回收站').click());
  await act(async () => button('确认移入回收站').click());

  expect(trashDuplicates).toHaveBeenCalledWith({ taskId: expect.any(String), scanId, paths: [files[0].path] });
  expect(document.body.textContent).toContain('已将 1 个重复文件和 1 个附属文件移入系统回收站');
});

test('cleanup byte progress and stop retain the completed prefix and unprocessed cross-page selections', async () => {
  const { result, trashDuplicates, cleanupListeners } = await renderPagedResult([3]);
  const selected = result.groups[0].files.slice(0, 2);
  for (const file of selected) await act(async () => document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${file.path}"]`)!.click());
  let finish!: (value: unknown) => void;
  trashDuplicates.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => button('移入回收站').click()); await act(async () => button('确认移入回收站').click());
  const taskId = trashDuplicates.mock.calls.at(-1)![0].taskId;
  await act(async () => cleanupListeners.forEach(listener => listener({ taskId, stage: 'comparing', completed: 0, total: 2, bytesRead: 1024, totalBytes: 4096, currentPath: selected[0].path })));
  expect(document.querySelector('.cleanup-status')?.textContent).toContain('已读取 1.00 KB / 4.00 KB');
  await act(async () => button('停止清理').click());
  expect(window.photography.cancelCleanup).toHaveBeenCalledWith(taskId);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  const remaining = { ...result, groups: [{ ...result.groups[0], files: result.groups[0].files.slice(1) }] };
  await act(async () => finish({ stopped: true, trashedPaths: [selected[0].path], trashedSidecarPaths: [], failures: [], result: remaining }));
  expect(document.body.textContent).toContain('清理已停止');
  expect(document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${selected[1].path}"]`)?.checked).toBe(true);
  expect(document.querySelector(`[aria-label="选择清理 ${selected[0].path}"]`)).toBeNull();
  await act(async () => cleanupListeners.forEach(listener => listener({ taskId, stage: 'cleaning', completed: 999, total: 999 })));
  expect(document.querySelector('.cleanup-status')).toBeNull();
});

test('Vim n retains duplicate choices, then y submits the selected files through the guarded trash button', async () => {
  const { result, trashDuplicates } = await renderPagedResult([2], true);
  const selected = result.groups[0].files[0].path;
  await act(async () => document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${selected}"]`)!.click());
  await act(async () => button('移入回收站').click());
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })));
  expect(trashDuplicates).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLInputElement>(`[aria-label="选择清理 ${selected}"]`)!.checked).toBe(true);
  await act(async () => button('移入回收站').click());
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })));
  expect(trashDuplicates).toHaveBeenCalledOnce(); expect(trashDuplicates.mock.calls[0][0].paths).toEqual([selected]);
});

test('跨页定位能聚焦指定副本，保留其他页勾选和全组清理约束', async () => {
  const { trashDuplicates } = await renderPagedResult([205]);
  await act(async () => document.querySelector<HTMLInputElement>('.duplicate-paths input')!.click());
  const field = document.querySelector<HTMLInputElement>('input[aria-label="定位重复文件或目录"]')!;
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'group-0/0204.jpg');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('.duplicate-pagination')?.textContent).toContain('第 3 / 3 页');
  expect(document.activeElement).toBe(field);
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(document.activeElement?.getAttribute('title')).toContain('/media/photos/group-0/0204.jpg');
  expect(document.querySelector('.duplicate-selection__footer')?.textContent).toContain('含其他页的 1 个重复文件');
  await act(async () => button('移入回收站').click());
  expect(document.querySelector('.is-trashed code')?.textContent).toBe('/media/photos/group-0/0000.jpg');
  expect(trashDuplicates).not.toHaveBeenCalled();
});
