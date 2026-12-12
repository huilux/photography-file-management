/** @vitest-environment jsdom */
import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MediaPreview } from '../src/renderer/components/MediaPreview';
import type { FileDescriptor, PhotographyApi } from '../src/shared/contracts';

const rendererStyleSheet = document.createElement('style');
rendererStyleSheet.textContent = ['styles.css', 'shell.css', 'workbench.css', 'viewer.css', 'ingest.css']
  .map(file => fs.readFileSync(path.join(process.cwd(), 'src/renderer', file), 'utf8')).join('\n');
document.head.append(rendererStyleSheet);

let root: Root;
const onClose = vi.fn();
const files: FileDescriptor[] = ['image', 'video'].map((kind, index) => ({
  path: `/media/${index}.jpg`, name: `${index}.jpg`, stem: `${index}`, extension: 'JPG', kind: kind as FileDescriptor['kind'], size: 10, mtimeMs: 1, identity: { size: 10, mtimeMs: 1, ino: index, dev: 1 },
}));
async function click(label: string) {
  const element = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(element).not.toBeNull();
  await act(async () => { element!.focus(); element!.click(); });
}
async function clickMoreAction(label: string) {
  if (!document.querySelector('.preview-actions-menu')) await click('更多操作');
  await click(label);
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onClose.mockClear();
  window.localStorage.removeItem('photography.preview.showInspector');
  window.localStorage.removeItem('photography.importPreview.showInspector');
  window.photography = {
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (path) => ({ path, summary: [], fields: [{ label: '相机', group: 'EXIF', value: 'Camera' }], source: 'filesystem' })),
    copyPath: vi.fn().mockResolvedValue(undefined),
    openPath: vi.fn().mockResolvedValue('无法打开'),
    listOpenApplications: vi.fn().mockResolvedValue({ applications: [], defaultApplicationId: null }),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<MediaPreview files={files} initialPath={files[0].path} onClose={onClose} />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('紧凑预览缩放、旋转、切换和文件操作针对当前文件', async () => {
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
  expect(document.querySelector('.compare-preview__panel.is-compact')).not.toBeNull();
  expect(document.querySelector('.lightbox-arrow')).toBeNull();
  expect(document.querySelector('.filmstrip')).toBeNull();
  expect(getComputedStyle(document.querySelector('.compare-preview__canvas')!).padding).toBe('0px');
  const canvas = document.querySelector('.compare-preview__canvas')!;
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('112%');
  await click('顺时针旋转 90°');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  await click('下一项');
  expect(document.querySelector('.compare-preview__zoom-readout')).toBeNull();
  expect(document.querySelector('[aria-label="播放视频"]')).not.toBeNull();
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('/media/1.jpg');
  await click('显示元数据');
  await click('全部元数据');
  expect(document.querySelector('.preview-inspector .metadata-list')?.textContent).toContain('Camera');
  await clickMoreAction('复制路径');
  expect(window.photography.copyPath).toHaveBeenCalledWith(files[1].path);
  await clickMoreAction('用默认应用打开');
  expect(document.body.textContent).toContain('无法打开');
});

test('水平滚动不改变图片缩放，垂直滚动继续缩放', async () => {
  const canvas = document.querySelector('.compare-preview__canvas')!;
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 80, deltaY: 0, bubbles: true })));
  expect(Number(document.querySelector<HTMLElement>('.compare-preview__zoom-readout')?.dataset.scale)).toBeCloseTo(1, 2);
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('112%');
});

test('滚轮围绕鼠标位置缩放并阻止默认滚动，触控板小位移不会突然放大 12%', async () => {
  const canvas = document.querySelector<HTMLElement>('.compare-preview__canvas')!;
  canvas.getBoundingClientRect = () => ({ x: 100, y: 50, left: 100, top: 50, width: 800, height: 600, right: 900, bottom: 650, toJSON() {} });
  const wheel = new WheelEvent('wheel', { deltaY: -100, clientX: 700, clientY: 200, bubbles: true, cancelable: true });
  await act(async () => canvas.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(true);
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('translate3d(-24');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toMatch(/, 18(?:\.|px)/u);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '0' })));
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true })));
  expect(Number(document.querySelector<HTMLElement>('.compare-preview__zoom-readout')?.dataset.scale)).toBeCloseTo(1, 2);
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).not.toContain('scale(1.12)');
});

test('滚轮的行单位与像素单位等价，到达缩放边界后不继续漂移', async () => {
  const canvas = document.querySelector('.compare-preview__canvas')!;
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -6.25, deltaMode: 1, bubbles: true })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('112%');
  for (let i = 0; i < 30; i++) await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' })));
  const before = document.querySelector('.compare-preview__media')?.getAttribute('style');
  await act(async () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 100, bubbles: true })));
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toBe(before);
});

