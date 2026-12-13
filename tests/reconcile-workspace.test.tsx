/** @vitest-environment jsdom */
import { act } from 'react';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ReconcileWorkspace } from '../src/renderer/screens/ReconcileWorkspace';
import * as formatting from '../src/renderer/lib/format';
import type { AppPreferences, CleanupProgress, PhotographyApi, PreparationProgress, ReconcileDeleteResult, ReconcileResult } from '../src/shared/contracts';

const preferences: AppPreferences = {
  lastWorkspace: 'reconcile',
  reconcile: { directoryA: '/a', directoryB: '/b', extensionsA: ['JPG'], extensionsB: ['RW2'] },
  browser: { sortField: 'name', sortDirection: 'asc' },
  duplicates: { extensions: [], includeHidden: false },
  importer: { includeHidden: false }, sidecarExtensions: ['XMP'],
};
const result: ReconcileResult = {
  planId: 'plan', directoryA: '/a', directoryB: '/b', scannedAt: '2026-09-07',
  rows: [{ key: 'only', displayStem: 'ONLY', status: 'only-a', filesB: [], filesA: [{
    path: '/a/ONLY.JPG', name: 'ONLY.JPG', stem: 'ONLY', extension: 'JPG', size: 10,
    mtimeMs: 1, kind: 'image', identity: { size: 10, mtimeMs: 1, ino: 1, dev: 1 },
  }] }], summary: { onlyA: 1, onlyB: 0, matched: 0, conflicts: 0 },
};
let root: Root;
const cleanupListeners = new Set<(progress: CleanupProgress) => void>();
const preparationListeners = new Set<(progress: PreparationProgress) => void>();
const deleteFiles = vi.fn();
function button(text: string) {
  const found = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}
async function click(element: HTMLElement) { await act(async () => element.click()); }
function radio(mode: string) { return document.querySelector<HTMLInputElement>(`input[value="${mode}"]`)!; }
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, IntersectionObserver: class { observe() {} disconnect() {} } });
  preparationListeners.clear(); cleanupListeners.clear();
  deleteFiles.mockReset().mockResolvedValue({ deletedPaths: ['/a/ONLY.JPG'], failures: [] });
  window.photography = {
    reconcile: vi.fn().mockResolvedValue(result),
    cancelCleanup: vi.fn().mockResolvedValue(undefined),
    onCleanupProgress: vi.fn(listener => { cleanupListeners.add(listener); return () => { cleanupListeners.delete(listener); }; }),
    cancelPreparation: vi.fn().mockResolvedValue(undefined),
    invalidateReconcile: vi.fn().mockResolvedValue(undefined),
    onPreparationProgress: vi.fn(listener => { preparationListeners.add(listener); return () => { preparationListeners.delete(listener); }; }),
    chooseDirectory: vi.fn().mockResolvedValue(null),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
    reconcileDelete: deleteFiles,
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockResolvedValue({ path: '/a/ONLY.JPG', summary: Array.from({ length: 12 }, (_, index) => ({ group: '拍摄', label: index === 10 ? 'ISO' : `字段${index}`, value: index === 10 ? '1600' : 'long metadata value' })), fields: [], source: 'filesystem' }),
    detectExtensions: vi.fn().mockImplementation(async ({ root }) => ({ extensions: [{ extension: root === '/a' ? 'JPG' : 'RW2', count: 1 }], warnings: [] })),
    listOpenApplications: vi.fn().mockResolvedValue({ applications: [{ id: '/apps/viewer.desktop', name: '看图软件' }], defaultApplicationId: null }),
    openWith: vi.fn().mockResolvedValue(undefined),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<ReconcileWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await click(button('开始对账'));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

async function loadMultipleFiles() {
  const file = result.rows[0].filesA[0];
  const media = (name: string, side = 'a') => ({ ...file, name, stem: name.split('.')[0], path: `/${side}/${name}` });
  vi.mocked(window.photography.reconcile).mockResolvedValue({
    ...result,
    rows: [
      ...result.rows,
      { key: 'second', displayStem: 'SECOND', status: 'only-a', filesA: [media('SECOND.JPG')], filesB: [] },
      { key: 'third', displayStem: 'THIRD', status: 'only-a', filesA: [media('THIRD.JPG')], filesB: [] },
      { key: 'b', displayStem: 'B', status: 'only-b', filesA: [], filesB: [media('B.RW2', 'b')] },
      { key: 'conflict', displayStem: 'CONFLICT', status: 'conflict', filesA: [media('CONFLICT.JPG'), media('CONFLICT.JPEG')], filesB: [] },
      { key: 'matched', displayStem: 'MATCHED', status: 'matched', filesA: [media('MATCHED.JPG')], filesB: [media('MATCHED.RW2', 'b')] },
    ],
    summary: { onlyA: 3, onlyB: 1, matched: 1, conflicts: 1 },
  });
  await click(button('开始对账'));
}

function checkbox(label: string) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(input, `Missing checkbox: ${label}`).not.toBeNull();
  return input!;
}

