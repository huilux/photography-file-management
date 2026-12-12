/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationWorkspace } from '../src/renderer/screens/ClassificationWorkspace';
import { ClassificationDefaultsSettings } from '../src/renderer/components/ClassificationDefaultsSettings';
import { ClassificationPurposeEditor } from '../src/renderer/components/ClassificationPurposeEditor';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { DEFAULT_PURPOSE_CONFIG } from '../src/shared/classification-purpose';
import type { AppPreferences, BrowserFile, ClassificationAssignment, PhotographyApi, TimeLapseGroup } from '../src/shared/contracts';

let root: Root;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label))!;
const select = (label: string) => document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
async function click(element: HTMLElement) { expect(element).toBeTruthy(); await act(async () => element.click()); }
async function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const file = (index: number): BrowserFile => ({ path: `/media/mixed/${index}.JPG`, name: `${index}.JPG`, stem: String(index), extension: 'JPG', size: 1, kind: 'image', mtimeMs: index, identity: { size: 1, mtimeMs: index, ino: index, dev: 1 }, sidecars: [] });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.removeItem('photography.classification.viewOptions');
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  window.photography = {
    getUndoSummary: vi.fn().mockResolvedValue({ available: false }), onClassificationProgress: vi.fn().mockReturnValue(() => {}),
    listDirectory: vi.fn().mockResolvedValue({ files: [file(1), file(2), file(3)], warnings: [], sidecarCount: 0, directories: [] }),
    getMetadata: vi.fn().mockImplementation(async (value: string) => ({ path: value, summary: [{ label: '拍摄时间', value: value.endsWith('1.JPG') ? '2026:09:17 12:00:02' : '2026:09:17 12:00:01' }], fields: [] })),
    updatePreferences: vi.fn().mockResolvedValue(structuredClone(DEFAULT_PREFERENCES)),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
    scanSourceFolders: vi.fn().mockResolvedValue({ root: '/media', rootExtensions: [], warnings: [], topLevelFolders: ['100CAM', '101CAM', 'Cam_Proxy'].map((name) => ({ path: `/media/${name}`, name, fileCount: 1, extensions: [{ extension: name === 'Cam_Proxy' ? 'MP4' : 'JPG', count: 1 }], children: [] })) }),
    createClassificationPlan: vi.fn().mockImplementation(async (request) => ({ ...request, id: 'plan', moves: [], foldersToCreate: [], staying: [], issues: [], summary: { mediaMoves: 0, sidecarMoves: 0, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 } })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

test('user creates one shoot across camera folders while automatically detected proxies remain separate', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  expect(document.querySelector('[aria-label="编辑 Cam_Proxy 的用途"]')?.textContent).toContain('代理视频');
  await click(button('全选子文件夹'));
  await click(document.querySelector<HTMLElement>('[aria-label="编辑 100CAM 的用途"]')!);
  await change(select('素材用途'), 'new');
  await change(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!, '积雨云');
  await click(button('创建并加入延时组'));
  expect(document.querySelector('[aria-label="编辑 100CAM 的用途"]')?.textContent).toContain('积雨云');
  await click(document.querySelector<HTMLElement>('[aria-label="编辑 101CAM 的用途"]')!);
  const option = [...select('素材用途').options].find((item) => item.text === '加入：积雨云')!;
  await change(select('素材用途'), option.value); await click(button('应用用途'));
  expect(document.querySelector('[aria-label="编辑 101CAM 的用途"]')?.textContent).toContain('积雨云');
  expect(document.querySelector('[aria-label="普通素材统计"]')?.textContent).toContain('0 个文件');
  expect(document.querySelector('[aria-label="延时摄影统计"]')?.textContent).toContain('2 个文件');
  expect(document.querySelector('[aria-label="延时摄影统计"]')?.textContent).toContain('积雨云');
  expect(document.querySelector('[aria-label="代理视频统计"]')?.textContent).toContain('1 个文件');
  expect(document.querySelector('[aria-label="代理视频统计"]')?.textContent).toContain('MP4');
  await click(document.querySelector<HTMLElement>('[aria-label="选择 101CAM 及子文件夹"]')!);
  expect(document.querySelector('[aria-label="延时摄影统计"]')?.textContent).toContain('1 个文件');
  await click(document.querySelector<HTMLElement>('[aria-label="选择 101CAM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  // A purpose-only run must not require ordinary extension rules.
  expect(button('检查移动计划').disabled).toBe(false); await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({
    rules: [], sourceFolders: ['/media/100CAM', '/media/Cam_Proxy', '/media/101CAM'],
    timeLapseGroups: [expect.objectContaining({ name: '积雨云', layout: 'preserve', splitFormats: true })],
    assignments: [expect.objectContaining({ path: '/media/100CAM', purpose: 'timelapse' }), expect.objectContaining({ path: '/media/101CAM', purpose: 'timelapse' })],
  }));
});

test('mixed-folder file selection supports shift range, group assignment and removal', async () => {
  let latest: ClassificationAssignment[] = [];
  function Harness() {
    const [assignments, setAssignments] = useState<ClassificationAssignment[]>([]); const [groups, setGroups] = useState<TimeLapseGroup[]>([]);
    latest = assignments;
    return <ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={assignments} groups={groups} config={DEFAULT_PURPOSE_CONFIG} onAssignments={setAssignments} onGroups={setGroups} />;
  }
  await act(async () => root.render(<Harness />));
  await change(select('修改用途的对象'), 'files');
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  await act(async () => document.querySelector<HTMLElement>('[aria-label="选择文件 3.JPG"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  expect(document.body.textContent).toContain('已选 3 / 3');
  expect([...document.querySelectorAll<HTMLInputElement>('.purpose-file-card input')].every((item) => item.checked)).toBe(true);
  await change(select('素材用途'), 'new'); await change(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!, '日落');
  await click(button('创建并加入延时组'));
  expect(latest).toHaveLength(3); expect(latest.every((item) => item.scope === 'file' && item.purpose === 'timelapse')).toBe(true);
  await click(button('移除')); expect(latest).toEqual([]); expect(document.body.textContent).toContain('相关素材恢复继承或自动用途');
});

test('continuous numbering forces a flat group and lets the user reorder camera folders', async () => {
  let latest: TimeLapseGroup[] = [];
  function Harness() {
    const [groups, setGroups] = useState<TimeLapseGroup[]>([{ id: 'shoot', name: '延时', layout: 'flat', splitFormats: true, sequenceNaming: true }]);
    latest = groups;
    return <ClassificationPurposeEditor root="/media" directory="/media/PANA450" selectedFolders={new Set(['/media/PANA450', '/media/PANA451'])}
      sidecarExtensions={['XMP']} assignments={[
        { path: '/media/PANA450', scope: 'folder', purpose: 'timelapse', timeLapseGroupId: 'shoot' },
        { path: '/media/PANA451', scope: 'folder', purpose: 'timelapse', timeLapseGroupId: 'shoot' },
      ]} groups={groups} config={DEFAULT_PURPOSE_CONFIG} onAssignments={vi.fn()} onGroups={setGroups} />;
  }
  await act(async () => root.render(<Harness />));
  await click(button('编辑'));
  expect(select('延时组内结构').value).toBe('flat');
  expect(select('延时组内结构').querySelector<HTMLOptionElement>('option[value="preserve"]')?.disabled).toBe(true);
  const rows = [...document.querySelectorAll<HTMLElement>('.timelapse-source-order > div')];
  expect(rows.map((row) => row.querySelector('code')?.textContent)).toEqual(['PANA450', 'PANA451']);
  await click([...rows[1].querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === '上移')!);
  await click(button('保存组设置'));
  expect(latest[0]).toMatchObject({ layout: 'flat', sequenceNaming: true, sourceOrder: ['/media/PANA451', '/media/PANA450'] });
  await change(select('素材用途'), 'new');
  expect(document.querySelector<HTMLInputElement>('[aria-label="连续编号用于视频"]')?.checked).toBe(false);
  await click(document.querySelector<HTMLInputElement>('[aria-label="连续编号用于视频"]')!);
  expect(select('延时组内结构').value).toBe('flat');
});

test('folder names open their files without changing source selection', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  expect(window.photography.listDirectory).toHaveBeenCalledWith('/media', DEFAULT_PREFERENCES.sidecarExtensions, expect.any(String));
  expect(document.querySelector('.purpose-files')?.textContent).toContain('本层文件');
  const source = document.querySelector<HTMLInputElement>('[aria-label="选择 100CAM 及子文件夹"]')!;
  expect(source.checked).toBe(false);
  await click(document.querySelector<HTMLElement>('[aria-label="查看 100CAM 的文件"]')!);
  expect(window.photography.listDirectory).toHaveBeenCalledWith('/media/100CAM', DEFAULT_PREFERENCES.sidecarExtensions, expect.any(String));
  expect(document.querySelector<HTMLElement>('.classification-purpose-editor > header h2')?.textContent).toBe('100CAM');
  expect(document.querySelector('[aria-label="预览 1.JPG"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="预览 1.JPG"] .format-stamp')?.textContent).toBe('JPG');
  expect(source.checked).toBe(false);
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  expect(select('修改用途的对象').value).toBe('files');
  expect(source.checked).toBe(false);
});

test('files start with descending names and capture sorting runs only when selected', async () => {
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set()} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} onAssignments={vi.fn()} onGroups={vi.fn()} />));
  expect(document.body.textContent).toContain('此目录尚未勾选');
  const names = () => [...document.querySelectorAll<HTMLInputElement>('.purpose-file-card input')].map((item) => item.getAttribute('aria-label'));
  expect(select('文件排序').value).toBe('name');
  expect(names()).toEqual(['选择文件 3.JPG', '选择文件 2.JPG', '选择文件 1.JPG']);
  expect(window.photography.getMetadata).not.toHaveBeenCalled();
  await change(select('文件排序'), 'capture');
  expect(names()).toEqual(['选择文件 1.JPG', '选择文件 3.JPG', '选择文件 2.JPG']);
  expect(document.querySelector('[aria-label="选择文件 1.JPG"]')?.closest('.purpose-file-card')?.textContent).toContain('12:00:02');
  await click(document.querySelector<HTMLElement>('[aria-label="当前降序，点击改为升序"]')!);
  expect(names()).toEqual(['选择文件 2.JPG', '选择文件 3.JPG', '选择文件 1.JPG']);
  await change(select('文件排序'), 'name');
  expect(names()).toEqual(['选择文件 1.JPG', '选择文件 2.JPG', '选择文件 3.JPG']);
  await click(document.querySelector<HTMLElement>('[aria-label="当前升序，点击改为降序"]')!);
  expect(names()).toEqual(['选择文件 3.JPG', '选择文件 2.JPG', '选择文件 1.JPG']);
  await click(button('全选本层文件')); expect(button('应用到所选').disabled).toBe(true);
});

