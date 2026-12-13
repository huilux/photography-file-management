/** @vitest-environment jsdom */
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrowserDirectoryTree } from '../src/renderer/components/BrowserDirectoryTree';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import type { DirectoryListing, PhotographyApi } from '../src/shared/contracts';
let root: Root;
const navigate = vi.fn();
function listing(directory: string, children: string[] = [], count = 0, sidecarCount = 0): DirectoryListing {
  return { directory, parent: '/', sidecarCount, files: Array.from({ length: count }, (_, i) => ({ path: `${directory}/${i}.jpg` })) as DirectoryListing['files'], directories: children.map(name => ({ name, path: `${directory}/${name}` })), warnings: [] };
}
async function click(label: string) {
  const button = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  navigate.mockReset();
  window.photography = { listDirectory: vi.fn() } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
const render = (directory = '/photos', current = listing('/photos', ['child'], 3)) => root.render(<BrowserDirectoryTree root={directory} listing={current} sidecarExtensions={['XMP']} onNavigate={navigate} />);

test('Vim 目录树使用 hjkl 与 gg/G，Enter 才导航', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', ['nested'], 2));
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim"><BrowserDirectoryTree root="/photos" listing={listing('/photos', ['child'], 3)} sidecarExtensions={['XMP']} onNavigate={navigate} /></KeyboardModeContext.Provider>));
  await act(async () => document.querySelector<HTMLElement>('[role="treeitem"]')!.focus());
  const press = async (key: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  await press('j'); expect((document.activeElement as HTMLElement).dataset.treeName).toBe('child');
  await press('l'); expect(document.querySelector('[aria-label="打开文件夹 nested"]')).not.toBeNull();
  await press('j'); expect((document.activeElement as HTMLElement).dataset.treeName).toBe('nested');
  await press('h'); expect((document.activeElement as HTMLElement).dataset.treeName).toBe('child');
  await press('h'); expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  await press('g'); await press('g'); expect((document.activeElement as HTMLElement).dataset.treeName).toBe('photos');
  await press('G'); expect((document.activeElement as HTMLElement).dataset.treeName).toBe('child');
  expect(navigate).not.toHaveBeenCalled();
  await press('Enter'); expect(navigate).toHaveBeenCalledWith('/photos/child');
});

test('只读取明确展开的层级，未知数量不伪装为零，展开不改变浏览位置', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', ['grandchild'], 2));
  await act(async () => render());
  expect(window.photography.listDirectory).not.toHaveBeenCalled();
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('—');
  await click('展开文件夹 child');
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  expect(window.photography.listDirectory).toHaveBeenCalledWith('/photos/child', ['XMP'], expect.any(String));
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('2');
  expect(document.querySelector('[aria-label="打开文件夹 grandchild"]')).not.toBeNull();
  expect(navigate).not.toHaveBeenCalled();
  await click('打开文件夹 child');
  expect(navigate).toHaveBeenCalledWith('/photos/child');
});

test('切换浏览起点后忽略旧层级读取结果', async () => {
  let finish!: (value: DirectoryListing) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => render());
  await click('展开文件夹 child');
  await act(async () => render('/other', listing('/other', ['new'])));
  await act(async () => finish(listing('/photos/child', ['old'])));
  expect(document.querySelector('[aria-label="打开文件夹 new"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 old"]')).toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 child"]')).toBeNull();
});

test('当前目录刷新比更早的树展开请求优先，根与兄弟目录继续保留', async () => {
  let finish!: (value: DirectoryListing) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => render());
  await click('展开文件夹 child');
  await act(async () => render('/photos', listing('/photos/child', ['new'], 4)));
  await act(async () => finish(listing('/photos/child', ['old'], 1)));
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('4');
  expect(document.querySelector('[aria-label="打开文件夹 new"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 old"]')).toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 photos"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 child"]')?.getAttribute('aria-current')).toBe('location');
});

test('展开读取失败可原位重试，不触发目录导航', async () => {
  vi.mocked(window.photography.listDirectory).mockRejectedValueOnce(new Error('permission denied')).mockResolvedValueOnce(listing('/photos/child', [], 5));
  await act(async () => render());
  await click('展开文件夹 child');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('permission denied');
  await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === '重试读取文件夹 child')!.click());
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('5');
  expect(navigate).not.toHaveBeenCalled();
});