async function searchFor(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="搜索文件名"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('点击文件卡片的缩略图和文件名切换勾选，复选框不会重复切换', async () => {
  const selection = checkbox('选择 A 侧 ONLY.JPG');
  const card = selection.closest('.diff-file-choice')!;
  await click(card.querySelector<HTMLElement>('.diff-file__thumb')!);
  expect(selection.checked).toBe(true);
  await click(card.querySelector<HTMLElement>('.diff-file__meta strong')!);
  expect(selection.checked).toBe(false);
  await click(selection);
  expect(selection.checked).toBe(true);
  await click(card.querySelector<HTMLButtonElement>('button')!);
  expect(selection.checked).toBe(false);
});

test('冲突文件卡按 Enter 预览当前文件，保留勾选与关闭后的焦点', async () => {
  await loadMultipleFiles();
  const selected = checkbox('选择 A 侧 CONFLICT.JPG');
  const target = checkbox('选择 A 侧 CONFLICT.JPEG');
  await click(selected);
  const card = target.closest('.diff-file-choice')!.querySelector('button')!;
  card.focus();
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => card.dispatchEvent(enter));
  expect(enter.defaultPrevented).toBe(true);
  expect(document.querySelector('.preview-inspector')?.textContent).toContain('/a/CONFLICT.JPEG');
  await click(document.querySelector<HTMLButtonElement>('[aria-label="关闭大图对比"]')!);
  expect(document.activeElement).toBe(card);
  expect(selected.checked).toBe(true);
  expect(target.checked).toBe(false);
});