test('classification sort and group layout follow the last choice across folders and remounts', async () => {
  let saved = structuredClone(DEFAULT_PREFERENCES);
  window.photography.updatePreferences = vi.fn().mockImplementation(async (patch) => {
    saved = { ...saved, classification: { ...saved.classification!, ...patch.classification } };
    return saved;
  });
  function Harness() {
    const [preferences, setPreferences] = useState<AppPreferences | null>(saved);
    return <ClassificationWorkspace preferences={preferences!} setPreferences={setPreferences} initialRoot="/media" />;
  }
  await act(async () => root.render(<Harness />));
  expect(select('文件排序').value).toBe('name');
  expect(window.photography.getMetadata).not.toHaveBeenCalled();
  await change(select('文件排序'), 'modified');
  await change(select('文件排序'), 'name');
  await click(document.querySelector<HTMLElement>('[aria-label="当前降序，点击改为升序"]')!);
  await change(select('素材用途'), 'new');
  expect(select('延时组内结构').value).toBe('preserve');
  expect(select('延时组内结构').textContent).not.toContain('推荐');
  await change(select('延时组内结构'), 'flat');
  await click(document.querySelector<HTMLElement>('[aria-label="查看 100CAM 的文件"]')!);
  expect(select('文件排序').value).toBe('name');
  expect(document.querySelector<HTMLElement>('[aria-label="当前升序，点击改为降序"]')).toBeTruthy();
  await change(select('素材用途'), 'new');
  expect(select('延时组内结构').value).toBe('flat');
  await act(async () => root.render(null));
  await act(async () => root.render(<Harness />));
  expect(select('文件排序').value).toBe('name');
  expect(document.querySelector<HTMLElement>('[aria-label="当前升序，点击改为降序"]')).toBeTruthy();
  await change(select('素材用途'), 'new');
  expect(select('延时组内结构').value).toBe('flat');
  expect(window.photography.getMetadata).not.toHaveBeenCalled();
  expect(saved.classification).toMatchObject({ fileSortField: 'name', fileSortDirection: 'asc', timeLapseLayout: 'flat' });
});

