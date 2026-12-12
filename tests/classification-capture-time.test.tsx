/** @vitest-environment jsdom */
import type { CaptureTime } from '../src/shared/capture-time';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationPurposeEditor } from '../src/renderer/components/ClassificationPurposeEditor';
import { DEFAULT_PURPOSE_CONFIG } from '../src/shared/classification-purpose';
import type { BrowserFile, MediaMetadata, PhotographyApi } from '../src/shared/contracts';

let root: Root;
const files: BrowserFile[] = [1, 2, 3].map((index) => ({
  path: `/media/mixed/${index}.JPG`, name: `${index}.JPG`, stem: String(index), extension: 'JPG', kind: 'image',
  size: 1, mtimeMs: index, identity: { size: 1, mtimeMs: index, ino: index, dev: 1 }, sidecars: [],
}));
const metadata = (filePath: string, time?: string): MediaMetadata => ({
  path: filePath, source: 'exiv2', summary: time ? [{ group: '拍摄', label: '拍摄时间', value: time }] : [], fields: [],
});
const warning = (filePath: string): MediaMetadata => ({ ...metadata(filePath), warning: '元数据工具暂不可用' });
const retryButton = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
  .find((item) => item.textContent?.includes('重试未读取的拍摄时间'));
const names = () => [...document.querySelectorAll<HTMLInputElement>('.purpose-file-card input')]
  .map((item) => item.getAttribute('aria-label'));
async function changeSort(value: string) {
  await act(async () => {
    const select = document.querySelector<HTMLSelectElement>('[aria-label="文件排序"]')!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function render(directory = '/media/mixed', cache = new Map<string, CaptureTime | null>()) {
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory={directory}
    selectedFolders={new Set([directory])} sidecarExtensions={[]} assignments={[]} groups={[]}
    config={DEFAULT_PURPOSE_CONFIG} onAssignments={vi.fn()} onGroups={vi.fn()} captureTimeCache={cache} />));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue({ files, warnings: [], sidecarCount: 0, directories: [] }),
    getMetadata: vi.fn().mockImplementation(async (filePath) => metadata(filePath, '2026:09:17 12:00:01')),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

test.each(['warning', 'rejection'] as const)('capture sorting distinguishes %s from a successfully read file without capture time', async (kind) => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    if (filePath === files[0].path) {
      if (kind === 'rejection') throw new Error('读取失败');
      return warning(filePath);
    }
    return metadata(filePath);
  });
  const cache = new Map<string, CaptureTime | null>();
  await render('/media/mixed', cache); await changeSort('capture');
  expect(document.querySelector('[aria-label="选择文件 1.JPG"]')?.closest('.purpose-file-card')?.textContent).toContain('拍摄时间读取失败');
  expect(document.querySelector('[aria-label="选择文件 2.JPG"]')?.closest('.purpose-file-card')?.textContent).toContain('无拍摄时间');
  expect(retryButton()).toBeTruthy();
  expect(document.querySelector('[role="status"]')?.textContent).toContain(kind === 'warning' ? '元数据工具暂不可用' : '读取失败');
  expect(cache.size).toBe(2);
});

test('retry reads only failed files, keeps selection, and applies recovered capture order together', async () => {
  let recovered = false;
  let resolveRetry!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    if (filePath === files[0].path) {
      if (!recovered) return warning(filePath);
      return new Promise<MediaMetadata>((resolve) => { resolveRetry = resolve; });
    }
    return metadata(filePath, filePath === files[1].path ? '2026:09:17 12:00:02' : '2026:09:17 12:00:01');
  });
  await render(); await changeSort('capture');
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="选择文件 2.JPG"]')!.click());
  expect(names()).toEqual(['选择文件 2.JPG', '选择文件 3.JPG', '选择文件 1.JPG']);
  recovered = true;
  expect(retryButton()).toBeTruthy();
  await act(async () => retryButton()!.click());
  expect(retryButton()!.disabled).toBe(true);
  expect(document.body.textContent).toContain('拍摄时间读取失败');
  expect(names()).toEqual(['选择文件 2.JPG', '选择文件 3.JPG', '选择文件 1.JPG']);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(4);
  await act(async () => resolveRetry(metadata(files[0].path, '2026:09:17 12:00:03')));
  expect(names()).toEqual(['选择文件 1.JPG', '选择文件 2.JPG', '选择文件 3.JPG']);
  expect(document.querySelector<HTMLInputElement>('[aria-label="选择文件 2.JPG"]')!.checked).toBe(true);
  expect(retryButton()).toBeUndefined();
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="选择文件 1.JPG"]')!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  expect([...document.querySelectorAll<HTMLInputElement>('.purpose-file-card input')].filter((item) => item.checked)
    .map((item) => item.getAttribute('aria-label'))).toEqual(['选择文件 1.JPG', '选择文件 2.JPG']);
});

