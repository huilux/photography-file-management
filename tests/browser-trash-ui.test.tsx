/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppPreferences, BrowserFile, BrowserTrashPlan, BrowserTrashResult, DirectoryListing, PhotographyApi } from '../src/shared/contracts';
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
function plan(file = files[0]): BrowserTrashPlan { return { id: crypto.randomUUID(), root: '/photos', directory: '/photos', groups: [{ file, sidecars: [] }], retainedSidecars: [], affectsUndo: false }; }
async function render(vim = false) { await act(async () => root.render(<KeyboardModeContext value={vim ? 'vim' : 'standard'}><BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} /></KeyboardModeContext>)); }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} } });
  window.localStorage.clear();
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue(listing),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async path => ({ path, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockResolvedValue(preferences), invalidateBrowserTrash: vi.fn().mockResolvedValue(undefined),
    prepareBrowserTrash: vi.fn().mockImplementation(async ({ files: requested }) => ({ ...plan(), groups: requested.map(observed => ({ file: files.find(file => file.path === observed.path)!, sidecars: [] })) })),
    executeBrowserTrash: vi.fn().mockResolvedValue({ removedPaths: [files[0].path], failures: [], listing: { ...listing, files: files.slice(1) } }),
    cancelPreparation: vi.fn().mockResolvedValue(undefined), cancelCleanup: vi.fn().mockResolvedValue(undefined),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });

