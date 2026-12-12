/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationWorkspace } from '../src/renderer/screens/ClassificationWorkspace';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { AppPreferences, ClassificationProgress, PhotographyApi } from '../src/shared/contracts';

let root: Root;
let preferences: AppPreferences;
const folder = (name: string, extension: string, children: ReturnType<typeof leaf>[] = []) => ({
  path: `/photos/${name}`, name: name.split('/').at(-1)!, fileCount: 1, extensions: [{ extension, count: 1 }], children,
});
function leaf(name: string, extension: string) { return { path: `/photos/${name}`, name: name.split('/').at(-1)!, fileCount: 1, extensions: [{ extension, count: 1 }], children: [] }; }
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(text))!;
async function click(element: HTMLElement) { expect(element).toBeTruthy(); await act(async () => element.click()); }
async function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  preferences = structuredClone(DEFAULT_PREFERENCES);
  window.photography = {
    chooseDirectory: vi.fn().mockResolvedValue(null),
    getUndoSummary: vi.fn().mockResolvedValue({ available: false }),
    discardUndo: vi.fn().mockResolvedValue(undefined),
    onClassificationProgress: vi.fn().mockReturnValue(() => {}),
    scanSourceFolders: vi.fn().mockResolvedValue({
      topLevelFolders: [folder('DCIM', 'JPG', [leaf('DCIM/RAW', 'RW2'), leaf('DCIM/Video', 'MP4')])],
      rootExtensions: [{ extension: 'TXT', count: 1 }], warnings: [],
    }),
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', sidecarCount: 0, directories: [], files: [], warnings: [] }),
    createClassificationPlan: vi.fn().mockImplementation(async (request) => ({
      ...request, id: 'plan', createdAt: '', foldersToCreate: [], moves: [], staying: [], issues: [],
      summary: { mediaMoves: 0, sidecarMoves: 0, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 },
    })),
    updatePreferences: vi.fn().mockImplementation(async (patch) => ({ ...preferences, ...patch })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

async function reachConfirmationPlan(vim = false) {
  await act(async () => root.render(<KeyboardModeContext value={vim ? 'vim' : 'standard'}><ClassificationWorkspace preferences={preferences} initialRoot="/photos" /></KeyboardModeContext>));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则')); await click(button('生成可编辑的建议')); await click(button('检查移动计划'));
}

test('最终确认重新读取并展示将被替换的旧撤销记录，提示不触发文件操作', async () => {
  window.photography.executeClassification = vi.fn(() => new Promise(() => undefined));
  await reachConfirmationPlan();
  const oldRoot = '/archive/上一批素材/长目录/'.repeat(4);
  vi.mocked(window.photography.getUndoSummary).mockResolvedValue({ available: true, root: oldRoot, completedAt: '2026-11-06T00:00:00Z', moveCount: 1234 });
  await click(button('确认并开始归类'));
  const warning = document.querySelector('.classification-undo-replacement')!;
  expect(warning.textContent).toContain('替换上一条撤销记录');
  expect(warning.textContent).toContain(oldRoot); expect(warning.textContent).toContain('1234 个文件');
  expect(warning.textContent).toContain('2026'); expect(warning.textContent).toContain('取消本次确认或完整回滚会保留旧记录');
  expect(document.querySelector<HTMLElement>('[aria-label="归类确认详情"]')?.tabIndex).toBe(0);
  expect(window.photography.getUndoSummary).toHaveBeenCalledTimes(2);
  expect(window.photography.executeClassification).not.toHaveBeenCalled(); expect(window.photography.discardUndo).not.toHaveBeenCalled();
  await click(button('移动 0 个文件'));
  expect(window.photography.executeClassification).toHaveBeenCalledOnce();
  expect(window.photography.executeClassification).toHaveBeenCalledWith('plan');
});

test('核对旧撤销信息时仍可取消，旧回包不会污染下次无旧记录的确认', async () => {
  window.photography.executeClassification = vi.fn();
  await reachConfirmationPlan();
  let resolveOld!: (value: Awaited<ReturnType<PhotographyApi['getUndoSummary']>>) => void;
  vi.mocked(window.photography.getUndoSummary).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  await click(button('确认并开始归类'));
  expect(button('移动 0 个文件').disabled).toBe(true); expect(button('返回检查').disabled).toBe(false);
  await click(button('返回检查'));
  await click(button('确认并开始归类'));
  expect(button('移动 0 个文件').disabled).toBe(false);
  await act(async () => resolveOld({ available: true, root: '/stale', moveCount: 999 }));
  expect(document.querySelector('.classification-undo-replacement')?.textContent).not.toContain('/stale');
  expect(document.querySelector('.classification-undo-replacement')?.textContent).not.toContain('替换上一条');
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
});

test('旧撤销信息读取失败明确告知替换影响，允许重试而不额外增加确认步骤', async () => {
  await reachConfirmationPlan();
  vi.mocked(window.photography.getUndoSummary).mockRejectedValueOnce(new Error('磁盘暂时不可读'));
  await click(button('确认并开始归类'));
  expect(document.querySelector('.classification-undo-replacement')?.textContent).toContain('磁盘暂时不可读');
  expect(document.querySelector('.classification-undo-replacement')?.textContent).toContain('若已有旧记录，将被替换');
  expect(button('移动 0 个文件').disabled).toBe(false);
  vi.mocked(window.photography.getUndoSummary).mockResolvedValueOnce({ available: true, root: '/recovered', moveCount: 5 });
  await click(button('重新读取撤销信息'));
  expect(document.querySelector('.classification-undo-replacement')?.textContent).toContain('/recovered');
  expect(document.querySelector('.classification-undo-replacement')?.textContent).not.toContain('磁盘暂时不可读');
});

test('撤销记录读取失败会显示错误，放弃失败时仍保留撤销入口', async () => {
  vi.mocked(window.photography.getUndoSummary).mockRejectedValueOnce(new Error('记录暂时不可读'));
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} />));
  expect(document.body.textContent).toContain('读取撤销记录失败：记录暂时不可读');

  vi.mocked(window.photography.getUndoSummary).mockResolvedValue({
    available: true, root: '/photos', completedAt: '2026-09-18', moveCount: 2,
  });
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} />));
  vi.mocked(window.photography.discardUndo).mockRejectedValueOnce(new Error('无法写入记录'));
  await click(button('放弃撤销记录'));
  expect(document.body.textContent).toContain('放弃撤销记录失败：无法写入记录');
  expect(button('放弃撤销记录')).toBeTruthy();
});

