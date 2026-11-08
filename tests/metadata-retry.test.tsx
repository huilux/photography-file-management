/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SingleFilePreview } from '../src/renderer/components/SingleFilePreview';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, MediaMetadata, PhotographyApi } from '../src/shared/contracts';

const preferences = { browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences;
const files: BrowserFile[] = ['one.jpg', 'two.jpg', 'three.jpg'].map((name, index) => ({
  path: `/photos/${name}`, name, stem: name.slice(0, -4), extension: 'JPG', kind: 'image', size: 10, mtimeMs: 1, sidecars: [],
  identity: { size: 10, mtimeMs: 1, ino: index + 1, dev: 1 },
}));
const details = (filePath: string, value = 'Lumix S5'): MediaMetadata => ({ path: filePath, source: 'exiv2', summary: [{ group: '拍摄', label: '相机', value }], fields: [] });
const warning = (filePath: string): MediaMetadata => ({ path: filePath, source: 'filesystem', summary: [], fields: [], warning: '元数据工具暂不可用' });
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.localStorage.setItem('photography.preview.showInspector', 'true');
  window.photography = {
    getMetadata: vi.fn().mockImplementation(async (filePath) => details(filePath)),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files, sidecarCount: 0, directories: [], warnings: [] }),
    updatePreferences: vi.fn().mockResolvedValue(preferences),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); window.localStorage.clear(); });
async function clickText(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === text);
  expect(button, `缺少按钮 ${text}`).toBeDefined();
  await act(async () => button!.click());
}
async function query(value: string) {
  const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function select(name: string) {
  const card = [...document.querySelectorAll<HTMLButtonElement>('.media-card')].find((item) => item.querySelector('strong')?.textContent === name);
  expect(card).toBeDefined();
  await act(async () => card!.click());
}

async function refreshMetadata() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label="刷新元数据"]');
  expect(button, '成功读取后应提供刷新元数据入口').not.toBeNull();
  await act(async () => button!.click());
}

test('快速预览成功读取后可刷新元数据，保留已有字段和旋转并禁用重复刷新', async () => {
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="顺时针旋转 90°"]')!.click());
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await refreshMetadata();
  expect(document.querySelector<HTMLButtonElement>('[aria-label="刷新元数据"]')?.disabled).toBe(true);
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Lumix S5');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  await act(async () => finish(details(files[0].path, 'Lumix S9')));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Lumix S9');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('Lumix S5');
  expect(document.querySelector<HTMLButtonElement>('[aria-label="刷新元数据"]')?.disabled).toBe(false);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});

test('浏览检查器刷新成功元数据时绕过当前素材的成功缓存并保留其他素材缓存', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await select('two.jpg'); await select('one.jpg');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  await refreshMetadata();
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S9');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  await select('two.jpg'); await select('one.jpg');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S9');
});

test.each(['success', 'failure'] as const)('大图刷新 %s 后返回浏览时同步新信息或失败状态', async (result) => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  if (result === 'success') vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  else vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('本次刷新失败'));
  const refresh = document.querySelector<HTMLButtonElement>('.file-preview-dialog [aria-label="刷新元数据"]');
  expect(refresh).not.toBeNull();
  await act(async () => refresh!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!.click());
  expect(document.querySelector('.media-inspector')?.textContent).toContain(result === 'success' ? 'Lumix S9' : '本次刷新失败');
  if (result === 'failure') expect(document.querySelector('.media-inspector')?.textContent).toContain('保留上次读取的信息');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
});

test('大图的新读取结果不能被较早的浏览检查器请求覆盖或重新写入缓存', async () => {
  let finishOld!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  await act(async () => document.querySelector<HTMLButtonElement>('.file-preview-dialog [aria-label="刷新元数据"]')!.click());
  await act(async () => finishOld(details(files[0].path, '过期相机')));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!.click());
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S9');
  expect(document.querySelector('.media-inspector')?.textContent).not.toContain('过期相机');
  await select('two.jpg'); await select('one.jpg');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S9');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(4);
});