test('无匹配时查看全部结果解除文件名和状态筛选，保留两侧勾选', async () => {
  await loadMultipleFiles();
  await click(checkbox('选择 A 侧 ONLY.JPG'));
  await click(checkbox('选择 B 侧 B.RW2'));
  await click(button('已配对'));
  await searchFor('NOT_FOUND');
  await click(button('查看全部结果'));
  expect(button('全部').getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(document.querySelector('[aria-label="搜索对账文件名"]'));
  expect(checkbox('选择 A 侧 ONLY.JPG').checked).toBe(true);
  expect(checkbox('选择 B 侧 B.RW2').checked).toBe(true);
  expect(window.photography.reconcile).toHaveBeenCalledTimes(2);
});

test('整侧清理和删除已选分别提示当前筛选外的素材数，取消不改变勾选', async () => {
  await loadMultipleFiles();
  await click(checkbox('选择 A 侧 ONLY.JPG'));
  await click(checkbox('选择 A 侧 THIRD.JPG'));
  await searchFor('ONLY');
  await click(button('清理 A 侧 3'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('当前筛选外的 2 个素材文件');
  await click(button('取消'));
  await click(button('删除 A 侧已选 2'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('当前筛选外的 1 个素材文件');
  await click(button('取消'));
  expect(deleteFiles).not.toHaveBeenCalled();
  expect(checkbox('选择 A 侧 ONLY.JPG').checked).toBe(true);
});

test('对账读取期间更换目录不会重新显示旧计划或提供旧文件清理入口', async () => {
  let finishOldScan!: (value: ReconcileResult) => void;
  vi.mocked(window.photography.reconcile).mockImplementationOnce(() =>
    new Promise((resolve) => { finishOldScan = resolve; }));
  vi.mocked(window.photography.chooseDirectory).mockResolvedValue({ path: '/new' });
  const savedBefore = vi.mocked(window.photography.updatePreferences).mock.calls.length;

  await click(button('开始对账'));
  await click(button('展开目录设置'));
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--a .path-picker button')!);
  expect(document.body.textContent).toContain('/new');
  expect(document.querySelector('.reconcile-results')).toBeNull();

  await act(async () => finishOldScan(result));
  expect(document.querySelector('.reconcile-results')).toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(vi.mocked(window.photography.updatePreferences).mock.calls.length).toBe(savedBefore);
});

test('对账目录保存回包不覆盖较新的工作区偏好', async () => {
  let current: AppPreferences = { ...preferences, lastWorkspace: 'browser' };
  await act(async () => root.render(
    <ReconcileWorkspace preferences={preferences} setPreferences={(next) => {
      current = (typeof next === 'function' ? next(current) : next) ?? current;
    }} />,
  ));
  await click(button('开始对账'));
  expect(current.lastWorkspace).toBe('browser');
  expect(current.reconcile.directoryA).toBe('/a');
});

test('大量文件下打开确认框不重绘文件卡片，勾选只更新受影响的行', async () => {
  const count = 500;
  const rows = Array.from({ length: count }, (_, index) => {
    const name = `PERF_${String(index).padStart(4, '0')}`;
    return {
      ...result.rows[0], key: name, displayStem: name,
      filesA: [{ ...result.rows[0].filesA[0], name: `${name}.JPG`, stem: name, path: `/a/${name}.JPG` }],
    };
  });
  vi.mocked(window.photography.reconcile).mockResolvedValue({ ...result, rows, summary: { onlyA: count, onlyB: 0, matched: 0, conflicts: 0 } });
  await click(button('开始对账'));
  // Spy through to the real formatter: each file-card render formats its date.
  const dates = vi.spyOn(formatting, 'formatDate');
  try {
    const started = performance.now();
    await click(document.querySelector<HTMLButtonElement>('.diff-track__delete')!);
    console.info(`500-file dialog: ${(performance.now() - started).toFixed(1)} ms, ${dates.mock.calls.length} file date renders`);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dates.mock.calls.length).toBe(0);
    await click(button('取消'));
    dates.mockClear();
    await click(checkbox('选择 A 侧 PERF_0001.JPG'));
    expect(checkbox('选择 A 侧 PERF_0001.JPG').checked).toBe(true);
    expect(dates.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    dates.mockRestore();
  }
});

test('大量对账结果只挂载视口附近的行，滚动后仍能处理视口外选择', async () => {
  const count = 500;
  const rows = Array.from({ length: count }, (_, index) => {
    const name = `VIRTUAL_${String(index).padStart(4, '0')}`;
    return {
      ...result.rows[0], key: name, displayStem: name,
      filesA: [{ ...result.rows[0].filesA[0], name: `${name}.JPG`, stem: name, path: `/a/${name}.JPG` }],
    };
  });
  vi.mocked(window.photography.reconcile).mockResolvedValue({ ...result, rows, summary: { onlyA: count, onlyB: 0, matched: 0, conflicts: 0 } });
  await click(button('开始对账'));
  const list = document.querySelector<HTMLDivElement>('.diff-list')!;
  expect(list.querySelectorAll('.diff-row').length).toBeLessThan(30);
  await click(checkbox('选择 A 侧 VIRTUAL_0000.JPG'));
  await act(async () => {
    const height = Number.parseFloat(list.querySelector<HTMLElement>('.diff-list__spacer')!.style.height);
    list.scrollTop = 420 * height / count;
    list.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  expect(list.querySelectorAll('.diff-row').length).toBeLessThan(30);
  expect(checkbox('选择 A 侧 VIRTUAL_0420.JPG')).not.toBeNull();
  expect(list.querySelector('[aria-label="选择 A 侧 VIRTUAL_0000.JPG"]')).toBeNull();
  await click(button('删除 A 侧已选 1'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('/a/VIRTUAL_0000.JPG');
  await click(button('取消'));
  await searchFor('VIRTUAL_0000');
  expect(list.scrollTop).toBe(0);
  expect(checkbox('选择 A 侧 VIRTUAL_0000.JPG').checked).toBe(true);
});

test('虚拟列表按实测高度排列较高的冲突行', async () => {
  const original = HTMLElement.prototype.getBoundingClientRect;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('diff-virtual-row')) {
      const height = this.querySelector('.diff-row')?.textContent?.includes('TALL') ? 310 : 136;
      return { height } as DOMRect;
    }
    return original.call(this);
  });
  try {
    const file = result.rows[0].filesA[0];
    vi.mocked(window.photography.reconcile).mockResolvedValue({
      ...result,
      rows: [
        { ...result.rows[0], key: 'AAA_TALL', displayStem: 'AAA_TALL', status: 'conflict', filesA: [
          { ...file, path: '/a/AAA_TALL.JPG', name: 'AAA_TALL.JPG' },
          { ...file, path: '/a/AAA_TALL.JPEG', name: 'AAA_TALL.JPEG' },
        ] },
        { ...result.rows[0], key: 'BBB_NEXT', displayStem: 'BBB_NEXT', filesA: [{ ...file, path: '/a/BBB_NEXT.JPG', name: 'BBB_NEXT.JPG' }] },
      ],
      summary: { onlyA: 1, onlyB: 0, matched: 0, conflicts: 1 },
    });
    await click(button('开始对账'));
    const next = [...document.querySelectorAll<HTMLElement>('.diff-virtual-row')]
      .find((element) => element.querySelector('.diff-row')?.textContent?.includes('NEXT'));
    expect(next?.style.top).toBe('310px');
  } finally {
    rect.mockRestore();
  }
});

test('只删除 A 侧勾选的部分文件，保留未选中项和 B 侧选中项', async () => {
  await loadMultipleFiles();
  await click(checkbox('选择 A 侧 ONLY.JPG'));
  await click(checkbox('选择 A 侧 SECOND.JPG'));
  await click(checkbox('选择 B 侧 B.RW2'));
  deleteFiles.mockResolvedValue({ deletedPaths: ['/a/ONLY.JPG'], failures: [{ path: '/a/SECOND.JPG', reason: '失败' }] });
  await click(button('删除 A 侧已选 2'));
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector('dd')?.textContent).toBe('目录 A · /a');
  expect(dialog.textContent).toContain('/a/ONLY.JPG');
  expect(dialog.textContent).toContain('/a/SECOND.JPG');
  expect(dialog.textContent).not.toContain('/a/THIRD.JPG');
  await click(button('移入回收站'));
  expect(deleteFiles).toHaveBeenCalledTimes(1);
  expect(deleteFiles).toHaveBeenCalledWith({ taskId: expect.any(String), planId: 'plan', paths: ['/a/ONLY.JPG', '/a/SECOND.JPG'], mode: 'trash' });
  expect(checkbox('选择 A 侧 SECOND.JPG').checked).toBe(true);
  expect(checkbox('选择 A 侧 THIRD.JPG').checked).toBe(false);
  expect(checkbox('选择 B 侧 B.RW2').checked).toBe(true);
  expect(button('删除 A 侧已选 1')).toBeTruthy();
});

test('全选限于当前筛选，冲突文件独立勾选，重新对账清空选择', async () => {
  await loadMultipleFiles();
  await searchFor('SECOND');
  await click(checkbox('全选 A 侧当前筛选文件'));
  await searchFor('');
  expect(checkbox('选择 A 侧 ONLY.JPG').checked).toBe(false);
  expect(checkbox('选择 A 侧 SECOND.JPG').checked).toBe(true);
  expect(checkbox('全选 A 侧当前筛选文件').indeterminate).toBe(true);
  await click(checkbox('选择 A 侧 CONFLICT.JPEG'));
  expect(checkbox('选择 A 侧 CONFLICT.JPG').checked).toBe(false);
  await searchFor('THIRD');
  await click(button('删除 A 侧已选 2'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('/a/CONFLICT.JPEG');
  await click(button('取消'));
  expect(deleteFiles).not.toHaveBeenCalled();
  await searchFor('');
  await click(button('开始对账'));
  expect(checkbox('选择 A 侧 SECOND.JPG').checked).toBe(false);
  expect(button('删除 A 侧已选 0').disabled).toBe(true);
});

test('仅记住确认执行的删除方式，重新进入后恢复回收站', async () => {
  await loadMultipleFiles();
  await click(checkbox('选择 A 侧 ONLY.JPG'));
  await click(button('删除 A 侧已选 1'));
  await click(radio('permanent'));
  await click(button('永久删除'));
  await click(checkbox('选择 A 侧 SECOND.JPG'));
  await click(button('删除 A 侧已选 1'));
  expect(radio('permanent').checked).toBe(true);
  await click(radio('trash'));
  await click(button('取消'));
  await click(button('删除 A 侧已选 1'));
  expect(radio('permanent').checked).toBe(true);
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<ReconcileWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await click(button('开始对账'));
  await click(checkbox('选择 A 侧 SECOND.JPG'));
  await click(button('删除 A 侧已选 1'));
  expect(radio('trash').checked).toBe(true);
});

test('全选不会包含已配对文件，清空 A 侧保留 B 侧选择', async () => {
  await loadMultipleFiles();
  await click(button('全部'));
  expect(document.querySelector('input[aria-label="选择 A 侧 MATCHED.JPG"]')).toBeNull();
  await click(checkbox('全选 A 侧当前筛选文件'));
  await click(checkbox('全选 B 侧当前筛选文件'));
  expect(button('删除 A 侧已选 5')).toBeTruthy();
  expect(button('删除 B 侧已选 1')).toBeTruthy();
  await click(button('清空 A 侧选择'));
  expect(button('删除 A 侧已选 0').disabled).toBe(true);
  expect(checkbox('选择 B 侧 B.RW2').checked).toBe(true);
});

test('按状态筛选对账结果，已配对项仍不能勾选删除', async () => {
  await loadMultipleFiles();
  await click(button('仅 A'));
  expect(document.querySelectorAll('.diff-row')).toHaveLength(3);
  await click(button('仅 B'));
  expect(document.querySelectorAll('.diff-row')).toHaveLength(1);
  await click(button('冲突'));
  expect(document.querySelector('.diff-row')?.textContent).toContain('CONFLICT');
  await click(button('已配对'));
  expect(document.querySelector('.diff-row')?.textContent).toContain('MATCHED');
  expect(document.querySelector('.diff-list input[type="checkbox"]')).toBeNull();
});

test('预览显示第九项以后的 ISO，并提供选择应用入口', async () => {
  await act(async () => document.querySelector('.diff-file button, button.diff-file')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(document.querySelector('.preview-inspector [aria-label="拍摄参数"]')?.textContent).toContain('ISO');
  expect(document.querySelector('.preview-inspector [aria-label="拍摄参数"]')?.textContent).toContain('1600');
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!);
  expect(document.querySelector('button[aria-label="选择打开应用"]')).not.toBeNull();
});

test('对账检查器关闭返回本对比的展开入口', async () => {
  await act(async()=>document.querySelector('.diff-file button, button.diff-file')!.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  const close=document.querySelector<HTMLButtonElement>('[aria-label="收起元数据"]')!;
  await act(async()=>{close.focus();close.click();});
  expect(document.activeElement?.getAttribute('aria-label')).toBe('显示元数据');
  expect(document.querySelector('.preview-inspector')).toBeNull();
});

test('目录后缀以标签多选，对账完成自动收起设置', async () => {
  expect(document.querySelector('.reconcile-setup')?.hasAttribute('hidden')).toBe(true);
  await click(button('展开目录设置'));
  expect(document.querySelector('.reconcile-join')).toBeNull();
  window.photography.chooseDirectory = vi.fn().mockResolvedValue({ path: '/new', name: 'new' });
  vi.mocked(window.photography.detectExtensions).mockResolvedValue({ extensions: [{ extension: 'JPG', count: 5 }, { extension: 'NEF', count: 2 }, { extension: 'XMP', count: 3 }], warnings: [] });
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side .path-picker button')!);
  expect(window.photography.detectExtensions).toHaveBeenCalledWith({ taskId: expect.any(String), root: '/new', recursive: false, includeHidden: false });
  const jpg = document.querySelector<HTMLButtonElement>('button[aria-label="目录 A 参与 JPG"]')!;
  const nef = document.querySelector<HTMLButtonElement>('button[aria-label="目录 A 参与 NEF"]')!;
  expect(jpg.getAttribute('aria-pressed')).toBe('true');
  expect(nef.getAttribute('aria-pressed')).toBe('false');
  expect(document.querySelector('[aria-label="目录 A 参与 XMP"]')).toBeNull();
  expect(document.querySelector('.extension-options input')).toBeNull();
  await click(nef);
  expect(jpg.getAttribute('aria-pressed')).toBe('true');
  expect(nef.getAttribute('aria-pressed')).toBe('true');
  await click(jpg);
  await click(nef);
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--a .directory-extensions__heading button')!);
  const refreshedJpg = document.querySelector<HTMLButtonElement>('button[aria-label="目录 A 参与 JPG"]')!;
  const refreshedNef = document.querySelector<HTMLButtonElement>('button[aria-label="目录 A 参与 NEF"]')!;
  expect(refreshedJpg.getAttribute('aria-pressed')).toBe('false');
  expect(refreshedNef.getAttribute('aria-pressed')).toBe('false');
  await click(refreshedJpg);
  await click(refreshedNef);
  await click(button('开始对账'));
  expect(window.photography.reconcile).toHaveBeenLastCalledWith(expect.objectContaining({ directoryA: '/new', extensionsA: ['JPG', 'NEF'] }));
  expect(document.querySelector('.reconcile-setup')?.hasAttribute('hidden')).toBe(true);
});

test('一侧批量选择后缀只包括当前可参与的格式，清空时阻止开始对账', async () => {
  await click(button('展开目录设置'));
  vi.mocked(window.photography.detectExtensions).mockResolvedValueOnce({
    extensions: [{ extension: 'JPG', count: 8 }, { extension: 'NEF', count: 6 }, { extension: 'XMP', count: 1 }],
    warnings: [],
  });
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--a .directory-extensions__heading button')!);
  await click(button('全选'));
  expect(document.querySelector('.reconcile-side--a')?.textContent).toContain('已选 2 种 · 14 个文件');
  await click(button('清空'));
  expect(button('开始对账').disabled).toBe(true);
  await click(button('全选'));
  await click(button('开始对账'));
  expect(window.photography.reconcile).toHaveBeenLastCalledWith(expect.objectContaining({
    extensionsA: ['JPG', 'NEF'], extensionsB: ['RW2'],
  }));
});

test('收起目录设置后仍显示 A 和 B 的完整绝对路径', async () => {
  window.photography.chooseDirectory = vi.fn()
    .mockResolvedValueOnce({ path: '/camera-one/DCIM', name: 'DCIM' })
    .mockResolvedValueOnce({ path: '/archive-two/DCIM', name: 'DCIM' });
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--a .path-picker button')!);
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--b .path-picker button')!);
  await click(button('开始对账'));
  expect(document.querySelector('.reconcile-setup')?.hasAttribute('hidden')).toBe(true);
  expect([...document.querySelectorAll('.reconcile-setup-summary__path summary bdi')].map((node) => node.textContent))
    .toEqual(['/camera-one/DCIM', '/archive-two/DCIM']);
  expect([...document.querySelectorAll('.diff-column-headings strong')].map((node) => node.textContent))
    .toEqual(['DCIM', 'DCIM']);
  expect(document.querySelector('.diff-column-headings code')).toBeNull();
});

test('目录偏好保存失败时仍显示已完成的对账结果', async () => {
  window.photography.chooseDirectory = vi.fn().mockResolvedValue({ path: '/next', name: 'next' });
  await click(button('展开目录设置'));
  await click(document.querySelector<HTMLButtonElement>('.reconcile-side--a .path-picker button')!);
  expect(document.querySelector('.diff-row')).toBeNull();
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('设置文件不可写'));
  await click(button('开始对账'));
  expect(document.querySelectorAll('.diff-row')).toHaveLength(1);
  expect(document.body.textContent).toContain('对账完成，但目录设置保存失败');
});

test('预览中选择应用并设为该后缀默认值，取消不打开应用', async () => {
  await act(async () => document.querySelector('button.diff-file')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择打开应用"]')!);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择应用 看图软件"]')!);
  await click(document.querySelector<HTMLInputElement>('.open-with-remember input')!);
  await click(button('打开'));
  expect(window.photography.openWith).toHaveBeenCalledWith({ path: '/a/ONLY.JPG', applicationId: '/apps/viewer.desktop', remember: true });
  expect(document.querySelector('.open-with-overlay')).toBeNull();
  expect(document.querySelector('.preview-overlay')).not.toBeNull();
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择打开应用"]')!);
  await click(button('取消'));
  expect(window.photography.openWith).toHaveBeenCalledTimes(1);
});

test('双击冲突行的具体文件，预览和打开应用针对该文件', async () => {
  await loadMultipleFiles();
  const card = checkbox('选择 A 侧 CONFLICT.JPEG').closest('.diff-file-choice')!.querySelector('button')!;
  await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(window.photography.getMetadata).toHaveBeenCalledWith('/a/CONFLICT.JPEG', expect.any(String), false);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择打开应用"]')!);
  expect(window.photography.listOpenApplications).toHaveBeenCalledWith('/a/CONFLICT.JPEG');
});

test('取消不删除，重新打开恢复回收站默认值，单个删除传递默认模式', async () => {
  await click(button('删除 A 侧'));
  expect(radio('trash')?.checked).toBe(true);
  await click(radio('permanent'));
  expect(document.body.textContent).toContain('无法从回收站恢复');
  await click(button('取消'));
  expect(deleteFiles).not.toHaveBeenCalled();
  await click(button('删除 A 侧'));
  expect(radio('trash').checked).toBe(true);
  await click(button('移入回收站'));
  expect(deleteFiles).toHaveBeenCalledWith({ taskId: expect.any(String), planId: 'plan', paths: ['/a/ONLY.JPG'], mode: 'trash' });
  expect(document.body.textContent).toContain('1 个文件移入回收站');
});

test('批量永久删除执行期间禁止切换和重复提交，失败项保留', async () => {
  let finish!: (value: ReconcileDeleteResult) => void;
  deleteFiles.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await click(button('清理 A 侧 1'));
  await click(radio('permanent'));
  await click(button('永久删除'));
  expect(radio('trash').disabled).toBe(true);
  expect(button('取消').disabled).toBe(true);
  expect(deleteFiles).toHaveBeenCalledWith({ taskId: expect.any(String), planId: 'plan', paths: ['/a/ONLY.JPG'], mode: 'permanent' });
  expect([...document.querySelectorAll('.modal-actions button')].every((element) => (element as HTMLButtonElement).disabled)).toBe(true);
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
  await act(async () => finish({ deletedPaths: [], failures: [{ path: '/a/ONLY.JPG', reason: '磁盘为只读' }] }));
  expect(document.body.textContent).toContain('0 个文件已永久删除');
  expect(document.body.textContent).toContain('磁盘为只读');
  expect(button('删除 A 侧')).toBeTruthy();
});

test('清理确认捕获键盘焦点，Esc 取消并返回原入口', async () => {
  const trigger = button('删除 A 侧');
  trigger.focus();
  await click(trigger);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(document.activeElement).toBe(button('取消'));
  const summary = dialog.querySelector('summary')!;
  await act(async () => summary.focus());
  const nextFromSummary = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  await act(async () => summary.dispatchEvent(nextFromSummary));
  expect(nextFromSummary.defaultPrevented).toBe(false);
  await act(async () => button('移入回收站').focus());
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(radio('trash'));
  await click(radio('permanent'));
  await act(async () => radio('permanent').focus());
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })));
  expect(document.activeElement).toBe(button('永久删除'));
  await act(async () => trigger.focus());
  expect(dialog.contains(document.activeElement)).toBe(true);
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(deleteFiles).not.toHaveBeenCalled();
});

test('对账大图对比隔离背景、命名对话框，关闭后返回文件卡', async () => {
  const opener=document.querySelector<HTMLButtonElement>('button.diff-file')!;
  opener.focus();
  await act(async()=>opener.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  const dialog=document.querySelector<HTMLElement>('.preview-overlay')!;
  expect(dialog.querySelector('[aria-hidden="true"][tabindex="0"]')).toBeNull();
  expect(dialog.getAttribute('aria-label')).toContain('大图对比');
  expect(document.querySelector<HTMLElement>('.reconcile-setup-summary')?.inert).toBe(true);
  await act(async()=>document.querySelector<HTMLElement>('[data-viewer-guard]')!.focus());
  expect(dialog.contains(document.activeElement)).toBe(true);
  await click(document.querySelector<HTMLButtonElement>('[aria-label="关闭大图对比"]')!);
  expect(document.activeElement).toBe(opener);
});

test('打开应用支持名称搜索和分类筛选，失败后可重试', async () => {
  vi.mocked(window.photography.listOpenApplications).mockResolvedValue({ applications: [
    { id: '/apps/player.desktop', name: '播放器', searchNames: ['Video Player'], categories: ['AudioVideo'] },
    { id: '/apps/system.desktop', name: '系统工具', categories: ['System'] },
  ], defaultApplicationId: null });
  await act(async () => document.querySelector('button.diff-file')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!);
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择打开应用"]')!);
  const search = document.querySelector<HTMLInputElement>('input[aria-label="搜索应用"]');
  expect(search).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'player');
    search!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const select = document.querySelector<HTMLElement>('[aria-label="应用列表"]')!;
  expect(select.textContent).toContain('播放器');
  expect(select.textContent).not.toContain('系统工具');
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="分类 系统应用"]')!);
  expect(document.body.textContent).toContain('没有匹配的应用');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '');
    search!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(select.textContent).toContain('系统工具');
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="选择应用 系统工具"]')!);
  vi.mocked(window.photography.openWith).mockRejectedValueOnce(new Error('启动失败'));
  await click(button('打开'));
  expect(document.body.textContent).toContain('启动失败');
  expect(button('打开').disabled).toBe(false);
  await click(button('打开'));
  expect(document.querySelector('.open-with-overlay')).toBeNull();
});