test('停止归类请求失败会显示原因并允许重试', async () => {
  vi.mocked(window.photography.getUndoSummary).mockResolvedValueOnce({
    available: true, root: '/photos', completedAt: '2026-09-18', moveCount: 2,
  });
  window.photography.executeClassification = vi.fn(() => new Promise(() => undefined));
  window.photography.stopClassification = vi.fn().mockRejectedValueOnce(new Error('进程暂时不可用'));
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  await click(button('检查移动计划'));
  await click(button('确认并开始归类'));
  expect(document.activeElement).toBe(button('返回检查'));
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
  await click(button('确认并开始归类'));
  await click(button('移动 0 个文件'));
  expect(document.body.textContent).not.toContain('放弃撤销记录');
  await click(button('停止并回滚'));
  expect(document.body.textContent).toContain('停止归类失败：进程暂时不可用');
  expect(button('停止并回滚').disabled).toBe(false);
});

test('归类失败留下安全记录时立即交给恢复页处理', async () => {
  const onRecoveryChange = vi.fn();
  window.photography.executeClassification = vi.fn().mockResolvedValue({ status: 'failed', moved: 2, issues: [], message: '安全记录收尾未完成' });
  window.photography.getRecoverySummary = vi.fn().mockResolvedValue({ required: true, phase: 'committed', root: '/photos' });
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" onRecoveryChange={onRecoveryChange} />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  await click(button('检查移动计划'));
  await click(button('确认并开始归类'));
  await click(button('移动 0 个文件'));
  expect(onRecoveryChange).toHaveBeenCalledWith({ required: true, phase: 'committed', root: '/photos' });
});