test('失去指针捕获后停止拖动，不会继续跟随鼠标移动', async () => {
  const canvas = document.querySelector<HTMLElement>('.compare-preview__canvas')!;
  Object.assign(canvas, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  const pointer = (type: string, x: number) => Object.assign(new Event(type, { bubbles: true }), { button: 0, pointerId: 1, clientX: x, clientY: 0 });
  await act(async () => canvas.dispatchEvent(pointer('pointerdown', 10)));
  expect(canvas.classList.contains('is-dragging')).toBe(true);
  await act(async () => canvas.dispatchEvent(pointer('lostpointercapture', 10)));
  expect(canvas.classList.contains('is-dragging')).toBe(false);
  const before = document.querySelector('.compare-preview__media')?.getAttribute('style');
  await act(async () => canvas.dispatchEvent(pointer('pointermove', 30)));
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toBe(before);
});

test('图片可用加减键缩放并受限于 25%～800%，单按钮可在 100% 与适应窗口间切换', async () => {
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toBe('适应窗口');
  expect(document.querySelector('.preview-readouts')?.textContent?.match(/100%/gu)).toHaveLength(1);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('112%');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' })));
  expect(Number(document.querySelector<HTMLElement>('.compare-preview__zoom-readout')?.dataset.scale)).toBeCloseTo(1, 2);
  for (let i = 0; i < 30; i++) await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('800%');
  for (let i = 0; i < 40; i++) await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' })));
  expect(document.querySelector('.compare-preview__zoom-readout')?.textContent).toContain('25%');
  const fitToggle = [...document.querySelectorAll<HTMLButtonElement>('.single-file-preview__zoom-controls button')].find(b => b.textContent === '适应窗口')!;
  await act(async () => fitToggle.click());
  expect(Number(document.querySelector<HTMLElement>('.compare-preview__zoom-readout')?.dataset.scale)).toBeCloseTo(1, 2);
});

test('组合键及正在编辑的控件不会旋转图片、缩放或切换素材', async () => {
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', metaKey: true })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true })));
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(0deg)');
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[0].path);
  const input = document.createElement('input'); document.querySelector('.file-preview-dialog')!.append(input);
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[0].path);
});

test('复制路径给出成功反馈，Esc 只收起更多菜单不关闭预览，切换文件后恢复状态', async () => {
  await clickMoreAction('复制路径');
  expect(document.querySelector('button[aria-label="已复制路径"]')).not.toBeNull();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('.preview-actions-menu')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('更多操作');
  await click('下一项');
  await click('更多操作');
  expect(document.querySelector('button[aria-label="复制路径"]')).not.toBeNull();
});

test('双击在适应与原图之间切换，旋转保留缩放，收起检查器回到入口', async () => {
  window.photography.openOriginal=vi.fn().mockResolvedValue('photo-original://test');
  window.photography.releaseOriginal=vi.fn().mockResolvedValue(undefined);
  const canvas=document.querySelector('.compare-preview__canvas')!;
  await act(async()=>canvas.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  expect(window.photography.openOriginal).toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' })));
  await click('顺时针旋转 90°');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('scale(1.12)');
  expect(document.querySelector('.compare-preview__media')?.className).toContain('--actual');
  await act(async()=>canvas.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
  expect(document.querySelector('.compare-preview__media')?.className).toContain('--fit');
  await click('显示元数据');
  await click('收起元数据');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('显示元数据');
});

test('后台重排列表时继续预览同一文件并保留视图，导航使用新顺序', async () => {
  await click('顺时针旋转 90°');
  await act(async () => root.render(<MediaPreview files={[files[1], files[0]]} initialPath={files[0].path} onClose={onClose} />));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[0].path);
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  expect(document.querySelector<HTMLButtonElement>('button[aria-label="下一项"]')?.disabled).toBe(true);
  await click('上一项');
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[1].path);
});

test('筛掉前面的文件不会让当前预览消失或切换到别的素材', async () => {
  await click('下一项');
  await act(async () => root.render(<MediaPreview files={[files[1]]} initialPath={files[0].path} onClose={onClose} />));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[1].path);
  expect(document.querySelector<HTMLButtonElement>('button[aria-label="上一项"]')?.disabled).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});