test('双图共用右侧信息栏，可切换 A/B 并收起', async () => {
  await loadMultipleFiles();
  await click(button('全部'));
  const card = document.querySelector('strong[title="MATCHED.JPG"]')!.closest('button')!;
  await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(document.querySelectorAll('aside[aria-label="元数据"]')).toHaveLength(1);
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('/a/MATCHED.JPG');
  await click(button('目录 B'));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('/b/MATCHED.RW2');
  await click(document.querySelector<HTMLButtonElement>('button[aria-label="收起元数据"]')!);
  expect(document.querySelector('aside[aria-label="元数据"]')).toBeNull();
  expect(document.querySelectorAll('.compare-preview__canvas')).toHaveLength(2);
});

test('大图对比只重试当前侧失败的元数据，保留另一侧和缩放视图', async () => {
  await loadMultipleFiles();
  await click(button('全部'));
  let failA = true;
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    if (filePath.startsWith('/a/') && failA) { failA = false; throw new Error('A 侧读取失败'); }
    return { path: filePath, source: 'exiv2', fields: [], summary: [{ group: '拍摄', label: '相机', value: filePath.startsWith('/a/') ? '相机 A' : '相机 B' }] };
  });
  const card = document.querySelector('strong[title="MATCHED.JPG"]')!.closest('button')!;
  await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('A 侧读取失败');
  await click(button('100%'));
  await click(button('重试读取元数据'));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('相机 A');
  expect(document.querySelectorAll('.compare-preview__media--actual')).toHaveLength(2);
  expect(vi.mocked(window.photography.getMetadata).mock.calls.filter(([filePath]) => filePath === '/b/MATCHED.RW2')).toHaveLength(1);
  expect(vi.mocked(window.photography.getMetadata).mock.calls.filter(([filePath]) => filePath === '/a/MATCHED.JPG')).toHaveLength(2);
  await click(button('目录 B'));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('相机 B');
});


