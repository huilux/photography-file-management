/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, MediaMetadata, PhotographyApi } from '../src/shared/contracts';

const preferences = {
  browser: { root: '/photos', currentDirectory: '/photos', sortField: 'name', sortDirection: 'asc' },
  sidecarExtensions: [],
} as unknown as AppPreferences;
const files: BrowserFile[] = ['one.jpg', 'two.jpg', 'three.jpg'].map((name, index) => ({
  path: `/photos/${name}`, name, stem: name.slice(0, -4), extension: 'JPG',
  kind: 'image', size: 10, mtimeMs: 1, sidecars: [],
  identity: { size: 10, mtimeMs: 1, ino: index + 1, dev: 1 },
}));

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, sidecarCount: 0, directories: [], warnings: [] }),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (filePath: string): Promise<MediaMetadata> => ({
      path: filePath, source: 'exiv2', fields: [],
      summary: [{ group: '拍摄', label: '相机', value: filePath.includes('two') ? 'Lumix S5' : 'Nikon Z6' }],
    })),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

test('元数据筛选只显示当前目录匹配的素材，清除筛选恢复全部', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lumix');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect([...document.querySelectorAll('.media-card strong')].map((item) => item.textContent)).toEqual(['two.jpg']);
  expect(document.querySelector('.browser-result-summary')?.textContent).toContain('1 个素材');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="清除元数据筛选"]')!.click());
  expect(document.activeElement).toBe(input);
  expect(document.querySelectorAll('.media-card')).toHaveLength(3);
});

test('文件名搜索可一键清除并继续输入', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'two');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('.media-card')).toHaveLength(1);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="清除文件名搜索"]')!.click());
  expect(document.activeElement).toBe(input);
  expect(document.querySelectorAll('.media-card')).toHaveLength(3);
});

test('元数据筛选限制并发，清除筛选后停止提交旧结果', async () => {
  const manyFiles = Array.from({ length: 100 }, (_, index) => ({
    ...files[0], path: `/photos/${index}.jpg`, name: `${index}.jpg`, stem: `${index}`,
  }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/photos', parent: '/', files: manyFiles, sidecarCount: 0, directories: [], warnings: [] });
  let release!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ISO');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBeLessThanOrEqual(5);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const calls = vi.mocked(window.photography.getMetadata).mock.calls.length;
  await act(async () => release({ path: '', summary: [], fields: [], source: 'filesystem' }));
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBe(calls);
  expect(document.body.textContent).not.toContain('正在按元数据筛选');
});

test('元数据筛选显示当前目录的读取进度，清空查询后移除进度', async () => {
  const finish = new Map<string, (value: MediaMetadata) => void>();
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) =>
    new Promise((resolve) => { finish.set(filePath, resolve); }));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lumix');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.body.textContent).toContain('0 / 3');
  await act(async () => finish.get('/photos/one.jpg')!({
    path: '/photos/one.jpg', source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '相机', value: 'Lumix' }],
  }));
  expect(document.body.textContent).toContain('1 / 3');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('.browser-result-summary')?.textContent).not.toContain('1 / 3');
});

test('单个元数据读取失败不会中断筛选，并提示结果不完整', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    if (filePath === '/photos/three.jpg') throw new Error('读取失败');
    return {
      path: filePath, source: 'exiv2', fields: [],
      summary: [{ group: '拍摄', label: '相机', value: filePath.includes('two') ? 'Lumix S5' : 'Nikon Z6' }],
    };
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lumix');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect([...document.querySelectorAll('.media-card strong')].map((item) => item.textContent)).toEqual(['two.jpg']);
  expect(document.body.textContent).toContain('1 个文件的元数据未能完整读取');
});
