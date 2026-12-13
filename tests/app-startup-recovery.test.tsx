/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { AppPreferences, ImportRecoverySummary, PhotographyApi } from '../src/shared/contracts';

vi.mock('../src/renderer/screens/BrowserWorkspace', () => ({ BrowserWorkspace: () => <div>浏览内容</div> }));
vi.mock('../src/renderer/screens/ClassificationWorkspace', () => ({ ClassificationWorkspace: () => <div>归类内容</div> }));
vi.mock('../src/renderer/screens/DuplicatesWorkspace', () => ({ DuplicatesWorkspace: () => <div>重复内容</div> }));
vi.mock('../src/renderer/screens/ReconcileWorkspace', () => ({ ReconcileWorkspace: () => <div>对账内容</div> }));
vi.mock('../src/renderer/screens/SettingsWorkspace', () => ({ SettingsWorkspace: () => <div>设置内容</div> }));
vi.mock('../src/renderer/screens/ImportWorkspace', () => ({ ImportWorkspace: ({ preferences }: { preferences: AppPreferences }) => <div>导入内容 {preferences.importer.sourceRoot} {preferences.importer.destinationParent} {preferences.sidecarExtensions.join(',')}</div> }));
vi.mock('../src/renderer/screens/RecoveryWorkspace', () => ({ RecoveryWorkspace: ({ onRecovered }: { onRecovered: () => void }) => <button onClick={onRecovered}>完成归类恢复</button> }));
vi.mock('../src/renderer/screens/ImportRecoveryWorkspace', () => ({ ImportRecoveryWorkspace: ({ summary, onRecovered }: { summary: ImportRecoverySummary; onRecovered: (summary: ImportRecoverySummary) => void }) => <button onClick={() => onRecovered(summary)}>完成导入恢复</button> }));

import { App } from '../src/renderer/App';

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = {
    getPreferences: vi.fn().mockResolvedValue(structuredClone(DEFAULT_PREFERENCES)),
    updatePreferences: vi.fn(),
    getRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getFileTask: vi.fn().mockResolvedValue(null),
    getImportRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getPreferencesRecoverySummary: vi.fn().mockResolvedValue({ required: true, path: '/private/preferences.json', canReset: true, reason: '设置文件损坏' }),
    resetCorruptedPreferences: vi.fn().mockResolvedValue({ preferences: structuredClone(DEFAULT_PREFERENCES), backupPath: '/private/preferences.backup-123.json' }),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label);
  expect(button, `缺少按钮 ${label}`).toBeDefined();
  await act(async () => button!.click());
}
function corruptPreferences() { vi.mocked(window.photography.getPreferences).mockRejectedValue(new Error('invalid JSON')); }

async function beginRecovery(kind: 'classification' | 'import') {
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValueOnce({ required: kind === 'classification' });
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValueOnce({ required: kind === 'import' });
  await act(async () => root.render(<App />));
}