test.each([{ remaining: [] }, { remaining: [files[1]] }])('当前文件离开列表时关闭预览并释放父页面状态', async ({ remaining }) => {
  await act(async () => root.render(<MediaPreview files={remaining} initialPath={files[0].path} onClose={onClose} />));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
  await act(async () => root.render(<MediaPreview files={[...remaining]} initialPath={files[0].path} onClose={onClose} />));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('复制路径或定位文件失败时在预览里显示原因', async () => {
  vi.mocked(window.photography.copyPath).mockRejectedValueOnce(new Error('剪贴板不可用'));
  await clickMoreAction('复制路径');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('复制路径失败：剪贴板不可用');
  window.photography.showInFolder = vi.fn().mockRejectedValueOnce(new Error('文件已经移走'));
  await clickMoreAction('在文件管理器中显示');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('无法定位文件：文件已经移走');
});

test('应用选择弹层的快捷键不会切换文件或关闭底层预览', async () => {
  await clickMoreAction('选择打开应用');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索应用');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('/media/0.jpg');
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('.open-with-overlay')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('更多操作');
});

test('右侧元数据栏可收起，再展开时保留完整内容', async () => {
  expect(document.querySelector('aside[aria-label="元数据"]')).toBeNull();
  await click('显示元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')).not.toBeNull();
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<MediaPreview files={files} initialPath={files[1].path} onClose={onClose} />));
  expect(document.querySelector('aside[aria-label="元数据"]')).not.toBeNull();
  await click('收起元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')).toBeNull();
  await click('显示元数据');
  await click('全部元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Camera');
});

test('连续查看保留全部元数据模式，换图清空字段搜索', async () => {
  await click('显示元数据');
  await click('全部元数据');
  const input=document.querySelector<HTMLInputElement>('[aria-label="搜索当前文件元数据"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Camera');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await click('下一项');
  expect(document.querySelector('[aria-label="全部元数据"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector<HTMLInputElement>('[aria-label="搜索当前文件元数据"]')?.value).toBe('');
});

test('万张目录只渲染视口附近的胶片，跳转仍能显示当前项', async () => {
  const many = Array.from({ length: 10_000 }, (_, i) => ({ ...files[0], path: `/large/${i}.jpg`, name: `${i}.jpg` }));
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  vi.mocked(window.photography.getThumbnail).mockClear();
  await act(async () => root.render(<MediaPreview files={many} initialPath={many[5000].path} onClose={onClose} />));
  expect(document.querySelector('.filmstrip')).toBeNull();
  await click('显示胶片栏');
  expect(document.querySelectorAll('.filmstrip button').length).toBeLessThan(40);
  expect(document.querySelector('.filmstrip .is-active')?.getAttribute('title')).toBe('5000.jpg');
  expect(vi.mocked(window.photography.getThumbnail).mock.calls.length).toBeLessThan(40);
  await click('下一项');
  expect(document.querySelector('.filmstrip .is-active')?.getAttribute('title')).toBe('5001.jpg');
  expect(document.querySelectorAll('.filmstrip button[tabindex="0"]')).toHaveLength(1);
  document.querySelector<HTMLButtonElement>('.filmstrip .is-active')!.focus();
  for (let n = 0; n < 15; n++) {
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  }
  expect(document.activeElement?.getAttribute('title')).toBe('5016.jpg');
  expect(document.activeElement).toBe(document.querySelector('.filmstrip .is-active'));
  await click('隐藏胶片栏');
  expect(document.querySelector('.filmstrip')).toBeNull();
});

test('连续换片时焦点停留在同一个导航操作，抵达末项后不会误触关闭', async () => {
  const sequence = [0, 1, 2].map(index => ({
    ...files[0], path: `/media/${index}.jpg`, name: `${index}.jpg`,
  }));
  await act(async () => root.render(<MediaPreview files={sequence} initialPath={sequence[0].path} onClose={onClose} />));
  await click('下一项');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('下一项');
  await click('下一项');
  expect(document.activeElement).toBe(document.querySelector('.file-preview__position'));
  expect(document.activeElement?.textContent).toBe('3 / 3');
  await click('上一项');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('上一项');
  expect(onClose).not.toHaveBeenCalled();
});

test('旧照片的复制失败和外部打开回包不会在新文件或快速折返后闪现', async () => {
  let failCopy!: (cause: Error) => void;
  vi.mocked(window.photography.copyPath).mockReturnValueOnce(new Promise((_, reject) => { failCopy = reject; }));
  await clickMoreAction('复制路径');
  await click('下一项');
  await act(async () => failCopy(new Error('旧照片的复制请求')));
  expect(document.body.textContent).not.toContain('旧照片的复制请求');
  let finishOpen!: (message: string) => void;
  vi.mocked(window.photography.openPath).mockReturnValueOnce(new Promise(resolve => { finishOpen = resolve; }));
  await clickMoreAction('用默认应用打开');
  await click('上一项');
  await click('下一项');
  await act(async () => finishOpen('已经离开的播放请求'));
  expect(document.body.textContent).not.toContain('已经离开的播放请求');
});
