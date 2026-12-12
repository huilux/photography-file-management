/** @vitest-environment jsdom */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { ClassificationWorkspace } from '../src/renderer/screens/ClassificationWorkspace';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import type { BrowserFile, PhotographyApi } from '../src/shared/contracts';

let root: Root;
const files: BrowserFile[] = ['A.JPG', 'B.JPG', 'C.JPG', 'D.RW2', 'E.MP4'].map((name, index) => ({
  name, path: '/photos/' + name, extension: name.slice(2), stem: name[0],
  kind: index === 4 ? 'video' : index === 3 ? 'raw' : 'image', sidecars: [],
  identity: { dev: 1, ino: index + 1, size: 123, mtimeMs: 1 }, size: 123, mtimeMs: 1, ctimeMs: 1,
}));
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const byName = (label: string) => get(`[aria-label="${label}"]`);
async function click(el: HTMLElement) { await act(async () => { el.focus(); el.click(); }); }
async function press(key: string, options: KeyboardEventInit = {}) {
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
    key, bubbles: true, cancelable: true, ...options,
  })));
}
async function mount(wrap: (node: ReactNode) => ReactNode = node => node) {
  await act(async () => root.render(wrap(
    <ClassificationWorkspace initialRoot="/photos" preferences={structuredClone(DEFAULT_PREFERENCES)} />,
  )));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  localStorage.clear();
  window.photography = {
    scanSourceFolders: vi.fn().mockResolvedValue({
      root: '/photos', rootExtensions: [{ extension: 'JPG', count: 3 }, { extension: 'RW2', count: 1 }, { extension: 'MP4', count: 1 }],
      topLevelFolders: [{ path: '/photos/DCIM', name: 'DCIM', fileCount: 1, extensions: [{ extension: 'JPG', count: 1 }], children: [] }], warnings: [],
    }),
    getUndoSummary: vi.fn().mockResolvedValue({ available: false }),
    onClassificationProgress: vi.fn().mockReturnValue(() => {}),
    listDirectory: vi.fn().mockResolvedValue({ files, sidecarCount: 0, directories: [], warnings: [] }),
    getMetadata: vi.fn().mockImplementation(async path => ({ path, summary: [], fields: [] })),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
    createClassificationPlan: vi.fn(), executeClassification: vi.fn(), openVideoPlayback: vi.fn(),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test('只查看不勾选，切换视图、面板与概览保留当前文件和全部标记', async () => {
  await mount();
  await click(byName('预览 B.JPG'));
  expect(get('.media-inspector__title strong').textContent).toBe('B.JPG');
  expect(document.querySelector('.subject-check input:checked')).toBeNull();
  await press(' ');
  await press('ArrowLeft', { shiftKey: true });
  expect(document.querySelectorAll('.subject-check input:checked')).toHaveLength(2);
  await click(byName('文件信息'));
  await click(byName('预览 C.JPG'));
  await press('e');
  expect(get('.filmstrip .is-active').title).toBe('C.JPG');
  expect(get('.browser-single-view')).toBe(document.activeElement);
  await press('F9');
  expect(get('.purpose-editor-controls').hidden).toBe(true);
  expect(get('.classification-purpose-layout').dataset.folders).toBe('false');
  await press('F9');
  expect(get('.purpose-editor-controls').hidden).toBe(false);
  await press('ArrowRight');
  await press('g');
  expect(document.activeElement).toBe(byName('预览 B.JPG'));
  expect(document.querySelectorAll('.subject-check input:checked')).toHaveLength(2);
  const layout = get('.classification-purpose-layout');
  await click(get('.classification-source-actions button.button--quiet'));
  expect(document.activeElement).toBe(get('.source-purpose-summary'));
  expect(layout.hidden).toBe(true);
  await click(get('.source-purpose-summary header button'));
  expect(document.activeElement).toBe(layout);
  expect(layout.hidden).toBe(false);
  expect(get('.media-card.is-selected').getAttribute('aria-label')).toBe('预览 B.JPG');
  expect(get('.purpose-target').textContent).toContain('2 个文件');
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});

test('勾选不跳出文件信息，按类型收窄后全选只追加匹配项，单图保留顺序且无清理入口', async () => {
  await mount();
  await click(byName('文件信息'));
  await click(byName('选择文件 B.JPG'));
  expect(byName('文件信息').getAttribute('aria-pressed')).toBe('true');
  await click(get('button[data-kind="raw"]'));
  expect(document.querySelectorAll('.purpose-file-card')).toHaveLength(1);
  expect(get('.subject-selection').textContent).toContain('含筛选外 1');
  await click(get('.subject-selection button'));
  expect(get('.purpose-target').textContent).toContain('2 个文件');
  await click(byName('单图视图'));
  expect(get('.file-preview__identity strong').textContent).toBe('D.RW2');
  await press('Enter');
  expect(get('.file-preview-dialog .file-preview__identity strong').textContent).toBe('D.RW2');
  await press('Delete');
  expect(document.querySelector('[aria-label="移入回收站"]')).toBeNull();
  await press('Escape');
  await click(byName('列表视图'));
  await click(get('button[data-kind="all"]'));
  expect(document.querySelectorAll('.is-list .subject-check input:checked')).toHaveLength(2);
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
});

test('定位只触发一次，方向键换片后再进入单图不会重放旧定位，输入框不响应 E/G', async () => {
  await mount();
  const search = byName('定位本层文件').querySelector('input')!;
  await act(async () => {
    search.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'C.JPG');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('e');
  expect(document.querySelector('.browser-single-view')).toBeNull();
  await press('Enter');
  expect(document.activeElement).toBe(byName('预览 C.JPG'));
  await press('ArrowRight');
  await press('e', { isComposing: true });
  expect(document.querySelector('.browser-single-view')).toBeNull();
  await press('e');
  expect(get('.filmstrip .is-active').title).toBe('B.JPG');
  await press('ArrowRight');
  await press('g');
  expect(document.activeElement).toBe(byName('预览 A.JPG'));
});

test('Vim 目录树移动焦点不改变参与范围，网格保留 G 和 gg，F9 恢复单侧面板', async () => {
  await mount(node => <KeyboardModeContext value="vim">{node}</KeyboardModeContext>);
  byName('查看目录第一层的文件').focus();
  await press('j');
  expect(document.activeElement).toBe(byName('查看 DCIM 的文件'));
  expect((byName('选择 DCIM 及子文件夹') as HTMLInputElement).checked).toBe(false);
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(1);
  await click(byName('收起目录'));
  await press('F9');
  await press('F9');
  expect(get('.classification-purpose-layout').dataset.folders).toBe('false');
  expect(get('.purpose-editor-controls').hidden).toBe(false);
  await click(byName('预览 C.JPG'));
  await press('G', { shiftKey: true });
  expect(document.activeElement).toBe(byName('预览 A.JPG'));
  await press('g'); await press('g');
  expect(document.activeElement).toBe(byName('预览 E.MP4'));
  expect(document.querySelector('.subject-check input:checked')).toBeNull();
  expect(document.querySelector('video')).toBeNull();
});

test('从检查器和单图打开大图分别返回原入口，输入和弹窗不会让 F9 折叠面板', async () => {
  await mount();
  const input = get('input[aria-label="定位本层文件"]');
  input.focus();
  await press('F9');
  const layout = get('.classification-purpose-layout');
  expect(layout.dataset.purpose).toBe('true');
  await click(byName('全窗口预览'));
  await press('F9');
  expect(layout.dataset.purpose).toBe('true');
  await press('Escape');
  expect(document.activeElement).toBe(byName('全窗口预览'));
  await press('F9');
  expect(document.activeElement).toBe(get('.media-card.is-selected'));
  expect(layout.dataset.purpose).toBe('false');
  await press('F9');
  await press('e');
  await click(byName('全窗口预览'));
  await press('ArrowRight');
  await press('Escape');
  expect(document.activeElement).toBe(byName('全窗口预览'));
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
  expect(get('.filmstrip .is-active').title).toBe('E.MP4');
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
});

test('在文件信息中点击目录用途会重新展开编辑栏，延时草稿显示单独提醒，不提前修改用途', async () => {
  await mount();
  await click(byName('文件信息'));
  await click(byName('收起用途'));
  const callback = vi.fn((handler: FrameRequestCallback) => { queueMicrotask(() => handler(0)); return 1; });
  vi.stubGlobal('requestAnimationFrame', callback);
  await click(byName('编辑 素材目录 的用途'));
  expect(get('.purpose-editor-controls').hidden).toBe(false);
  expect(byName('设置用途').getAttribute('aria-pressed')).toBe('true');
  const purpose = byName('素材用途') as HTMLSelectElement;
  await act(async () => {
    purpose.value = 'new';
    purpose.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.activeElement).toBe(byName('延时拍摄名称'));
  expect(get('.group-pending').textContent).toContain('延时设置未保存');
  expect(byName('编辑 素材目录 的用途').textContent).toContain('普通素材');
  await click(byName('取消编辑延时组'));
  expect(document.activeElement).toBe(purpose);
  expect(document.querySelector('.group-pending')).toBeNull();
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});
