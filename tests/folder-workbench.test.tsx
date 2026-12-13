/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BrowserFile, DirectoryListing, PhotographyApi } from '../src/shared/contracts';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { FolderWorkbench } from '../src/renderer/components/entry/FolderWorkbench';
import { ImportPathStep } from '../src/renderer/components/import/ImportPathStep';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';

let root: Root;
const file = (folder: string, name: string, ino: number): BrowserFile => ({
  path: folder + '/' + name, name, stem: name.split('.')[0], extension: name.split('.')[1], kind: 'image',
  identity: { dev: 1, ino, mtimeMs: 22, size: 100 }, mtimeMs: 22, ctimeMs: 11, size: 100, sidecars: [],
});
function listing(directory: string, names: string[] = [], children: string[] = []): DirectoryListing {
  return {
    directory, parent: directory.split('/').slice(0, -1).join('/') || '/',
    directories: children.map(name => ({ name, path: directory + '/' + name })),
    files: names.map((name, i) => file(directory, name, i + 1)), sidecarCount: 0, warnings: [],
  };
}
const read = () => vi.mocked(window.photography.listDirectory);
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const label = (text: string) => get(`[aria-label="${text}"]`);
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === text)!;
const click = (node: HTMLElement) => act(async () => node.click());
const press = (key: string, extra: KeyboardEventInit = {}) => act(async () => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
});
const current = () => get('.entry-caption strong')?.textContent;
const assign = vi.fn();
function Stage({ active = true, hidden = false }: { active?: boolean; hidden?: boolean }) {
  const [a, setA] = useState('');
  return <FolderWorkbench title="对账范围" description="选择两侧" preferences={DEFAULT_PREFERENCES} active={active}
    includeHidden={hidden} footer={<button>开始对账</button>}
    targets={[{ label: '目录 A', mark: 'A', path: a, assign: path => { assign(path); setA(path); } }]}>
    <div id="scope">{a}</div>
  </FolderWorkbench>;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  assign.mockReset();
  window.photography = {
    getDirectoryPlaces: vi.fn().mockResolvedValue([
      { path: '/photos', name: '图片', kind: 'pictures' }, { path: '/other', name: '挂载目录', kind: 'mounts' },
    ]),
    chooseDirectory: vi.fn().mockResolvedValue(null),
    listDirectory: vi.fn(async (path: string) => path === '/photos'
      ? listing(path, [], ['JPG', 'RAW', '.secret'])
      : listing(path, ['a.JPG', 'b.JPG', 'c.JPG', '.private.JPG'])),
    cancelPreparation: vi.fn().mockResolvedValue(undefined),
    getThumbnail: vi.fn().mockResolvedValue({ source: 'unavailable', dataUrl: null, width: null, height: null }),
    getMetadata: vi.fn(async path => ({ path, source: 'filesystem', summary: [], fields: [] })),
    updatePreferences: vi.fn(), prepareBrowserTrash: vi.fn(), reconcile: vi.fn(), startImportScan: vi.fn(),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test('只按需读取当前层，不为可见子目录预读文件或自动改变任务范围', async () => {
  await act(async () => root.render(<Stage />));
  expect(read()).not.toHaveBeenCalled();
  await click(label('预览位置 /photos'));
  expect(read()).toHaveBeenCalledTimes(1);
  expect(get('.entry-children')?.textContent).toContain('RAW');
  expect(document.body.textContent).not.toContain('.secret');
  expect(window.photography.getThumbnail).not.toHaveBeenCalled();
  await click(label('打开文件夹 JPG'));
  expect(current()).toBe('a.JPG');
  expect(get('.entry-position').textContent).toBe('1 / 3');
  expect(assign).not.toHaveBeenCalled();
  await click(button('设为目录 A'));
  expect(assign).toHaveBeenCalledWith('/photos/JPG');
  expect(button('已设为目录 A').disabled).toBe(true);
  await click(label('打开文件夹 RAW'));
  expect(read()).toHaveBeenCalledTimes(3);
  expect(get('#scope').textContent).toBe('/photos/JPG');
  expect(get('[data-tree-name=JPG] .folder-mark').textContent).toBe('A');
  expect(get('[data-tree-name=RAW]').ariaSelected).toBe('true');
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  expect(window.photography.reconcile).not.toHaveBeenCalled();
  await act(async () => root.render(<Stage hidden />));
  expect(get('.entry-position').textContent).toBe('1 / 4');
  expect(vi.mocked(window.photography.getThumbnail).mock.calls.some(([path]) => path.endsWith('.private.JPG'))).toBe(true);
  await click(label('关闭目录预览'));
  expect(get('.entry-loupe')).toBeNull();
  expect(get('#scope').textContent).toBe('/photos/JPG');
});

test('连续导航、主动取消、切换到结果页时分别撤销旧请求，迟到的旧响应不能覆盖当前目录', async () => {
  const finish: Array<(items: DirectoryListing) => void> = [];
  read().mockImplementation(() => new Promise(resolve => finish.push(resolve)));
  await act(async () => root.render(<Stage/>));
  await click(label('预览位置 /photos'));
  await click(label('预览位置 /other'));
  const old = read().mock.calls[0][2];
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(old);
  await act(async () => finish[1](listing('/other', ['live.JPG'])));
  await act(async () => finish[0](listing('/photos', ['stale.JPG'])));
  expect(current()).toBe('live.JPG');
  await click(label('刷新预览目录'));
  expect(button('设为目录 A')).toBeUndefined();
  await click(button('取消读取'));
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(read().mock.calls[2][2]);
  await act(async () => finish[2](listing('/other', ['late.JPG'])));
  expect(current()).toBeUndefined();
  await click(label('预览位置 /other'));
  const scope = get('#scope');
  await act(async () => root.render(<Stage active={false}/>));
  expect(get('.folder-workbench')).toBeNull();
  expect(get('#scope')).toBe(scope);
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(read().mock.calls[3][2]);
  expect(assign).not.toHaveBeenCalled();
});

test.each([
  ['ENOENT', '目录不存在或存储设备未连接'],
  ['EACCES', '没有权限读取目录'],
  ['EIO', '检查连接后重试'],
])('预览错误 %s 说明可行操作且不展示内部通道', async (code, message) => {
  read().mockRejectedValueOnce(new Error(`Error invoking remote method 'browser:list': Error: ${code}: lstat '/other'`));
  await act(async () => root.render(<Stage/>));
  await click(label('预览位置 /other'));
  expect(get('[role=alert]').textContent).toContain(message);
  expect(document.body.textContent).not.toContain('browser:list');
  expect(get('.entry-assign')).toBeNull();
  expect(button('重新读取')).toBeTruthy();
});

test('读取失败或路径不匹配不提供采用按钮，重试从原位置继续', async () => {
  read().mockRejectedValueOnce(new Error('未挂载')).mockResolvedValueOnce(listing('/another', ['unexpected.JPG']));
  await act(async () => root.render(<Stage/>));
  await click(label('预览位置 /other'));
  expect(get('[role=alert]').textContent).toContain('未挂载');
  expect(button('设为目录 A')).toBeUndefined();
  await click(button('重新读取'));
  expect(get('[role=alert]').textContent).toContain('路径已变化');
  expect(current()).toBeUndefined();
  await click(button('重新读取'));
  expect(current()).toBe('a.JPG');
  expect(button('设为目录 A')).toBeTruthy();
});

test.each(['standard', 'vim'] as const)('%s 预览、键盘换片与面板组合独立于勾选和清理', async mode => {
  await act(async () => root.render(<KeyboardModeContext value={mode}><Stage/></KeyboardModeContext>));
  await click(label('预览位置 /other'));
  await act(async () => get('.entry-loupe').focus());
  await press(mode === 'vim' ? 'l' : 'ArrowRight');
  expect(current()).toBe('b.JPG');
  await press('ArrowRight', { isComposing: true });
  await press('ArrowLeft', { altKey: true });
  expect(current()).toBe('b.JPG');
  await click(label('收起文件夹栏'));
  await press('F9');
  expect(get('.folder-workbench').dataset.task).toBe('false');
  await press('F9');
  expect(get('.folder-workbench').dataset.folders).toBe('false');
  expect(get('.folder-workbench').dataset.task).toBe('true');
  await act(async () => label('下一张预览').focus());
  await click(label('下一张预览'));
  expect(document.activeElement).toBe(get('.entry-loupe'));
  expect(current()).toBe('c.JPG');
  await press('Enter');
  expect(get('.file-preview__identity strong').textContent).toBe('c.JPG');
  await press('Delete'); await press('d'); await press('d');
  expect(window.photography.prepareBrowserTrash).not.toHaveBeenCalled();
  await press('ArrowLeft');
  await press('Escape');
  expect(current()).toBe('b.JPG');
  expect(document.activeElement).toBe(get('.entry-loupe'));
  expect(assign).not.toHaveBeenCalled();
});

test('上万张只挂载胶片条视口，首尾可直接跳转', async () => {
  read().mockResolvedValueOnce(listing('/other', Array.from({ length: 10000 }, (_, i) => i + '.JPG')));
  await act(async () => root.render(<Stage/>));
  await click(label('预览位置 /other'));
  expect(document.querySelectorAll('.filmstrip button').length).toBeLessThan(25);
  await act(async () => get('.entry-loupe').focus());
  await act(async () => {
    for (let i = 0; i < 15; i++) {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    }
  });
  expect(current()).toBe('15.JPG');
  await press('End');
  expect(current()).toBe('9999.JPG');
  expect(get('.filmstrip [aria-current]')?.title).toBe('9999.JPG');
  expect(document.querySelectorAll('.filmstrip button').length).toBeLessThan(25);
  await press('Home');
  expect(current()).toBe('0.JPG');
});

test('同名、上级或下级作为批次目录时立即提示，名称前缀相同的相邻目录可用', async () => {
  const scan = vi.fn();
  for (const path of ['/card/RAW', '/card', '/card/RAW/inside', '/', '/card/RAW2']) {
    await act(async () => root.render(<ImportPathStep preferences={DEFAULT_PREFERENCES}
      sourceRoot="/card/RAW" destinationRoot={path} phase="paths" includeHidden={false} scannedBefore={false}
      onSourceChange={vi.fn()} onDestinationChange={vi.fn()} onHiddenChange={vi.fn()} onScan={scan} onCancel={vi.fn()}/>));
    expect(button('开始扫描').disabled).toBe(path !== '/card/RAW2');
    expect(Boolean(get('.entry-footer [role=alert]'))).toBe(path !== '/card/RAW2');
  }
  expect(scan).not.toHaveBeenCalled();
  expect(window.photography.startImportScan).not.toHaveBeenCalled();
  expect(read()).not.toHaveBeenCalled();
});
