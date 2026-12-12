/** @vitest-environment jsdom */
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mediaGridLayout, VirtualMediaGrid } from '../src/renderer/components/VirtualMediaGrid';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
let root: Root;
let width = 810;
let height = 704;
let resize!: () => void;
const files = Array.from({ length: 10_000 }, (_, id) => ({ path: `/photos/${id}.jpg` }));
function Harness({ size = 184, items = files, revision = 0 }: { size?: number; items?: typeof files; revision?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(items[0]?.path ?? "");
  return <VirtualMediaGrid preserveAnchorRevision={revision} files={items} thumbSize={size} gridRef={ref} selectedPath={selected} onSelect={setSelected} renderFile={(file, index) => <button key={file.path} data-grid-index={index} tabIndex={selected === file.path ? 0 : -1}>{file.path}</button>} />;
}
function visibleTopRow() {
  const grid = document.querySelector<HTMLElement>('.media-grid')!;
  const row = [...grid.querySelectorAll<HTMLElement>('.media-grid__row')]
    .filter(element => Number.parseFloat(element.style.top) <= grid.scrollTop)
    .sort((a, b) => Number.parseFloat(b.style.top) - Number.parseFloat(a.style.top))[0];
  return [...row.querySelectorAll('button')].map(element => element.textContent);
}
beforeEach(() => {
  width = 810; height = 704;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class {
    constructor(callback: () => void) { resize = callback; }
    observe() {} disconnect() {}
  } });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });
async function scrollDeep() {
  const grid = document.querySelector<HTMLElement>('.media-grid')!;
  await act(async () => { grid.scrollTop = 5000; grid.dispatchEvent(new Event('scroll', { bubbles: true })); });
  return visibleTopRow()[0];
}

test('收起检查器增加列数时，顶部仍保留原来看到的照片', async () => {
  await act(async () => root.render(<Harness />));
  const anchor = await scrollDeep();
  await act(async () => { width = 1106; resize(); });
  expect(visibleTopRow()).toContain(anchor);
  expect(document.querySelectorAll('button').length).toBeLessThan(100);
});

test('在目录中途调节缩略图大小时，不跳回目录开头', async () => {
  await act(async () => root.render(<Harness />));
  const anchor = await scrollDeep();
  await act(async () => root.render(<Harness size={260} />));
  expect(visibleTopRow()).toContain(anchor);
});

test('切换结果集合仍回到新列表开头，不沿用上一目录的位置', async () => {
  await act(async () => root.render(<Harness />));
  await scrollDeep();
  const next = [...files].reverse();
  await act(async () => root.render(<Harness items={next} />));
  expect(document.querySelector<HTMLElement>('.media-grid')!.scrollTop).toBe(0);
  expect(visibleTopRow()[0]).toBe(next[0].path);
});

test('连续拖动密度和反复显隐检查器不累积向前漂移', async () => {
  await act(async () => root.render(<Harness />));
  const anchor = await scrollDeep();
  for (const [nextWidth, size] of [[1106, 184], [810, 260], [1106, 132], [706, 220], [810, 184], [1106, 260], [810, 132]] as const) {
    await act(async () => { width = nextWidth; resize(); root.render(<Harness size={size} />); });
    const grid = document.querySelector<HTMLElement>('.media-grid')!;
    await act(async () => grid.dispatchEvent(new Event('scroll', { bubbles: true })));
    expect(visibleTopRow(), `width=${nextWidth}, thumbnail=${size}`).toContain(anchor);
    expect(document.querySelectorAll('button').length).toBeLessThan(100);
  }
});

async function press(key: string, modifiers: KeyboardEventInit = {}) {
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers })));
}

test('Vim 网格使用 hjkl、gg/G 和半页导航，方向键继续可用', async () => {
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim"><Harness /></KeyboardModeContext.Provider>));
  document.querySelector<HTMLButtonElement>('[data-grid-index="0"]')!.focus();
  await press('l'); expect(document.activeElement?.textContent).toBe(files[1].path);
  await press('j'); expect(document.activeElement?.textContent).toBe(files[5].path);
  await press('h'); expect(document.activeElement?.textContent).toBe(files[4].path);
  await press('k'); expect(document.activeElement?.textContent).toBe(files[0].path);
  await press('d', { ctrlKey: true }); expect(document.activeElement?.textContent).toBe(files[4].path);
  await press('u', { ctrlKey: true }); expect(document.activeElement?.textContent).toBe(files[0].path);
  await press('G', { shiftKey: true }); expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  expect(document.querySelectorAll('button').length).toBeLessThan(100);
  await press('g'); expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  await press('g', { repeat: true }); expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  await press('g'); expect(document.activeElement?.textContent).toBe(files[0].path);
  await press('ArrowRight'); expect(document.activeElement?.textContent).toBe(files[1].path);
});

test('Vim 前缀不跨焦点或超时，输入法、修饰键和标准模式不触发字母导航', async () => {
  const renderMode = (mode: 'vim' | 'standard') => root.render(<KeyboardModeContext.Provider value={mode}><Harness /></KeyboardModeContext.Provider>);
  await act(async () => renderMode('vim'));
  document.querySelector<HTMLButtonElement>('[data-grid-index="0"]')!.focus();
  await press('G', { shiftKey: true });
  const now = vi.spyOn(Date, 'now'); now.mockReturnValue(1000);
  await press('g'); now.mockReturnValue(2100); await press('g');
  expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  const input = document.body.appendChild(document.createElement('input'));
  const last = document.activeElement as HTMLElement;
  await act(async () => { input.focus(); last.focus(); });
  await press('g'); expect(document.activeElement).toBe(last);
  await press('l', { isComposing: true });
  await press('h', { altKey: true });
  await press('h', { ctrlKey: true });
  expect(document.activeElement).toBe(last);
  await act(async () => renderMode('standard'));
  await press('g'); await press('g'); await press('h');
  expect(document.activeElement).toBe(last);
});