test('failed capture reads are retried when the list is reopened while successful missing times are cached', async () => {
  const cache = new Map<string, CaptureTime | null>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[0].path ? warning(filePath) : metadata(filePath));
  await render('/media/mixed', cache); await changeSort('capture');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
  await act(async () => root.render(null));
  vi.mocked(window.photography.getMetadata).mockResolvedValue(metadata(files[0].path, '2026:09:17 12:00:03'));
  await render('/media/mixed', cache); await changeSort('capture');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(4);
  expect(document.body.textContent).not.toContain('拍摄时间读取失败');
});

test('a late retry from the previous directory cannot change the new directory or cache', async () => {
  const cache = new Map<string, CaptureTime | null>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[0].path ? warning(filePath) : metadata(filePath));
  await render('/media/mixed', cache); await changeSort('capture');
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => retryButton()!.click());
  const other = { ...files[0], path: '/media/other/other.JPG', name: 'other.JPG' };
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/other', files: [other], warnings: [], sidecarCount: 0, directories: [] });
  vi.mocked(window.photography.getMetadata).mockResolvedValue(metadata(other.path, '2026:09:17 12:00:04'));
  await render('/media/other', cache);
  const cached = [...cache];
  await act(async () => finish(metadata(files[0].path, '2026:09:17 12:00:03')));
  expect(names()).toEqual(['选择文件 other.JPG']);
  expect(document.querySelector('.purpose-file-card')?.textContent).toContain('12:00:04');
  expect(document.body.textContent).not.toContain('拍摄时间读取失败');
  expect([...cache]).toEqual(cached);
});

test('a repeated retry failure keeps its reason and can be retried again', async () => {
  const cache = new Map<string, CaptureTime | null>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[0].path ? warning(filePath) : metadata(filePath));
  await render('/media/mixed', cache); await changeSort('capture');
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('介质暂时不可读'));
  await act(async () => retryButton()!.click());
  expect(retryButton()?.disabled).toBe(false);
  expect(document.querySelector('[aria-label="选择文件 1.JPG"]')?.closest('.purpose-file-card')?.querySelector('small[title="介质暂时不可读"]')).toBeTruthy();
  expect(cache.size).toBe(2);
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(metadata(files[0].path, '2026:09:17 12:00:03'));
  await act(async () => retryButton()!.click());
  expect(retryButton()).toBeUndefined(); expect(cache.size).toBe(3);
});

test('capture cache expires when ctime changes even if inode, size and mtime are unchanged', async () => {
  const cache = new Map<string, CaptureTime | null>();
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', files: [{ ...files[0], ctimeMs: 1 }], warnings: [], sidecarCount: 0, directories: [] });
  await render('/media/mixed', cache); await changeSort('capture');
  await act(async () => root.render(null));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', files: [{ ...files[0], ctimeMs: 2 }], warnings: [], sidecarCount: 0, directories: [] });
  vi.mocked(window.photography.getMetadata).mockResolvedValue(metadata(files[0].path, '2026:09:17 12:00:03'));
  await render('/media/mixed', cache); await changeSort('capture');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
  expect(document.querySelector('.purpose-file-card')?.textContent).toContain('12:00:03');
});