test('撤销期间显示独立进度与停止入口，安全收尾时禁用停止', async () => {
  const onExecutionStateChange = vi.fn();
  let progress!: (value: ClassificationProgress) => void;
  let finish!: (value: Awaited<ReturnType<PhotographyApi['undoLastClassification']>>) => void;
  vi.mocked(window.photography.onClassificationProgress).mockImplementation((callback) => { progress = callback; return () => {}; });
  vi.mocked(window.photography.getUndoSummary).mockResolvedValue({ available: true, root: '/photos', moveCount: 2 });
  window.photography.undoLastClassification = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  window.photography.stopClassification = vi.fn().mockResolvedValue(undefined);
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} onExecutionStateChange={onExecutionStateChange} />));
  await click(button('查看并撤销'));
  await click(button('检查并撤销'));
  expect(onExecutionStateChange).toHaveBeenLastCalledWith(true);
  expect(button('停止并回滚').disabled).toBe(false);
  await act(async () => progress({ operation: 'undo', phase: 'finalizing', completed: 2, total: 2 }));
  expect(document.body.textContent).toContain('正在保存安全记录');
  expect(button('正在完成安全收尾').disabled).toBe(true);
  await act(async () => progress({ operation: 'undo', phase: 'complete', completed: 2, total: 2 }));
  expect(document.body.textContent).not.toContain('停止后将回滚');
  expect(button('正在整理结果').disabled).toBe(true);
  await click(button('正在整理结果'));
  expect(window.photography.stopClassification).not.toHaveBeenCalled();
  await act(async () => finish({ status: 'completed', moved: 2, issues: [], message: '撤销完成' }));
  expect(onExecutionStateChange).toHaveBeenLastCalledWith(false);
});

test('启动时迟到的旧撤销摘要不能覆盖新归类的撤销入口', async () => {
  let finishInitial!: (value: Awaited<ReturnType<PhotographyApi['getUndoSummary']>>) => void;
  vi.mocked(window.photography.getUndoSummary)
    .mockImplementationOnce(() => new Promise((resolve) => { finishInitial = resolve; }))
    .mockResolvedValue({ available: true, root: '/photos', completedAt: '2026-09-18', moveCount: 2 });
  window.photography.executeClassification = vi.fn().mockResolvedValue({
    status: 'completed', moved: 2, issues: [], message: '归类完成',
  });
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  await click(button('检查移动计划'));
  await click(button('确认并开始归类'));
  await click(button('移动 0 个文件'));
  expect(document.body.textContent).toContain('撤销本次归类');
  await act(async () => finishInitial({ available: false }));
  expect(document.body.textContent).toContain('撤销本次归类');
});