test('inspector opens a frozen confirmation with cancel focused; cancel does not execute', async () => {
  const sidecar = { ...files[0], path: '/photos/A.xmp', name: 'A.xmp', kind: 'sidecar' as const };
  vi.mocked(window.photography.prepareBrowserTrash).mockResolvedValue({ ...plan(), groups: [{ file: files[0], sidecars: [sidecar] }], retainedSidecars: [{ ...sidecar, path: '/photos/shared.xmp', name: 'shared.xmp' }], affectsUndo: true });
  await render(); await click(ariaButton('移入回收站'));
  expect(document.activeElement).toBe(button('取消'));
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('1 个附属文件');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('/photos/A.xmp');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('将保留原位');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('撤销记录会保留');
  expect(document.querySelector('.modal-actions__scope')?.textContent).toContain('可能影响最近一次归类撤销');
  expect(document.querySelector('.browser-trash-dialog__body .notice--warning')?.textContent).toContain('撤销记录会保留');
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

test('incomplete directory observations disable deletion and all unreadable paths can be reviewed', async () => {
  const warnings = Array.from({ length: 103 }, (_, i) => ({ path: `/photos/unreadable-${i}`, reason: 'denied' }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ ...listing, warnings });
  await render(); expect(ariaButton('移入回收站').disabled).toBe(true);
  expect(document.querySelector('.browser-messages')?.textContent).toContain('暂时无法清理');
  await click(document.querySelector<HTMLElement>('.browser-messages summary')!);
  expect(document.querySelectorAll('[aria-label="目录读取问题"] li')).toHaveLength(100);
  await click(ariaButton('未读取的路径下一页'));
  expect(document.querySelector('[aria-label="目录读取问题"]')?.textContent).toContain('/photos/unreadable-102');
  await key(document.querySelector<HTMLElement>('.media-card')!, 'Delete');
  expect(window.photography.prepareBrowserTrash).not.toHaveBeenCalled();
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

test('清理末项后在列表提交时聚焦前一张，不依赖下一帧的调度时机', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValueOnce({
    removedPaths: [files[2].path], failures: [], listing: { ...listing, files: files.slice(0, 2) },
  });
  await render();
  const card = document.querySelectorAll<HTMLButtonElement>('.media-card')[2];
  await act(async () => { card.click(); card.focus(); });
  await key(card, 'Delete');
  // A frame requested in the IPC continuation may run before the dialog
  // has left the DOM. Focus restoration must be tied to the React commit.
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  await click(button('移入回收站'));
  frame.mockRestore();
  expect(document.querySelector('.browser-trash-dialog')).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('.media-card.is-selected'));
  expect(document.activeElement?.textContent).toContain('B.JPG');
  await key(document.activeElement as HTMLElement, 'ArrowLeft');
  expect(document.activeElement?.textContent).toContain('A.JPG');
});


const cards = () => [...document.querySelectorAll<HTMLButtonElement>('.media-card')];
const checked = () => cards().filter(card => card.getAttribute('aria-pressed') === 'true').map(card => card.querySelector('strong')?.textContent);
async function mouseSelect(index: number, modifiers: MouseEventInit = {}) { await act(async () => cards()[index].dispatchEvent(new MouseEvent('click', { bubbles: true, ...modifiers }))); }
async function searchFor(value: string) {
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}

test('explicit multi-select supports toggles, Space and clearing without changing preview behavior', async () => {
  await render(); await click(button('多选素材')); await mouseSelect(0); await mouseSelect(2);
  expect(checked()).toEqual(['A.JPG', 'C.JPG']);
  await key(cards()[2], ' '); expect(checked()).toEqual(['A.JPG']);
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
  await act(async () => button('清空选择').focus());
  await click(button('清空选择')); expect(checked()).toEqual([]);
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(document.activeElement?.classList.contains('media-card')).toBe(true);
  expect(button('将所选素材移入回收站').disabled).toBe(true);
  await click(button('结束多选')); expect(document.querySelector('.browser-batch-tools')).toBeNull();
});

test('Ctrl/Cmd point selection and Shift mouse/keyboard ranges share the current sorted order', async () => {
  await render(); await mouseSelect(2, { ctrlKey: true }); expect(checked()).toEqual(['A.JPG', 'C.JPG']);
  await mouseSelect(1, { shiftKey: true }); expect(checked()).toEqual(['B.JPG', 'C.JPG']);
  await key(cards()[1], 'ArrowLeft', { shiftKey: true }); expect(checked()).toEqual(['A.JPG', 'B.JPG', 'C.JPG']);
  await mouseSelect(0, { metaKey: true }); expect(checked()).toEqual(['B.JPG', 'C.JPG']);
});

test('select all is scoped to the grid, text editing is untouched, and Escape leaves multi-select', async () => {
  await render(); await key(document.querySelector<HTMLElement>('[aria-label="搜索当前目录"]')!, 'a', { ctrlKey: true });
  expect(document.querySelector('.browser-batch-tools')).toBeNull();
  await key(cards()[0], 'a', { ctrlKey: true }); expect(checked()).toHaveLength(3);
  await key(cards()[0], 'Escape'); expect(document.querySelector('.browser-batch-tools')).toBeNull();
});

test('hidden selections are counted and included in confirmation; selecting current results replaces them', async () => {
  await render(); await mouseSelect(2, { ctrlKey: true }); await searchFor('B.JPG');
  expect(document.querySelector('.browser-batch-tools')?.textContent).toContain('2 项不在当前筛选');
  await key(cards()[0], 'Delete');
  expect(document.querySelector('.browser-trash-dialog .modal-actions')?.textContent).toContain('含筛选外 2 个');
  const requested = vi.mocked(window.photography.prepareBrowserTrash).mock.calls[0][0].files;
  expect(requested.map(file => file.path)).toEqual([files[0].path, files[2].path]);
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('2 个素材');
  await click(button('取消')); expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
  await click(button('全选当前结果')); expect(checked()).toEqual(['B.JPG']);
  expect(document.querySelector('.browser-batch-tools')?.textContent).not.toContain('不在当前筛选');
});

test('a stopped batch keeps failed and unprocessed subjects checked and removes only actual successes', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValue({ removedPaths: [files[0].path], failures: [{ path: files[2].path, reason: 'unavailable' }], stopped: true, listing: { ...listing, files: files.slice(1) } });
  await render(); await mouseSelect(2, { ctrlKey: true }); await click(button('将所选素材移入回收站')); await click(button('移入回收站'));
  expect(checked()).toEqual(['C.JPG']); expect(selectedName()).toBe('C.JPG');
  expect(document.querySelector('.browser-trash-result')?.textContent).toContain('任务已停止');
});

test('deleting noncontiguous subjects selects a surviving neighbor rather than an unrelated index', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValue({ removedPaths: [files[0].path, files[2].path], failures: [], listing: { ...listing, files: [files[1]] } });
  await render(); await mouseSelect(2, { ctrlKey: true }); await click(button('将所选素材移入回收站')); await click(button('移入回收站'));
  expect(selectedName()).toBe('B.JPG'); expect(checked()).toEqual([]);
});

