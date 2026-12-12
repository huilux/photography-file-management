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

test('same-path source identity changes reload the image; identical new snapshots reuse it', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  const identity = { size: 10, mtimeMs: 1000, ino: 10, dev: 1 };
  await act(async () => root.render(<Thumbnail path="/identity-source.jpg" kind="image" identity={identity} ctimeMs={1000} />));
  await act(async () => root.render(<Thumbnail path="/identity-source.jpg" kind="image" identity={{ ...identity }} ctimeMs={1000} />));
  expect(window.photography.getThumbnail).toHaveBeenCalledOnce();
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,NEW', width: 10, height: 10, source: 'cache' });
  await act(async () => root.render(<Thumbnail path="/identity-source.jpg" kind="image" identity={identity} ctimeMs={2000} />));
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  expect(document.querySelector('img')?.getAttribute('src')).toContain('NEW');
});

test('an unavailable renderer result does not poison later remounts', async () => {
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable' });
  await mount(<Thumbnail path="/transient-unavailable.jpg" kind="image" />);
  expect(document.querySelector('[aria-label="无预览"]')).not.toBeNull();
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
  await mount(<Thumbnail path="/transient-unavailable.jpg" kind="image" />);
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  expect(document.querySelector('img')).not.toBeNull();
});

test('a failed preview exposes a disabled-while-running regeneration action and its cause', async () => {
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable', message: '读取工具暂不可用' });
  await mount(<Thumbnail path="/retry-preview.jpg" kind="image" retryable />);
  expect(document.body.textContent).toContain('读取工具暂不可用');
  let finish!: (result: Awaited<ReturnType<typeof window.photography.getThumbnail>>) => void;
  vi.mocked(window.photography.getThumbnail).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const retry = document.querySelector<HTMLButtonElement>('button[aria-label="重新生成预览"]');
  expect(retry).not.toBeNull();
  await act(async () => retry!.click());
  expect(window.photography.getThumbnail).toHaveBeenLastCalledWith('/retry-preview.jpg', 480, true, expect.any(String));
  expect(retry?.disabled).toBe(true);
  await act(async () => finish({ dataUrl: 'data:image/jpeg;base64,NEW', width: 10, height: 10, source: 'cache' }));
  expect(document.querySelector('button[aria-label="重新生成预览"]')).toBeNull();
  expect(document.querySelector('img')).not.toBeNull();
});

test('cached image decode errors provide regeneration and never add nested card buttons', async () => {
  await mount(<Thumbnail path="/decode-failed.jpg" kind="image" retryable />);
  await act(async () => document.querySelector('img')!.dispatchEvent(new Event('error')));
  expect(document.querySelector('button[aria-label="重新生成预览"]')).not.toBeNull();
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable' });
  await mount(<button aria-label="素材卡片"><Thumbnail path="/nested-failure.jpg" kind="image" /></button>);
  expect(document.querySelector('button[aria-label="素材卡片"] button')).toBeNull();
});

test('a late regeneration response cannot replace a newly selected file', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable' });
  await act(async () => root.render(<Thumbnail path="/old-retry-file.jpg" kind="image" retryable />));
  let finish!: (result: Awaited<ReturnType<typeof window.photography.getThumbnail>>) => void;
  vi.mocked(window.photography.getThumbnail).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="重新生成预览"]')!.click());
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,NEWFILE', width: 10, height: 10, source: 'cache' });
  await act(async () => root.render(<Thumbnail path="/new-retry-file.jpg" kind="image" retryable />));
  await act(async () => finish({ dataUrl: 'data:image/jpeg;base64,OLDFILE', width: 10, height: 10, source: 'cache' }));
  expect(document.querySelector('img')?.getAttribute('src')).toContain('NEWFILE');
  expect(window.photography.getThumbnail).toHaveBeenLastCalledWith('/new-retry-file.jpg', 480, false, expect.any(String));
});

test('shared renderer requests are cancelled only after their final component unmounts', async () => {
  const cancelThumbnail = vi.fn().mockResolvedValue(undefined); window.photography.cancelThumbnail = cancelThumbnail;
  vi.mocked(window.photography.getThumbnail).mockImplementation(() => new Promise(() => {}));
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  await act(async () => root.render(<><Thumbnail key="one" path="/lease-shared.jpg" kind="image" /><Thumbnail key="two" path="/lease-shared.jpg" kind="image" /></>));
  const id = vi.mocked(window.photography.getThumbnail).mock.calls[0][3];
  expect(window.photography.getThumbnail).toHaveBeenCalledOnce();
  await act(async () => root.render(<Thumbnail key="one" path="/lease-shared.jpg" kind="image" />));
  expect(cancelThumbnail).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  expect(cancelThumbnail).toHaveBeenCalledOnce(); expect(cancelThumbnail).toHaveBeenCalledWith(id);
});

