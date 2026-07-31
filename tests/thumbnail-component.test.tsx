/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Thumbnail } from '../src/renderer/components/Thumbnail';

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

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(node: React.ReactNode): Promise<void> {
  return act(async () => {
    createRoot(document.body.appendChild(document.createElement('div'))).render(node);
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