test('收起归类面板与往返概览不改变来源、文件或未提交的延时草稿', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  const folder = document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!;
  await click(folder);
  const purpose = document.querySelector<HTMLSelectElement>('[aria-label="素材用途"]')!;
  await act(async () => {
    purpose.value = 'new';
    purpose.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const name = document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')!;
  await input(name, '黄昏');
  const panel = document.querySelector('.classification-purpose-layout')!;
  await click(button('收起目录'));
  await click(button('收起检查器'));
  expect(panel.getAttribute('data-folders')).toBe('false');
  expect(panel.getAttribute('data-inspector')).toBe('false');
  await click(button('查看概览'));
  expect(document.activeElement?.getAttribute('aria-label')).toBe('已选来源用途统计');
  await click(button('返回素材选择'));
  expect(document.activeElement).toBe(panel);
  await click(button('展开目录'));
  await click(button('展开检查器'));
  expect(folder.checked).toBe(true);
  expect(document.querySelector<HTMLInputElement>('[aria-label="延时拍摄名称"]')?.value).toBe('黄昏');
  expect(window.photography.listDirectory).toHaveBeenCalledOnce();
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});

test('补充未分配的默认规则保留手工路径和已选后缀，不会主动创建移动计划', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('添加规则'));
  await input(document.querySelector('.rule-card__folder input')!, '航拍/成片');
  const jpg = [...document.querySelectorAll('label')].find(label => label.textContent?.includes('JPG'))!;
  await click(jpg.querySelector('input')!);
  await click(button('补充未分配的默认规则'));
  const paths = [...document.querySelectorAll<HTMLInputElement>('.rule-card__folder input')].map(item => item.value);
  expect(paths).toEqual(['航拍/成片', 'RAW', 'MP4']);
  expect(document.querySelector('.classification-rule-scope')?.textContent).toContain('TXT × 1');
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
  await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({
    rules: [
      expect.objectContaining({ folderName: '航拍/成片', extensions: ['JPG'] }),
      expect.objectContaining({ folderName: 'RAW', extensions: ['RW2'] }),
      expect.objectContaining({ folderName: 'MP4', extensions: ['MP4'] }),
    ],
  }));
});

test('parent selection cascades, partial selection remains visible, and planning includes the exact chosen scope', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  expect(document.querySelector('.workflow-stepper')).toBeNull();
  expect(document.querySelector('.classification-journey')?.textContent).toContain('/photos');
  expect(document.body.textContent).toContain('素材目录');
  expect(document.body.textContent).not.toContain('相机导入目录');
  const parent = document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!;
  const raw = document.querySelector<HTMLInputElement>('[aria-label="选择 RAW 及子文件夹"]')!;
  const video = document.querySelector<HTMLInputElement>('[aria-label="选择 Video 及子文件夹"]')!;
  await click(parent);
  expect(raw.checked).toBe(true);
  expect(video.checked).toBe(true);
  await click(raw);
  expect(parent.indeterminate).toBe(true);
  expect(video.checked).toBe(true);
  await click(button('配置归类规则'));
  expect(document.querySelector('.rule-composer h2')?.textContent).toContain('普通素材去向');
  await click(button('生成可编辑的建议'));
  const names = [...document.querySelectorAll<HTMLInputElement>('.rule-card__folder input')].map((item) => item.value);
  expect(names).toEqual(['JPG', 'MP4']);
  const keepEmpty = document.querySelector<HTMLInputElement>('.classification-cleanup-option input')!;
  expect(keepEmpty.checked).toBe(true);
  await click(keepEmpty);
  await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({
    sourceFolders: ['/photos/DCIM', '/photos/DCIM/Video'], keepEmptySourceFolders: false,
    rules: expect.arrayContaining([expect.objectContaining({ folderName: 'MP4', extensions: ['MP4'] })]),
  }));
  expect(document.body.textContent).toContain('归类成功后清理，撤销时恢复');
});

test('连续选择素材目录时较慢的旧来源扫描不能覆盖新目录', async () => {
  let finishFirst!: (value: Awaited<ReturnType<PhotographyApi['scanSourceFolders']>>) => void;
  vi.mocked(window.photography.chooseDirectory)
    .mockResolvedValueOnce({ path: '/first' })
    .mockResolvedValueOnce({ path: '/second' });
  vi.mocked(window.photography.scanSourceFolders).mockImplementation(async ({ root: directory }) => {
    if (directory === '/first') return new Promise((resolve) => { finishFirst = resolve; });
    return { root: '/second', topLevelFolders: [], rootExtensions: [{ extension: 'JPG', count: 2 }], warnings: [] };
  });
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} />));
  await click(button('选择素材目录'));
  await click(document.querySelector<HTMLButtonElement>('.classification-journey .path-picker button')!);
  expect(document.querySelector('.classification-journey .path-picker')?.textContent).toContain('/second');
  await act(async () => finishFirst({ root: '/first', topLevelFolders: [], rootExtensions: [{ extension: 'RAW', count: 1 }], warnings: [] }));
  expect(document.querySelector('.classification-journey .path-picker')?.textContent).toContain('/second');
  expect(document.body.textContent).not.toContain('/first');
});

