/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SingleFilePreview } from '../src/renderer/components/SingleFilePreview';
import type { FileDescriptor, PhotographyApi } from '../src/shared/contracts';
let root: Root;
const file: FileDescriptor = { path: '/photos/a.JPG', name: 'a.JPG', stem: 'a', extension: 'JPG', kind: 'image', size: 20, mtimeMs: 1, ctimeMs: 2, identity: { size: 20, mtimeMs: 1, ino: 3, dev: 4 } };
const url = 'photo-original://image/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const click = async (label: string) => act(async () => { [...document.querySelectorAll('button')].find(button => button.textContent === label)!.click(); });
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = { getMetadata: vi.fn().mockResolvedValue({ path: file.path, summary: [], fields: [], source: 'filesystem' }), getThumbnail: vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,AA', width: 2048, height: 1000, source: 'sharp' }), openOriginal: vi.fn().mockResolvedValue(url), releaseOriginal: vi.fn().mockResolvedValue(undefined) } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<SingleFilePreview file={file} />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
test('fit uses bounded preview; 100% requests original bytes with identity and releases on fit', async () => {
  expect(window.photography.openOriginal).not.toHaveBeenCalled();
  await click('100%');
  expect(window.photography.openOriginal).toHaveBeenCalledWith({ path: file.path, identity: file.identity, ctimeMs: 2 });
  const img = document.querySelector('img')!;
  expect(img.src).toBe(url); Object.defineProperties(img, { naturalWidth: { value: 6000 }, naturalHeight: { value: 4000 } });
  await act(async () => img.dispatchEvent(new Event('load')));
  expect(img.title).toBe('原图 6000 × 4000 像素'); expect(document.querySelector('.original-image-loading')).toBeNull();
  await click('适应窗口'); expect(window.photography.releaseOriginal).toHaveBeenCalledWith(url);
});
test('decode failure does not silently fall back to a resized image and can retry', async () => {
  await click('100%'); await act(async () => document.querySelector('img')!.dispatchEvent(new Event('error')));
  expect(document.querySelector('img')).toBeNull(); expect(document.body.textContent).toContain('无法解码');
  await click('重试原图'); expect(window.photography.openOriginal).toHaveBeenCalledTimes(2); expect(document.querySelector('img')!.src).toBe(url);
  expect(window.photography.releaseOriginal).toHaveBeenCalledTimes(1);
});
test('a late grant after closing 100% is released without rendering', async () => {
  let finish!: (url: string) => void;
  vi.mocked(window.photography.openOriginal).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click('100%'); await click('适应窗口'); await act(async () => finish(url));
  expect(window.photography.releaseOriginal).toHaveBeenCalledWith(url); expect(document.querySelector(`img[src="${url}"]`)).toBeNull();
});
test('RAW explicitly uses the embedded preview and never claims sensor original pixels', async () => {
  await act(async () => root.render(<SingleFilePreview file={{ ...file, kind: 'raw', extension: 'RW2', path: '/photos/a.RW2' }} />));
  await click('100%'); expect(window.photography.openOriginal).not.toHaveBeenCalled(); expect(document.querySelector('.compare-preview__zoom-readout')!.textContent).toContain('RAW 内嵌预览');
  expect(document.querySelector('.compare-preview__zoom-readout')!.textContent).toContain('缓存图');
});
test('changed observation revokes the old original and requests the new file identity', async () => {
  await click('100%');
  const changed = { ...file, ctimeMs: 6, identity: { ...file.identity, ino: 8 } };
  await act(async () => root.render(<SingleFilePreview file={changed} />));
  expect(window.photography.releaseOriginal).toHaveBeenCalledWith(url); expect(window.photography.openOriginal).toHaveBeenLastCalledWith({ path: changed.path, identity: changed.identity, ctimeMs: 6 });
});

test('pending original reads can return to fit immediately and release late grants', async () => {
  let finish!: (url: string) => void;
  vi.mocked(window.photography.openOriginal).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click('100%');
  await act(async () => { const control = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '返回适应预览')!; control.focus(); control.click(); });
  expect(document.activeElement).toBe(document.querySelector('.compare-preview__canvas'));
  expect(document.querySelector('.compare-preview__zoom-readout')!.textContent).toContain('适应');
  await act(async () => finish(url)); expect(window.photography.releaseOriginal).toHaveBeenCalledWith(url);
  expect(document.querySelector(`img[src="${url}"]`)).toBeNull();
});
test('keyboard retry keeps focus on a loading recovery control and then the decoded photo', async () => {
  vi.mocked(window.photography.openOriginal).mockRejectedValueOnce(new Error('file temporarily busy'));
  await click('100%');
  const retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '重试原图')!;
  let finish!: (url: string) => void;
  vi.mocked(window.photography.openOriginal).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { retry.focus(); retry.click(); });
  expect(document.activeElement?.textContent).toBe('返回适应预览');
  await act(async () => finish(url)); const img = document.querySelector<HTMLImageElement>(`img[src="${url}"]`)!;
  await act(async () => img.dispatchEvent(new Event('load'))); expect(document.activeElement).toBe(img);
});
test('a second failure returns keyboard focus to retry and image loading never steals focus from another control', async () => {
  vi.mocked(window.photography.openOriginal).mockRejectedValueOnce(new Error('busy'));
  await click('100%');
  let fail!: (error: Error) => void;
  vi.mocked(window.photography.openOriginal).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  let retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '重试原图')!;
  await act(async () => { retry.focus(); retry.click(); });
  await act(async () => fail(new Error('busy again')));
  retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '重试原图')!;
  expect(document.activeElement).toBe(retry);
  await act(async () => retry.click());
  const rotate = document.querySelector<HTMLButtonElement>('button[aria-label="顺时针旋转 90°"]')!; rotate.focus();
  await act(async () => document.querySelector<HTMLImageElement>(`img[src="${url}"]`)!.dispatchEvent(new Event('load')));
  expect(document.activeElement).toBe(rotate);
});

test('100% 解码期间保留同文件的旋转预览，不额外申请缩略图，载入后撤下预览', async () => {
  const before = document.querySelector<HTMLImageElement>('.compare-preview__media > img')!.src;
  vi.mocked(window.photography.getThumbnail).mockClear();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' })));
  await click('100%');
  const poster = document.querySelector<HTMLImageElement>('.original-image-poster')!;
  expect(poster.src).toBe(before);
  expect(poster.style.transform).toBe('rotate(90deg)');
  expect(window.photography.getThumbnail).not.toHaveBeenCalled();
  await act(async () => document.querySelector('img[src^="photo-original:"]')!.dispatchEvent(new Event('load')));
  expect(poster.isConnected).toBe(false);
});
