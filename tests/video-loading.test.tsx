/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { VideoPreview } from '../src/renderer/components/VideoPreview';
import type { FileDescriptor, PhotographyApi } from '../src/shared/contracts';
const file: FileDescriptor = { path: '/photos/clip.MP4', name: 'clip.MP4', stem: 'clip', extension: 'MP4', kind: 'video', size: 10, mtimeMs: 1, identity: { size: 10, mtimeMs: 1, ino: 3, dev: 4 } };
const url = 'photo-video://playback/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let root: Root;
beforeEach(() => {
  vi.useFakeTimers(); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined); vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  window.photography = { openVideo: vi.fn().mockResolvedValue(url), releaseVideo: vi.fn().mockResolvedValue(undefined), getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }) } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren(); });
async function click(label: string) { const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!; expect(button).not.toBeNull(); await act(async () => button.click()); }
async function start() { await act(async () => root.render(<VideoPreview file={file} />)); await click('播放视频'); return document.querySelector('video')!; }
async function emit(video: HTMLVideoElement, event: string) { await act(async () => video.dispatchEvent(new Event(event))); }
async function advance() { await act(async () => vi.advanceTimersByTime(350)); }

test('acquiring the URL does not end loading feedback before the video can actually play', async () => {
  const video = await start(); expect(document.querySelector('.video-preview')?.getAttribute('aria-busy')).toBe('true');
  expect(document.querySelector('[role="status"]')).toBeNull(); await advance();
  expect(document.querySelector('[role="status"]')?.textContent).toContain('正在加载视频');
  await emit(video, 'canplay'); expect(document.querySelector('[role="status"]')).toBeNull(); expect(document.querySelector('.video-preview')?.getAttribute('aria-busy')).toBe('false');
});
test('fast playback cancels the delayed indicator without a flash', async () => {
  const video = await start(); await emit(video, 'canplay'); await advance(); expect(document.querySelector('[role="status"]')).toBeNull();
});
test('loading completion keeps focus on the persistent return button', async () => {
  const video = await start(); await advance(); const button = document.querySelector<HTMLButtonElement>('[aria-label="返回视频海报"]')!; button.focus();
  await emit(video, 'canplay'); expect(document.activeElement).toBe(button); expect(button.isConnected).toBe(true);
});
test('waiting and seeking report buffering, then recover while keeping the same player', async () => {
  const video = await start(); await emit(video, 'canplay');
  Object.defineProperty(video, 'readyState', { value: 2, configurable: true });
  await emit(video, 'waiting'); await advance(); expect(document.querySelector('[role="status"]')?.textContent).toContain('正在缓冲视频');
  await emit(video, 'playing'); expect(document.querySelector('[role="status"]')).toBeNull();
  await emit(video, 'seeking'); await advance(); expect(document.querySelector('[role="status"]')).not.toBeNull();
  await emit(video, 'seeked'); expect(document.querySelector('[role="status"]')).toBeNull(); expect(document.querySelector('video')).toBe(video); expect(window.photography.openVideo).toHaveBeenCalledOnce();
});
test('stalled is not shown as buffering when playable data is still available', async () => {
  const video = await start(); await emit(video, 'canplay'); Object.defineProperty(video, 'readyState', { value: 4 });
  await emit(video, 'stalled'); await advance(); expect(document.querySelector('[role="status"]')).toBeNull();
});
test('returning to the poster stops loading, releases the stream and restores focus to play', async () => {
  const video = await start(); await advance(); await click('返回视频海报');
  expect(document.querySelector('video')).toBeNull(); expect(video.hasAttribute('src')).toBe(false); expect(video.pause).toHaveBeenCalled();
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(document.activeElement?.getAttribute('aria-label')).toBe('播放视频');
  expect(document.querySelector('.video-preview')?.getAttribute('aria-busy')).toBe('false'); await advance(); expect(document.querySelector('[role="status"]')).toBeNull();
  await click('播放视频'); expect(window.photography.openVideo).toHaveBeenCalledTimes(2);
});
test('returning during URL preparation also cancels and releases a late grant', async () => {
  let finish!: (url: string) => void; vi.mocked(window.photography.openVideo).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await start(); await click('返回视频海报'); await act(async () => finish(url));
  expect(document.querySelector('video')).toBeNull(); expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(document.activeElement?.getAttribute('aria-label')).toBe('播放视频');
});