test('大图对比可刷新当前侧成功元数据，保留另一侧和缩放视图', async () => {
  await loadMultipleFiles();
  await click(button('全部'));
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => ({ path: filePath, source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '相机', value: filePath.startsWith('/a/') ? '相机 A' : '相机 B' }] }));
  const card = document.querySelector('strong[title="MATCHED.JPG"]')!.closest('button')!;
  await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await click(button('100%'));
  await click(button('目录 B'));
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({ path: '/b/MATCHED.RW2', source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '相机', value: '相机 B 新值' }] });
  await click(document.querySelector<HTMLButtonElement>('[aria-label="刷新元数据"]')!);
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('相机 B 新值');
  expect(document.querySelectorAll('.compare-preview__media--actual')).toHaveLength(2);
  expect(vi.mocked(window.photography.getMetadata).mock.calls.filter(([filePath]) => filePath === '/a/MATCHED.JPG')).toHaveLength(1);
  expect(vi.mocked(window.photography.getMetadata).mock.calls.filter(([filePath]) => filePath === '/b/MATCHED.RW2')).toHaveLength(2);
});

test('对账结果不为视口外卡片提交缩略图任务', async () => {
  vi.mocked(window.photography.getThumbnail).mockClear();
  vi.mocked(window.photography.reconcile).mockResolvedValue({ ...result, rows: [{
    ...result.rows[0], filesA: [{ ...result.rows[0].filesA[0], path: '/offscreen-new.JPG' }],
  }] });
  await click(button('开始对账'));
  expect(window.photography.getThumbnail).not.toHaveBeenCalled();
});


