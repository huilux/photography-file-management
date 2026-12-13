/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import type { AppPreferences, BrowserFile, DirectoryListing, MediaMetadata, PhotographyApi } from '../src/shared/contracts';

const preferences = {
  browser: { root: '/photos', currentDirectory: '/photos', sortField: 'name', sortDirection: 'asc' },
  sidecarExtensions: [],
} as unknown as AppPreferences;

function file(name: string, directory = '/photos'): BrowserFile {
  return {
    path: `${directory}/${name}`, name, stem: name.slice(0, name.lastIndexOf('.')),
    extension: 'JPG', kind: 'image', size: 10, mtimeMs: 1, sidecars: [],
    identity: { size: 10, mtimeMs: 1, ino: 1, dev: 1 },
  };
}

function listing(directory: string, files: BrowserFile[] = [], children: string[] = []): DirectoryListing {
  return {
    directory,
    parent: directory === '/photos' ? '/' : '/photos',
    files,
    sidecarCount: 0, directories: children.map((name) => ({ name, path: `/photos/${name}` })),
    warnings: [],
  };
}

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  window.photography = {
    listDirectory: vi.fn().mockResolvedValue(listing('/photos', [file('a.jpg'), file('b.jpg')], ['one', 'two'])),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    getMetadata: vi.fn().mockImplementation(async (path) => ({ path, summary: [], fields: [], source: 'filesystem' })),
    updatePreferences: vi.fn().mockImplementation(async (patch) => ({
      ...preferences, browser: { ...preferences.browser, ...patch.browser },
    })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

function delayedMetadata() {
  const pending = new Map<string, { promise: Promise<MediaMetadata>; resolve: (value: MediaMetadata) => void }>();
  for (const name of ['a.jpg', 'b.jpg']) {
    let resolve!: (value: MediaMetadata) => void;
    const promise = new Promise<MediaMetadata>((finish) => { resolve = finish; });
    pending.set(`/photos/${name}`, { promise, resolve });
  }
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => pending.get(filePath)!.promise);
  return pending;
}

test('打开大图期间后台拍摄时间排序完成后仍保留当前照片和旋转', async () => {
  const pending = delayedMetadata();
  const capturePreferences = { ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' as const } };
  await act(async () => root.render(<BrowserWorkspace preferences={capturePreferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="顺时针旋转 90°"]')!.click());
  await act(async () => {
    for (const [filePath, { resolve }] of pending) resolve({ path: filePath, source: 'exiv2', fields: [],
      summary: [{ group: '拍摄', label: '拍摄时间', value: filePath.endsWith('a.jpg') ? '2026:09:17 12:00:03' : '2026:09:17 12:00:01' }] });
  });
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe('/photos/a.jpg');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('a.jpg');
  expect(document.querySelector<HTMLButtonElement>('[aria-label="下一项"]')?.disabled).toBe(true);
});

test('后台筛选移除当前预览后正常关闭，清除筛选不会自行重开大图', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => ({ path: filePath, source: 'exiv2', fields: [],
    summary: [{ group: '拍摄', label: '相机', value: 'Lumix' }], warning: filePath.endsWith('b.jpg') ? '部分字段无法读取' : undefined }));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('[aria-label="元数据筛选"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Lumix');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  let resolveB!: (value: MediaMetadata) => void;
  const readingB = new Promise<MediaMetadata>((resolve) => { resolveB = resolve; });
  vi.mocked(window.photography.getMetadata).mockImplementation((filePath) => filePath.endsWith('b.jpg') ? readingB
    : Promise.resolve({ path: filePath, source: 'exiv2', fields: [], summary: [] }));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="下一项"]')!.click());
  expect(document.querySelector('.file-preview-dialog')).not.toBeNull();
  await act(async () => resolveB({ path: '/photos/b.jpg', source: 'exiv2', fields: [], summary: [] }));
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="清除元数据筛选"]')!.click());
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
});

test('浏览空状态区分子文件夹、空目录和筛选无结果', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos', [], ['one']));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.body.textContent).toContain('当前目录没有直接素材，请从左侧选择子文件夹');

  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos'));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  expect(document.body.textContent).toContain('当前目录没有素材');

  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos', [file('a.jpg')]));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  const search = document.querySelector<HTMLInputElement>('input[placeholder="搜索当前目录"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'missing');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.body.textContent).toContain('当前筛选下没有素材');
});

test('刷新同路径素材会按最新文件身份更新预览，保留当前选择', async () => {
  const source = { ...file('refreshed-image.jpg'), ctimeMs: 1000 };
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos', [source]));
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,OLD', width: 10, height: 10, source: 'cache' });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.media-inspector img')?.getAttribute('src')).toContain('OLD');
  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos', [{ ...source, ctimeMs: 2000 }]));
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,NEW', width: 10, height: 10, source: 'cache' });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  expect(document.querySelector('.media-inspector img')?.getAttribute('src')).toContain('NEW');
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe(source.name);
});

