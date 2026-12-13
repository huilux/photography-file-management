/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MediaPreview } from '../src/renderer/components/MediaPreview';
import { VideoPreview } from '../src/renderer/components/VideoPreview';
import type { FileDescriptor, PhotographyApi } from '../src/shared/contracts';
const file: FileDescriptor = { path: '/photos/clip.MP4', name: 'clip.MP4', stem: 'clip', extension: 'MP4', kind: 'video', size: 10, mtimeMs: 1, ctimeMs: 2, identity: { size: 10, mtimeMs: 1, ino: 3, dev: 4 } };
const image: FileDescriptor = { ...file, path: '/photos/image.JPG', name: 'image.JPG', kind: 'image' };
const url = 'photo-video://playback/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let root: Root; const onClose = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.localStorage.clear(); onClose.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  window.photography = { openVideo: vi.fn().mockResolvedValue(url), releaseVideo: vi.fn().mockResolvedValue(undefined), getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }), getMetadata: vi.fn().mockResolvedValue({ path: file.path, fields: [], summary: [], source: 'filesystem' }) } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); delete (document as any).fullscreenElement; });
async function mount() { await act(async () => root.render(<MediaPreview files={[file, image]} initialPath={file.path} onClose={onClose} />)); }
async function click(label: string) { const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!; expect(button).not.toBeNull(); await act(async () => button.click()); }

test('video stays a poster until requested, then exposes native controls with the current file identity', async () => {
  await mount(); expect(window.photography.openVideo).not.toHaveBeenCalled(); expect(document.querySelector('video')).toBeNull();
  expect(document.querySelector('[aria-label="顺时针旋转 90°"]')).toBeNull();
  await click('播放视频'); const video = document.querySelector('video')!;
  expect(video.controls).toBe(true); expect(video.getAttribute('src')).toBe(url); expect(document.activeElement).toBe(video);
  expect(window.photography.openVideo).toHaveBeenCalledWith({ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs });
});
test('loading disables repeated requests and a late grant after closing is immediately released', async () => {
  let finish!: (url: string) => void; vi.mocked(window.photography.openVideo).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount(); await click('播放视频'); expect(document.querySelector<HTMLButtonElement>('[aria-label="播放视频"]')?.disabled).toBe(true);
  await act(async () => root.render(<div />)); await act(async () => finish(url));
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(document.querySelector('video')).toBeNull();
});
test('switching files stops video, clears its source and releases its grant without opening another video', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  const pause = vi.spyOn(video, 'pause'); const load = vi.spyOn(video, 'load');
  await click('下一项'); expect(pause).toHaveBeenCalled(); expect(load).toHaveBeenCalled(); expect(video.hasAttribute('src')).toBe(false);
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(window.photography.openVideo).toHaveBeenCalledOnce();
  expect(document.querySelector('[aria-label="顺时针旋转 90°"]')).not.toBeNull();
});
test('a changed file observation stops playback and requires another explicit play request', async () => {
  await mount(); await click('播放视频');
  await act(async () => root.render(<MediaPreview files={[{ ...file, ctimeMs: 3 }, image]} initialPath={file.path} onClose={onClose} />));
  expect(document.querySelector('video')).toBeNull(); expect(document.querySelector('[aria-label="播放视频"]')).not.toBeNull();
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(window.photography.openVideo).toHaveBeenCalledOnce();
  await click('播放视频'); expect(window.photography.openVideo).toHaveBeenLastCalledWith({ path: file.path, identity: file.identity, ctimeMs: 3 });
});
test('decoder and source errors are actionable and can be retried with a fresh grant', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  Object.defineProperty(video, 'error', { value: { code: 4 } }); await act(async () => video.dispatchEvent(new Event('error')));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('系统播放器'); expect(document.querySelector('video')).toBeNull();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('重试播放视频');
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); await click('重试播放视频'); expect(window.photography.openVideo).toHaveBeenCalledTimes(2);
  expect(document.querySelector('video')).not.toBeNull();
});
test('IPC read failures stay in preview with a retry instead of a blank player', async () => {
  vi.mocked(window.photography.openVideo).mockRejectedValueOnce(new Error('视频文件已变化'));
  await mount(); await click('播放视频'); expect(document.querySelector('[role="alert"]')?.textContent).toContain('文件已变化');
  await click('重试播放视频'); expect(document.querySelector('video')).not.toBeNull();
});
test('native seeking and volume keys do not navigate files, and video wheel/double click cannot zoom the canvas', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  for (const key of ['ArrowRight', 'ArrowLeft', '1', '0', 'r', '+', '-']) await act(async () => video.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(file.path);
  await act(async () => video.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })));
  expect(document.querySelector('.compare-preview__zoom-readout')).toBeNull(); expect(document.querySelector('.compare-preview__media')).toBeNull();
  Object.defineProperty(document, 'fullscreenElement', { value: video, configurable: true });
  await act(async () => video.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); expect(onClose).not.toHaveBeenCalled();
});
test('focus guards wrap at the dialog boundaries without intercepting native Tab traversal', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); video.dispatchEvent(tab); expect(tab.defaultPrevented).toBe(false);
  document.querySelector<HTMLElement>('[data-preview-focus-guard="end"]')!.focus(); expect(document.activeElement?.getAttribute('aria-label')).toBe('下一项');
  document.querySelector<HTMLElement>('[data-preview-focus-guard="start"]')!.focus(); expect(document.activeElement).toBe(video);
});
test('starting a second comparison video pauses the other player', async () => {
  const second = { ...file, path: '/photos/second.MP4', name: 'second.MP4' };
  await act(async () => root.render(<><VideoPreview file={file} /><VideoPreview file={second} /></>));
  for (const button of document.querySelectorAll<HTMLButtonElement>('[aria-label="播放视频"]')) await act(async () => button.click());
  const [first, next] = document.querySelectorAll('video'); const pause = vi.spyOn(first, 'pause');
  await act(async () => next.dispatchEvent(new Event('play'))); expect(pause).toHaveBeenCalledOnce();
});

