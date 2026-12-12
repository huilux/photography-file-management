/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FileDescriptor, MediaMetadata, PhotographyApi } from '../src/shared/contracts';
import { MediaPreview } from '../src/renderer/components/MediaPreview';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';

const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
const caption = () => document.querySelector('.file-preview__identity strong')?.textContent;
const image = () => document.querySelector<HTMLImageElement>('.compare-preview__canvas img');
const panel = () => document.querySelector('.preview-inspector');
const pending = () => document.querySelector('[data-frame-pending]');
const control = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const key = (key: string) => act(async () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
});
const metadata = (path: string): MediaMetadata => ({
  path, source: 'exiv2', summary: [{ group: '拍摄', label: '相机', value: 'Camera ' + path }], fields: [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

let sample = 0;
let files: FileDescriptor[];
let root: Root;
const trash = vi.fn();
const decode = vi.fn();
async function render(suspended = false) {
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim">
    <MediaPreview files={files} initialPath={files[0].path} onClose={vi.fn()} onRequestTrash={trash} suspended={suspended} />
  </KeyboardModeContext.Provider>));
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: decode });
  decode.mockReset().mockResolvedValue(undefined);
  trash.mockReset();
  ++sample;
  files = ['a.jpg', 'b.jpg', 'c.mp4', 'd.jpg'].map((name, index) => ({
    name, path: '/frame-' + sample + '/' + name, kind: index === 2 ? 'video' : 'image', extension: name.slice(2),
    stem: name[0], size: 23, mtimeMs: 1, ctimeMs: 2, identity: { dev: 1, ino: index, mtimeMs: 1, size: 23 },
  }));
  window.localStorage.setItem('photography.preview.showInspector', 'true');
  window.photography = {
    getMetadata: vi.fn(async path => metadata(path)),
    getThumbnail: vi.fn(async path => ({ dataUrl: 'data:image/jpeg;base64,' + btoa(path), width: 20, height: 20, source: 'cache' })),
    cancelThumbnail: vi.fn().mockResolvedValue(undefined),
    openVideo: vi.fn().mockResolvedValue('photo-video://clip'),
    releaseVideo: vi.fn().mockResolvedValue(undefined),
    openOriginal: vi.fn(),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  window.localStorage.clear();
  if (originalDecode) Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecode);
  else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('一次呈现文件名、画布和参数，换片期间拒绝 Delete、dd 和跨画面的 d 前缀', async () => {
  const next = deferred<void>();
  decode.mockReturnValueOnce(next.promise);
  const inspector = panel();
  const previous = image();
  await key('ArrowRight');
  expect(pending()).not.toBeNull();
  expect(image()).toBe(previous);
  expect(caption()).toBe('a.jpg');
  expect(panel()?.textContent).toContain('Camera ' + files[0].path);
  expect(panel()?.textContent).not.toContain('Camera ' + files[1].path);
  expect(control('移入回收站').disabled).toBe(true);
  expect(control('更多操作').disabled).toBe(true);
  for (const input of ['Delete', 'd', 'd', '1', 'd']) await key(input);
  expect(window.photography.openOriginal).not.toHaveBeenCalled();
  await act(async () => next.resolve());
  expect(pending()).toBeNull();
  expect(caption()).toBe('b.jpg');
  expect(image()?.src).toContain(btoa(files[1].path));
  expect(panel()).toBe(inspector);
  expect(panel()?.textContent).toContain('Camera ' + files[1].path);
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  await key('d');
  expect(trash).not.toHaveBeenCalled();
  await key('d');
  expect(trash).toHaveBeenCalledOnce();
  expect(trash).toHaveBeenCalledWith(files[1]);
});

test('快速折返只接受最后一次请求的解码，重复访问已缓存的照片不再发 IPC', async () => {
  const obsolete = deferred<void>(), current = deferred<void>();
  decode.mockReturnValueOnce(obsolete.promise).mockReturnValueOnce(current.promise);
  await key('l');
  await key('h');
  expect(pending()).toBeNull();
  await key('l');
  await act(async () => obsolete.resolve());
  expect(caption()).toBe('a.jpg');
  await act(async () => current.resolve());
  expect(caption()).toBe('b.jpg');
  await key('h');
  expect(caption()).toBe('a.jpg');
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(5);
});

