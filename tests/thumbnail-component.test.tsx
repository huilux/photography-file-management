/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Thumbnail } from '../src/renderer/components/Thumbnail';

const roots: Root[] = [];
let observerCbs: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  observerCbs = [];
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      observerCbs.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  (window as unknown as { photography: unknown }).photography = {
    getThumbnail: vi.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 256,
      height: 200,
      source: 'cache',
    })),
  };
});

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = '';
});

function mount(node: React.ReactNode): Promise<void> {
  return act(async () => {
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    roots.push(root);
    root.render(node);
    // Flush the render, effects, and the getThumbnail promise chain so all
    // state updates land inside act().
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Thumbnail lazy loading', () => {
  test('lazy=true does not request until intersecting', async () => {
    const api = (window as unknown as { photography: { getThumbnail: { mock: { calls: unknown[] } } } })
      .photography;
    await mount(<Thumbnail path="/x/a.png" kind="image" size={256} lazy />);
    expect(api.getThumbnail.mock.calls.length).toBe(0);

    await act(async () => {
      for (const cb of observerCbs) cb([{ isIntersecting: true }]);
    });
    expect(api.getThumbnail.mock.calls.length).toBe(1);
  });

  test('lazy=false requests immediately', async () => {
    const api = (window as unknown as { photography: { getThumbnail: { mock: { calls: unknown[] } } } })
      .photography;
    await mount(<Thumbnail path="/x/b.png" kind="image" size={256} />);
    expect(api.getThumbnail.mock.calls.length).toBe(1);
  });
});

test('simultaneous thumbnails share a single IPC request', async () => {
  await mount(<><Thumbnail path="/dedup.jpg" kind="image" /><Thumbnail path="/dedup.jpg" kind="image" /></>);
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(1);
});

test('long browsing evicts old thumbnails from renderer memory', async () => {
  await mount(<Thumbnail path="/evict-first.jpg" kind="image" />);
  for (let batch = 0; batch < 8; batch++) {
    await mount(<>{Array.from({ length: 32 }, (_, i) => <Thumbnail key={i} path={`/evict/${batch}/${i}.jpg`} kind="image" />)}</>);
  }
  vi.mocked(window.photography.getThumbnail).mockClear();
  await mount(<Thumbnail path="/evict-first.jpg" kind="image" />);
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(1);
});

test('switching the inspector file clears the old image while the new preview loads', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  roots.push(root);
  await act(async () => root.render(<Thumbnail path="/switch/first.jpg" kind="image" />));
  expect(document.querySelector('img')).not.toBeNull();
  vi.mocked(window.photography.getThumbnail).mockImplementation(() => new Promise(() => {}));
  await act(async () => root.render(<Thumbnail path="/switch/second.jpg" kind="image" />));
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('[aria-label="正在生成缩略图"]')).not.toBeNull();
});