test('更换归类来源失败时旧移动计划立即失效', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  await click(button('检查移动计划'));
  expect(button('确认并开始归类')).toBeTruthy();

  vi.mocked(window.photography.scanSourceFolders).mockRejectedValueOnce(new Error('目录已经移走'));
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/missing" />));
  expect(document.body.textContent).toContain('无法读取所选素材目录：目录已经移走');
  expect(document.querySelector('.class-start')).not.toBeNull();
  expect(document.body.textContent).not.toContain('确认并开始归类');
});

test('生成归类计划期间锁定规则编辑，完成后才显示对应计划', async () => {
  let finishPlan!: (value: Awaited<ReturnType<PhotographyApi['createClassificationPlan']>>) => void;
  vi.mocked(window.photography.createClassificationPlan).mockImplementationOnce((request) =>
    new Promise((resolve) => { finishPlan = (value) => resolve(value); }));
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(button('配置归类规则'));
  await click(button('检查移动计划'));
  expect(document.body.textContent).toContain('生成移动计划');
  expect(document.querySelector('.rule-list')).toBeNull();
  expect(button('返回选择目录')).toBeFalsy();
  await act(async () => finishPlan({
    id: 'plan', root: '/photos', createdAt: '', foldersToCreate: [], moves: [], staying: [], issues: [],
    sourceFolders: [], rules: [], summary: { mediaMoves: 0, sidecarMoves: 0, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 },
  } as Awaited<ReturnType<PhotographyApi['createClassificationPlan']>>));
  expect(document.querySelector('.plan-stage')).not.toBeNull();
});

test('configured nested defaults are used when generating editable suggestions', async () => {
  preferences.classification = { defaultRules: [{ id: 'custom', folderName: 'Photo/JPG', extensions: ['JPG'] }], keepEmptySourceFolders: true };
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  expect(document.querySelector<HTMLInputElement>('.rule-card__folder input')?.value).toBe('Photo/JPG');
  expect(document.querySelectorAll('.rule-card')).toHaveLength(1);
});

test('settings saves nested default paths and prevents duplicate extension assignments', async () => {
  function Harness() {
    const [value, setValue] = useState<AppPreferences | null>(preferences);
    return <SettingsWorkspace preferences={value!} setPreferences={setValue} />;
  }
  await act(async () => root.render(<Harness />));
  await input(document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!, 'Photo/JPG');
  await click(button('保存归类设置'));
  expect(window.photography.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({
    classification: expect.objectContaining({ defaultRules: expect.arrayContaining([expect.objectContaining({ folderName: 'Photo/JPG' })]) }),
  }));
  vi.mocked(window.photography.updatePreferences).mockClear();
  await input(document.querySelector<HTMLTextAreaElement>('[aria-label="规则 2 文件后缀"]')!, 'JPG');
  await click(button('保存归类设置'));
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('后缀 JPG 只能分配到一个目标目录');
});