test('group layout still persists when a running main process rejects new view preference fields', async () => {
  window.photography.updatePreferences = vi.fn().mockRejectedValue(new Error(
    "Error invoking remote method 'preferences:update': Error: classification.defaultRules：Invalid input；classification.keepEmptySourceFolders：Invalid input；classification：Invalid input",
  ));
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  await change(select('文件排序'), 'modified');
  await click(document.querySelector<HTMLElement>('[aria-label="当前降序，点击改为升序"]')!);
  await change(select('素材用途'), 'new');
  await change(select('延时组内结构'), 'flat');
  expect(document.body.textContent).not.toContain('保存归类视图选项失败');
  expect(window.photography.updatePreferences).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  expect(select('文件排序').value).toBe('modified');
  expect(document.querySelector<HTMLElement>('[aria-label="当前升序，点击改为降序"]')).toBeTruthy();
  await change(select('素材用途'), 'new');
  expect(select('延时组内结构').value).toBe('flat');
});

test('capture sorting reuses unchanged file metadata after revisiting a folder', async () => {
  let changed = false;
  vi.mocked(window.photography.listDirectory).mockImplementation(async (directory) => ({
    directory, parent: '/media', sidecarCount: 0, directories: [], warnings: [],
    files: [1, 2, 3].map((index) => ({
      ...file(index), path: `${directory}/${index}.JPG`,
      identity: { ...file(index).identity, mtimeMs: changed && directory === '/media' && index === 1 ? 999 : index },
    })),
  }));
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  await change(select('文件排序'), 'capture');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(3);
  await click(document.querySelector<HTMLElement>('[aria-label="查看 100CAM 的文件"]')!);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(6);
  await click(document.querySelector<HTMLElement>('[aria-label="查看目录第一层的文件"]')!);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(6);
  changed = true;
  await click(document.querySelector<HTMLElement>('[aria-label="查看 100CAM 的文件"]')!);
  await click(document.querySelector<HTMLElement>('[aria-label="查看目录第一层的文件"]')!);
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(7);
});