test('volume, mute and playback speed are restored before playing another video', async () => {
  await mount(); await click('播放视频'); const first = document.querySelector('video')!;
  await act(async () => { first.volume = 0.35; first.muted = true; first.playbackRate = 1.5; first.dispatchEvent(new Event('volumechange')); first.dispatchEvent(new Event('ratechange')); });
  await click('下一项'); await click('上一项'); await click('播放视频'); const next = document.querySelector('video')!;
  expect(next.volume).toBe(0.35); expect(next.muted).toBe(true); expect(next.playbackRate).toBe(1.5);
  await act(async () => next.dispatchEvent(new Event('loadedmetadata')));
  expect(next.volume).toBe(0.35); expect(next.muted).toBe(true); expect(next.playbackRate).toBe(1.5);
});

test('invalid stored playback values cannot break playback or set unsafe volume', async () => {
  window.localStorage.setItem('photography.video.settings', '{"volume":8,"muted":"yes","playbackRate":99,"loop":"yes"}');
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  await act(async () => video.dispatchEvent(new Event('loadedmetadata')));
  expect(video.volume).toBe(1); expect(video.muted).toBe(false); expect(video.playbackRate).toBe(1); expect(video.loop).toBe(false);
});

test('storage failures retain playback choices for the current session', async () => {
  await mount(); await click('播放视频');
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage blocked'); });
  const video = document.querySelector('video')!;
  await act(async () => { video.volume = 0.2; video.muted = true; video.dispatchEvent(new Event('volumechange')); });
  await click('循环播放');
  await click('下一项'); await click('上一项'); await click('播放视频');
  expect(document.querySelector('video')?.volume).toBe(0.2); expect(document.querySelector('video')?.muted).toBe(true);
  expect(document.querySelector('video')?.loop).toBe(true);
});

