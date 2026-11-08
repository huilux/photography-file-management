/** @vitest-environment jsdom */
import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '../src/renderer/App';
import { ClassificationWorkspace } from '../src/renderer/screens/ClassificationWorkspace';
import { createClassificationDraft, type ClassificationDraft } from '../src/renderer/lib/classification-draft';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

vi.mock('../src/renderer/screens/BrowserWorkspace', () => ({ BrowserWorkspace: () => <div>浏览内容</div> }));
vi.mock('../src/renderer/screens/ReconcileWorkspace', () => ({ ReconcileWorkspace: () => <div>对账内容</div> }));
vi.mock('../src/renderer/screens/DuplicatesWorkspace', () => ({ DuplicatesWorkspace: () => <div>重复内容</div> }));
vi.mock('../src/renderer/screens/ImportWorkspace', () => ({ ImportWorkspace: () => <div>导入内容</div> }));
let root: Root;
let saved: AppPreferences;
const node = { path: '/photos/DCIM', name: 'DCIM', fileCount: 2, extensions: [{ extension: 'JPG', count: 2 }], children: [] };
const scan = { topLevelFolders: [node], rootExtensions: [{ extension: 'TXT', count: 1 }], warnings: [] };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes(text))!;
const field = (label: string) => document.querySelector<HTMLInputElement>(label === '目标文件夹' ? '.rule-card input' : `[aria-label="${label}"]`)!;
async function click(text: string) { expect(button(text), text).toBeTruthy(); await act(async () => button(text).click()); }
async function input(label: string, value: string) {
  await act(async () => { const element = field(label); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function workspace(index: number) {
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: String(index), altKey: true, bubbles: true })));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  saved = { ...structuredClone(DEFAULT_PREFERENCES), lastWorkspace: 'settings' };
  window.photography = {
    getPreferences: vi.fn().mockImplementation(async () => saved),
    getFileTask: vi.fn().mockResolvedValue(null),
    getRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getImportRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    updatePreferences: vi.fn(async patch => { saved = { ...saved, ...patch, classification: { ...saved.classification!, ...patch.classification } }; return saved; }),
    chooseDirectory: vi.fn().mockResolvedValue({ path: '/photos' }),
    getUndoSummary: vi.fn().mockResolvedValue({ available: false }),
    scanSourceFolders: vi.fn().mockResolvedValue(scan),
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', files: [], sidecarCount: 0, directories: [], warnings: [] }),
    cancelPreparation: vi.fn().mockResolvedValue(true),
    cancelDirectoryListing: vi.fn().mockResolvedValue(true),
    onClassificationProgress: vi.fn().mockReturnValue(() => {}),
    executeClassification: vi.fn(),
    createClassificationPlan: vi.fn(async request => ({ ...request, id: crypto.randomUUID(), createdAt: '', foldersToCreate: [], moves: [], staying: [], issues: [],
      summary: { mediaMoves: 0, sidecarMoves: 0, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 } })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); localStorage.clear(); });

test('App keeps unsaved setting fields and the active module across workspace switches', async () => {
  await act(async () => root.render(<App />));
  await input('规则 1 目标目录', 'Photo/未完成输入/');
  await input('全局排除后缀', 'jpg, ');
  await click('附属文件');
  await act(async () => field('删除 XMP').click());
  await input('新增附属文件后缀', '.未添加');
  await workspace(2); await workspace(6);
  expect(document.querySelector('[aria-label="删除 XMP"]')).toBeNull();
  expect(field('新增附属文件后缀').value).toBe('.未添加');
  expect(document.querySelector('.settings-sidebar [aria-pressed="true"]')?.textContent).toContain('附属文件');
  await act(async () => document.querySelector<HTMLButtonElement>('.settings-sidebar button')!.click());
  expect(field('规则 1 目标目录').value).toBe('Photo/未完成输入/');
  expect(field('全局排除后缀').value).toBe('jpg, ');
  expect(document.querySelector('.settings-save-bar')?.textContent).toContain('有未保存的修改');
  expect(vi.mocked(window.photography.updatePreferences).mock.calls.every(([patch]) => !patch.sidecarExtensions && !patch.classification)).toBe(true);
});