test('检查器重新生成预览只重试当前素材，不打开大图或改变选择', async () => {
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: null, width: null, height: null, source: 'unavailable', message: '读取暂时失败' });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,FRESH', width: 10, height: 10, source: 'cache' });
  const retry = document.querySelector<HTMLButtonElement>('.media-inspector button[aria-label="重新生成预览"]');
  expect(retry).not.toBeNull();
  await act(async () => { retry!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); retry!.click(); });
  expect(document.querySelector('.file-preview-dialog')).toBeNull();
  expect(document.querySelector('.media-card.is-selected strong')?.textContent).toBe('a.jpg');
  expect(window.photography.getThumbnail).toHaveBeenLastCalledWith('/photos/a.jpg', 760, true, expect.any(String));
  expect(document.querySelector('.media-inspector img')?.getAttribute('src')).toContain('FRESH');
});

test('浏览起点选择框失败时空页面显示原因', async () => {
  const emptyPreferences = { ...preferences, browser: { ...preferences.browser, root: undefined, currentDirectory: undefined } } as AppPreferences;
  window.photography.chooseDirectory = vi.fn().mockRejectedValue(new Error('设备已断开'));
  await act(async () => root.render(<BrowserWorkspace preferences={emptyPreferences} setPreferences={vi.fn()} />));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.includes('选择浏览起点'))!.click());
  expect(document.body.textContent).toContain('选择浏览起点失败：设备已断开');
});

test('深层目录可以一键返回浏览起点并保留历史', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) =>
    directory === '/photos'
      ? listing('/photos', [], ['one'])
      : listing('/photos/one', [file('one.jpg', '/photos/one')]));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const goHome = document.querySelector<HTMLButtonElement>('[aria-label="返回浏览起点"]')!;
  expect(goHome.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  expect(goHome.disabled).toBe(false);
  await act(async () => goHome.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('photos');
  expect(goHome.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="后退"]')!.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
});

async function renderLocation(browserRoot: string, currentDirectory: string) {
  vi.mocked(window.photography.listDirectory).mockImplementation(async directory => ({
    ...listing(directory, directory === '/' ? [] : [file('IMG_0001.jpg', directory)]),
    parent: directory === '/' ? null : directory.slice(0, directory.lastIndexOf('/')) || '/',
  }));
  const saved = { ...preferences, browser: { ...preferences.browser, root: browserRoot, currentDirectory } };
  await act(async () => root.render(<BrowserWorkspace preferences={saved} setPreferences={vi.fn()} />));
  return document.querySelector<HTMLDetailsElement>('.browser-current-path')!;
}

test('路径栏可跳转最近两级，展开后可进入起点以内的任一上级并沿历史返回', async () => {
  const home = '/mnt/外拍素材';
  const day = `${home}/第一天`;
  const camera = `${day}/相机 A`;
  const card = `${camera}/DCIM`;
  const current = `${card}/100MEDIA`;
  const details = await renderLocation(home, current);
  const summary = details.querySelector('summary')!;
  const breadcrumbs = [...document.querySelectorAll<HTMLButtonElement>('.browser-ancestor button')];
  expect(breadcrumbs.map(node => node.textContent)).toEqual(['相机 A', 'DCIM']);
  await act(async () => breadcrumbs[0].click());
  expect(summary.title).toBe(camera);
  expect(window.photography.updatePreferences).toHaveBeenLastCalledWith({ browser: { currentDirectory: camera } });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="后退"]')!.click());
  expect(summary.title).toBe(current);
  await act(async () => summary.click());
  const parents = [...details.querySelectorAll<HTMLButtonElement>('[aria-label="上级目录"] button')];
  expect(parents.map(node => node.title)).toEqual([home, day, camera, card]);
  await act(async () => parents[1].click());
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  expect(summary.title).toBe(day);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="前进"]')?.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="后退"]')!.click());
  expect(summary.title).toBe(current);
});

test('完整路径可全选，复制失败可重试，Esc 收起并返回路径入口', async () => {
  const current = '/photos/长路径/机位 A/夜景';
  window.photography.copyPath = vi.fn().mockRejectedValueOnce(new Error('剪贴板暂不可用')).mockResolvedValue(undefined);
  const details = await renderLocation('/photos', current);
  const summary = details.querySelector('summary')!;
  await act(async () => summary.click());
  expect(details.open).toBe(true);
  const field = details.querySelector<HTMLTextAreaElement>('[aria-label="当前目录完整路径"]')!;
  await act(async () => field.focus());
  expect(field.readOnly).toBe(true);
  expect(field.value).toBe(current);
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, current.length]);
  const copy = [...details.querySelectorAll('button')].find(button => button.textContent === '复制目录路径')!;
  await act(async () => copy.click());
  expect(document.body.textContent).toContain('复制路径失败：剪贴板暂不可用');
  await act(async () => copy.click());
  expect(window.photography.copyPath).toHaveBeenLastCalledWith(current);
  expect(document.body.textContent).not.toContain('剪贴板暂不可用');
  expect(document.body.textContent).toContain('已复制完整路径');
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })));
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(field);
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});