test('retry limits concurrent reads and switching sort cancels queued work and late results', async () => {
  const manyFiles = Array.from({ length: 6 }, (_, index) => ({ ...files[0], path: `/media/mixed/${index + 1}.JPG`, name: `${index + 1}.JPG` }));
  const cache = new Map<string, CaptureTime | null>();
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', files: manyFiles, warnings: [], sidecarCount: 0, directories: [] });
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => warning(filePath));
  await render('/media/mixed', cache); await changeSort('capture');
  const pending: Array<{ filePath: string; finish: (value: MediaMetadata) => void }> = [];
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => new Promise((finish) => { pending.push({ filePath, finish }); }));
  await act(async () => retryButton()!.click());
  expect(pending).toHaveLength(4);
  await act(async () => pending[0].finish(metadata(pending[0].filePath, '2026:09:17 12:00:03')));
  expect(pending).toHaveLength(5);
  await changeSort('name');
  await act(async () => pending.slice(1).forEach(({ filePath, finish }) => finish(metadata(filePath, '2026:09:17 12:00:03'))));
  expect(pending).toHaveLength(5);
  expect(cache.size).toBe(1);
  expect(retryButton()).toBeUndefined();
  expect(names()).toEqual(manyFiles.toReversed().map((file) => `选择文件 ${file.name}`));
});

test('retry keeps the current page and selection when the recovered time changes page membership', async () => {
  const manyFiles = Array.from({ length: 61 }, (_, index) => ({ ...files[0], path: `/media/mixed/${index + 1}.JPG`, name: `${index + 1}.JPG` }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', files: manyFiles, warnings: [], sidecarCount: 0, directories: [] });
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[0].path ? warning(filePath) : metadata(filePath, '2026:09:17 12:00:01'));
  await render(); await changeSort('capture');
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === text)!;
  const gallery = document.querySelector<HTMLDetailsElement>('.purpose-files')!;
  gallery.scrollTop = 540;
  await act(async () => button('下一页').click());
  expect(gallery.scrollTop).toBe(0);
  expect(names()).toEqual(['选择文件 1.JPG']);
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="选择文件 1.JPG"]')!.click());
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(metadata(files[0].path, '2026:09:17 12:00:03'));
  await act(async () => retryButton()!.click());
  expect(document.body.textContent).toContain('2 / 2');
  expect(names()).toEqual(['选择文件 2.JPG']);
  await act(async () => button('上一页').click());
  expect(document.querySelector<HTMLInputElement>('[aria-label="选择文件 1.JPG"]')?.checked).toBe(true);
});

test('a degraded retry retains an available capture time until a successful read replaces it', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[0].path
    ? { ...metadata(filePath, '2026:09:17 12:00:03'), warning: '部分字段读取失败' } : metadata(filePath));
  await render(); await changeSort('capture');
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(warning(files[0].path));
  await act(async () => retryButton()!.click());
  expect(document.querySelector('[aria-label="选择文件 1.JPG"]')?.closest('.purpose-file-card')?.textContent).toContain('12:00:03');
  expect(retryButton()?.disabled).toBe(false);
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(metadata(files[0].path));
  await act(async () => retryButton()!.click());
  expect(document.querySelector('[aria-label="选择文件 1.JPG"]')?.closest('.purpose-file-card')?.textContent).toContain('无拍摄时间');
  expect(retryButton()).toBeUndefined();
});

test('classification capture sorting shares strict EXIF parsing with subsecond and timezone support', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => ({ ...metadata(path), fields: Object.entries({
    'Exif.Photo.DateTimeOriginal': '2026:11:06 12:00:00',
    'Exif.Photo.SubSecTimeOriginal': path === files[0].path ? '900' : '100',
    'Exif.Photo.OffsetTimeOriginal': path === files[2].path ? '+09:00' : '+08:00',
  }).map(([label, value]) => ({ group: 'Exif', label, value })) }));
  await render(); await changeSort('capture');
  expect(names()).toEqual(['选择文件 1.JPG', '选择文件 2.JPG', '选择文件 3.JPG']);
});