test.each(['success', 'failure'] as const)('an unmounted settings save publishes its %s to the next visit', async outcome => {
  await act(async () => root.render(<App />)); await click('附属文件');
  await act(async () => field('删除 XMP').click());
  let finish!: (value: AppPreferences) => void; let fail!: (error: Error) => void;
  const ordinary = vi.mocked(window.photography.updatePreferences).getMockImplementation()!;
  vi.mocked(window.photography.updatePreferences).mockImplementation(patch => patch.sidecarExtensions
    ? new Promise((resolve, reject) => { finish = resolve; fail = reject; }) : ordinary(patch));
  await click('保存更改'); await workspace(2); await workspace(6);
  expect(field('删除 ACR').disabled).toBe(true);
  await workspace(2);
  await act(async () => outcome === 'success' ? finish({ ...saved, sidecarExtensions: ['ACR', 'PP3'] }) : fail(new Error('设置暂不可写')));
  await workspace(6);
  expect(field('删除 ACR').disabled).toBe(false);
  expect(document.querySelector('[aria-label="删除 XMP"]')).toBeNull();
  expect(document.body.textContent).toContain(outcome === 'success' ? '附属文件后缀已保存' : '设置暂不可写');
  if (outcome === 'failure') expect(button('保存更改').disabled).toBe(false);
});

test.each(['success', 'failure'] as const)('leaving during a keyboard save retains its draft and publishes %s on return', async outcome => {
  await act(async () => root.render(<App />)); await click('键位方式');
  await act(async () => document.querySelector<HTMLInputElement>('[name="keyboard-mode"][value="vim"]')!.click());
  let finish!: (value: AppPreferences) => void, fail!: (error: Error) => void;
  const ordinary = vi.mocked(window.photography.updatePreferences).getMockImplementation()!;
  vi.mocked(window.photography.updatePreferences).mockImplementation(patch => patch.keyboardMode
    ? new Promise((resolve, reject) => { finish = resolve; fail = reject; }) : ordinary(patch));
  await click('保存键位设置'); await workspace(2); await workspace(6);
  expect(document.querySelector<HTMLFieldSetElement>('.keyboard-mode-options')!.disabled).toBe(true);
  await workspace(2);
  await act(async () => outcome === 'success' ? finish({ ...saved, keyboardMode: 'vim' }) : fail(new Error('键位暂不可写')));
  await workspace(6);
  expect(document.querySelector<HTMLFieldSetElement>('.keyboard-mode-options')!.disabled).toBe(false);
  expect(document.querySelector<HTMLInputElement>('[name="keyboard-mode"][value="vim"]')!.checked).toBe(true);
  expect(document.body.textContent).toContain(outcome === 'success' ? '键位设置已保存并生效' : '键位暂不可写');
});

