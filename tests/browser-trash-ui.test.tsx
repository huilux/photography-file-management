/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppPreferences, BrowserFile, BrowserTrashPlan, DirectoryListing, PhotographyApi } from '../src/shared/contracts';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import { MediaPreview } from '../src/renderer/components/MediaPreview';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
let root: Root;
const files: BrowserFile[] = ['A', 'B', 'C'].map((name, index) => ({ path: `/photos/${name}.JPG`, name: `${name}.JPG`, stem: name, extension: 'JPG', kind: 'image', size: 10, mtimeMs: index, ctimeMs: 2, sidecars: [], identity: { size: 10, mtimeMs: index, ino: index, dev: 1 } }));
const listing: DirectoryListing = { directory: '/photos', parent: '/', files, directories: [], sidecarCount: 0, warnings: [] };
const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: ['XMP'] } as AppPreferences;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === label)!;
const ariaButton = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const selectedName = () => document.querySelector('.media-inspector__title strong')?.textContent;
async function click(element: HTMLElement) { await act(async () => element.click()); }
async function key(element: HTMLElement, key: string, extra: KeyboardEventInit = {}) { await act(async () => element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, ...extra }))); }
function plan(file = files[0]): BrowserTrashPlan { return { id: crypto.randomUUID(), root: '/photos', directory: '/photos', file, sidecars: [], retainedSidecars: [], affectsUndo: false }; }
async function render(vim = false) { await act(async () => root.render(<KeyboardModeContext value={vim ? 'vim' : 'standard'}><BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} /></KeyboardModeContext>)); }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} } });
  window.localStorage.clear();
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue(listing),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async path => ({ path, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockResolvedValue(preferences), invalidateBrowserTrash: vi.fn().mockResolvedValue(undefined),
    prepareBrowserTrash: vi.fn().mockImplementation(async ({ path }) => plan(files.find(file => file.path === path))),
    executeBrowserTrash: vi.fn().mockResolvedValue({ removedPaths: [files[0].path], failures: [], listing: { ...listing, files: files.slice(1) } }),
    cancelPreparation: vi.fn().mockResolvedValue(undefined), cancelCleanup: vi.fn().mockResolvedValue(undefined),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });

test('inspector opens a frozen confirmation with cancel focused; cancel does not execute', async () => {
  const sidecar = { ...files[0], path: '/photos/A.xmp', name: 'A.xmp', kind: 'sidecar' as const };
  vi.mocked(window.photography.prepareBrowserTrash).mockResolvedValue({ ...plan(), sidecars: [sidecar], retainedSidecars: [{ ...sidecar, path: '/photos/shared.xmp', name: 'shared.xmp' }], affectsUndo: true });
  await render(); await click(ariaButton('移入回收站'));
  expect(document.activeElement).toBe(button('取消'));
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('1 个附属文件');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('/photos/A.xmp');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('将保留原位');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('撤销记录会保留');
  await click(button('取消'));
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
  expect(window.photography.invalidateBrowserTrash).toHaveBeenCalled();
});

test.each(['standard', 'vim'])('%s Delete only opens confirmation; repeats and modified/editor keys cannot open it', async mode => {
  await render(mode === 'vim'); const card = document.querySelector<HTMLElement>('.media-card')!;
  const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索当前目录"]')!;
  for (const extra of [{ repeat: true }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) await key(card, 'Delete', extra);
  await key(input, 'Delete');
  expect(window.photography.prepareBrowserTrash).not.toHaveBeenCalled();
  await key(card, 'Delete');
  expect(window.photography.prepareBrowserTrash).toHaveBeenCalledOnce();
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
});

test('Vim dd has a target-bound prefix and ignores repeats; Ctrl+d remains navigation', async () => {
  await render(true); const card = document.querySelector<HTMLElement>('.media-card')!;
  await key(card, 'd'); await key(card, 'd', { repeat: true });
  expect(window.photography.prepareBrowserTrash).not.toHaveBeenCalled();
  await key(card, 'x'); await key(card, 'd'); await key(card, 'd');
  expect(window.photography.prepareBrowserTrash).toHaveBeenCalledOnce();
});

test('successful deletion selects the next photo and updates counts', async () => {
  await render(); await click(ariaButton('移入回收站')); await click(button('移入回收站'));
  expect(selectedName()).toBe('B.JPG');
  expect(document.querySelector('.browser-result-summary')?.textContent).toContain('2 个素材');
  expect(document.querySelector('.browser-trash-result')?.textContent).toContain('已移入回收站 1 个文件');
  expect(document.querySelector('.browser-trash-dialog')).toBeNull();
});

test('deleting the last photo selects the previous photo, then an empty directory clears selection', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValueOnce({ removedPaths: [files[2].path], failures: [], listing: { ...listing, files: files.slice(0, 2) } });
  await render(); await click(document.querySelectorAll<HTMLElement>('.media-card')[2]);
  await click(ariaButton('移入回收站')); await click(button('移入回收站'));
  expect(selectedName()).toBe('B.JPG');
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValueOnce({ removedPaths: files.slice(0, 2).map(file => file.path), failures: [], listing: { ...listing, files: [] } });
  await click(ariaButton('移入回收站')); await click(button('移入回收站'));
  expect(selectedName()).toBeUndefined(); expect(document.querySelector('.media-grid-wrap')?.textContent).toContain('当前目录没有素材');
});