test.each(['/photos', '/'])('Alt+↑ 进入上级，在浏览起点 %s 禁止继续向上', async home => {
  const current = home === '/' ? '/DCIM' : '/photos/DCIM';
  const details = await renderLocation(home, current);
  const up = document.querySelector<HTMLButtonElement>('[aria-label="上一级目录"]')!;
  const pressUp = () => new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true });
  expect(up.disabled).toBe(false);
  expect(details.querySelector<HTMLButtonElement>('[aria-label="上级目录"] button')?.title).toBe(home);
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="搜索当前目录"]')!.dispatchEvent(pressUp()));
  expect(details.querySelector('summary')?.title).toBe(current);
  await act(async () => window.dispatchEvent(pressUp()));
  expect(details.querySelector('summary')?.title).toBe(home);
  expect(document.querySelector('.browser-ancestor')).toBeNull();
  expect(details.querySelector('[aria-label="上级目录"]')).toBeNull();
  expect(up.disabled).toBe(true);
  vi.mocked(window.photography.listDirectory).mockClear();
  await act(async () => window.dispatchEvent(pressUp()));
  await act(async () => up.click());
  expect(window.photography.listDirectory).not.toHaveBeenCalled();
  expect(window.photography.updatePreferences).toHaveBeenCalledTimes(1);
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: home } });
});

test('与起点同前缀的相邻目录不恢复为当前位置，也不进入路径栏', async () => {
  const details = await renderLocation('/photos', '/photos-archive/旧目录');
  expect(details.querySelector('summary')?.title).toBe('/photos');
  expect(document.querySelector('.browser-ancestor')).toBeNull();
  expect(vi.mocked(window.photography.listDirectory).mock.calls.map(([path]) => path)).toEqual(['/photos']);
});

test('刷新当前目录保留仍存在的选择，显示读取警告，并在文件消失后选择首项', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[1].click());
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('b.jpg');

  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce({
    ...listing('/photos', [file('a.jpg'), file('b.jpg'), file('c.jpg')], ['one', 'two']),
    warnings: [{ path: '/photos/unreadable.jpg', reason: 'permission denied' }],
  });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('b.jpg');
  expect(document.body.textContent).toContain('1 个项目读取失败');
  expect(document.body.textContent).toContain('/photos/unreadable.jpg');

  vi.mocked(window.photography.listDirectory).mockResolvedValueOnce(listing('/photos', [file('c.jpg')]));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="刷新当前目录"]')!.click());
  expect(document.querySelector('.media-inspector__title strong')?.textContent).toBe('c.jpg');
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});

test('较慢的旧目录读取不能覆盖后来选择的目录或保存旧位置', async () => {
  let resolveOne!: (value: DirectoryListing) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) => {
    if (directory === '/photos/one') return new Promise((resolve) => { resolveOne = resolve; });
    if (directory === '/photos/two') return listing('/photos/two', [file('two.jpg', '/photos/two')]);
    return listing('/photos', [], ['one', 'two']);
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const children = document.querySelectorAll<HTMLButtonElement>('.folder-rail__children .browser-tree-open');
  await act(async () => children[0].click());
  await act(async () => children[1].click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('two');
  await act(async () => resolveOne(listing('/photos/one', [file('one.jpg', '/photos/one')])));
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('two');
  expect(window.photography.updatePreferences).toHaveBeenCalledTimes(1);
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ browser: { currentDirectory: '/photos/two' } });
});

test('目录已打开但保存位置失败时保留新目录并说明保存失败', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) =>
    directory === '/photos'
      ? listing('/photos', [], ['one'])
      : listing('/photos/one', [file('one.jpg', '/photos/one')]));
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('设置文件不可写'));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
  expect(document.body.textContent).toContain('浏览位置未能保存');
  expect(document.body.textContent).not.toContain('当前仍显示上次读取的目录');
});

test('排序偏好保存失败时提示错误，仍可继续浏览', async () => {
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('设置文件不可写'));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  const field = document.querySelector<HTMLSelectElement>('[aria-label="排序字段"]')!;
  await act(async () => {
    field.value = 'modifiedTime';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.body.textContent).toContain('排序设置未能保存');
  expect(document.querySelectorAll('.media-card')).toHaveLength(2);
});