test('StrictMode 恢复深层当前位置时按路径恢复树，不读取旁支', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async directory => listing(directory, ['child', 'sibling']));
  const current = listing('/photos/child');
  await act(async () => root.render(<StrictMode><BrowserDirectoryTree root="/photos" listing={current} sidecarExtensions={[]} onNavigate={navigate} /></StrictMode>));
  expect(document.querySelector('[aria-label="打开文件夹 child"]')?.getAttribute('aria-current')).toBe('location');
  expect(document.querySelector('[aria-label="打开文件夹 sibling"]')).not.toBeNull();
  expect(vi.mocked(window.photography.listDirectory).mock.calls.every(([path]) => path === '/photos')).toBe(true);
});

test('较早展开请求晚到的失败不能污染已刷新成功的目录', async () => {
  let rejectRead!: (reason: Error) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise((_resolve, reject) => { rejectRead = reject; }));
  await act(async () => render());
  await click('展开文件夹 child');
  await act(async () => render('/photos', listing('/photos/child', ['fresh'], 4)));
  expect(document.querySelector('[aria-label="收起文件夹 child"] .browser-tree-loading')).toBeNull();
  await act(async () => rejectRead(new Error('obsolete permission failure')));
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('4');
  expect(document.querySelector('[aria-label="打开文件夹 fresh"]')).not.toBeNull();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test('文件夹读取中仍能收起，完成后不强制重新展开', async () => {
  let finish!: (value: DirectoryListing) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => render());
  await click('展开文件夹 child');
  await click('收起文件夹 child');
  expect(document.querySelector('[aria-label="展开文件夹 child"]')?.getAttribute('aria-expanded')).toBe('false');
  await act(async () => finish(listing('/photos/child', ['nested'], 2)));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  await click('展开文件夹 child');
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).not.toBeNull();
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
});

test('单击名称只切换素材目录，方向键展开并移动焦点', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child',['nested'],2));
  await act(async()=>render());
  await click('打开文件夹 child');
  expect(navigate).toHaveBeenCalledWith('/photos/child');
  await act(async()=>render('/photos',listing('/photos/child',['nested'],2)));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  const child = document.querySelector<HTMLElement>('[data-tree-path="/photos/child"]')!;
  await act(async () => child.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
  const rows=[...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  expect(rows).toHaveLength(3);
  await act(async()=>{rows[0].focus();rows[0].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));});
  expect(document.activeElement).toBe(rows[1]);
  expect(navigate).toHaveBeenCalledTimes(1);
  await act(async()=>rows[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true})));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  expect(rows[1].getAttribute('aria-expanded')).toBe('false');
});