test('对账主扫描显示当前进度，可取消与重试，迟到结果不能恢复清理授权', async () => {
  let finish!: (value: ReconcileResult) => void;
  vi.mocked(window.photography.reconcile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('开始对账'));
  const request = vi.mocked(window.photography.reconcile).mock.calls.at(-1)![0];
  await act(async () => preparationListeners.forEach(listener => listener({ taskId: request.taskId!, stage: 'checking', completed: 32, total: 100, currentPath: '/a/32.JPG' })));
  expect(document.querySelector('.preparation-status')?.textContent).toContain('32 / 100');
  expect(document.querySelector('.preparation-status')?.textContent).toContain('/a/32.JPG');
  await click(button('取消对账'));
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(request.taskId);
  expect(window.photography.invalidateReconcile).toHaveBeenCalled();
  await act(async () => finish(result));
  expect(document.querySelector('.reconcile-results')).toBeNull();
  await click(button('开始对账'));
  expect(document.querySelector('.reconcile-results')).not.toBeNull();
  expect(document.querySelector('.preparation-status')).toBeNull();
});

test('对账整侧清理确认分页不缩小实际清理范围，初始焦点仍在取消', async () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({ ...result.rows[0], key: String(i), displayStem: `photo-${i}`, filesA: [{ ...result.rows[0].filesA[0], path: `/a/${i}.JPG` }] }));
  vi.mocked(window.photography.reconcile).mockResolvedValue({ ...result, rows, summary: { matched: 0, conflicts: 0, onlyA: 205, onlyB: 0 } });
  await click(button('开始对账')); await click(button('清理 A 侧 205'));
  expect(document.querySelectorAll('.deletion-file-list li')).toHaveLength(100);
  expect(document.activeElement).toBe(button('取消'));
  await click(document.querySelector('[aria-label="对账清理明细下一页"]')!);
  expect(document.querySelector('.deletion-file-list')?.textContent).toContain('/a/100.JPG');
  await click(document.querySelector('[aria-label="对账清理明细下一页"]')!);
  expect(document.querySelectorAll('.deletion-file-list li')).toHaveLength(5);
  await click(button('移入回收站'));
  expect(deleteFiles).toHaveBeenCalledWith(expect.objectContaining({ paths: rows.map(row => row.filesA[0].path) }));
});