test('batch proxy marking preserves one root for a selected subtree', async () => {
  const onAssignments = vi.fn();
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed', '/media/mixed/sub'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} onAssignments={onAssignments} onGroups={vi.fn()} />));
  await change(select('修改用途的对象'), 'selected'); await change(select('素材用途'), 'proxy'); await click(button('应用用途'));
  expect(onAssignments).toHaveBeenCalledWith([expect.objectContaining({ path: '/media/mixed', scope: 'folder', purpose: 'proxy' })]);
});

test('root scope and global exclusions update the overview and prepared request', async () => {
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValue({ root: '/media', rootExtensions: [{ extension: 'JPG', count: 1 }], warnings: [], topLevelFolders: ['100CAM', '101CAM'].map((name) => ({ path: `/media/${name}`, name, fileCount: 1, extensions: [{ extension: 'JPG', count: 1 }], children: [] })) });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  preferences.classification!.excludedExtensions = ['JPG'];
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/media" />));
  await click(button('全选子文件夹'));
  expect(document.querySelector('[aria-label="暂不处理统计"]')?.textContent).toContain('3 个文件');
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择目录第一层文件"]')!);
  expect(document.querySelector('[aria-label="普通素材统计"]')?.textContent).toContain('0 个文件');
  expect(document.querySelector('[aria-label="暂不处理统计"]')?.textContent).toContain('2 个文件');
  await click(document.querySelector<HTMLElement>('[aria-label="编辑 100CAM 的用途"]')!);
  expect(document.querySelector('[aria-label="排除 JPG"]')).toBeNull();
  expect(document.body.textContent).toContain('全局排除：JPG');
  await change(select('素材用途'), 'new'); await change(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!, '日落'); await click(button('创建并加入延时组'));
  expect(document.querySelector('[aria-label="延时摄影统计"]')?.textContent).toContain('0 个文件');
  expect(document.querySelector('[aria-label="暂不处理统计"]')?.textContent).toContain('2 个文件');
  await click(button('配置归类规则')); await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({ includeRootFiles: false, exclusions: [{ path: '/media', extensions: ['JPG'] }] }));
});