test('后台拍摄时间排序等待的旧请求也采用大图刷新后的最新时间', async () => {
  let finishOld!: (value: MediaMetadata) => void;
  let finishRefresh!: (value: MediaMetadata) => void;
  const old = new Promise<MediaMetadata>((resolve) => { finishOld = resolve; });
  const refreshed = new Promise<MediaMetadata>((resolve) => { finishRefresh = resolve; });
  let oneReads = 0;
  const capture = (filePath: string, second: string): MediaMetadata => ({ path: filePath, source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '拍摄时间', value: `2026:09:17 12:00:${second}` }] });
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => {
    if (filePath === files[0].path) {
      oneReads += 1;
      if (oneReads === 1) return old;
      if (oneReads === 3) return refreshed;
    }
    return Promise.resolve(capture(filePath, filePath === files[0].path ? '00' : filePath === files[1].path ? '02' : '01'));
  });
  const sorted = { ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' as const } };
  await act(async () => root.render(<BrowserWorkspace preferences={sorted} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await act(async () => document.querySelector<HTMLButtonElement>('.file-preview-dialog [aria-label="刷新元数据"]')!.click());
  await act(async () => { finishOld(capture(files[0].path, '00')); finishRefresh(capture(files[0].path, '04')); });
  expect([...document.querySelectorAll('.media-card strong')].map((node) => node.textContent)).toEqual(['three.jpg', 'two.jpg', 'one.jpg']);
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(files[0].path);
  expect(document.querySelector('.file-preview__position')?.textContent).toBe('3 / 3');
});

test('大目录淘汰成功缓存后，旧在途读取仍保留刷新结果的筛选和拍摄时间', async () => {
  const main = { ...files[0], name: '000-main.jpg', path: '/photos/000-main.jpg' };
  const many = [main, ...Array.from({ length: 140 }, (_, index) => ({ ...files[1], name: `${index + 1}.jpg`, path: `/photos/${index + 1}.jpg` }))];
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/photos', parent: '/', files: many, warnings: [], sidecarCount: 0, directories: [] });
  let finishOld!: (value: MediaMetadata) => void; let releaseOthers!: () => void; let mainReads = 0;
  const old = new Promise<MediaMetadata>((resolve) => { finishOld = resolve; });
  const others = new Promise<void>((resolve) => { releaseOthers = resolve; });
  const capture = (filePath: string, second: string): MediaMetadata => ({ path: filePath, source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '拍摄时间', value: `2026:09:17 12:00:${second}` },
      { group: '拍摄', label: '相机', value: filePath === main.path ? 'Lumix' : 'Other' }] });
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => {
    if (filePath === main.path) return ++mainReads === 1 ? old : Promise.resolve(capture(filePath, '01'));
    if (many.slice(1, 4).some((file) => file.path === filePath)) return others.then(() => capture(filePath, '02'));
    return Promise.resolve(capture(filePath, '02'));
  });
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }} setPreferences={vi.fn()} />));
  await query('Lumix');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="全窗口预览"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.file-preview-dialog [aria-label="刷新元数据"]')!.click());
  await act(async () => releaseOthers());
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(143);
  await act(async () => finishOld(capture(main.path, '00')));
  expect(document.querySelector('.file-preview__position')?.textContent).toBe('1 / 1');
  expect(document.querySelector('.media-card.is-selected')?.textContent).not.toContain('无拍摄时间');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!.click());
  await query('');
  expect(document.querySelector('.media-card strong')?.textContent).toBe(main.name);
});

test('筛选旧请求与大图新结果同批完成时，匹配集合采用新结果', async () => {
  let finishOld!: (value: MediaMetadata) => void; let finishRefresh!: (value: MediaMetadata) => void; let oneReads = 0;
  const old = new Promise<MediaMetadata>((resolve) => { finishOld = resolve; });
  const refreshed = new Promise<MediaMetadata>((resolve) => { finishRefresh = resolve; });
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => {
    if (filePath === files[0].path) {
      oneReads += 1;
      if (oneReads === 1) return old;
      if (oneReads === 3) return refreshed;
    }
    return Promise.resolve(details(filePath));
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await query('Lumix');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="全窗口预览"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.file-preview-dialog [aria-label="刷新元数据"]')!.click());
  await act(async () => { finishOld(details(files[0].path)); finishRefresh(details(files[0].path, 'Fuji')); });
  expect(Boolean(document.querySelector('.file-preview-dialog'))).toBe(false);
  expect([...document.querySelectorAll('.media-card strong')].map((node) => node.textContent)).toEqual(['three.jpg', 'two.jpg']);
});

test.each(['rejection', 'warning'])('快速预览可重试 %s，读取期间保留视图并禁用重复请求', async (kind) => {
  if (kind === 'rejection') vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('文件暂不可读'));
  else vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(warning(files[0].path));
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="顺时针旋转 90°"]')!.click());
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await clickText('重试读取元数据');
  const retry = document.querySelector<HTMLButtonElement>('button[aria-label="重试读取元数据"]');
  expect(retry?.disabled).toBe(true);
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  await act(async () => finish(details(files[0].path)));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Lumix S5');
  expect(document.querySelector('button[aria-label="重试读取元数据"]')).toBeNull();
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});