test('方向键按实际列数移动，首尾不循环，跳到未挂载照片后仍只挂载视口附近', async () => {
  await act(async () => root.render(<Harness />));
  document.querySelector<HTMLButtonElement>('[data-grid-index="0"]')!.focus();
  await press('ArrowRight'); expect(document.activeElement?.textContent).toBe(files[1].path);
  await press('ArrowDown'); expect(document.activeElement?.textContent).toBe(files[5].path);
  await press('ArrowLeft'); expect(document.activeElement?.textContent).toBe(files[4].path);
  await press('ArrowUp'); expect(document.activeElement?.textContent).toBe(files[0].path);
  await press('ArrowLeft'); expect(document.activeElement?.textContent).toBe(files[0].path);
  await press('End'); expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  expect(document.querySelectorAll('button').length).toBeLessThan(100);
  expect(document.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
  await press('ArrowRight'); expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  await press('Home'); expect(document.activeElement?.textContent).toBe(files[0].path);
  expect(document.querySelector<HTMLElement>('.media-grid')!.scrollTop).toBeLessThanOrEqual(11);
});

test('翻页和改变面板宽度后的键盘导航使用当前布局，组合键保留自身用途', async () => {
  await act(async () => root.render(<Harness />));
  document.querySelector<HTMLButtonElement>('[data-grid-index="0"]')!.focus();
  await press('PageDown'); expect(document.activeElement?.textContent).toBe(files[12].path);
  await press('PageUp'); expect(document.activeElement?.textContent).toBe(files[0].path);
  for (const modifiers of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    await press('End', modifiers); expect(document.activeElement?.textContent).toBe(files[0].path);
  }
  await act(async () => { width = 1200; resize(); });
  await press('ArrowDown'); expect(document.activeElement?.textContent).toBe(files[6].path);
});

test('手动滚动使当前照片卸载后，重新聚焦网格会恢复当前照片和唯一 Tab 入口', async () => {
  await act(async () => root.render(<Harness />));
  await scrollDeep();
  const grid = document.querySelector<HTMLElement>('.media-grid')!;
  expect(grid.tabIndex).toBe(0);
  await act(async () => grid.focus());
  expect(document.activeElement?.textContent).toBe(files[0].path);
  expect(grid.tabIndex).toBe(-1);
  expect(document.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
});


test('deletion keeps the old top photo while a later filter change resets the viewport', async () => {
  await act(async () => root.render(<Harness />));
  const anchor = await scrollDeep();
  const remaining = files.slice(1);
  await act(async () => root.render(<Harness items={remaining} revision={1} />));
  expect(visibleTopRow()).toContain(anchor);
  await act(async () => root.render(<Harness items={[...remaining].reverse()} revision={1} />));
  expect(document.querySelector<HTMLElement>('.media-grid')!.scrollTop).toBe(0);
});

test('末行照片随列数改变而换行后，方向键继续从原照片选片', async () => {
  await act(async () => root.render(<Harness />));
  document.querySelector<HTMLButtonElement>('[data-grid-index="0"]')!.focus();
  await press('End');
  for (const nextWidth of [1250, 810]) {
    await act(async () => { width = nextWidth; resize(); });
    expect(document.activeElement?.textContent).toBe(files.at(-1)!.path);
  }
  await press('ArrowLeft');
  expect(document.activeElement?.textContent).toBe(files.at(-2)!.path);
});


test('默认工作台保留 3:2 照片框、两行说明和最小可读宽度', () => {
  const large = mediaGridLayout(872, 172);
  expect(large.columns).toBe(5);
  expect(large.rowHeight * 4).toBeLessThanOrEqual(740);
  const small = mediaGridLayout(592, 172);
  expect(small.columns).toBe(3);
  expect(small.rowHeight * 3 - 8 + 4).toBeLessThanOrEqual(520);
  for (const width of [310, 480, 592, 752, 872, 1440]) {
    const { columns, rowHeight } = mediaGridLayout(width, 132);
    const imageWidth = width / columns - 8 - 4;
    expect(imageWidth).toBeGreaterThanOrEqual(124);
    expect(rowHeight).toBe(Math.ceil(imageWidth * 2 / 3) + 38 + 4 + 8);
  }
});

test('高缩放窄窗口至少能看完一张大缩略图和说明，隐藏网格再恢复不重置滚动位置', async () => {
  width = 276;
  height = 160;
  await act(async () => root.render(<Harness size={260} />));
  const row = document.querySelector<HTMLElement>('.media-grid__row')!;
  expect(Number.parseFloat(row.style.height) + 8).toBeLessThanOrEqual(height);
  const anchor = await scrollDeep();
  await act(async () => { width = 0; height = 0; resize(); });
  await act(async () => { width = 276; height = 160; resize(); });
  expect(visibleTopRow()[0]).toBe(anchor);
});