test('可见的折叠目录自动读取直接数量，并发不超过二且不递归隐藏后代', async () => {
  let observerCallback!:IntersectionObserverCallback;
  const observe=vi.fn();
  vi.stubGlobal('IntersectionObserver',class {
    constructor(callback:IntersectionObserverCallback){observerCallback=callback;}
    observe=observe;unobserve=vi.fn();disconnect=vi.fn();
  });
  const finishes=new Map<string,(value:DirectoryListing)=>void>();
  vi.mocked(window.photography.listDirectory).mockImplementation(path=>new Promise(resolve=>finishes.set(path,resolve)));
  try {
    await act(async()=>render('/photos',listing('/photos',['a','b','c'])));
    const entries=observe.mock.calls.map(([target])=>({target,isIntersecting:true}) as IntersectionObserverEntry);
    await act(async()=>observerCallback(entries,{} as IntersectionObserver));
    expect(window.photography.listDirectory).toHaveBeenCalledTimes(2);
    await act(async()=>finishes.get('/photos/a')!(listing('/photos/a',['hidden'],7)));
    expect(window.photography.listDirectory).toHaveBeenCalledTimes(3);
    expect(document.querySelector('[role="treeitem"][aria-label="a"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('7');
    expect(document.querySelector('[aria-label="打开文件夹 hidden"]')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  } finally {vi.unstubAllGlobals();}
});

test('刷新移除焦点节点后恢复树入口，名称首字查找不导航', async () => {
  await act(async()=>render('/photos',listing('/photos',['alpha','beta'])));
  const first=document.querySelector<HTMLElement>('[role="treeitem"]')!;
  await act(async()=>{first.focus();first.dispatchEvent(new KeyboardEvent('keydown',{key:'b',bubbles:true}));});
  expect((document.activeElement as HTMLElement).dataset.treePath).toBe('/photos/beta');
  expect(navigate).not.toHaveBeenCalled();
  await act(async()=>render('/photos',listing('/photos',[])));
  expect(document.activeElement).toBe(document.querySelector('[role="treeitem"]'));
  expect(document.querySelectorAll('[role="treeitem"][tabindex="0"]')).toHaveLength(1);
});

test('滚出视口的排队目录不读取，旧观察器在换根后失效', async () => {
  const callbacks:IntersectionObserverCallback[]=[];
  vi.stubGlobal('IntersectionObserver',class {constructor(callback:IntersectionObserverCallback){callbacks.push(callback);}observe(){}disconnect(){}});
  const finishes=new Map<string,(value:DirectoryListing)=>void>();
  vi.mocked(window.photography.listDirectory).mockImplementation(path=>new Promise(resolve=>finishes.set(path,resolve)));
  try {
    await act(async()=>render('/photos',listing('/photos',['a','b','c'])));
    const callback=callbacks.at(-1)!;
    const rows=[...document.querySelectorAll('[data-tree-path]')];
    const notify=(target:Element,isIntersecting:boolean)=>({target,isIntersecting}) as IntersectionObserverEntry;
    await act(async()=>callback(rows.map(row=>notify(row,true)),{} as IntersectionObserver));
    const c=rows.find(row=>row.getAttribute('data-tree-path')==='/photos/c')!;
    await act(async()=>callback([notify(c,false)],{} as IntersectionObserver));
    await act(async()=>finishes.get('/photos/a')!(listing('/photos/a',[],1)));
    expect(window.photography.listDirectory).toHaveBeenCalledTimes(2);
    await act(async()=>render('/other',listing('/other',['new'])));
    await act(async()=>callback([notify(c,true)],{} as IntersectionObserver));
    expect(window.photography.listDirectory).toHaveBeenCalledTimes(2);
  } finally {vi.unstubAllGlobals();}
});

test('changing the tree root cancels old UUIDs and old responses cannot populate the new tree', async () => {
  const finishes: Array<(value: DirectoryListing) => void> = [];
  window.photography.cancelPreparation = vi.fn().mockResolvedValue(undefined);
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise(resolve => finishes.push(resolve)));
  await act(async () => render()); await click('展开文件夹 child');
  const id = vi.mocked(window.photography.listDirectory).mock.calls[0][2];
  await act(async () => render('/other', listing('/other', ['new-child'])));
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(id);
  await act(async () => finishes[0](listing('/photos/child', ['old-grandchild'], 99)));
  expect(document.querySelector('[aria-label="打开文件夹 old-grandchild"]')).toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 new-child"]')).not.toBeNull();
});

test.each([false, true])('双击切换展开状态，导航完成前后均不覆盖结果（延迟导航：%s）', async delayed => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', ['nested'], 2));
  await act(async () => render());
  const name = document.querySelector<HTMLButtonElement>('[aria-label="打开文件夹 child"]')!;
  await act(async () => name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  if (!delayed) await act(async () => render('/photos', listing('/photos/child', ['nested'], 2)));
  await act(async () => {
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });
  if (delayed) await act(async () => render('/photos', listing('/photos/child', ['nested'], 2)));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).not.toBeNull();
  expect(document.querySelector('[data-tree-path="/photos/child"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[aria-label="打开文件夹 child"]')?.getAttribute('aria-current')).toBe('location');
  expect(navigate).toHaveBeenCalledTimes(1);
  await act(async () => {
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 3 }));
  });
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  expect(document.querySelector('[data-tree-path="/photos/child"]')?.getAttribute('aria-expanded')).toBe('false');
  await act(async () => render('/photos', listing('/photos/child', ['nested'], 2)));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
});