test('ready playback can return to its poster, release media and replay with the same viewing preferences', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  await act(async () => video.dispatchEvent(new Event('canplay')));
  const speed = document.querySelector<HTMLSelectElement>('[aria-label="播放速度"]')!; expect(speed).not.toBeNull();
  await act(async () => { speed.value = '0.5'; speed.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('循环播放'); await click('返回视频海报');
  expect(document.querySelector('video')).toBeNull(); expect(video.hasAttribute('src')).toBe(false); expect(video.pause).toHaveBeenCalled();
  expect(window.photography.releaseVideo).toHaveBeenCalledWith(url); expect(document.activeElement?.getAttribute('aria-label')).toBe('播放视频');
  await click('播放视频'); const next = document.querySelector('video')!;
  expect(next.playbackRate).toBe(0.5); expect(next.loop).toBe(true);
  expect(document.querySelector<HTMLSelectElement>('[aria-label="播放速度"]')?.value).toBe('0.5');
  expect(document.querySelector('[aria-label="循环播放"]')?.getAttribute('aria-pressed')).toBe('true');
});

test('visible speed control updates the real player and reflects native non-preset rates', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  const speed = document.querySelector<HTMLSelectElement>('[aria-label="播放速度"]')!; expect(speed).not.toBeNull();
  for (const rate of ['0.25', '1.5', '4']) {
    await act(async () => { speed.value = rate; speed.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(video.playbackRate).toBe(Number(rate)); expect(JSON.parse(window.localStorage.getItem('photography.video.settings')!).playbackRate).toBe(Number(rate));
  }
  await act(async () => { video.playbackRate = 1.7; video.dispatchEvent(new Event('ratechange')); });
  expect(speed.value).toBe('1.7');
  await click('下一项'); await click('上一项'); await click('播放视频');
  expect(document.querySelector('video')?.playbackRate).toBe(1.7); expect(document.querySelector<HTMLSelectElement>('[aria-label="播放速度"]')?.value).toBe('1.7');
});

test('loop control follows native loop changes and is restored for the next clip', async () => {
  await mount(); await click('播放视频'); const video = document.querySelector('video')!;
  expect(video.loop).toBe(false); await click('循环播放'); expect(video.loop).toBe(true);
  await act(async () => { video.loop = false; });
  expect(document.querySelector('[aria-label="循环播放"]')?.getAttribute('aria-pressed')).toBe('false');
  expect(JSON.parse(window.localStorage.getItem('photography.video.settings')!).loop).toBe(false);
  await act(async () => { video.loop = true; });
  await click('下一项'); await click('上一项'); await click('播放视频');
  expect(document.querySelector('video')?.loop).toBe(true);
  expect(document.querySelector('[aria-label="循环播放"]')?.getAttribute('aria-pressed')).toBe('true');
});

test('playback toolbar keys belong to media controls and do not navigate files', async () => {
  await mount(); await click('播放视频');
  for (const label of ['播放速度', '循环播放', '返回视频海报']) {
    const control = document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!; expect(control).not.toBeNull(); control.focus();
    for (const key of ['ArrowRight', 'ArrowLeft', '0', '1', 'r']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => control.dispatchEvent(event)); expect(event.defaultPrevented).toBe(false);
      expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(file.path);
    }
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); control.dispatchEvent(tab); expect(tab.defaultPrevented).toBe(false);
  }
});

test('海报保留到第一帧，解码失败只释放一次授权，视频和照片共用同一个信息栏', async () => {
  await mount();
  await click('显示元数据');
  const panel = document.querySelector('.preview-inspector')!;
  const poster = document.querySelector<HTMLElement>('.video-preview__poster')!;
  await click('播放视频');
  expect(poster.isConnected).toBe(true);
  expect(poster.hidden).toBe(false);
  const video = document.querySelector('video')!;
  await act(async () => video.dispatchEvent(new Event('loadeddata')));
  expect(poster.hidden).toBe(true);
  await act(async () => video.dispatchEvent(new Event('error')));
  expect(poster.hidden).toBe(false);
  await click('下一项');
  expect(window.photography.releaseVideo).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.preview-inspector')).toBe(panel);
  expect(document.querySelectorAll('[aria-label="收起元数据"]')).toHaveLength(1);
});