test('旧文件的重试完成后不能覆盖新文件的元数据', async () => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(warning(files[0].path));
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await clickText('重试读取元数据');
  await act(async () => root.render(<SingleFilePreview file={files[1]} compact />));
  await act(async () => finish(details(files[0].path, '旧相机')));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('two.jpg');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('旧相机');
});

test('预览重试请求异常后保留上次可用字段并说明其来源，仍可再次重试', async () => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({
    ...details(files[0].path), fields: [{ group: 'EXIF', label: '快门', value: '1/100' }], warning: '部分字段读取失败',
  });
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="顺时针旋转 90°"]')!.click());
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('文件暂时不可读'));
  await clickText('重试读取元数据');
  const panel = document.querySelector('aside[aria-label="元数据"]');
  expect(panel?.textContent).toContain('Lumix S5');
  await clickText('全部元数据');
  expect(panel?.textContent).toContain('1/100');
  expect(panel?.textContent).toContain('保留上次读取的信息');
  expect(panel?.textContent).toContain('文件暂时不可读');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  expect(document.querySelector<HTMLButtonElement>('button[aria-label="重试读取元数据"]')?.disabled).toBe(false);
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  await clickText('重试读取元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('1/100');
  await clickText('概要');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Lumix S9');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('Lumix S5');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('1/100');
  expect(document.querySelector('button[aria-label="重试读取元数据"]')).toBeNull();
});

test('新文件首次读取失败时不能沿用上一文件的字段', async () => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, '上一文件相机'));
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('新文件无法读取'));
  await act(async () => root.render(<SingleFilePreview file={files[1]} compact />));
  const panel = document.querySelector('aside[aria-label="元数据"]');
  expect(panel?.textContent).toContain('新文件无法读取');
  expect(panel?.textContent).not.toContain('上一文件相机');
  expect(panel?.textContent).not.toContain('保留上次读取的信息');
});

test('浏览检查器重试失败文件不刷新目录或清除选择', async () => {
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('文件暂不可读'));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.media-inspector')?.textContent).toContain('文件暂不可读');
  await clickText('重试读取元数据');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S5');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});

test.each(['异常', '降级'] as const)('浏览检查器再次读取%s后仍显示上次可用字段，成功重试会替换旧信息', async (kind) => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({ ...details(files[0].path), warning: '部分字段读取失败' });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  if (kind === '异常') vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('介质暂时不可读'));
  else vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({ ...warning(files[0].path), warning: '介质暂时不可读' });
  await clickText('重试读取元数据');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S5');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('介质暂时不可读');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('保留上次读取的信息');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  await clickText('重试读取元数据');
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S9');
  expect(document.querySelector('.media-inspector')?.textContent).not.toContain('Lumix S5');
  expect(document.querySelector('button[aria-label="重试读取元数据"]')).toBeNull();
});

test('降级响应保留尚未重新读到的字段，并优先使用本次读到的值', async () => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({
    ...details(files[0].path), warning: '部分字段读取失败',
    summary: [...details(files[0].path).summary, { group: '拍摄', label: 'ISO', value: '1600' }],
  });
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({ ...details(files[0].path, 'Lumix S9'), warning: '仍有字段无法读取' });
  await clickText('重试读取元数据');
  const panel = document.querySelector('aside[aria-label="元数据"]');
  expect(panel?.textContent).toContain('Lumix S9');
  expect(panel?.textContent).not.toContain('Lumix S5');
  expect(panel?.textContent).toContain('1600');
  expect(panel?.textContent).toContain('保留上次读取的信息');
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(details(files[0].path, 'Lumix S9'));
  await clickText('重试读取元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('1600');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('保留上次读取的信息');
});

test('带错误提示的元数据不会被当作成功缓存，重新选择会重新读取', async () => {
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(warning(files[0].path));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await select('two.jpg');
  await select('one.jpg');
  expect(vi.mocked(window.photography.getMetadata).mock.calls.filter(([filePath]) => filePath === files[0].path)).toHaveLength(2);
  expect(document.querySelector('.media-inspector')?.textContent).toContain('Lumix S5');
  expect(document.querySelector('.media-inspector')?.textContent).not.toContain('元数据工具暂不可用');
});

