/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PhotoComparison } from '../src/renderer/components/PhotoComparison';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import type { AppPreferences, BrowserFile, PhotographyApi } from '../src/shared/contracts';
let root: Root;
const files: BrowserFile[] = Array.from({ length: 6 }, (_, i) => ({ path: `/photos/${i}.jpg`, name: `${i}.jpg`, stem: String(i), extension: 'JPG', kind: i === 5 ? 'video' : 'image', size: 10, mtimeMs: 1, ctimeMs: 2, sidecars: [], identity: { size: 10, mtimeMs: 1, ino: i, dev: 1 } }));
const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences;
const onClose = vi.fn();
async function click(label: string) { await act(async () => { const b=[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label); expect(b).toBeTruthy(); b!.focus(); b!.click(); }); }
const styles = () => [...document.querySelectorAll('.compare-preview__media')].map(e => e.getAttribute('style'));
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} } });
  window.localStorage.clear(); onClose.mockClear();
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, sidecarCount: 0, directories: [{ path: '/photos/child', name: 'child' }], warnings: [] }),
    getMetadata: vi.fn().mockImplementation(async path => ({ path, summary: [], fields: [], source: 'filesystem' })), getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
    updatePreferences: vi.fn().mockResolvedValue(preferences), openOriginal: vi.fn().mockImplementation(async req => `photo-original://image/${req.identity.ino}`), releaseOriginal: vi.fn().mockResolvedValue(undefined),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
async function compare() { await act(async () => root.render(<PhotoComparison files={files.slice(0, 4)} onClose={onClose} />)); }

test('Vim 多图预览切换当前照片、跳到首尾并用 q 关闭', async () => {
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim"><PhotoComparison files={files.slice(0, 4)} onClose={onClose} /></KeyboardModeContext.Provider>));
  const press = async (key: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  await press('j'); expect(document.querySelector('.photo-comparison__cell.is-active')?.getAttribute('aria-label')).toContain('对比照片 2');
  await press('G'); expect(document.querySelector('.photo-comparison__cell.is-active')?.getAttribute('aria-label')).toContain('对比照片 4');
  await press('g'); await press('g'); expect(document.querySelector('.photo-comparison__cell.is-active')?.getAttribute('aria-label')).toContain('对比照片 1');
  await press('q'); expect(onClose).toHaveBeenCalledOnce();
});
test('four arbitrary photos zoom and drag together, with independent rotation', async () => {
  await compare(); expect(document.querySelectorAll('.compare-preview__panel')).toHaveLength(4);
  const canvas = document.querySelector<HTMLElement>('.compare-preview__canvas')!;
  Object.assign(canvas, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })));
  expect(new Set(styles()).size).toBe(1); expect(styles()[0]).toContain('scale(1.12)');
  const pointer = (type: string, x: number) => Object.assign(new Event(type, { bubbles: true }), { button: 0, pointerId: 1, clientX: x, clientY: 0 });
  await act(async () => { canvas.dispatchEvent(pointer('pointerdown', 10)); canvas.dispatchEvent(pointer('pointermove', 40)); canvas.dispatchEvent(pointer('pointerup', 40)); });
  expect(new Set(styles()).size).toBe(1); expect(styles()[0]).toContain('30px');
  await click('旋转当前对比照片'); expect(styles()[0]).toContain('rotate(90deg)'); expect(styles()[1]).toContain('rotate(0deg)');
});
test('independent adjustment uses active panel; enabling sync copies its view preserving rotations', async () => {
  await compare(); await click('同步缩放：开');
  const second = document.querySelectorAll('.photo-comparison__cell')[1];
  await act(async () => second.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' })));
  expect(styles()[0]).toContain('scale(1)'); expect(styles()[1]).toContain('scale(1.12)');
  await click('同步缩放：关'); expect(new Set(styles()).size).toBe(1);
  await click('适应窗口');
  await click('100%'); expect(window.photography.openOriginal).toHaveBeenCalledTimes(4);
  await click('适应窗口'); expect(window.photography.releaseOriginal).toHaveBeenCalledTimes(4);
});
test('double-click switches fit/original across synced panes, independently when sync is off', async () => {
  await compare();
  await click('旋转当前对比照片');
  const canvases=document.querySelectorAll('.compare-preview__canvas');
  await act(async()=>canvases[1].dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  expect(window.photography.openOriginal).toHaveBeenCalledTimes(4);
  expect(styles()[0]).toContain('rotate(90deg)');
  await click('同步缩放：开');
  await act(async()=>canvases[2].dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  expect(document.querySelectorAll('.compare-preview__media--actual')).toHaveLength(3);
  expect(document.querySelectorAll('.compare-preview__media--fit')).toHaveLength(1);
  expect(window.photography.releaseOriginal).toHaveBeenCalledTimes(1);
});
test('dialog isolates background, restores opener, and does not steal modified or editing shortcuts', async () => {
  const opener=document.body.appendChild(document.createElement('button')); opener.focus(); await compare();
  expect(opener.inert).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true })));
  expect(window.photography.openOriginal).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', altKey: true })));
  expect(onClose).not.toHaveBeenCalled();
  const input=document.querySelector('.viewer-dialog')!.appendChild(document.createElement('input'));
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })));
  expect(window.photography.openOriginal).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))); expect(onClose).toHaveBeenCalledOnce();
  await act(async () => root.unmount()); expect(opener.inert).toBe(false); expect(document.activeElement).toBe(opener);
  root=createRoot(document.body.appendChild(document.createElement('div')));
});
test('browser selection requires 2 photos, limits to 4, excludes video and opens compare', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await click('挑选照片对比'); expect([...document.querySelectorAll('button')].find(b => b.textContent === '开始对比')!.disabled).toBe(true);
  const cards=[...document.querySelectorAll<HTMLButtonElement>('.media-card')];
  for (const card of cards) await act(async () => card.click());
  expect(document.querySelectorAll('.comparison-chip')).toHaveLength(4); expect(document.body.textContent).toContain('普通照片或 RAW');
  await click('开始对比'); expect(document.querySelectorAll('.photo-comparison__cell')).toHaveLength(4);
  await click('关闭照片同步对比'); await click('清空对比选择'); expect(document.querySelectorAll('.comparison-chip')).toHaveLength(0);
});
test('selection persists across directories and a refresh removes changed observations safely', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await click('挑选照片对比'); await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!.click());
  const child={ ...files[1], path: '/photos/child/b.jpg', name: 'b.jpg' };
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({ directory: '/photos/child', parent: '/photos', files: [child], sidecarCount: 0, directories: [], warnings: [] });
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!.click()); expect(document.querySelectorAll('.comparison-chip')).toHaveLength(2);
  await click('开始对比'); expect(document.querySelectorAll('.photo-comparison__cell')).toHaveLength(2);
  const reads = vi.mocked(window.photography.listDirectory).mock.calls.length;
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true })));
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(reads);
  await click('关闭照片同步对比');
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({ directory: '/photos/child', parent: '/photos', files: [], sidecarCount: 0, directories: [], warnings: [] });
  await click('刷新当前目录'); expect(document.querySelectorAll('.comparison-chip')).toHaveLength(1); expect(document.querySelector('.photo-comparison')).toBeNull();
});