test('closing the file list while capture times load must not leave folder actions disabled', async () => {
  vi.mocked(window.photography.getMetadata).mockImplementation(() => new Promise(() => {}));
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} initialSortField="capture" onAssignments={vi.fn()} onGroups={vi.fn()} />));
  await change(select('修改用途的对象'), 'files');
  expect(document.body.textContent).toContain('正在读取拍摄时间');
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  expect(button('应用到所选 1 个文件').disabled).toBe(false);
  const details = document.querySelector<HTMLDetailsElement>('.purpose-files')!;
  await act(async () => { details.open = false; details.dispatchEvent(new Event('toggle')); });
  await change(select('修改用途的对象'), 'folder');
  expect(button('应用用途').disabled).toBe(false);
});

test('reopening a changed directory removes stale file selections', async () => {
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} onAssignments={vi.fn()} onGroups={vi.fn()} />));
  await change(select('修改用途的对象'), 'files'); await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  const details = document.querySelector<HTMLDetailsElement>('.purpose-files')!;
  await act(async () => { details.open = false; details.dispatchEvent(new Event('toggle')); });
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', parent: '/media', sidecarCount: 0, directories: [], files: [file(2)], warnings: [] });
  await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
  expect(document.body.textContent).toContain('已选 0 / 1');
  expect(button('应用到所选').disabled).toBe(true);
});

test('root-layer purpose edits do not mark all child folders', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  expect(select('修改用途的对象').selectedOptions[0].textContent).toBe('仅目录第一层文件');
  await change(select('素材用途'), 'skip'); await click(button('应用用途'));
  expect(document.querySelector('[aria-label="编辑 素材目录 的用途"]')?.textContent).toContain('暂不处理');
  expect(document.querySelector('[aria-label="编辑 100CAM 的用途"]')?.textContent).toContain('普通素材');
  expect(document.querySelector('[aria-label="编辑 Cam_Proxy 的用途"]')?.textContent).toContain('代理视频');
});

test('clear selection resets shift anchor and global exclusions cannot be picked', async () => {
  const onAssignments = vi.fn();
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} onAssignments={onAssignments} onGroups={vi.fn()} />));
  await change(select('修改用途的对象'), 'files'); await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  await click(button('清空选择'));
  await act(async () => document.querySelector<HTMLElement>('[aria-label="选择文件 3.JPG"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  expect(document.body.textContent).toContain('已选 1 / 3');
  await change(select('素材用途'), 'skip'); await click(button('应用到所选'));
  expect(onAssignments).toHaveBeenCalledWith([expect.objectContaining({ path: '/media/mixed/3.JPG', purpose: 'skip', scope: 'file' })]);
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]} config={DEFAULT_PURPOSE_CONFIG} exclusions={[{ path: '/media', extensions: ['JPG'] }]} onAssignments={onAssignments} onGroups={vi.fn()} />));
  await click(button('全选本层文件'));
  expect(document.body.textContent).toContain('已选 0 / 3');
  expect(document.querySelector<HTMLInputElement>('[aria-label="选择文件 1.JPG"]')?.disabled).toBe(true);
  expect(button('应用到所选').disabled).toBe(true);
});


test('global suffix settings normalize, save and survive remounting', async () => {
  let saved = structuredClone(DEFAULT_PREFERENCES);
  window.photography.updatePreferences = vi.fn().mockImplementation(async (patch) => {
    saved = { ...saved, ...patch }; return saved;
  });
  function Settings() {
    const [preferences, setPreferences] = useState<AppPreferences | null>(saved);
    return <ClassificationDefaultsSettings preferences={preferences!} setPreferences={setPreferences} />;
  }
  await act(async () => root.render(<Settings />));
  await change(document.querySelector<HTMLInputElement>('[aria-label="全局排除后缀"]')!, '.jpg, MP4 jpg');
  await click(button('保存归类设置'));
  expect(window.photography.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({ classification: expect.objectContaining({ excludedExtensions: ['JPG', 'MP4'] }) }));
  expect(button('保存归类设置').disabled).toBe(true);
  await act(async () => root.render(null));
  await act(async () => root.render(<Settings />));
  expect(document.querySelector<HTMLInputElement>('[aria-label="全局排除后缀"]')!.value).toBe('JPG, MP4');
});


