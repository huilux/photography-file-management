/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FileDescriptor, PhotographyApi, MediaMetadata } from '../src/shared/contracts';
import { MediaPreview } from '../src/renderer/components/MediaPreview';

const files: FileDescriptor[] = Array.from({ length: 3 }, (_, i) => ({
  name: 'A' + i + '.jpg', path: '/test/A' + i + '.jpg', stem: 'A' + i, extension: 'JPG', kind: 'image',
  size: 100, mtimeMs: 1, ctimeMs: 7, identity: { dev: 1, ino: i + 1, size: 100, mtimeMs: 1 },
}));
const metadata = (path: string): MediaMetadata => ({
  path, summary: [{ group: '拍摄', label: '相机', value: '机身-' + path }, { group: '拍摄', label: 'ISO', value: '200' }],
  fields: [{ group: 'Exif', label: 'Model', value: '机身-' + path }], source: 'exiv2',
});
let root: Root;
let finish: (value: MediaMetadata) => void;
const inspector = () => document.querySelector<HTMLElement>('.preview-inspector')!;
const arrow = (key: string) => act(async () => {window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));});
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  window.photography = {
    getThumbnail: vi.fn().mockResolvedValue({dataUrl: 'data:image/jpeg;base64,AA',width: 20,height: 20,source:'sharp'}),
    getMetadata: vi.fn().mockImplementation((path: string) => path===files[1].path
      ? new Promise(resolve => {finish=resolve;}) : Promise.resolve(metadata(path))),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<MediaPreview files={files} initialPath={files[0].path} onClose={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="显示元数据"]')!.click());
});
afterEach(async () => {await act(async () => root.unmount());document.body.replaceChildren();});

test('左右换片复用同一检查器，等待时留住字段布局且不冒用前一张参数', async () => {
  const initial = inspector();
  expect(initial.textContent).toContain('机身-/test/A0.jpg');
  await arrow('ArrowRight');
  expect(document.querySelector('.file-preview__identity')?.textContent).toContain('A1.jpg');
  expect(initial.isConnected).toBe(true);
  expect(inspector()).toBe(initial);
  expect(inspector().textContent).not.toContain('机身-/test/A0.jpg');
  expect(inspector().textContent).toContain('相机');
  await act(async () => finish(metadata(files[1].path)));
  expect(inspector().textContent).toContain('机身-/test/A1.jpg');
});
test('打开检查器后只保留一个收起入口', () => {
  expect(document.querySelectorAll('[aria-label="收起元数据"]')).toHaveLength(1);
});

test('同名 XMP 与照片之间切换复用画布和信息栏，不为附属文件请求媒体解码', async () => {
  const xmp: FileDescriptor = {
    ...files[1], name: 'A0.xmp', path: '/test/A0.xmp', extension: 'XMP', kind: 'sidecar',
  };
  await act(async () => root.render(<MediaPreview files={[files[0], xmp]} initialPath={files[0].path} onClose={vi.fn()} />));
  const panel = inspector();
  const canvas = document.querySelector('.compare-preview__canvas');
  vi.mocked(window.photography.getThumbnail).mockClear();
  vi.mocked(window.photography.getMetadata).mockClear();
  await arrow('ArrowRight');
  expect(inspector()).toBe(panel);
  expect(document.querySelector('.compare-preview__canvas')).toBe(canvas);
  expect(inspector().textContent).toContain('/test/A0.xmp');
  expect(inspector().textContent).not.toContain('机身');
  expect(document.querySelector('.preview-readouts')).toBeNull();
  expect(window.photography.getThumbnail).not.toHaveBeenCalled();
  expect(window.photography.getMetadata).not.toHaveBeenCalled();
  await arrow('ArrowLeft');
  expect(inspector()).toBe(panel);
  expect(inspector().textContent).toContain('机身-/test/A0.jpg');
});