test('a refresh drops selections whose observed identity changed and keeps unchanged observations', async () => {
  await render(); await mouseSelect(2, { ctrlKey: true });
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ ...listing, files: [...files.slice(0, 2), { ...files[2], ctimeMs: 3 }] });
  await click(ariaButton('刷新当前目录'));
  expect(checked()).toEqual(['A.JPG']); expect(document.querySelector('.browser-compare-notice')?.textContent).toContain('身份变化');
});

test('preview trash remains explicitly single-file while background batch selection survives', async () => {
  vi.mocked(window.photography.executeBrowserTrash).mockResolvedValue({ removedPaths: [files[2].path], failures: [], listing: { ...listing, files: files.slice(0, 2) } });
  await render(); await mouseSelect(2, { ctrlKey: true }); await key(cards()[2], 'Enter');
  await key(document.querySelector<HTMLElement>('.file-preview-dialog')!, 'Delete');
  expect(vi.mocked(window.photography.prepareBrowserTrash).mock.calls[0][0].files.map(file => file.path)).toEqual([files[2].path]);
  await click(button('移入回收站')); await click(ariaButton('关闭快速预览'));
  expect(checked()).toEqual(['A.JPG']);
});

test('large batch confirmation bounds physical file rows and paginates the whole frozen plan', async () => {
  const many = Array.from({ length: 205 }, (_, index) => ({ ...files[0], name: `${index}.JPG`, path: `/photos/${index}.JPG`, identity: { ...files[0].identity, ino: index } }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ ...listing, files: many });
  vi.mocked(window.photography.prepareBrowserTrash).mockResolvedValue({ ...plan(), groups: many.map(file => ({ file, sidecars: [{ ...file, name: `${file.name}.xmp`, path: `${file.path}.xmp`, kind: 'sidecar' }] })) });
  await render(); await click(button('多选素材')); await click(button('全选当前结果')); await click(button('将所选素材移入回收站'));
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('205 个素材和 205 个附属文件');
  expect(document.querySelectorAll('.browser-trash-files > li')).toHaveLength(100);
  const next = document.querySelector<HTMLButtonElement>('[aria-label="回收文件下一页"]')!;
  await click(next); expect(document.querySelectorAll('.browser-trash-files > li')).toHaveLength(100);
});

test('Vim dd opens the entire chosen batch rather than only the focused card', async () => {
  await render(true); await mouseSelect(2, { ctrlKey: true });
  await key(cards()[2], 'd'); await key(cards()[2], 'd');
  expect(vi.mocked(window.photography.prepareBrowserTrash).mock.calls[0][0].files).toHaveLength(2);
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
});

test('double-clicking a checked card previews it without losing its batch selection', async () => {
  await render(); await mouseSelect(2, { ctrlKey: true });
  await act(async () => {
    cards()[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    cards()[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    cards()[2].dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });
  await click(ariaButton('关闭快速预览')); expect(checked()).toEqual(['A.JPG', 'C.JPG']);
});

test('Escape from the batch action bar exits selection and restores grid keyboard focus', async () => {
  await render(); await click(button('多选素材'));
  await act(async () => button('全选当前结果').focus()); await key(button('全选当前结果'), 'Escape');
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(document.querySelector('.browser-batch-tools')).toBeNull();
  expect(document.activeElement?.classList.contains('media-card')).toBe(true);
});

test('a removed range anchor falls back to the current visible photo after refresh', async () => {
  await render(); await mouseSelect(2, { ctrlKey: true });
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ ...listing, files: files.slice(0, 2) });
  await click(ariaButton('刷新当前目录')); expect(selectedName()).toBe('A.JPG');
  await mouseSelect(1, { shiftKey: true }); expect(checked()).toEqual(['A.JPG', 'B.JPG']);
});