test('preview deletion continues with the next photo; a shared preview without capability has no delete entry', async () => {
  await render(); await act(async () => document.querySelector('.media-card')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await click(ariaButton('显示胶片栏'));
  await key(document.querySelector<HTMLElement>('.file-preview-dialog')!, 'Delete'); await click(button('移入回收站'));
  expect(document.querySelector('[aria-label="隐藏胶片栏"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe('B.JPG');
  expect(document.querySelector('.file-preview-dialog .browser-trash-result')).not.toBeNull();
  await act(async () => root.render(<MediaPreview files={files} initialPath={files[0].path} onClose={vi.fn()} />));
  expect(document.querySelector('[aria-label="移入回收站"]')).toBeNull();
});

test('failed preflight cannot replay the plan and leaves current files visible', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockRejectedValue(new Error('文件身份已变化'));
  await render(); await click(ariaButton('移入回收站')); await click(button('移入回收站'));
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('刷新目录');
  expect(button('移入回收站').disabled).toBe(true); expect(selectedName()).toBe('A.JPG');
});

test('incomplete directory observations disable deletion', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ ...listing, warnings: [{ path: '/photos/unreadable', reason: 'denied' }] });
  await render(); expect(ariaButton('移入回收站').disabled).toBe(true);
});

test('completed metadata filters and capture sorting survive deletion without a directory-wide reread', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => ({ path, summary: [{ group: 'Camera', label: 'Camera', value: path === files[1].path ? 'other' : 'Lumix' }], fields: [{ group: 'Exif', label: 'Exif.Photo.DateTimeOriginal', value: path === files[2].path ? '2026:01:01 12:00:00' : '2026:01:02 12:00:00' }], source: 'exiv2' }));
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }} setPreferences={vi.fn()} />));
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lumix'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(document.querySelector('.browser-result-summary')?.textContent).toContain('2 个素材');
  const before = vi.mocked(window.photography.getMetadata).mock.calls.length;
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValueOnce({ removedPaths: [files[2].path], failures: [], listing: { ...listing, files: files.slice(0, 2) } });
  await click(document.querySelector<HTMLElement>('.media-card')!);
  expect(selectedName()).toBe('C.JPG');
  await click(ariaButton('移入回收站')); await click(button('移入回收站'));
  expect(document.querySelector('.browser-result-summary')?.textContent).toContain('1 个素材');
  expect(selectedName()).toBe('A.JPG'); expect(input.value).toBe('Lumix');
  expect(vi.mocked(window.photography.getMetadata).mock.calls.length).toBe(before);
});

test('late preparation results are discarded when confirmation is canceled', async () => {
  let finish!: (value: BrowserTrashPlan) => void;
  vi.mocked(window.photography.prepareBrowserTrash).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(); await click(ariaButton('移入回收站')); await click(button('取消'));
  await act(async () => finish(plan()));
  expect(document.querySelector('.browser-trash-dialog')).toBeNull();
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
  expect(window.photography.cancelPreparation).toHaveBeenCalled();
});


test('deleting a focused card restores keyboard navigation to the next photo', async () => {
  await render();
  const card = document.querySelector<HTMLButtonElement>('.media-card')!;
  await act(async () => card.focus()); await key(card, 'Delete');
  await click(button('移入回收站'));
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(document.activeElement?.classList.contains('media-card')).toBe(true);
  expect(document.activeElement?.textContent).toContain('B.JPG');
});
