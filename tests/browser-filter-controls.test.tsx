/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import type { AppPreferences, BrowserFile, PhotographyApi } from '../src/shared/contracts';

const files = [
  ['Dawn_001.JPG', 'image'], ['Dawn_002.JPG', 'image'], ['Dawn_001.RW2', 'raw'], ['Clip.MP4', 'video'], ['README.TXT', 'other'],
].map(([name, kind], ino) => ({ path: `/photos/${name}`, name, stem: name.split('.')[0], extension: name.split('.')[1], kind,
  size: 10, mtimeMs: 1, identity: { size: 10, mtimeMs: 1, ino, dev: 1 }, sidecars: [],
})) as BrowserFile[];
const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences;
let root: Root;

test('Vim 搜索可从树或网格进入，Esc 保留条件并返回结果，标准模式不接管斜杠', async () => {
  const renderMode = (mode: 'vim' | 'standard') => root.render(<KeyboardModeContext.Provider value={mode}><BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} /></KeyboardModeContext.Provider>);
  await act(async () => renderMode('vim'));
  const press = async (key: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!;
  await act(async () => document.querySelector<HTMLElement>('[role="treeitem"]')!.focus());
  await press('/'); expect(document.activeElement).toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'no-match');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('j'); await press('g'); await press('g');
  expect(document.activeElement).toBe(input);
  await press('Escape'); expect(input.value).toBe('no-match');
  expect(document.activeElement?.classList.contains('media-grid-wrap')).toBe(true);
  await press('/'); expect(document.activeElement).toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Escape'); expect(document.activeElement?.classList.contains('media-card')).toBe(true);
  await act(async () => renderMode('standard'));
  await press('/'); expect(document.activeElement).not.toBe(input);
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, sidecarCount: 0, directories: [], warnings: [] }),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async path => ({ path, source: 'exiv2', fields: [],
      summary: [{ group: '拍摄', label: '相机', value: path.includes('001') ? 'Lumix' : 'Nikon' }],
    })),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
async function fill(label: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function kind(value: string) { await act(async () => document.querySelector<HTMLButtonElement>(`[data-kind="${value}"]`)!.click()); }
function count(value: string) { return document.querySelector(`[data-kind="${value}"] small`)?.textContent; }

test('格式数量跟随文件名条件，切换格式仍可看见其他类型数量并保留零结果入口', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(count('all')).toBe('5'); expect(count('image')).toBe('2');
  await fill('搜索当前目录', 'Dawn');
  expect(count('all')).toBe('3'); expect(count('image')).toBe('2'); expect(count('raw')).toBe('1'); expect(count('video')).toBe('0');
  await kind('raw');
  expect([...document.querySelectorAll('.media-card strong')].map(e => e.textContent)).toEqual(['Dawn_001.RW2']);
  expect(count('image')).toBe('2');
  await kind('video'); expect(document.body.textContent).toContain('当前筛选下没有素材');
  await kind('image'); expect(document.querySelectorAll('.media-card')).toHaveLength(2);
});

test('元数据收起后条件仍可见，单独移除不清掉其他筛选，全部清除恢复文件与搜索焦点', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await fill('搜索当前目录', 'Dawn'); await kind('image'); await fill('元数据筛选', 'Lumix');
  expect(count('all')).toBe('2'); expect(count('raw')).toBe('1');
  expect(document.querySelectorAll('.media-card')).toHaveLength(1);
  expect(document.querySelector<HTMLElement>('#browser-metadata-filter')!.hidden).toBe(true);
  expect(document.querySelector('[aria-label="当前筛选条件"]')?.textContent).toContain('元数据：Lumix');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="移除元数据筛选 Lumix"]')!.click());
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
  expect(document.querySelector('[data-kind="image"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!.value).toBe('Dawn');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(e => e.textContent === '清除全部筛选')!.click());
  expect(document.querySelectorAll('.media-card')).toHaveLength(5);
  expect(document.querySelector('[aria-label="当前筛选条件"]')).toBeNull();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索当前目录');
});