test('settings module switch keeps unsaved classification draft', async () => {
  function Harness() {
    const [value, setValue] = useState<AppPreferences | null>(preferences);
    return <SettingsWorkspace preferences={value!} setPreferences={setValue} />;
  }
  await act(async () => root.render(<Harness />));
  const target = document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!;
  await input(target, 'Photo/JPG');
  const moduleButtons = document.querySelectorAll<HTMLButtonElement>('.settings-sidebar nav button');
  await click(moduleButtons[1]);
  expect(moduleButtons[1].getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelectorAll('.settings-module:not([hidden])')).toHaveLength(1);
  await click(moduleButtons[0]);
  expect(document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')?.value).toBe('Photo/JPG');
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});

test('万项归类计划连续滚动，保持原位和来源列表有界，确认仍覆盖所有移动', async () => {
  vi.mocked(window.photography.createClassificationPlan).mockImplementation(async request => ({
    ...request, id: 'large-plan', createdAt: '', foldersToCreate: [], issues: [],
    sourceFolders: Array.from({ length: 201 }, (_, i) => `/photos/source-${i}`),
    moves: Array.from({ length: 10000 }, (_, i) => ({ id: String(i), source: `/photos/${i}.JPG`, target: `/photos/JPG/${i}.JPG`, targetFolder: '/photos/JPG', groupId: String(i), kind: 'media' as const, identity: { size: 1, mtimeMs: 1, dev: 1, ino: i } })),
    staying: Array.from({ length: 201 }, (_, i) => `/photos/${i}.TXT`),
    summary: { mediaMoves: 10000, sidecarMoves: 0, staying: 201, foldersToCreate: 0, warnings: 0, blocking: 0 },
  }));
  await reachConfirmationPlan();
  expect(document.querySelectorAll('.plan-transfer').length).toBeLessThan(50);
  expect(document.querySelectorAll('.plan-sources .plan-file').length).toBeLessThan(50);
  expect(document.querySelector('.plan-sources .plan-file')?.textContent).toContain('/photos/source-0');
  expect(document.querySelector('.list-pagination')).toBeNull();
  const end = async () => act(async () => document.querySelector('.plan-scroll')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  await end();
  expect(document.activeElement?.closest('.plan-transfer')?.textContent).toContain('9999.JPG');
  expect(document.querySelectorAll('.plan-transfer').length).toBeLessThan(50);
  await click(button('保持原位 · 201'));
  await end();
  expect(document.querySelector('.plan-staying')?.textContent).toContain('/photos/200.TXT');
  expect(document.querySelectorAll('.plan-staying .plan-file').length).toBeLessThan(50);
  await click(button('确认并开始归类'));
  expect(button('移动 10000 个文件').disabled).toBe(false);
  expect(window.photography.createClassificationPlan).toHaveBeenCalledOnce();
});

test('Vim y waits for undo-record verification, never queues early keys, and uses the final move button', async () => {
  window.photography.executeClassification = vi.fn(() => new Promise(() => undefined));
  await reachConfirmationPlan(true);
  let finish!: (value: Awaited<ReturnType<PhotographyApi['getUndoSummary']>>) => void;
  vi.mocked(window.photography.getUndoSummary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('确认并开始归类'));
  const press = () => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })));
  expect(document.activeElement).toBe(document.querySelector('[data-confirmation-cancel]'));
  await press(); expect(window.photography.executeClassification).not.toHaveBeenCalled();
  await act(async () => finish({ available: true, root: '/previous', moveCount: 1 }));
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
  expect(document.querySelector('.classification-undo-replacement')?.textContent).toContain('替换上一条撤销记录');
  await press(); expect(window.photography.executeClassification).toHaveBeenCalledOnce(); expect(window.photography.executeClassification).toHaveBeenCalledWith('plan');
});

test('Vim n cancels undo and y submits the same identity-checked undo operation', async () => {
  vi.mocked(window.photography.getUndoSummary).mockResolvedValue({ available: true, root: '/photos', moveCount: 2 });
  window.photography.undoLastClassification = vi.fn(() => new Promise(() => undefined));
  await act(async () => root.render(<KeyboardModeContext value="vim"><ClassificationWorkspace preferences={preferences} /></KeyboardModeContext>));
  await click(button('查看并撤销'));
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })));
  expect(window.photography.undoLastClassification).not.toHaveBeenCalled(); expect(document.querySelector('[role="dialog"]')).toBeNull();
  await click(button('查看并撤销'));
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })));
  expect(window.photography.undoLastClassification).toHaveBeenCalledOnce();
});