test('mixed directory uses one purpose control and groups only the selected JPG and RAW', async () => {
  const raw = { ...file(2), name: '2.ARW', path: '/media/mixed/2.ARW', extension: 'ARW', kind: 'raw' as const };
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', parent: '/media', sidecarCount: 0, directories: [], warnings: [], files: [file(1), raw, file(3)] });
  let latest: ClassificationAssignment[] = [];
  let latestGroups: TimeLapseGroup[] = [];
  const sidecars = ['XMP'];
  function Harness() {
    const [assignments, setAssignments] = useState<ClassificationAssignment[]>([]);
    const [groups, setGroups] = useState<TimeLapseGroup[]>([]);
    latest = assignments; latestGroups = groups;
    return <ClassificationPurposeEditor root="/media" directory="/media/mixed" selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={sidecars} assignments={assignments} groups={groups} config={DEFAULT_PURPOSE_CONFIG} onAssignments={setAssignments} onGroups={setGroups} />;
  }
  await act(async () => root.render(<Harness />));
  expect(document.querySelector('.purpose-files')).toBeTruthy();
  expect(document.querySelector('[aria-label="预览 2.ARW"] .format-stamp')?.textContent).toBe('ARW');
  expect(document.body.textContent).not.toContain('挑选部分文件（混合目录）');
  await change(select('修改用途的对象'), 'files');
  expect(document.querySelectorAll('[aria-label="素材用途"]')).toHaveLength(1);
  expect(document.querySelector('[aria-label="所选文件用途"]')).toBeNull();
  expect(button('应用到所选 0 个文件').disabled).toBe(true);
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 2.ARW"]')!);
  await change(select('素材用途'), 'new');
  await change(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!, '积雨云');
  await click(button('创建并加入延时组'));
  expect(latest.map((item) => item.path)).toEqual(['/media/mixed/1.JPG', '/media/mixed/2.ARW']);
  expect(latest.every((item) => item.scope === 'file' && item.purpose === 'timelapse')).toBe(true);
  expect(latestGroups[0].splitFormats).toBe(true);
  const cards = [...document.querySelectorAll('.purpose-file-card')];
  expect(cards.find((card) => card.textContent?.includes('3.JPG'))?.textContent).toContain('普通素材');
  expect(cards.find((card) => card.textContent?.includes('1.JPG'))?.textContent).toContain('积雨云');
  await change(select('修改用途的对象'), 'folder');
  expect(document.querySelector('.purpose-files')).toBeTruthy();
  expect(document.querySelectorAll('[aria-label="素材用途"]')).toHaveLength(1);
});

test('ordinary and proxy file overrides remain visible under a timelapse directory', async () => {
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValue({ root: '/media', rootExtensions: [], warnings: [], topLevelFolders: [{ path: '/media/mixed', name: 'mixed', fileCount: 3, extensions: [{ extension: 'JPG', count: 3 }], children: [] }] });
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  await click(button('全选子文件夹'));
  await click(document.querySelector<HTMLElement>('[aria-label="编辑 mixed 的用途"]')!);
  await change(select('素材用途'), 'new');
  const groupName = '积雨云从清晨到日落的完整延时拍摄';
  await change(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!, groupName);
  await click(button('创建并加入延时组'));
  await change(select('修改用途的对象'), 'files');
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 1.JPG"]')!);
  await change(select('素材用途'), 'ordinary');
  await click(button('应用到所选 1 个文件'));
  await click(button('清空选择'));
  await click(document.querySelector<HTMLElement>('[aria-label="选择文件 2.JPG"]')!);
  await change(select('素材用途'), 'proxy');
  await click(button('应用到所选 1 个文件'));
  const badge = document.querySelector<HTMLElement>('[aria-label="编辑 mixed 的用途"]')!;
  expect([...badge.querySelectorAll('.purpose-badge__tag')].map((tag) => tag.textContent)).toEqual([
    `延时 · ${groupName}`, '单独 普通素材 · 1', '单独 代理视频 · 1',
  ]);
  expect(badge.title).toContain(groupName);
  expect(document.querySelector('[aria-label="普通素材统计"]')?.textContent).toContain('1 个文件');
  expect(document.querySelector('[aria-label="延时摄影统计"]')?.textContent).toContain('1 个文件');
  expect(document.querySelector('[aria-label="代理视频统计"]')?.textContent).toContain('1 个文件');
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({ assignments: [
    expect.objectContaining({ path: '/media/mixed', purpose: 'timelapse', scope: 'folder' }),
    expect.objectContaining({ path: '/media/mixed/1.JPG', purpose: 'ordinary', scope: 'file' }),
    expect.objectContaining({ path: '/media/mixed/2.JPG', purpose: 'proxy', scope: 'file' }),
  ] }));
});