test('单击文件夹整行的空白也进入目录，箭头仍只控制展开', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', ['nested'], 2));
  await act(async () => render());
  const row = document.querySelector('[data-tree-path="/photos/child"] > .folder-row')!;
  await act(async () => row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('/photos/child');
  await act(async () => render('/photos', listing('/photos/child', ['nested'], 2)));
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  navigate.mockClear();
  await click('展开文件夹 child');
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).not.toBeNull();
  expect(navigate).not.toHaveBeenCalled();
  await click('收起文件夹 child');
  expect(document.querySelector('[aria-label="打开文件夹 nested"]')).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
});

test('双击根目录收起后，较晚的目录导航结果不能重新展开它', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos', ['child'], 3));
  await act(async () => render('/photos', listing('/photos/child')));
  const name = document.querySelector<HTMLButtonElement>('[aria-label="打开文件夹 photos"]')!;
  await act(async () => {
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });
  await act(async () => render());
  expect(document.querySelector('[aria-label="打开文件夹 child"]')).toBeNull();
  expect(document.querySelector('[role="treeitem"]')?.getAttribute('aria-expanded')).toBe('false');
});

test('父目录本层为零时明确范围，不能当成后代总数或整个目录为空', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', [], 4));
  await act(async () => render('/photos', listing('/photos', ['child'], 0)));
  await click('展开文件夹 child');
  const count = document.querySelector('[role="treeitem"][aria-label="photos"] > .folder-row [data-tree-count="files"]')!;
  expect(count.textContent).toBe('0');
  expect(count.getAttribute('title')).toContain('不含子文件夹');
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('4');
  expect(document.querySelector('.folder-rail__toolbar strong')?.getAttribute('title')).toContain('仅统计本层');
});

test('目录树工具栏支持筛选已加载文件夹、定位当前目录与全部折叠，且不主动递归读取磁盘', async () => {
  vi.mocked(window.photography.listDirectory).mockImplementation(async (dir) => {
    if (dir === '/photos/a') return listing('/photos/a', ['alpha-leaf'], 1);
    return listing(dir, [], 0);
  });
  await act(async () => render('/photos', listing('/photos', ['a', 'b'], 2)));
  await click('展开文件夹 a');
  expect(document.querySelector('[aria-label="打开文件夹 alpha-leaf"]')).not.toBeNull();
  const readsBeforeFilter = vi.mocked(window.photography.listDirectory).mock.calls.length;

  await click('筛选文件夹');
  const filterInput = document.querySelector<HTMLInputElement>('[aria-label="筛选文件夹"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filterInput, 'alpha');
    filterInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(vi.mocked(window.photography.listDirectory)).toHaveBeenCalledTimes(readsBeforeFilter);
  expect(document.querySelector('[aria-label="打开文件夹 alpha-leaf"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="打开文件夹 b"]')).toBeNull();

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filterInput, '不存在');
    filterInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('.browser-tree-empty')?.textContent).toContain('没有匹配的文件夹');
  await click('清除文件夹筛选');
  expect(document.querySelector('[aria-label="打开文件夹 b"]')).not.toBeNull();

  await click('全部折叠');
  expect(document.querySelector('[aria-label="打开文件夹 alpha-leaf"]')).toBeNull();

  await act(async () => render('/photos', listing('/photos/a/alpha-leaf', [], 3)));
  await click('全部折叠');
  expect(document.querySelector('[aria-label="打开文件夹 alpha-leaf"]')).toBeNull();
  await click('定位当前文件夹');
  expect(document.querySelector('[aria-label="打开文件夹 alpha-leaf"]')).not.toBeNull();
});

test('没有子目录时，空箭头占位也属于可单击进入的整行', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', [], 2));
  await act(async () => render());
  await click('展开文件夹 child');
  const slot = document.querySelector<HTMLElement>('[data-tree-path="/photos/child"] > .folder-row .browser-tree-toggle')!;
  await act(async () => slot.click());
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('/photos/child');
});

test('双击箭头只执行两次箭头切换，不冒泡导航或触发行双击', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', ['nested'], 2));
  await act(async () => render());
  const arrow = document.querySelector('[aria-label="展开文件夹 child"]')!;
  await act(async () => arrow.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  await act(async () => {
    arrow.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    arrow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });
  expect(document.querySelector('[data-tree-path="/photos/child"]')?.getAttribute('aria-expanded')).toBe('false');
  expect(navigate).not.toHaveBeenCalled();
});