test('跳过未读完的文件释放任务，迟到结果不能替换视频海报，离开播放时释放一次', async () => {
  const pendingFile = deferred<Awaited<ReturnType<PhotographyApi['getThumbnail']>>>();
  vi.mocked(window.photography.getThumbnail).mockReturnValueOnce(pendingFile.promise);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  await key('ArrowRight');
  const id = vi.mocked(window.photography.getThumbnail).mock.calls.at(-1)![3];
  await key('ArrowRight');
  expect(window.photography.cancelThumbnail).toHaveBeenCalledWith(id);
  expect(caption()).toBe('c.mp4');
  expect(window.photography.openVideo).not.toHaveBeenCalled();
  await act(async () => pendingFile.resolve({ dataUrl: 'data:image/jpeg;base64,OLD', width: 1, height: 1, source: 'cache' }));
  expect(image()?.alt).toBe('c.mp4');
  await act(async () => control('播放视频').click());
  const photo = deferred<void>();
  decode.mockReturnValueOnce(photo.promise);
  await key('ArrowRight');
  expect(document.querySelector('video')).toBeNull();
  expect(window.photography.releaseVideo).toHaveBeenCalledTimes(1);
  await act(async () => photo.resolve());
  expect(caption()).toBe('d.jpg');
  expect(window.photography.releaseVideo).toHaveBeenCalledTimes(1);
});

test('元数据慢时允许画面先到达，清除旧值，标签和刷新入口仍在', async () => {
  vi.useFakeTimers();
  const pendingMetadata = deferred<MediaMetadata>();
  vi.mocked(window.photography.getMetadata).mockReturnValueOnce(pendingMetadata.promise);
  await key('ArrowRight');
  expect(caption()).toBe('a.jpg');
  await act(async () => { vi.advanceTimersByTime(121); });
  expect(caption()).toBe('b.jpg');
  expect(panel()?.textContent).not.toContain(files[0].path);
  expect(panel()?.textContent).toContain('相机');
  expect(control('刷新元数据').disabled).toBe(true);
  await act(async () => pendingMetadata.resolve(metadata(files[1].path)));
  expect(panel()?.textContent).toContain('Camera ' + files[1].path);
  expect(control('刷新元数据').disabled).toBe(false);
});

test.each(['missing', 'decode', 'reject'])('失败的预览只发一次请求，提供显式重新生成入口 %s', async cause => {
  if (cause === 'missing') vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({
    dataUrl: null, width: null, height: null, source: 'unavailable', message: '无法读取',
  });
  if (cause === 'decode') decode.mockRejectedValueOnce(new Error('bad bytes'));
  if (cause === 'reject') vi.mocked(window.photography.getThumbnail).mockRejectedValueOnce(new Error('无法读取'));
  await key('l');
  expect(caption()).toBe('b.jpg');
  expect(pending()).toBeNull();
  expect(window.photography.getThumbnail).toHaveBeenCalledTimes(2);
  expect(image()).toBeNull();
  await act(async () => control('重新生成预览').click());
  expect(window.photography.getThumbnail).toHaveBeenLastCalledWith(files[1].path, 2048, true, expect.any(String));
  expect(image()?.alt).toBe('b.jpg');
});

test('同路径新观察与回收暂停立即作废旧画面，不等待在途解码', async () => {
  vi.mocked(window.photography.getThumbnail).mockImplementationOnce(() => new Promise(() => {}));
  files = [{ ...files[0], ctimeMs: 3 }, ...files.slice(1)];
  await render();
  expect(pending()).toBeNull();
  expect(image()).toBeNull();
  const current = deferred<void>();
  decode.mockReturnValueOnce(current.promise);
  await key('l');
  expect(pending()).not.toBeNull();
  await render(true);
  expect(pending()).toBeNull();
  expect(panel()).toBeNull();
  expect(image()).toBeNull();
  await act(async () => current.resolve());
  expect(image()).toBeNull();
  await key('Delete');
  expect(trash).not.toHaveBeenCalled();
});
