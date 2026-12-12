/** @vitest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, PhotographyApi } from '../src/shared/contracts';

const rendererStyleSheet = document.createElement('style');
rendererStyleSheet.textContent = ['styles.css', 'shell.css', 'workbench.css', 'viewer.css', 'ingest.css', 'selection.css']
  .map(file => fs.readFileSync(path.join(process.cwd(), 'src/renderer', file), 'utf8')).join('\n');
document.head.append(rendererStyleSheet);

const files: BrowserFile[] = [0, 1].map((index) => ({
  path: `/photos/${index}.jpg`, name: `${index}.jpg`, stem: `${index}`, extension: 'JPG',
  kind: 'image', size: 10, mtimeMs: 1, sidecars: [],
  identity: { size: 10, mtimeMs: 1, ino: index, dev: 1 },
}));
const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.localStorage.removeItem('photography.preview.showInspector');
  window.localStorage.removeItem('photography.importPreview.showInspector');
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, sidecarCount: 0, directories: [], warnings: [] }),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (filePath) => ({ path: filePath, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('素材浏览收起路径行、调整目录栏，并使用共用紧凑预览', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.thumbnail-size input')?.getAttribute('aria-label')).toBe('缩略图大小');
  const details = document.querySelector<HTMLDetailsElement>('.browser-current-path')!;
  expect(details.open).toBe(false);
  await act(async () => details.querySelector('summary')!.click());
  expect(details.open).toBe(true);
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="当前目录完整路径"]')?.value).toBe('/photos');
  await act(async () => details.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(details.querySelector('summary'));
  await act(async () => details.querySelector('summary')!.click());
  const search = document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!;
  await act(async () => { search.focus(); search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(details.querySelector('summary'));
  await act(async () => details.querySelector('summary')!.click());
  await act(async () => search.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(details.open).toBe(false);

  window.photography.chooseDirectory = vi.fn().mockResolvedValue(null);
  await act(async () => document.querySelector<HTMLButtonElement>('.browser-path-toggle')!.click());
  expect(window.photography.chooseDirectory).toHaveBeenCalledWith('选择素材浏览起点', '/photos');

  const layout = document.querySelector<HTMLElement>('.browser-layout')!;
  const separator = document.querySelector<HTMLElement>('.browser-tree-resizer')!;
  expect(getComputedStyle(layout).gridTemplateColumns).toContain('6px');
  expect(separator.getAttribute('aria-valuenow')).toBe('232');
  await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(separator.getAttribute('aria-valuenow')).toBe('252');
  separator.setPointerCapture = vi.fn();
  separator.hasPointerCapture = vi.fn(() => false);
  layout.getBoundingClientRect = vi.fn(() => ({ left: 100 }) as DOMRect);
  await act(async () => {
    separator.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 298 }));
    separator.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 340 }));
    separator.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
  });
  expect(layout.style.getPropertyValue('--browser-tree-width')).toBe('240px');
  await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
  expect(separator.getAttribute('aria-valuemin')).toBe('180');
  expect(separator.getAttribute('aria-valuenow')).toBe('180');

  const card = document.querySelector<HTMLElement>('.media-card')!;
  await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
  expect(document.querySelector('.compare-preview__panel.is-compact')).not.toBeNull();
  expect(document.querySelector('.lightbox-arrow')).toBeNull();
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('/photos/0.jpg');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('/photos/1.jpg');
});

test('素材浏览返回模块后恢复上次进入的文件夹', async () => {
  let saved = preferences;
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) => ({
    directory,
    parent: directory === '/photos/child' ? '/photos' : '/',
    files: [],
    sidecarCount: 0, directories: directory === '/photos' ? [{ name: 'child', path: '/photos/child' }] : [],
    warnings: [],
  }));
  vi.mocked(window.photography.updatePreferences).mockImplementation(async (patch) => {
    saved = { ...saved, browser: { ...saved.browser, ...patch.browser } };
    return saved;
  });

  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: '/photos/child' } });

  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  expect(window.photography.listDirectory).toHaveBeenCalledWith('/photos/child', [], expect.any(String));
});

test('聚焦素材卡片后按 Enter 打开全窗口预览', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const card = document.querySelector<HTMLButtonElement>('.media-card')!;
  await act(async () => card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
});

test('上次浏览的文件夹已移走时退回浏览起点', async () => {
  const saved = { ...preferences, browser: { ...preferences.browser, currentDirectory: '/photos/missing' } };
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) => {
    if (directory === '/photos/missing') throw new Error('目录不存在');
    return { directory, parent: '/', files, sidecarCount: 0, directories: [], warnings: [] };
  });
  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  expect(window.photography.listDirectory).toHaveBeenNthCalledWith(1, '/photos/missing', [], expect.any(String));
  expect(window.photography.listDirectory).toHaveBeenNthCalledWith(2, '/photos', [], expect.any(String));
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('photos');
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: '/photos' } });
});


test('检查器收起保留选择与网格位置，展开后仍显示原文件', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[1].click());
  const grid = document.querySelector<HTMLElement>('.media-grid')!;
  grid.scrollTop = 80;
  const reads = vi.mocked(window.photography.listDirectory).mock.calls.length;
  await act(async () => document.querySelector<HTMLButtonElement>('.browser-toolbar [aria-label="收起检查器"]')!.click());
  expect(document.querySelector('.media-inspector')).toBeNull();
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('1.jpg');
  expect(grid.scrollTop).toBe(80);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="展开检查器"]')!.click());
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('1.jpg');
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(reads);
});

test('元数据筛选默认折叠，收起后保留条件标记，清除空结果回到搜索框', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const panel = document.querySelector<HTMLElement>('#browser-metadata-filter')!;
  expect(panel.hidden).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.browser-filter-toggle')!.click());
  expect(panel.hidden).toBe(false);
  const input = panel.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '不存在的相机');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>('.browser-filter-toggle')!.click());
  expect(panel.hidden).toBe(true);
  expect(document.querySelector('.browser-filter-active')?.getAttribute('title')).toBe('不存在的相机');
  const clear = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '清除筛选')!;
  await act(async () => clear.click());
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
  expect(document.querySelector('.browser-filter-active')).toBeNull();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索当前目录');
});

test('全部元数据长键名单独换行，字段搜索不改变素材筛选且换图后重置', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async filePath => ({
    path: filePath, source: 'exiv2', summary: [], fields: [
      { group: 'Exif', label: 'Exif.Image.Make', value: filePath === files[0].path ? 'Panasonic' : 'Fujifilm' },
      { group: 'Exif', label: 'Exif.Photo.LensSpecificationWithAnUnbrokenLongName', value: '20–60 mm 中文镜头' },
    ],
  }));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => [...document.querySelectorAll('button')].find(e => e.textContent === '全部元数据')!.click());
  const label = document.querySelector<HTMLElement>('.metadata-list dt')!;
  expect(getComputedStyle(label).overflowWrap).toBe('anywhere');
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索当前文件元数据"]')!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Panasonic');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('.metadata-list > div')).toHaveLength(1);
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[1].click());
  expect(document.querySelector<HTMLInputElement>('[aria-label="搜索当前文件元数据"]')?.value).toBe('');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Fujifilm');
});

test('文件夹栏与检查器可独立收起，展开后保留目录树、当前照片及读取观察', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[1].click());
  const tree = document.querySelector<HTMLElement>('#browser-folder-rail')!;
  const reads = vi.mocked(window.photography.listDirectory).mock.calls.length;
  const click = async (label: string) => act(async () => document.querySelector<HTMLButtonElement>(`.browser-toolbar [aria-label="${label}"]`)!.click());
  await click('收起文件夹栏');
  expect(getComputedStyle(tree).display).toBe('none');
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('1.jpg');
  await click('收起检查器');
  expect(document.querySelector('.media-inspector')).toBeNull();
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('1.jpg');
  await click('展开文件夹栏'); await click('展开检查器');
  expect(document.querySelector('#browser-folder-rail')).toBe(tree);
  expect(getComputedStyle(tree).display).not.toBe('none');
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('1.jpg');
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(reads);
});

test('从检查器打开大图，未换片返回原按钮，换片后回到新素材', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const open = document.querySelector<HTMLButtonElement>('.media-inspector [aria-label="全窗口预览"]')!;
  await act(async () => { open.focus(); open.click(); });
  await press('Escape');
  expect(document.activeElement).toBe(open);
  await act(async () => open.click());
  await press('ArrowRight');
  await press('Escape');
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  expect(document.activeElement?.textContent).toContain('1.jpg');
});

test.each(['Enter', ' '])('网格按 %j 打开大图，关闭后聚焦当前查看照片并可继续选片', async key => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const card = document.querySelector<HTMLButtonElement>('.media-card')!;
  await act(async () => { card.focus(); card.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="下一项"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!.click());
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  expect(document.activeElement?.textContent).toContain('1.jpg');
  expect(document.querySelector('.browser-statusbar')?.textContent).toContain('当前第 2 / 2 项');
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('0.jpg');
});

test('对比选择条使用主进程支持的缩略图尺寸并能直接移除照片', async () => {
  vi.mocked(window.photography.getThumbnail).mockImplementation(async (_path, size) => {
    if (size !== undefined && size < 96) throw new Error('size：Invalid input');
    return { dataUrl: 'data:image/jpeg;base64,FIXTURE', width: 40, height: 30, source: 'cache' };
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(e => e.textContent === '挑选照片对比')!.click());
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card').forEach(e => e.click()));
  expect(document.querySelectorAll('img.comparison-chip__thumbnail')).toHaveLength(2);
  const indices = (selector: string) => [...document.querySelectorAll(selector)].map(node => node.textContent);
  expect(indices('.comparison-check')).toEqual(['1', '2']);
  expect(indices('.comparison-number')).toEqual(['1', '2']);
  expect(document.querySelectorAll('.media-card[aria-current=true]')).toHaveLength(1);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除对比照片 0.jpg"]')!.click());
  expect(document.querySelectorAll('img.comparison-chip__thumbnail')).toHaveLength(1);
  expect(indices('.comparison-check')).toEqual(['1']);
  expect(indices('.comparison-number')).toEqual(['1']);
  expect(document.querySelector('.browser-comparison-tools')?.textContent).toContain('已选 1 / 4');
});

test('素材浏览默认网格，可切换单图视图复用查看器与胶片栏并保留目录树与检查器同步', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('[aria-label="网格视图"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('.browser-single-view')).toBeNull();
  expect(document.querySelector('.browser-statusbar .thumbnail-size')).not.toBeNull();
  expect(document.querySelector('.media-card__visual .format-stamp')).toBeNull();
  expect(document.querySelector('.media-card__facts .format-stamp')?.textContent).toBe('JPG');

  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="单图视图"]')!.click());
  expect(document.querySelector('.browser-single-view')).not.toBeNull();
  expect(document.querySelector('.browser-single-view .single-file-preview')).not.toBeNull();
  expect(document.querySelector('.browser-single-view .filmstrip')).not.toBeNull();
  expect(document.querySelector('.browser-single-view .preview-inspector')).toBeNull();
  expect(document.querySelector('#browser-folder-rail')).not.toBeNull();
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('0.jpg');
  expect(document.querySelector('.thumbnail-size')).toBeNull();

  await act(async () => document.querySelector<HTMLButtonElement>('.browser-single-view [aria-label="下一项"]')!.click());
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('1.jpg');
  expect(document.querySelector('.browser-single-view .file-preview__position')?.textContent).toBe('2 / 2');

  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="网格视图"]')!.click());
  expect(document.querySelector('.browser-single-view')).toBeNull();
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('1.jpg');
});

async function press(key: string, modifiers: KeyboardEventInit = {}) {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }));
  });
  await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

test('列表视图复用单图与多选，恢复同一项且不重复列目录', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const control = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  await act(async () => control('列表视图').click());
  expect(document.querySelector('.media-grid.is-list')?.getAttribute('data-columns')).toBe('1');
  expect(document.querySelector('.thumbnail-size')).toBeNull();
  document.querySelector<HTMLElement>('.media-card.is-selected')!.focus();
  await press('ArrowDown');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('1.jpg');
  await press('a', { ctrlKey: true });
  expect(document.querySelectorAll('.is-list .browser-batch-check.is-checked')).toHaveLength(2);
  expect(control('单图视图').disabled).toBe(true);
  await act(async () => control('结束多选').click());
  expect(control('列表视图').getAttribute('aria-pressed')).toBe('true');
  await press('e');
  expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe('1.jpg');
  await press('g');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('1.jpg');
  expect(document.querySelector('.thumbnail-size')).not.toBeNull();
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(1);
});

test('F9 恢复原有单侧面板及自定义宽度，分隔条支持方向键和双击复位', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const divider = () => document.querySelector<HTMLElement>('[aria-label="调整检查器宽度"]')!;
  const width = () => Number(divider().getAttribute('aria-valuenow'));
  const initial = width();
  divider().focus();
  await press('ArrowLeft');
  expect(width()).toBe(initial + 20);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="收起文件夹栏"]')!.click());
  divider().focus();
  await press('F9');
  expect(document.querySelector('.media-inspector')).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  await press('ArrowRight');
  await press('F9');
  expect(getComputedStyle(document.querySelector('#browser-folder-rail')!).display).toBe('none');
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('1.jpg');
  expect(width()).toBe(initial + 20);
  await act(async () => divider().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(width()).toBe(initial);
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(1);
});

test('搜索框保留字母输入，Esc 返回选片，单图换片和全选后仍可用键盘', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  document.querySelector<HTMLElement>('.media-card')!.focus();
  await press('f', { ctrlKey: true });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索当前目录');
  await press('e');
  expect(document.querySelector('.browser-single-view')).toBeNull();
  await press('Escape');
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  await press('e');
  expect(document.activeElement).toBe(document.querySelector('.browser-single-view'));
  expect(document.querySelector('.media-inspector__preview')).toBeNull();
  const next = document.querySelector<HTMLButtonElement>('.browser-single-view [aria-label="下一项"]')!;
  await act(async () => { next.focus(); next.click(); });
  expect(document.querySelector('.file-preview__position')?.textContent).toBe('2 / 2');
  await press('ArrowLeft');
  expect(document.querySelector('.file-preview__position')?.textContent).toBe('1 / 2');
  await press('a', { ctrlKey: true });
  expect(document.querySelectorAll('.browser-batch-check.is-checked')).toHaveLength(2);
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  await press('e');
  expect(document.querySelector('.browser-single-view')).toBeNull();
  await press('Escape');
  expect(document.querySelector('.browser-batch-check')).toBeNull();
  await press('e');
  await press('ArrowRight');
  await press('g');
  expect(document.activeElement?.textContent).toContain('1.jpg');
});

test('弹层打开期间，双侧面板、搜索和网格模式快捷键不影响背景', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  document.querySelector<HTMLElement>('.media-card')!.focus();
  await press(' ');
  await press('F9');
  await press('e');
  await press('f', { ctrlKey: true });
  expect(document.querySelector('.media-inspector')).not.toBeNull();
  expect(document.querySelector('.browser-single-view')).toBeNull();
  expect(document.activeElement).not.toBe(document.querySelector('[aria-label="搜索当前目录"]'));
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
});

test('大图切换不请求被遮住的检查器预览，退出后检查器跟随当前选择', async () => {
  const fresh = files.map(file => ({ ...file, ctimeMs: 29 }));
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({
    directory: '/photos', parent: '/', files: fresh, sidecarCount: 0, directories: [], warnings: [],
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLElement>('.media-card')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  vi.mocked(window.photography.getThumbnail).mockClear();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  const calls = vi.mocked(window.photography.getThumbnail).mock.calls;
  expect(calls.some(([path, size]) => path === files[1].path && size === 760)).toBe(false);
  expect(calls.some(([path, size]) => path === files[1].path && size === 2048)).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe(files[1].name);
  expect(vi.mocked(window.photography.getThumbnail).mock.calls.map(([path, size]) => [path, size])).toContainEqual([files[1].path, 760]);
});

test('拖动缩略图密度时复用 512 档观察，单图只保留一处清理入口和排序控件', async () => {
  const callbacks: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(target: Element) {
      if (target.closest('.media-card')) callbacks.push(this.callback);
    }
    disconnect() {}
  });
  try {
    const fresh = files.map(file => ({ ...file, ctimeMs: 813 }));
    vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({
      directory: '/photos', parent: '/', files: fresh, sidecarCount: 0, directories: [], warnings: [],
    });
    vi.mocked(window.photography.getThumbnail).mockResolvedValue({
      dataUrl: 'data:image/png;base64,Y2FjaGU=', width: 512, height: 256, source: 'cache',
    });
    await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    const show = async () => act(async () => callbacks.splice(0).forEach(callback => callback([{ isIntersecting: true }])));
    await show();
    const slider = document.querySelector<HTMLInputElement>('.thumbnail-size input')!;
    for (const value of [132, 136, 175, 191, 218, 260]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, String(value));
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await show();
    }
    const sizes = vi.mocked(window.photography.getThumbnail).mock.calls.map(([, size]) => size);
    expect(sizes.filter(size => size !== 760)).toEqual([512, 512]);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="单图视图"]')!.click());
    expect(document.querySelectorAll('[aria-label="移入回收站"]')).toHaveLength(1);
    expect(document.querySelectorAll('[aria-label="排序字段"]')).toHaveLength(1);
    expect(document.querySelector('.browser-statusbar [aria-label="排序字段"]')).not.toBeNull();
    expect(document.querySelector('.media-grid-heading')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