test.each([false, true])('Vim dd then y confirms single/batch trash without changing the default cancel focus (batch=%s)', async batch => {
  await render(true); if (batch) await mouseSelect(2, { ctrlKey: true });
  await key(cards()[batch ? 2 : 0], 'd'); await key(cards()[batch ? 2 : 0], 'd');
  expect(document.activeElement).toBe(button('取消'));
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('核对完成后确认');
  expect(button('移入回收站').getAttribute('aria-keyshortcuts')).toBe('Y');
  await key(button('取消'), 'y');
  expect(window.photography.executeBrowserTrash).toHaveBeenCalledOnce();
  expect(vi.mocked(window.photography.prepareBrowserTrash).mock.calls[0][0].files).toHaveLength(batch ? 2 : 1);
});

test.each(['n', 'Escape'])('Vim %s cancels confirmation without moving any file', async cancelKey => {
  await render(true); await key(cards()[0], 'd'); await key(cards()[0], 'd');
  await key(button('取消'), cancelKey);
  expect(document.querySelector('.browser-trash-dialog')).toBeNull();
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
});

test('an early or repeated y never schedules trash when preparation becomes ready', async () => {
  let finish!: (value: BrowserTrashPlan) => void;
  vi.mocked(window.photography.prepareBrowserTrash).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(true); await key(cards()[0], 'd'); await key(cards()[0], 'd');
  await key(button('取消'), 'y');
  await act(async () => finish(plan()));
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
  await key(button('取消'), 'y', { repeat: true });
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
  await key(button('取消'), 'y'); expect(window.photography.executeBrowserTrash).toHaveBeenCalledOnce();
});

test('confirmation shortcuts ignore editing, composing, modified and background key events', async () => {
  await render(true); await click(ariaButton('移入回收站'));
  const cancel = button('取消');
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }]) {
    await key(cancel, 'y', extra); await key(cancel, 'n', extra);
  }
  const input = document.querySelector('.browser-trash-dialog')!.appendChild(document.createElement('input'));
  await key(input, 'y'); await key(input, 'n'); input.remove();
  const overlay = document.body.appendChild(document.createElement('div'));
  overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
  await key(cancel, 'y'); await key(cancel, 'n'); overlay.remove();
  expect(document.querySelector('.browser-trash-dialog')).not.toBeNull();
  expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
});

test('pending trash ignores repeated confirmation and cancel keys and cannot submit twice', async () => {
  let finish!: (value: BrowserTrashResult) => void;
  vi.mocked(window.photography.executeBrowserTrash).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(true); await click(ariaButton('移入回收站')); await key(button('取消'), 'y');
  const dialog = document.querySelector<HTMLElement>('[aria-labelledby="browser-trash-title"]')!;
  await key(dialog, 'y'); await key(dialog, 'n'); await key(dialog, 'Escape');
  expect(window.photography.executeBrowserTrash).toHaveBeenCalledOnce(); expect(document.querySelector('.browser-trash-dialog')).not.toBeNull();
  await act(async () => finish({ removedPaths: [], failures: [], stopped: true }));
});

test('standard mode keeps y and n as ordinary keys and advertises Tab/Enter', async () => {
  await render(); await click(ariaButton('移入回收站'));
  await key(button('取消'), 'y'); await key(button('取消'), 'n');
  expect(document.querySelector('.browser-trash-dialog')?.textContent).toContain('切换按钮');
  expect(button('移入回收站').getAttribute('aria-keyshortcuts')).toBeNull();
  expect(document.activeElement).toBe(button('取消')); expect(window.photography.executeBrowserTrash).not.toHaveBeenCalled();
});

test('Vim preview dd then y continues with the next photo without a mouse', async () => {
  await render(true); await key(cards()[0], 'Enter');
  const preview = document.querySelector<HTMLElement>('.file-preview-dialog')!;
  await key(preview, 'd'); await key(preview, 'd'); await key(button('取消'), 'y');
  expect(window.photography.executeBrowserTrash).toHaveBeenCalledOnce();
  expect(document.querySelector('.file-preview__identity strong')?.textContent).toBe('B.JPG');
});
