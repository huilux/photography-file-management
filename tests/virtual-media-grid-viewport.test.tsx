/** @vitest-environment jsdom */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { VirtualMediaGrid } from '../src/renderer/components/VirtualMediaGrid';
let root: Root;
let width = 810;
let height = 704;
let resize!: () => void;
const files = Array.from({ length: 10_000 }, (_, id) => ({ path: `/photos/${id}.jpg` }));
function Harness({ size = 184, items = files }: { size?: number; items?: typeof files }) {
  const ref = useRef<HTMLDivElement>(null);
  return <VirtualMediaGrid files={items} thumbSize={size} gridRef={ref} renderFile={file => <button key={file.path}>{file.path}</button>} />;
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