test('移动计划只预览当前可见目录的原片，跳过附属文件，筛选不缩小最终授权', async () => {
  const item = (id: string, original: string, folder: string, target: string, companion = false) => ({
    id, source: '/photos/DCIM/' + original, target: '/photos/' + folder + '/' + target,
    targetFolder: '/photos/' + folder, groupId: id, kind: companion ? 'sidecar' as const : 'media' as const,
    identity: { size: 111, mtimeMs: 200, dev: 1, ino: Number(id) },
  });
  const moves = [
    item('1', 'A.JPG', 'JPG', 'frame_000001.JPG'),
    item('2', 'A.JPG.xmp', 'JPG', 'frame_000001.JPG.xmp', true),
    item('3', 'B.JPG', 'JPG', 'frame_000002.JPG'),
    item('4', 'C.RW2', 'RAW', 'C.RW2'),
    item('5', 'D.TXT', 'TXT', 'D.TXT'),
  ];
  vi.mocked(window.photography.createClassificationPlan).mockImplementation(async request => ({
    ...request, id: 'preview-plan', createdAt: '', moves, foldersToCreate: [], issues: [], staying: [],
    summary: { mediaMoves: 4, sidecarMoves: 1, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 },
  }));
  window.photography.getThumbnail = vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' });
  window.photography.getMetadata = vi.fn().mockImplementation(async path => ({ path, fields: [], summary: [], source: 'filesystem' }));
  window.photography.executeClassification = vi.fn();
  await reachConfirmationPlan();
  expect(document.querySelectorAll('.move-line-preview')).toHaveLength(3);
  expect(window.photography.getMetadata).not.toHaveBeenCalled();
  const press = (key: string) => act(async () =>
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  const raw = [...document.querySelectorAll<HTMLButtonElement>('.plan-group')].find(group => group.title === '/photos/RAW')!;
  await click(raw);
  const opener = document.querySelector<HTMLButtonElement>('.move-line-preview')!;
  opener.focus();
  await click(opener);
  const previewText = () => document.querySelector('.file-preview-dialog')?.textContent;
  expect(previewText()).toContain('1 / 2');
  expect(previewText()).toContain('DCIM/A.JPG');
  expect(previewText()).toContain('拟移至 JPG/frame_000001.JPG');
  await press('ArrowRight');
  expect(previewText()).toContain('2 / 2');
  expect(previewText()).toContain('DCIM/B.JPG');
  expect(previewText()).toContain('拟移至 JPG/frame_000002.JPG');
  expect(vi.mocked(window.photography.getMetadata).mock.calls.map(([path]) => path)).toEqual([moves[0].source, moves[2].source]);
  expect(document.querySelector('[aria-label="移入回收站"]')).toBeNull();
  await press('Escape');
  expect(document.activeElement).toBe(opener);
  await input(document.querySelector<HTMLInputElement>('[aria-label="搜索归类移动明细"]')!, 'frame_000002');
  await click(document.querySelector<HTMLButtonElement>('.move-line-preview')!);
  expect(previewText()).toContain('1 / 1');
  await press('Escape');
  await click(button('确认并开始归类'));
  expect(button('移动 5 个文件').disabled).toBe(false);
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
  expect(window.photography.createClassificationPlan).toHaveBeenCalledOnce();
});

test('从目标目录预览回到对应规则，移除规则后焦点继续留在编辑区', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  const rule = document.querySelector<HTMLInputElement>('.rule-card__folder input')!;
  await input(rule, '旅行/精选');
  await click(document.querySelector<HTMLButtonElement>('[aria-label^="编辑 旅行/精选 的"]')!);
  expect(document.activeElement).toBe(rule);
  await click(document.querySelector<HTMLButtonElement>('[aria-label="删除这条规则"]')!);
  expect(document.activeElement).toBe(document.querySelector('.rule-card__folder input'));
  expect(window.photography.createClassificationPlan).not.toHaveBeenCalled();
});