test('目录筛选仅重试读取不完整的文件，更新匹配结果和失败数量', async () => {
  const attempts = new Map<string, number>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    const attempt = (attempts.get(filePath) ?? 0) + 1; attempts.set(filePath, attempt);
    if (attempt === 1 && filePath === files[1].path) return warning(filePath);
    if (attempt === 1 && filePath === files[2].path) throw new Error('断开连接');
    return details(filePath);
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await query('Lumix');
  expect(document.body.textContent).toContain('2 个文件的元数据未能完整读取');
  expect(document.querySelectorAll('.media-card')).toHaveLength(1);
  await clickText('重试未完整读取的元数据');
  expect(document.querySelectorAll('.media-card')).toHaveLength(3);
  expect(document.body.textContent).not.toContain('个文件的元数据未能完整读取');
  expect(attempts.get(files[0].path)).toBe(1);
  expect(attempts.get(files[1].path)).toBe(2);
  expect(attempts.get(files[2].path)).toBe(2);
});

test('重试目录元数据后修正此前缺失的拍摄时间排序', async () => {
  const attempts = new Map<string, number>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    const attempt = (attempts.get(filePath) ?? 0) + 1; attempts.set(filePath, attempt);
    if (filePath === files[0].path && attempt <= 2) return warning(filePath);
    const result = details(filePath);
    result.summary.push({ group: '拍摄', label: '拍摄时间', value: filePath === files[0].path ? '2026:01:01 00:00:00' : '2026:01:02 00:00:00' });
    return result;
  });
  const sorted = { ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' as const } };
  await act(async () => root.render(<BrowserWorkspace preferences={sorted} setPreferences={vi.fn()} />));
  await query('Lumix');
  expect(document.body.textContent).toContain('1 个文件的元数据未能完整读取');
  await clickText('重试未完整读取的元数据');
  expect([...document.querySelectorAll('.media-card strong')].map((item) => item.textContent)[0]).toBe('one.jpg');
  expect(document.querySelector('.media-card')?.textContent).not.toContain('无拍摄时间');
});

test('清除查询后旧的失败项重试不能提交筛选结果', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => filePath === files[1].path ? warning(filePath) : details(filePath));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await query('Lumix');
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await clickText('重试未完整读取的元数据');
  expect(document.body.textContent).toContain('0 / 1');
  await query('');
  await act(async () => finish(details(files[1].path)));
  expect(document.querySelectorAll('.media-card')).toHaveLength(3);
  expect(document.body.textContent).not.toContain('正在按元数据筛选');
  expect(document.body.textContent).not.toContain('个文件的元数据未能完整读取');
});

test('换图释放旧读取，显式重试强制读取，新文件恢复普通共享语义', async () => {
  window.photography.cancelMetadata = vi.fn().mockResolvedValue(undefined);
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(warning(files[0].path)).mockImplementationOnce(() => new Promise(() => undefined));
  await act(async () => root.render(<SingleFilePreview file={files[0]} compact />));
  await clickText('重试读取元数据');
  const retry = vi.mocked(window.photography.getMetadata).mock.calls.at(-1)!;
  expect(retry[2]).toBe(true);
  await act(async () => root.render(<SingleFilePreview file={files[1]} compact />));
  expect(window.photography.cancelMetadata).toHaveBeenCalledWith(retry[1]);
  expect(vi.mocked(window.photography.getMetadata).mock.calls.at(-1)![2]).toBe(false);
});

test('取消筛选只释放筛选消费者，检查器仍需的读取不中断，换图再释放最后消费者', async () => {
  window.photography.cancelMetadata = vi.fn().mockResolvedValue(undefined);
  vi.mocked(window.photography.getMetadata).mockImplementation(() => new Promise(() => undefined));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await query('Lumix');
  const calls = vi.mocked(window.photography.getMetadata).mock.calls;
  const selected = calls.find(([p]) => p === files[0].path)!;
  expect(calls.filter(([p]) => p === files[0].path)).toHaveLength(1);
  await query('');
  expect(window.photography.cancelMetadata).not.toHaveBeenCalledWith(selected[1]);
  for (const call of calls.filter(([p]) => p !== files[0].path)) expect(window.photography.cancelMetadata).toHaveBeenCalledWith(call[1]);
  await select(files[1].name);
  expect(window.photography.cancelMetadata).toHaveBeenCalledWith(selected[1]);
});

const captureRetryButton = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '重试未读取的拍摄时间');
async function captureSort(value = 'captureTime') {
  const select = document.querySelector<HTMLSelectElement>('[aria-label="排序字段"]')!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
}
const timed = (path: string, second = '01'): MediaMetadata => ({ ...details(path), summary: [{ group: '拍摄', label: '拍摄时间', value: `2026:11:06 12:00:${second}` }] });