test.each(['classification', 'import'] as const)('%s 恢复结束后等待重新读取全部状态，仍有恢复记录时不能解锁', async kind => {
  await beginRecovery(kind);
  let finish!: (summary: ImportRecoverySummary) => void;
  vi.mocked(window.photography.getImportRecoverySummary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(kind === 'classification' ? '完成归类恢复' : '完成导入恢复');
  for (const read of [window.photography.getFileTask, window.photography.getPreferences, window.photography.getRecoverySummary, window.photography.getImportRecoverySummary]) {
    expect(read).toHaveBeenCalledTimes(2);
  }
  expect(document.body.textContent).toContain('正在读取本地状态');
  expect(document.querySelector('.sidebar')).toBeNull();
  await act(async () => finish({ required: true }));
  expect(document.body.textContent).toBe('完成导入恢复');
  expect(document.querySelector('.sidebar')).toBeNull();
});

test.each(['classification', 'import'] as const)('%s 恢复后状态读取失败保留门禁，重试成功才返回工作区', async kind => {
  await beginRecovery(kind);
  vi.mocked(window.photography.getImportRecoverySummary).mockRejectedValueOnce(new Error('fresh recovery lookup failed'));
  await click(kind === 'classification' ? '完成归类恢复' : '完成导入恢复');
  expect(document.body.textContent).toContain('fresh recovery lookup failed');
  expect(document.querySelector('.sidebar')).toBeNull();
  await click('重新读取本地状态');
  expect(document.querySelector('.sidebar')).not.toBeNull();
});

test('导入恢复后偏好保存失败仍保留恢复来源，并合并重新读取的其他偏好', async () => {
  const preferences = { ...structuredClone(DEFAULT_PREFERENCES), lastWorkspace: 'browser' as const };
  vi.mocked(window.photography.getPreferences).mockResolvedValue(preferences);
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValueOnce({ required: true, sourceRoot: '/card/recovered', destinationRoot: '/photos/recovered' });
  await act(async () => root.render(<App />));
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('settings save failed'));
  vi.mocked(window.photography.getPreferences).mockResolvedValue({ ...preferences, theme: 'light', sidecarExtensions: ['PP3'] });
  await click('完成导入恢复');
  expect(document.body.textContent).toContain('导入内容 /card/recovered /photos/recovered PP3');
  expect(document.body.textContent).toContain('恢复后的导入路径未能保存：settings save failed');
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('恢复记录缺少来源路径时保留重新读取的选择器起点', async () => {
  const preferences = { ...structuredClone(DEFAULT_PREFERENCES), importer: { includeHidden: false, sourceRoot: '/card/old', destinationParent: '/photos/old' } };
  vi.mocked(window.photography.getPreferences).mockResolvedValue(preferences);
  await beginRecovery('import');
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('settings save failed'));
  vi.mocked(window.photography.getPreferences).mockResolvedValue({ ...preferences, importer: { includeHidden: false, sourceRoot: '/card/new', destinationParent: '/photos/new' } });
  await click('完成导入恢复');
  expect(window.photography.updatePreferences).toHaveBeenCalledWith({ lastWorkspace: 'import', importer: {} });
  expect(document.body.textContent).toContain('导入内容 /card/new /photos/new');
});

test('导入恢复后偏好重读失败不能沿用旧设置解锁', async () => {
  await beginRecovery('import');
  corruptPreferences();
  await click('完成导入恢复');
  expect(document.body.textContent).toContain('本地设置需要处理');
  expect(document.body.textContent).not.toContain('导入内容');
  expect(document.querySelector('.sidebar')).toBeNull();
});

test('后续导入恢复保存成功后不保留上次的路径保存错误', async () => {
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: true });
  await act(async () => root.render(<App />));
  vi.mocked(window.photography.updatePreferences).mockRejectedValueOnce(new Error('previous save failed'));
  await click('完成导入恢复');
  expect(document.body.textContent).toBe('完成导入恢复');
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: false });
  await click('完成导入恢复');
  expect(document.body.textContent).toContain('导入内容');
  expect(document.body.textContent).not.toContain('恢复后的导入路径未能保存');
});

test('启动读取失败可重试，不必重启应用或重置设置', async () => {
  vi.mocked(window.photography.getRecoverySummary).mockRejectedValueOnce(new Error('disk temporarily unavailable'));
  await act(async () => root.render(<App />));
  expect(document.body.textContent).toContain('disk temporarily unavailable');
  expect(document.querySelector('.sidebar')).toBeNull();
  await click('重新读取本地状态');
  expect(document.body.textContent).toContain('对账内容');
  expect(window.photography.resetCorruptedPreferences).not.toHaveBeenCalled();
});

test('设置损坏显示路径，明确恢复后重读状态并显示备份位置', async () => {
  corruptPreferences();
  await act(async () => root.render(<App />));
  expect(document.body.textContent).toContain('/private/preferences.json');
  expect(window.photography.resetCorruptedPreferences).not.toHaveBeenCalled();
  vi.mocked(window.photography.getPreferences).mockResolvedValue(structuredClone(DEFAULT_PREFERENCES));
  await click('备份原设置并恢复默认值');
  expect(window.photography.resetCorruptedPreferences).toHaveBeenCalledOnce();
  expect(window.photography.getRecoverySummary).toHaveBeenCalledTimes(2);
  expect(window.photography.getImportRecoverySummary).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain('对账内容');
  expect(document.body.textContent).toContain('/private/preferences.backup-123.json');
});

test('备份失败保持恢复入口并显示错误', async () => {
  corruptPreferences();
  vi.mocked(window.photography.resetCorruptedPreferences).mockRejectedValue(new Error('backup permission denied'));
  await act(async () => root.render(<App />));
  await click('备份原设置并恢复默认值');
  expect(document.body.textContent).toContain('backup permission denied');
  expect(document.querySelector('.sidebar')).toBeNull();
  expect([...document.querySelectorAll('button')].some((button) => button.textContent === '备份原设置并恢复默认值' && !button.disabled)).toBe(true);
});

test('异常文件路径只提供重读，不允许自动替换', async () => {
  corruptPreferences();
  vi.mocked(window.photography.getPreferencesRecoverySummary).mockResolvedValue({ required: true, canReset: false, reason: '设置路径不是普通文件' });
  await act(async () => root.render(<App />));
  expect(document.body.textContent).toContain('设置路径不是普通文件');
  expect([...document.querySelectorAll('button')].some((button) => button.textContent === '备份原设置并恢复默认值')).toBe(false);
  await click('重新读取本地状态');
  expect(window.photography.resetCorruptedPreferences).not.toHaveBeenCalled();
});