test('rapid selection events retain all choices without exceeding four', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await click('挑选照片对比');
  await act(async () => { for (const card of document.querySelectorAll<HTMLButtonElement>('.media-card')) card.click(); });
  expect(document.querySelectorAll('.comparison-chip')).toHaveLength(4);
});

test('same-named photos expose source directories in the comparison instead of indistinguishable filenames', async () => {
  const pair = ['/photos/first/same.JPG', '/photos/second/same.JPG'].map((path, i) => ({ ...files[i], path, name: 'same.JPG', stem: 'same' }));
  await act(async () => root.render(<PhotoComparison files={pair} onClose={onClose} />));
  expect([...document.querySelectorAll('.photo-comparison__identity small')].map(node => node.textContent)).toEqual(['/photos/first', '/photos/second']);
  expect([...document.querySelectorAll('.photo-comparison__identity')].map(node => node.getAttribute('title'))).toEqual(pair.map(file => file.path));
});

test('comparison arrows select the active photo, restore canvas focus and control independent rotation', async () => {
  await compare();
  expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('1 / 4');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })));
  expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('2 / 4');
  expect(document.activeElement).toBe(document.querySelectorAll('.compare-preview__canvas')[1]);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', cancelable: true })));
  expect(styles()[0]).toContain('rotate(0deg)'); expect(styles()[1]).toContain('rotate(90deg)');
  await click('上一张对比照片'); expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('1 / 4');
});
test('rapid arrow navigation clamps at the ends without losing repeated key events', async () => {
  await compare();
  await act(async () => { for (let i=0;i<8;i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })); });
  expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('4 / 4');
  expect(document.querySelector<HTMLButtonElement>('[aria-label="下一张对比照片"]')?.disabled).toBe(true);
  await act(async () => { for (let i=0;i<8;i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true })); });
  expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('1 / 4');
  expect(document.querySelector<HTMLButtonElement>('[aria-label="上一张对比照片"]')?.disabled).toBe(true);
});
test('active-photo shortcuts leave editing, modifiers and foreground dialogs alone', async () => {
  await compare();
  const input=document.querySelector('.photo-comparison')!.appendChild(document.createElement('input'));
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, cancelable: true })));
  const overlay=document.body.appendChild(document.createElement('div')); overlay.className='open-with-overlay';
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })));
  expect(document.querySelector('.photo-comparison__current')?.textContent).toContain('1 / 4');
});

test('多图对比共用一个当前照片检查器，不继承单图偏好挤压四个画面', async () => {
  window.localStorage.setItem('photography.preview.showInspector','true');
  await compare();
  expect(document.querySelectorAll('.preview-inspector')).toHaveLength(0);
  await click('显示当前照片元数据');
  expect(document.querySelectorAll('.preview-inspector')).toHaveLength(1);
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('/photos/0.jpg');
  await click('下一张对比照片');
  expect(document.querySelectorAll('.preview-inspector')).toHaveLength(1);
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('/photos/1.jpg');
  expect(document.querySelectorAll('.photo-comparison__cell .preview-inspector')).toHaveLength(0);
});