test('无子目录的文件夹双击只导航一次，不显示展开状态', async () => {
  vi.mocked(window.photography.listDirectory).mockResolvedValue(listing('/photos/child', [], 2));
  await act(async () => render());
  await click('展开文件夹 child');
  const name = document.querySelector('[aria-label="打开文件夹 child"]')!;
  await act(async () => {
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    name.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-tree-path="/photos/child"]')?.hasAttribute('aria-expanded')).toBe(false);
});

test('不完整的零数量仍显示加号，未读取的子文件夹不显示零', async () => {
  const current = listing('/photos', ['child']);
  current.warnings = [{ path: '/photos/unreadable.jpg', reason: 'permission denied' }];
  await act(async () => render('/photos', current));
  const count = document.querySelector('[role="treeitem"][aria-label="photos"] > .folder-row [data-tree-count="files"]')!;
  expect(count.textContent).toBe('0+');
  expect(count.getAttribute('title')).toContain('读取不完整');
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="files"]')?.textContent).toBe('—');
  expect(document.querySelector('[role="treeitem"][aria-label="photos"] > .folder-row [data-tree-count="folders"]')?.textContent).toBe('1');
  expect(document.querySelector('[role="treeitem"][aria-label="child"] > .folder-row [data-tree-count="folders"]')?.textContent).toBe('—');
});

test('三列表头及本层双计数包含全部附属文件，不受展开状态影响', async () => {
  await act(async () => render('/photos', listing('/photos', ['child'], 128, 2)));
  expect(document.querySelector('.folder-rail__heading')?.textContent).toBe('名称文件夹文件');
  const row = document.querySelector('[data-tree-path="/photos"]')!;
  expect(row.querySelector('[data-tree-count="folders"]')?.textContent).toBe('1');
  expect(row.querySelector('[data-tree-count="files"]')?.textContent).toBe('130');
  expect(row.getAttribute('aria-description')).toContain('素材 128、附属文件 2');
  expect(row.querySelector('[data-tree-count="files"]')?.getAttribute('title')).toContain('素材 128、附属文件 2');
  await act(async () => row.querySelector('[data-tree-count="files"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(navigate).toHaveBeenCalledWith('/photos');
  navigate.mockClear();
  await click('收起文件夹 photos');
  expect(row.querySelector('[data-tree-count="folders"]')?.textContent).toBe('1');
  expect(row.querySelector('[data-tree-count="files"]')?.textContent).toBe('130');
  expect(navigate).not.toHaveBeenCalled();
});

test('文件夹内仅有附属文件时，文件数仍非零', async () => {
  await act(async () => render('/photos', listing('/photos', [], 0, 2)));
  const row = document.querySelector('[role="treeitem"]')!;
  expect(row.querySelector('[data-tree-count="folders"]')?.textContent).toBe('0');
  expect(row.querySelector('[data-tree-count="files"]')?.textContent).toBe('2');
  expect(row.getAttribute('aria-description')).toContain('素材 0、附属文件 2');
});

test('双计数的读取中与失败状态均不伪装成零', async () => {
  let fail!: (reason: Error) => void;
  vi.mocked(window.photography.listDirectory).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  await act(async () => render());
  await click('展开文件夹 child');
  const cells = () => [...document.querySelectorAll('[role="treeitem"][aria-label="child"] > .folder-row small')].map(cell => cell.textContent);
  expect(cells()).toEqual(['…', '…']);
  await act(async () => fail(new Error('permission denied')));
  expect(cells()).toEqual(['!', '!']);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('permission denied');
});

test('较长数量统一加宽两列，不截断数字', async () => {
  const current = listing('/photos', [], 0, 12345678);
  current.warnings = [{ path: '/photos/unreadable.xmp', reason: 'permission denied' }];
  await act(async () => render('/photos', current));
  expect(document.querySelector('[data-tree-count="files"]')?.textContent).toBe('12345678+');
  expect(document.querySelector<HTMLElement>('.folder-rail')?.style.getPropertyValue('--browser-tree-count-width')).toBe('63px');
});
