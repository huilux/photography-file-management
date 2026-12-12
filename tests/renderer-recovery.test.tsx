/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WorkspaceBoundary } from '../src/renderer/components/WorkspaceBoundary';
import { App } from '../src/renderer/App';
import type { PhotographyApi } from '../src/shared/contracts';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';

let root: Root;
let broken = true;
function Screen({ safe }: { safe: boolean }) {
  if (broken && !safe) throw new Error('test-render-failure');
  return <App startAtReconcile={safe} />;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  broken = true;
  window.photography = {
    getFileTask: vi.fn().mockResolvedValue(null),
    getRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getImportRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getPreferences: vi.fn().mockResolvedValue({ ...DEFAULT_PREFERENCES, lastWorkspace: 'settings' }),
    updatePreferences: vi.fn(),
    executeImport: vi.fn(),
    executeClassification: vi.fn(),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<WorkspaceBoundary>{safe => <Screen safe={safe} />}</WorkspaceBoundary>));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); });
const retry = async (safe = false) => act(async () => {
  document.querySelector<HTMLButtonElement>(safe ? '[data-recover-safe]' : '[data-recover-ui]')!.click();
});

test('渲染出错显示诊断和焦点，恢复时重新走启动检查，不重复文件操作', async () => {
  expect(document.body.textContent).toContain('test-render-failure');
  expect(document.activeElement).toBe(document.querySelector('[data-recover-ui]'));
  broken = false;
  await retry();
  expect(document.querySelector('.workspace--settings')).toBeTruthy();
  expect(window.photography.getFileTask).toHaveBeenCalledOnce();
  expect(window.photography.getRecoverySummary).toHaveBeenCalledOnce();
  expect(window.photography.getImportRecoverySummary).toHaveBeenCalledOnce();
  expect(window.photography.executeClassification).not.toHaveBeenCalled();
  expect(window.photography.executeImport).not.toHaveBeenCalled();
});
test('再次出错可改从对账打开，不改写保存的工作区', async () => {
  await retry();
  expect(document.querySelector('[data-recover-ui]')).toBeTruthy();
  await retry(true);
  expect(document.querySelector('.workspace--reconcile')).toBeTruthy();
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});
test('返回对账也不能越过真实恢复门禁', async () => {
  vi.mocked(window.photography.getRecoverySummary).mockResolvedValue({ required: true, reason: '合成日志待处理' });
  await retry(true);
  expect(document.querySelector('.recovery-screen')).toBeTruthy();
  expect(document.querySelector('.workspace')).toBeNull();
});