test('清理进度按任务过滤，停止可重试，等待当前组结束时仍保留执行页', async () => {
  let finish!: (value: ReconcileDeleteResult) => void;
  deleteFiles.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('删除 A 侧')); await click(button('移入回收站'));
  const taskId = deleteFiles.mock.calls.at(-1)![0].taskId;
  await act(async () => cleanupListeners.forEach(listener => listener({ taskId, stage: 'checking', completed: 0, total: 1, currentPath: '/a/ONLY.JPG' })));
  expect(document.querySelector('.cleanup-status')?.textContent).toContain('/a/ONLY.JPG');
  vi.mocked(window.photography.cancelCleanup).mockRejectedValueOnce(new Error('暂时失败'));
  await click(button('停止清理'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('停止清理失败：暂时失败');
  await click(button('停止清理'));
  expect(window.photography.cancelCleanup).toHaveBeenLastCalledWith(taskId);
  expect(button('正在停止清理…').disabled).toBe(true);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button('取消').disabled).toBe(true);
  await act(async () => finish({ stopped: true, deletedPaths: [], failures: [] }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.body.textContent).toContain('清理已停止'); expect(document.body.textContent).toContain('剩余 1 个素材');
  expect(document.querySelector('.diff-row--only-a')).not.toBeNull();
});

test('任务结束后迟到的停止请求失败不覆盖最终清理结果', async () => {
  let finish!: (value: ReconcileDeleteResult) => void, rejectStop!: (reason: Error) => void;
  deleteFiles.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  vi.mocked(window.photography.cancelCleanup).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectStop = reject; }));
  await click(button('删除 A 侧')); await click(button('移入回收站')); await click(button('停止清理'));
  await act(async () => finish({ stopped: true, deletedPaths: [], failures: [] }));
  await act(async () => rejectStop(new Error('迟到的失败')));
  expect(document.body.textContent).toContain('清理已停止');
  expect(document.body.textContent).not.toContain('迟到的失败');
});