test('设置损坏不遮挡归类和导入恢复，依次处理后才显示设置恢复', async () => {
  corruptPreferences();
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: true });
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: true });
  await act(async () => root.render(<App />));
  expect(document.body.textContent).toBe('完成归类恢复');
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: false });
  await click('完成归类恢复');
  expect(document.body.textContent).toBe('完成导入恢复');
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: false });
  await click('完成导入恢复');
  expect(document.body.textContent).toContain('备份原设置并恢复默认值');
  expect(document.querySelector('.sidebar')).toBeNull();
});

test('设置恢复后仍按重新读取的素材恢复状态进入门禁', async () => {
  corruptPreferences();
  await act(async () => root.render(<App />));
  vi.mocked(window.photography.getPreferences).mockResolvedValue(structuredClone(DEFAULT_PREFERENCES));
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: true });
  await click('备份原设置并恢复默认值');
  expect(document.body.textContent).toBe('完成归类恢复');
  expect(document.querySelector('.sidebar')).toBeNull();
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: false });
  await click('完成归类恢复');
  expect(document.body.textContent).toContain('对账内容');
  expect(document.body.textContent).toContain('/private/preferences.backup-123.json');
});

test.each(['classification', 'import'])('处理 %s 恢复时快捷键不能切换工作区或保存偏好', async (kind) => {
  if (kind === 'classification') vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: true });
  else vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: true });
  await act(async () => root.render(<App />));
  const before = document.body.textContent;
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true })));
  expect(document.body.textContent).toBe(before);
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});

test('设置备份执行中禁用重读和重复恢复', async () => {
  corruptPreferences();
  let finish!: (value: Awaited<ReturnType<PhotographyApi['resetCorruptedPreferences']>>) => void;
  vi.mocked(window.photography.resetCorruptedPreferences).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => root.render(<App />));
  await click('备份原设置并恢复默认值');
  expect([...document.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
  vi.mocked(window.photography.getPreferences).mockResolvedValue(structuredClone(DEFAULT_PREFERENCES));
  await act(async () => finish({ preferences: structuredClone(DEFAULT_PREFERENCES), backupPath: '/private/backup.json' }));
  expect(document.body.textContent).toContain('对账内容');
  expect(window.photography.resetCorruptedPreferences).toHaveBeenCalledOnce();
});

test('重建界面优先接回活动任务，结束后重读恢复状态，不允许快捷键离开', async () => {
  vi.useFakeTimers();
  const task = { id: 'active-import', kind: 'import' as const, running: true, stopRequested: false,
    progress: { phase: 'copying' as const, completedFiles: 2, totalFiles: 3, copiedBytes: 20, totalBytes: 30,
      scope: { sourceRoot: '/fixture/card', destinationRoot: '/fixture/local' } } };
  vi.mocked(window.photography.getFileTask).mockResolvedValue(task);
  window.photography.stopFileTask = vi.fn().mockResolvedValue(undefined);
  vi.mocked(window.photography.getImportRecoverySummary).mockResolvedValue({ required: true });
  try {
    await act(async () => root.render(<App />));
    expect(document.body.textContent).toContain('素材导入仍在执行');
    expect(document.body.textContent).toContain('2 / 3');
    expect(document.querySelector('.recovery-facts')?.textContent).toContain('只读来源/fixture/card');
    expect(document.querySelector('.recovery-facts')?.textContent).toContain('批次目录/fixture/local');
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true })));
    expect(window.photography.updatePreferences).not.toHaveBeenCalled();
    vi.mocked(window.photography.stopFileTask).mockRejectedValueOnce(new Error('stop unavailable'));
    await click('停止任务');
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(document.body.textContent).toContain('stop unavailable');
    await click('停止任务');
    expect(document.body.textContent).not.toContain('stop unavailable');
    expect(window.photography.stopFileTask).toHaveBeenCalledWith(task.id);
    vi.mocked(window.photography.getFileTask).mockRejectedValueOnce(new Error('temporary disconnect'));
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(document.body.textContent).toContain('temporary disconnect');
    expect(document.body.textContent).not.toContain('完成导入恢复');
    vi.mocked(window.photography.getFileTask).mockResolvedValue({ ...task, running: false, outcome: { message: '已停止，半成品需要检查', failed: true } });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(document.body.textContent).toContain('已停止，半成品需要检查');
    vi.mocked(window.photography.getFileTask).mockResolvedValue(null);
    await click('重新检查本地状态');
    expect(document.body.textContent).toBe('完成导入恢复');
    expect(window.photography.getRecoverySummary).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

test('活动任务查询失败时保持工作区门禁', async () => {
  vi.mocked(window.photography.getFileTask).mockRejectedValue(new Error('task lookup failed'));
  await act(async () => root.render(<App />));
  expect(document.body.textContent).toContain('活动任务状态读取失败');
  expect(document.querySelector('.sidebar')).toBeNull();
});