test.each(['warning', 'rejection'] as const)('capture sort shows %s separately from a genuine missing time and retries only failures', async failure => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => {
    if (path === files[1].path) {
      if (failure === 'rejection') throw new Error('介质暂时不可读');
      return warning(path);
    }
    return path === files[0].path ? timed(path, '02') : details(path);
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await captureSort();
  const card = (name: string) => [...document.querySelectorAll('.media-card')].find(item => item.querySelector('strong')?.textContent === name)!;
  expect(card('two.jpg').textContent).toContain('拍摄时间读取失败');
  expect(card('three.jpg').textContent).toContain('无拍摄时间');
  expect(document.body.textContent).toContain(failure === 'rejection' ? '介质暂时不可读' : '元数据工具暂不可用');
  await captureSort('name'); await captureSort();
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { captureRetryButton()!.click(); captureRetryButton()!.click(); });
  expect(captureRetryButton()?.disabled).toBe(true);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(4);
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
  await act(async () => finish(timed(files[1].path, '00')));
  expect(captureRetryButton()).toBeUndefined();
  expect([...document.querySelectorAll('.media-card strong')].map(item => item.textContent)).toEqual(['two.jpg', 'one.jpg', 'three.jpg']);
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('one.jpg');
});

test('capture retry can fail again and a successful inspector refresh clears its warning', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => path === files[1].path ? warning(path) : timed(path));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />)); await captureSort();
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('再次失败'));
  await act(async () => captureRetryButton()!.click());
  expect(document.body.textContent).toContain('再次失败'); expect(captureRetryButton()?.disabled).toBe(false);
  await select('two.jpg');
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(timed(files[1].path));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-inspector [aria-label="重试读取元数据"]')!.click());
  expect(captureRetryButton()).toBeUndefined();
  expect(document.querySelector('.media-card.is-selected')?.textContent).not.toContain('拍摄时间读取失败');
});

test('capture retry uses four workers and switching sort drops late results and queued work', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ ...files[0], name: `${i}.jpg`, path: `/photos/${i}.jpg` }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/photos', files: many, sidecarCount: 0, directories: [], warnings: [] });
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => path === many[0].path ? timed(path) : warning(path));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />)); await captureSort();
  const pending: Array<{ path: string; finish: (value: MediaMetadata) => void }> = [];
  vi.mocked(window.photography.getMetadata).mockImplementation(path => new Promise(finish => pending.push({ path, finish })));
  await act(async () => captureRetryButton()!.click());
  expect(pending).toHaveLength(4);
  await captureSort('name');
  await act(async () => pending.forEach(({ path, finish }) => finish(timed(path, '02'))));
  expect(pending).toHaveLength(4);
  await captureSort();
  expect(document.body.textContent).toContain('6 个文件的拍摄时间读取失败');
  expect(captureRetryButton()?.disabled).toBe(false);
});

test('leaving a directory cancels capture retry without adding failures to the new directory', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => path === files[1].path ? warning(path) : timed(path));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />)); await captureSort();
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => captureRetryButton()!.click());
  window.photography.chooseDirectory = vi.fn().mockResolvedValue({ path: '/other' });
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/other', files: [], sidecarCount: 0, directories: [], warnings: [] });
  await clickText('更换浏览起点');
  await act(async () => finish(warning(files[1].path)));
  expect(captureRetryButton()).toBeUndefined();
  expect(document.body.textContent).not.toContain('拍摄时间读取失败');
});

test('a fresh filter read after cache eviction publishes capture failures at the batch boundary', async () => {
  const many = Array.from({ length: 140 }, (_, index) => ({ ...files[0], path: `/photos/${index}.jpg`, name: `${index}.jpg` }));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/photos', files: many, sidecarCount: 0, directories: [], warnings: [] });
  const reads = new Map<string, number>();
  vi.mocked(window.photography.getMetadata).mockImplementation(async path => {
    const count = (reads.get(path) ?? 0) + 1; reads.set(path, count);
    return path === many[1].path && count > 1 ? warning(path) : timed(path);
  });
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }} setPreferences={vi.fn()} />));
  expect(captureRetryButton()).toBeUndefined();
  await query('拍摄');
  expect(reads.get(many[1].path)).toBe(2);
  expect(document.body.textContent).toContain('1 个文件的拍摄时间读取失败');
  expect(captureRetryButton()).toBeTruthy();
});