test('Vim confirmation cancels safely and y preserves the explicitly chosen deletion mode', async () => {
  await act(async () => root.render(<KeyboardModeContext value="vim"><ReconcileWorkspace preferences={preferences} setPreferences={vi.fn()} /></KeyboardModeContext>));
  await click(button('开始对账')); await click(button('删除 A 侧'));
  expect(radio('trash').checked).toBe(true);
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })));
  expect(deleteFiles).not.toHaveBeenCalled();
  await click(button('删除 A 侧')); await click(radio('permanent'));
  await act(async () => radio('permanent').dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })));
  expect(deleteFiles).toHaveBeenCalledOnce(); expect(deleteFiles).toHaveBeenCalledWith({ taskId: expect.any(String), planId: 'plan', paths: ['/a/ONLY.JPG'], mode: 'permanent' });
});

test('对账清理展示随行附属、总大小和保留候选，执行仍只引用已确认主体', async () => {
  vi.mocked(window.photography.reconcile).mockResolvedValue({
    ...result,
    cleanupCompanions: { '/a/ONLY.JPG': { attached: [{ path: '/a/ONLY.JPG.xmp', size: 120 }], ambiguous: ['/a/ONLY.xmp'] } },
  });
  await click(button('开始对账'));
  await click(button('删除 A 侧'));
  const modal = document.querySelector('[role=dialog]')!;
  expect(modal.querySelector('.modal-actions')?.textContent).toContain('1 个素材 · 1 个附属 · 130 B');
  expect(modal.querySelector('.deletion-companions')?.textContent).toContain('/a/ONLY.JPG.xmp');
  expect(modal.querySelector('.is-retained')?.textContent).toContain('/a/ONLY.xmp');
  await click(button('移入回收站'));
  expect(deleteFiles).toHaveBeenCalledWith(expect.objectContaining({ planId: 'plan', paths: ['/a/ONLY.JPG'], mode: 'trash' }));
});

test('集中核对筛选外的已选行并返回原搜索，确认范围与原始勾选一致', async () => {
  await loadMultipleFiles();
  await click(checkbox('选择 A 侧 ONLY.JPG'));
  await click(checkbox('选择 A 侧 THIRD.JPG'));
  await searchFor('SECOND');
  await click(button('只看已选行'));
  expect(document.querySelectorAll('.diff-row')).toHaveLength(2);
  expect(checkbox('选择 A 侧 THIRD.JPG').checked).toBe(true);
  expect(checkbox('选择 A 侧 ONLY.JPG').checked).toBe(true);
  await click(button('返回筛选'));
  expect(document.querySelector<HTMLInputElement>('[aria-label="搜索对账文件名"]')?.value).toBe('SECOND');
  expect(document.querySelectorAll('.diff-row')).toHaveLength(1);
  await click(button('删除 A 侧已选 2'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('当前筛选外的 2 个素材文件');
  await click(button('取消'));
  expect(deleteFiles).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, key: 'f' })));
  expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索对账文件名');
  await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector<HTMLInputElement>('[aria-label="搜索对账文件名"]')?.value).toBe('');
});