test('leaving the viewport cancels obsolete requests; re-entry retries and late abandoned pixels are not cached', async () => {
  const cancelThumbnail = vi.fn().mockResolvedValue(undefined); window.photography.cancelThumbnail = cancelThumbnail;
  let oldResolve!: (value: Awaited<ReturnType<typeof window.photography.getThumbnail>>) => void;
  vi.mocked(window.photography.getThumbnail).mockImplementationOnce(() => new Promise(resolve => { oldResolve = resolve; }))
    .mockImplementation(() => new Promise(() => {}));
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  await act(async () => root.render(<Thumbnail key="one" path="/viewport-cancel.jpg" kind="image" lazy />));
  await act(async () => observerCbs.forEach(callback => callback([{ isIntersecting: true }])));
  const oldId = vi.mocked(window.photography.getThumbnail).mock.calls[0][3];
  await act(async () => observerCbs.forEach(callback => callback([{ isIntersecting: false }])));
  expect(cancelThumbnail).toHaveBeenCalledWith(oldId);
  await act(async () => observerCbs.forEach(callback => callback([{ isIntersecting: true }])));
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  await act(async () => oldResolve({ dataUrl: 'data:image/jpeg;base64,ABANDONED', width: 10, height: 10, source: 'cache' }));
  await act(async () => root.render(<><Thumbnail key="one" path="/viewport-cancel.jpg" kind="image" lazy /><Thumbnail key="two" path="/viewport-cancel.jpg" kind="image" /></>));
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  expect(document.querySelector('img')).toBeNull();
});

test('ordinary consumers joining a rebuild release its actual request key and can start fresh after cancellation', async () => {
  const cancelThumbnail = vi.fn().mockResolvedValue(undefined); window.photography.cancelThumbnail = cancelThumbnail;
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable' })
    .mockImplementation(() => new Promise(() => {}));
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  await act(async () => root.render(<><Thumbnail key="one" path="/rebuild-lease.jpg" kind="image" retryable /></>));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="重新生成预览"]')!.click());
  const rebuildId = vi.mocked(window.photography.getThumbnail).mock.calls[1][3];
  await act(async () => root.render(<><Thumbnail key="one" path="/rebuild-lease.jpg" kind="image" retryable /><Thumbnail key="two" path="/rebuild-lease.jpg" kind="image" /></>));
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  await act(async () => root.render(<><Thumbnail key="two" path="/rebuild-lease.jpg" kind="image" /></>));
  expect(cancelThumbnail).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  expect(cancelThumbnail).toHaveBeenCalledWith(rebuildId);
  await act(async () => root.render(<Thumbnail path="/rebuild-lease.jpg" kind="image" />));
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(3);
});

test('preview paints the available size of the same observation without rereading it or reusing a replaced file', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  roots.push(root);
  const props = { path: '/qa/handoff.jpg', kind: 'image' as const, identity: { dev: 1, ino: 7, size: 35, mtimeMs: 3 }, ctimeMs: 8 };
  const api = vi.mocked(window.photography.getThumbnail);
  api.mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,SMALL', width: 300, height: 200, source: 'cache' });
  await act(async () => root.render(<Thumbnail {...props} size={320} />));
  let finish!: (result: Awaited<ReturnType<typeof api>>) => void;
  api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<Thumbnail {...props} progressive size={2048} />));
  expect(document.querySelector('img')?.src).toContain('SMALL');
  expect(document.querySelector('img')?.getAttribute('aria-busy')).toBe('true');
  await act(async () => finish({ dataUrl: 'data:image/jpeg;base64,FULL', width: 1800, height: 1200, source: 'cache' }));
  expect(document.querySelector('img')?.src).toContain('FULL');
  expect(api).toHaveBeenCalledTimes(2);
  api.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => root.render(<Thumbnail {...props} ctimeMs={9} progressive size={2048} />));
  expect(document.querySelector('img')).toBeNull();
});