test('10,000 single-file purpose marks update source and directory summaries without mounting the whole list', async () => {
  const many = Array.from({ length: 10000 }, (_, index) => file(index));
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValue({ root: '/media', rootExtensions: [], warnings: [],
    topLevelFolders: [{ path: '/media/mixed', name: 'mixed', fileCount: many.length, extensions: [{ extension: 'JPG', count: many.length }], children: [] }] });
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', parent: '/media', files: many, warnings: [], sidecarCount: 0, directories: [] });
  await act(async () => root.render(<ClassificationWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} initialRoot="/media" />));
  await click(document.querySelector('[aria-label="选择 mixed 及子文件夹"]')!);
  await click(document.querySelector('[aria-label="编辑 mixed 的用途"]')!);
  await click(button('全选本层文件')); await change(select('素材用途'), 'skip'); await click(button('应用到所选 10000 个文件'));
  expect(document.querySelector('[aria-label="暂不处理统计"]')?.textContent).toContain('10000 个文件');
  expect(document.querySelector('[aria-label="普通素材统计"]')?.textContent).toContain('0 个文件');
  expect(document.querySelector('[aria-label="编辑 mixed 的用途"]')?.textContent).toContain('单独 暂不处理 · 10000');
  const surface = document.querySelector<HTMLElement>('.purpose-file-grid')!;
  expect(surface.dataset.listCount).toBe('10000');
  expect(document.querySelectorAll('.purpose-file-card').length).toBeLessThan(60);
  await act(async () => surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(document.activeElement?.closest('[data-list-index]')?.getAttribute('data-list-index')).toBe('9999');
  expect(document.querySelectorAll('.purpose-file-card').length).toBeLessThan(60);
  expect(document.body.textContent).not.toContain('下一页');
});

test('定位远处文件后可从勾选框继续移动和连选，查找本身不改用途', async () => {
  const many = Array.from({ length: 2000 }, (_, index) => file(index));
  vi.mocked(window.photography.listDirectory).mockResolvedValue({ directory: '/media/mixed', parent: '/media', files: many, warnings: [], sidecarCount: 0, directories: [] });
  const assign = vi.fn();
  await act(async () => root.render(<ClassificationPurposeEditor root="/media" directory="/media/mixed"
    selectedFolders={new Set(['/media/mixed'])} sidecarExtensions={['XMP']} assignments={[]} groups={[]}
    config={DEFAULT_PURPOSE_CONFIG} onAssignments={assign} onGroups={vi.fn()} initialSortDirection="asc" />));
  const field = document.querySelector<HTMLInputElement>('input[aria-label="定位本层文件"]')!;
  await change(field, '1599.jpg');
  expect(document.querySelector('[data-located]')?.textContent).toContain('1599.JPG');
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(document.activeElement?.getAttribute('aria-label')).toBe('预览 1599.JPG');
  const checkbox = document.querySelector<HTMLInputElement>('[aria-label="选择文件 1599.JPG"]')!;
  await act(async () => { checkbox.focus(); checkbox.click(); });
  await act(async () => checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true })));
  expect(document.activeElement?.getAttribute('aria-label')).toBe('选择文件 1600.JPG');
  expect(document.querySelector('.purpose-target')?.textContent).toContain('2 个文件');
  expect(document.querySelectorAll('.purpose-file-card').length).toBeLessThan(60);
  expect(assign).not.toHaveBeenCalled();
});