test('较慢的旧排序保存回包不覆盖后选择的排序', async () => {
  let finishFirst!: (value: AppPreferences) => void;
  let finishSecond!: (value: AppPreferences) => void;
  vi.mocked(window.photography.updatePreferences)
    .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
  let current: AppPreferences = { ...preferences, browser: { ...preferences.browser } };
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={(next) => {
    current = (typeof next === 'function' ? next(current) : next) ?? current;
  }} />));
  const field = document.querySelector<HTMLSelectElement>('[aria-label="排序字段"]')!;
  await act(async () => {
    field.value = 'modifiedTime';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => {
    field.value = 'captureTime';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => finishSecond({ ...preferences, browser: { ...preferences.browser, sortField: 'captureTime' } }));
  await act(async () => finishFirst({ ...preferences, browser: { ...preferences.browser, sortField: 'modifiedTime' } }));
  expect(current.browser.sortField).toBe('captureTime');
});

test('浏览历史可后退和前进，浏览起点不显示越界的上一级', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) =>
    directory === '/photos'
      ? listing('/photos', [], ['one', 'two'])
      : listing(directory, [file(`${directory.split('/').at(-1)}.jpg`, directory)]));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.folder-row--parent')).toBeNull();
  expect(document.querySelector<HTMLButtonElement>('[aria-label="后退"]')?.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="后退"]')!.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('photos');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="前进"]')!.click());
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
});

test('Alt 方向键浏览历史，在输入框和预览中不触发目录导航', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) =>
    directory === '/photos'
      ? listing('/photos', [], ['one'])
      : listing('/photos/one', [file('one.jpg', '/photos/one')]));
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.folder-rail__children .browser-tree-open')!.click());
  const search = document.querySelector<HTMLInputElement>('input[placeholder="搜索当前目录"]')!;
  await act(async () => {
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
  search.blur();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true })));
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('photos');
  const atRoot = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
  await act(async () => window.dispatchEvent(atRoot));
  expect(atRoot.defaultPrevented).toBe(true);
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('photos');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true })));
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
  await act(async () => document.querySelector<HTMLButtonElement>('.media-card')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true })));
  expect(document.querySelector('.browser-current-path summary strong')?.textContent).toBe('one');
});

test('元数据读取失败时结束加载状态，切换文件后可正常恢复', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(async (filePath) => {
    if (filePath === '/photos/b.jpg') throw new Error('文件已经移走');
    return { path: filePath, summary: [], fields: [], source: 'filesystem' };
  });
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[1].click());
  expect(document.querySelector('.media-inspector__metadata')?.textContent).toContain('文件已经移走');
  expect(document.querySelector('.media-inspector__metadata .spinner-label')).toBeNull();
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.media-card')[0].click());
  expect(document.querySelector('.media-inspector__metadata')?.textContent).not.toContain('文件已经移走');
});

test('素材检查器的文件操作给出复制反馈和外部程序错误', async () => {
  window.photography.copyPath = vi.fn().mockResolvedValue(undefined);
  window.photography.showInFolder = vi.fn().mockRejectedValue(new Error('文件已经移走'));
  window.photography.openPath = vi.fn().mockResolvedValue('没有默认打开程序');
  await act(async () => root.render(<BrowserWorkspace preferences={preferences} setPreferences={vi.fn()} />));
  await act(async () => document.querySelector<HTMLButtonElement>('.media-inspector__actions button[aria-label="复制路径"]')!.click());
  expect(document.querySelector('.media-inspector__actions button[aria-label="已复制路径"]')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('.media-inspector__actions button[aria-label="在文件管理器中显示"]')!.click());
  expect(document.body.textContent).toContain('无法定位文件：文件已经移走');
  await act(async () => document.querySelector<HTMLButtonElement>('.media-inspector__actions button[aria-label="用默认应用打开"]')!.click());
  expect(document.body.textContent).toContain('没有默认打开程序');
});

test('leaving a pending initial directory cancels its UUID and a late failure cannot trigger root fallback', async () => {
  let fail!: (error: Error) => void;
  window.photography.cancelPreparation = vi.fn().mockResolvedValue(undefined);
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  await act(async () => root.render(<BrowserWorkspace preferences={{ ...preferences, browser: { ...preferences.browser, currentDirectory: '/photos/old' } }} setPreferences={vi.fn()} />));
  const id = vi.mocked(window.photography.listDirectory).mock.calls[0][2];
  expect(id).toMatch(/^[\da-f-]{36}$/);
  await act(async () => root.render(<div>left workspace</div>));
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(id);
  await act(async () => fail(new Error('late old directory failure')));
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  expect(document.body.textContent).toBe('left workspace');
});
