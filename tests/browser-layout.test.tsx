/** @vitest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, PhotographyApi } from '../src/shared/contracts';

const rendererStyleSheet = document.createElement('style');
rendererStyleSheet.textContent = fs.readFileSync(path.join(process.cwd(), 'src/renderer/styles.css'), 'utf8');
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
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, directories: [], warnings: [] }),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (filePath) => ({ path: filePath, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('素材浏览收起路径行、调整目录栏，并使用共用紧凑预览', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.browser-toolbar .path-picker')).toBeNull();
  const toggle = document.querySelector<HTMLButtonElement>('.browser-path-toggle')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => toggle.click());
  expect(document.querySelector('.browser-toolbar .path-picker')?.textContent).toContain('/photos');
  await act(async () => toggle.click());
  expect(document.querySelector('.browser-toolbar .path-picker')).toBeNull();

  const layout = document.querySelector<HTMLElement>('.browser-layout')!;
  const separator = document.querySelector<HTMLElement>('.browser-tree-resizer')!;
  expect(getComputedStyle(layout).gridTemplateColumns).toContain('7px');
  expect(separator.getAttribute('aria-valuenow')).toBe('178');
  await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(separator.getAttribute('aria-valuenow')).toBe('198');
  separator.setPointerCapture = vi.fn();
  separator.hasPointerCapture = vi.fn(() => false);
  layout.getBoundingClientRect = vi.fn(() => ({ left: 100 }) as DOMRect);
  await act(async () => {
    separator.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 298 }));
    separator.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 340 }));
    separator.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
  });
  expect(layout.style.getPropertyValue('--browser-tree-width')).toBe('240px');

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
    directories: directory === '/photos' ? [{ name: 'child', path: '/photos/child' }] : [],
    warnings: [],
  }));
  vi.mocked(window.photography.updatePreferences).mockImplementation(async (patch) => {
    saved = { ...saved, browser: { ...saved.browser, ...patch.browser } };
    return saved;
  });

  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children button')!.click());
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: '/photos/child' } });

  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  expect(window.photography.listDirectory).toHaveBeenLastCalledWith('/photos/child', []);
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
    return { directory, parent: '/', files, directories: [], warnings: [] };
  });
  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  expect(window.photography.listDirectory).toHaveBeenNthCalledWith(1, '/photos/missing', []);
  expect(window.photography.listDirectory).toHaveBeenNthCalledWith(2, '/photos', []);
  expect(document.querySelector('.folder-rail__heading strong')?.textContent).toBe('photos');
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: '/photos' } });
});