test('App restores classification editing intent after rescanning and requires a new plan', async () => {
  await act(async () => root.render(<App />)); await workspace(4); await click('选择素材目录');
  await act(async () => field('选择 DCIM 及子文件夹').click());
  const purpose = document.querySelector<HTMLSelectElement>('[aria-label="素材用途"]')!;
  await act(async () => { purpose.value = 'proxy'; purpose.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('应用用途到当前目录');
  await click('配置归类规则'); await click('生成可编辑的建议');
  await input('目标文件夹', 'Photo/精选');
  await act(async () => document.querySelector<HTMLInputElement>('.classification-cleanup-option input')!.click());
  await click('检查移动计划');
  const before = vi.mocked(window.photography.createClassificationPlan).mock.calls[0][0];
  await workspace(6); await workspace(4);
  expect(window.photography.scanSourceFolders).toHaveBeenCalledTimes(2);
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  expect(button('确认并开始归类')).toBeUndefined();
  expect(document.body.textContent).toContain('已恢复本次归类草稿');
  await click('配置归类规则');
  expect(field('目标文件夹').value).toBe('Photo/精选');
  expect(document.querySelector<HTMLInputElement>('.classification-cleanup-option input')!.checked).toBe(false);
  await click('检查移动计划');
  const after = vi.mocked(window.photography.createClassificationPlan).mock.calls[1][0];
  expect(after).toMatchObject({ root: before.root, sourceFolders: before.sourceFolders, rules: before.rules, assignments: before.assignments, keepEmptySourceFolders: false, sidecarResolutions: {} });
  expect(after.taskId).not.toBe(before.taskId);
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
});

function DraftHarness({ initial }: { initial: ClassificationDraft }) {
  const [draft, setDraft] = useState<ClassificationDraft | null>(initial);
  return <ClassificationWorkspace preferences={saved} session={{ value: draft, set: setDraft }} />;
}
function populatedDraft(): ClassificationDraft {
  return { ...createClassificationDraft(saved), root: '/photos', activeFolder: '/photos/DCIM', selectedFolders: new Set(['/photos/DCIM']),
    assignments: [{ path: '/photos/DCIM/a.JPG', scope: 'file', purpose: 'proxy' }], rules: [{ id: 'jpg', extensions: ['JPG'], folderName: 'Photo' }] };
}

test('failed or cancelled draft validation preserves inputs and blocks planning until a successful retry', async () => {
  vi.mocked(window.photography.listDirectory).mockRejectedValueOnce(new Error('介质暂不可读'));
  await act(async () => root.render(<DraftHarness initial={populatedDraft()} />));
  expect(document.body.textContent).toContain('介质暂不可读');
  expect(button('配置归类规则')).toBeUndefined();
  let finish!: (value: typeof scan) => void;
  vi.mocked(window.photography.scanSourceFolders).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click('重新核对草稿目录'); await click('取消');
  await act(async () => finish(scan));
  expect(button('配置归类规则')).toBeUndefined();
  await click('重新核对草稿目录');
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  expect(document.body.textContent).toContain('已移除 1 项失效');
  await click('配置归类规则'); expect(field('目标文件夹').value).toBe('Photo');
});

test('StrictMode restarts cancelled draft validation and reaches a verified source view', async () => {
  const initial = { ...populatedDraft(), assignments: [] };
  await act(async () => root.render(<StrictMode><DraftHarness initial={initial} /></StrictMode>));
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  expect(button('配置归类规则').disabled).toBe(false);
  expect(document.body.textContent).not.toContain('尚未完成目录核对');
});

test('leaving during plan preparation cancels it and a late old plan cannot replace the restored draft', async () => {
  await act(async () => root.render(<App />)); await workspace(4); await click('选择素材目录');
  await act(async () => field('选择 DCIM 及子文件夹').click());
  await click('配置归类规则'); await click('生成可编辑的建议');
  let finish!: (value: Awaited<ReturnType<PhotographyApi['createClassificationPlan']>>) => void;
  const ordinary = vi.mocked(window.photography.createClassificationPlan).getMockImplementation()!;
  vi.mocked(window.photography.createClassificationPlan).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click('检查移动计划');
  const request = vi.mocked(window.photography.createClassificationPlan).mock.calls[0][0];
  await workspace(2);
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(request.taskId);
  await workspace(4);
  await act(async () => finish(await ordinary(request)));
  expect(button('确认并开始归类')).toBeUndefined();
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  await click('配置归类规则'); expect(field('目标文件夹').value).toBeTruthy();
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
});

test('an unfinished timelapse group form keeps its input and file-only scope without restoring old file selections', async () => {
  await act(async () => root.render(<App />)); await workspace(4); await click('选择素材目录');
  const scope = document.querySelector<HTMLSelectElement>('[aria-label="修改用途的对象"]')!;
  const purpose = document.querySelector<HTMLSelectElement>('[aria-label="素材用途"]')!;
  await act(async () => { scope.value = 'files'; scope.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { purpose.value = 'new'; purpose.dispatchEvent(new Event('change', { bubbles: true })); });
  await input('延时拍摄名称', '还没创建的延时');
  await act(async () => field('连续编号用于视频').click());
  await workspace(2); await workspace(4);
  expect(field('延时拍摄名称').value).toBe('还没创建的延时');
  expect(field('连续编号用于视频').checked).toBe(true);
  expect(document.querySelector<HTMLSelectElement>('[aria-label="修改用途的对象"]')!.value).toBe('files');
  expect(button('创建并加入延时组').disabled).toBe(true);
});

test('classification settings saving in the background releases its editing lock on return', async () => {
  await act(async () => root.render(<App />));
  await input('规则 1 目标目录', 'Photo/保存草稿');
  let finish!: (value: AppPreferences) => void;
  const ordinary = vi.mocked(window.photography.updatePreferences).getMockImplementation()!;
  vi.mocked(window.photography.updatePreferences).mockImplementation(patch => patch.classification
    ? new Promise(resolve => { finish = resolve; }) : ordinary(patch));
  await act(async () => document.querySelector<HTMLButtonElement>('.settings-save-bar button:last-child')!.click());
  await workspace(2); await workspace(6);
  expect(button('正在保存').disabled).toBe(true);
  await act(async () => finish({ ...saved, classification: { ...saved.classification!, defaultRules: saved.classification!.defaultRules.map((rule, index) => index === 0 ? { ...rule, folderName: 'Photo/保存草稿' } : rule) } }));
  expect(document.body.textContent).toContain('归类设置已保存');
  expect(field('规则 1 目标目录').value).toBe('Photo/保存草稿');
});

test('unmounting during file-mark validation cancels the owned directory read and drops its late result', async () => {
  let finish!: (value: Awaited<ReturnType<PhotographyApi['listDirectory']>>) => void;
  vi.mocked(window.photography.listDirectory).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const set = vi.fn();
  await act(async () => root.render(<ClassificationWorkspace preferences={saved} session={{ value: populatedDraft(), set }} />));
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(1);
  const id = vi.mocked(window.photography.listDirectory).mock.calls[0][2];
  await act(async () => root.render(<div>其他工作区</div>));
  expect(window.photography.cancelPreparation).toHaveBeenCalledWith(id);
  await act(async () => finish({ directory: '/photos/DCIM', files: [], sidecarCount: 0, directories: [], warnings: [] }));
  expect(set).not.toHaveBeenCalled();
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});

test('an incomplete source scan leaves the original draft intact for a later retry', async () => {
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValueOnce({ ...scan, topLevelFolders: [], warnings: [{ path: '/photos/DCIM', reason: '暂不可读' }] });
  const initial = { ...populatedDraft(), assignments: [] };
  await act(async () => root.render(<DraftHarness initial={initial} />));
  expect(document.body.textContent).toContain('草稿仍保留');
  expect(button('配置归类规则')).toBeUndefined();
  await click('重新核对草稿目录');
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  expect(initial.selectedFolders.size).toBe(1);
});

test.each(['symlink-skipped', 'special-file-skipped'] as const)('draft restoration accepts %s without restoring old authorization', async code => {
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValueOnce({ ...scan, warnings: [{ path: '/photos/skipped', reason: '按规则跳过', code }] });
  await act(async () => root.render(<DraftHarness initial={{ ...populatedDraft(), assignments: [] }} />));
  expect(field('选择 DCIM 及子文件夹').checked).toBe(true);
  expect(button('配置归类规则').disabled).toBe(false);
  expect(document.body.textContent).toContain('已按规则跳过 1 项');
  expect(document.body.textContent).toContain('已恢复本次归类草稿');
  expect(button('确认并开始归类')).toBeUndefined();
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});

test('policy skips never hide an unreadable or legacy warning during restoration', async () => {
  vi.mocked(window.photography.scanSourceFolders).mockResolvedValueOnce({ ...scan, warnings: [
    { path: '/photos/alias', reason: '按规则跳过', code: 'symlink-skipped' },
    { path: '/photos/DCIM', reason: 'EACCES: denied', code: 'unreadable' },
  ] });
  await act(async () => root.render(<DraftHarness initial={{ ...populatedDraft(), assignments: [] }} />));
  expect(button('配置归类规则')).toBeUndefined();
  expect(document.body.textContent).toContain('/photos/DCIM：EACCES: denied');
  expect(document.body.textContent).toContain('草稿仍保留');
});
