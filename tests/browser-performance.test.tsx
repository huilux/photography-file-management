/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

let root: Root;
const files = Array.from({ length: 10_000 }, (_, i) => ({
  path: `/large/${i}.jpg`, name: `${i}.jpg`, stem: `${i}`, extension: 'JPG', kind: 'image',
  size: 10, mtimeMs: 1, identity: { size: 10, mtimeMs: 1, ino: i, dev: 1 }, sidecars: [],
}));
const preferences = { browser: { root: '/large', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ directory: '/large', parent: '/', files, directories: [], warnings: [] }),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (path) => ({ path, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('万张浏览目录只挂载附近卡片，滚动后能访问后续文件', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelectorAll('.media-card').length).toBeLessThan(100);
  const grid = document.querySelector<HTMLElement>('.media-grid')!;
  await act(async () => { grid.scrollTop = 20_000; grid.dispatchEvent(new Event('scroll', { bubbles: true })); });
  expect(document.querySelectorAll('.media-card').length).toBeLessThan(100);
  expect(document.querySelector('.media-card strong')?.textContent).not.toBe('0.jpg');
});

test('拍摄时间排序限制并发，切换排序后停止提交旧目录任务', async () => {
  let release!: (value: unknown) => void;
  vi.mocked(window.photography.getMetadata).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }} setPreferences={vi.fn()} />));
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBeLessThanOrEqual(5);
  const sort = document.querySelector<HTMLSelectElement>('select[aria-label="排序字段"]')!;
  await act(async () => { sort.value = 'name'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
  const count = vi.mocked(window.photography.getMetadata).mock.calls.length;
  await act(async () => release({ path: '', summary: [], fields: [], source: 'filesystem' }));
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBe(count);
  expect(document.body.textContent).not.toContain('读取当前目录的拍摄时间');
});

test('同一目录切回拍摄时间排序复用已读取结果', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/large', parent: '/', files: files.slice(0, 3), directories: [], warnings: [] } as never);
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }} setPreferences={vi.fn()} />));
  const count = vi.mocked(window.photography.getMetadata).mock.calls.length;
  const sort = document.querySelector<HTMLSelectElement>('select[aria-label="排序字段"]')!;
  await act(async () => { sort.value = 'name'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { sort.value = 'captureTime'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBe(count);
});
