/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

vi.mock('../src/renderer/screens/BrowserWorkspace', () => ({ BrowserWorkspace: () => <div>浏览内容</div> }));
vi.mock('../src/renderer/screens/ClassificationWorkspace', () => ({ ClassificationWorkspace: ({ onExecutionStateChange }: { onExecutionStateChange?: (active: boolean) => void }) => <div>归类内容
  <button onClick={() => onExecutionStateChange?.(true)}>模拟归类开始</button><button onClick={() => onExecutionStateChange?.(false)}>模拟归类结束</button>
</div> }));
vi.mock('../src/renderer/screens/DuplicatesWorkspace', () => ({ DuplicatesWorkspace: () => <div>重复内容</div> }));
vi.mock('../src/renderer/screens/ReconcileWorkspace', () => ({ ReconcileWorkspace: () => <div>对账内容</div> }));
vi.mock('../src/renderer/screens/SettingsWorkspace', () => ({ SettingsWorkspace: () => <div>设置内容</div> }));
vi.mock('../src/renderer/screens/ImportWorkspace', () => ({ ImportWorkspace: () => <div>导入内容</div> }));
vi.mock('../src/renderer/screens/RecoveryWorkspace', () => ({ RecoveryWorkspace: () => <div>恢复内容</div> }));
vi.mock('../src/renderer/screens/ImportRecoveryWorkspace', () => ({ ImportRecoveryWorkspace: () => <div>导入恢复内容</div> }));

import { App } from '../src/renderer/App';

let root: Root;
let saved: AppPreferences;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  saved = structuredClone(DEFAULT_PREFERENCES);
  window.photography = {
    getPreferences: vi.fn().mockImplementation(async () => saved),
    getRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getFileTask: vi.fn().mockResolvedValue(null),
    getImportRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    updatePreferences: vi.fn().mockImplementation(async (patch) => ({ ...saved, ...patch })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

test('快速切换工作区时旧的偏好保存响应不能把用户带回上一页', async () => {
  let finishBrowser!: (value: AppPreferences) => void;
  let finishDuplicates!: (value: AppPreferences) => void;
  vi.mocked(window.photography.updatePreferences).mockImplementation(({ lastWorkspace }) =>
    new Promise((resolve) => {
      if (lastWorkspace === 'browser') finishBrowser = resolve;
      if (lastWorkspace === 'duplicates') finishDuplicates = resolve;
    }));
  await act(async () => root.render(<App />));
  const navigation = [...document.querySelectorAll<HTMLButtonElement>('.sidebar__nav button')];
  await act(async () => navigation[1].click());
  await act(async () => navigation[4].click());
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('重复文件扫描');
  await act(async () => finishBrowser({ ...saved, lastWorkspace: 'browser' }));
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('重复文件扫描');
  await act(async () => finishDuplicates({ ...saved, lastWorkspace: 'duplicates' }));
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('重复文件扫描');
});

test('导航保存响应只更新所在工作区，不覆盖同时更新的其他偏好', async () => {
  let finishNavigation!: (value: AppPreferences) => void;
  vi.mocked(window.photography.updatePreferences).mockImplementation(({ lastWorkspace, theme }) => {
    if (lastWorkspace) return new Promise((resolve) => { finishNavigation = resolve; });
    return Promise.resolve({ ...saved, theme: theme ?? saved.theme });
  });
  await act(async () => root.render(<App />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.sidebar__nav button')[1].click());
  await act(async () => document.querySelector<HTMLButtonElement>('.theme-toggle')!.click());
  expect(document.documentElement.dataset.theme).toBe('light');
  await act(async () => finishNavigation({ ...saved, lastWorkspace: 'browser', theme: 'dark' }));
  expect(document.documentElement.dataset.theme).toBe('light');
});

test('工作区和主题保存失败时保留当前选择并显示错误', async () => {
  vi.mocked(window.photography.updatePreferences).mockRejectedValue(new Error('设置文件不可写'));
  await act(async () => root.render(<App />));
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.sidebar__nav button')[1].click());
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('素材浏览');
  expect(document.body.textContent).toContain('工作区选择未能保存');
  await act(async () => document.querySelector<HTMLButtonElement>('.theme-toggle')!.click());
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.body.textContent).toContain('主题设置未能保存');
});

test('归类执行期间侧栏及快捷键保持在操作页，完成后恢复导航', async () => {
  saved.lastWorkspace = 'classify';
  await act(async () => root.render(<App />));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === '模拟归类开始')!.click());
  const browser = document.querySelectorAll<HTMLButtonElement>('.sidebar__nav button')[1];
  expect(browser.disabled).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('.theme-toggle')?.disabled).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true })));
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('导入归类');
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === '模拟归类结束')!.click());
  expect(browser.disabled).toBe(false);
  await act(async () => browser.click());
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('素材浏览');
});

test('modal viewers prevent background workspace shortcuts until closed', async () => {
  await act(async () => root.render(<App />));
  const modal = document.body.appendChild(document.createElement('div'));
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true })));
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  modal.remove();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true })));
  expect(document.querySelector('.workspace-heading h1')?.textContent).toBe('素材浏览');
});

test('在当前工作区打开速查，隔离背景快捷键并把焦点还给入口', async () => {
  await act(async () => root.render(<App />));
  const trigger = document.querySelector<HTMLButtonElement>('[aria-label="快捷键速查"]')!;
  const press = (key: string, altKey = false) => act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, cancelable: true }));
  });
  trigger.focus();
  await press('F1');
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')!;
  expect(dialog.textContent).toContain('Alt+6');
  expect(dialog.textContent).toContain('F9');
  expect(dialog.contains(document.activeElement)).toBe(true);
  await press('2', true);
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  await press('Escape');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await press('2', true);
  expect(document.querySelector('.nav-item[aria-current="page"]')?.textContent).toBe('素材浏览');
});
