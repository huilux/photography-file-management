/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, PhotographyApi } from '../src/shared/contracts';
const file: BrowserFile = { path: '/photos/PHOTO.RW2', name: 'PHOTO.RW2', stem: 'PHOTO', kind: 'raw', extension: 'RW2', size: 1,
  mtimeMs: 1, identity: { size: 1, mtimeMs: 1, dev: 1, ino: 1 }, sidecars: ['/photos/PHOTO.xmp'], possibleSidecars: ['/photos/PHOTO_01.RW2.xmp'], sidecarStatus: 'complete' };
const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: ['XMP'] } as unknown as AppPreferences;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} } });
  window.photography = { listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files: [file], sidecarCount: 2, directories: [], warnings: [] }),
    getMetadata: vi.fn(async path => ({ path, source: 'filesystem', fields: [], summary: [] })),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('badges and inspector distinguish definite ownership from ambiguous candidates', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.sidecar-badge')?.textContent).toContain('1 · 待确认 1');
  expect(document.querySelector('.sidecar-badge__short')?.textContent).toBe('1?');
  expect(document.querySelector('[data-tree-count=files]')?.textContent).toBe('3');
  expect(document.querySelectorAll('.media-card')).toHaveLength(1);
  const panel = document.querySelector('[aria-label="附属文件归属"]')!;
  expect(panel.getAttribute('role')).toBe('group');
  expect(panel.textContent).toContain('唯一归属 · 1 个'); expect(panel.textContent).toContain('归属待确认 · 1 个');
  expect(panel.textContent).toContain('PHOTO.xmp'); expect(panel.textContent).toContain('PHOTO_01.RW2.xmp');
  expect(document.querySelector('.sidecar-badge')?.getAttribute('title')).toContain('唯一归属');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="多选素材"]')!.click());
  expect(document.querySelector('.media-card__visual .browser-batch-check')).not.toBeNull();
  expect(document.querySelector('.media-card__caption .sidecar-badge')).not.toBeNull();
});

test('incomplete ownership remains visibly unknown and refreshing the directory replaces that observation', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({ directory: '/photos', parent: '/', files: [{ ...file, sidecars: [], sidecarStatus: 'incomplete' }], sidecarCount: 1, directories: [], warnings: [] });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.sidecar-badge')?.textContent).toContain('归属未确认');
  expect(document.querySelector('.sidecar-badge__short')?.textContent).toBe('?');
  expect(document.querySelector('.sidecar-list')?.textContent).toContain('当前目录读取不完整');
  expect(document.querySelector('.sidecar-list')?.textContent).not.toContain('唯一归属');
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({ directory: '/photos', parent: '/', files: [{ ...file, possibleSidecars: [] }], sidecarCount: 1, directories: [], warnings: [] });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  expect(document.querySelector('.sidecar-badge')?.textContent).toBe('1');
  expect(document.querySelector('.sidecar-list')?.textContent).toContain('唯一归属 · 1 个');
  expect(document.querySelector('.sidecar-list')?.textContent).not.toContain('归属待确认');
  expect(document.querySelector('.media-card.is-selected')).toBeTruthy();
});

test('a complete directory with no attachment does not display a misleading badge', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({ directory: '/photos', parent: '/', files: [{ ...file, sidecars: [], possibleSidecars: [] }], sidecarCount: 0, directories: [], warnings: [] });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.sidecar-badge')).toBeNull(); expect(document.querySelector('.sidecar-list')).toBeNull();
});
