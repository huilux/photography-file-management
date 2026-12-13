/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RecoveryWorkspace } from '../src/renderer/screens/RecoveryWorkspace';
import { ImportRecoveryWorkspace } from '../src/renderer/screens/ImportRecoveryWorkspace';
import type { PhotographyApi } from '../src/shared/contracts';
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); });
async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes(label) || item.getAttribute('aria-label') === label);
  expect(button).toBeDefined(); await act(async () => button!.click());
}
const paths = Array.from({ length: 10000 }, (_, index) => `/media/photo-${index}.JPG`);

test.each(['import', 'classification'] as const)('%s recovery scrolls 10,000 paths and displays live stage progress while keeping actions locked', async kind => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  const execute = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  window.photography = {
    recoverImport: execute, rollbackRecovery: execute,
    getFileTask: vi.fn().mockResolvedValue({ id: 'recovery-task', kind: `${kind}-recovery`, running: true,
      progress: { operation: 'recovery', phase: 'checking', completed: 20, total: 10000, currentPath: paths[20] } }),
  } as unknown as PhotographyApi;
  const onRecovered = vi.fn();
  await act(async () => root.render(kind === 'import'
    ? <ImportRecoveryWorkspace summary={{ required: true, needsAttention: true, paths }} onRecovered={onRecovered} />
    : <RecoveryWorkspace summary={{ required: true, needsAttention: true, paths }} onRecovered={onRecovered} />));
  expect(document.querySelectorAll('.recovery-paths li').length).toBeLessThan(60);
  expect(document.querySelector('.list-pagination')).toBeNull();
  await act(async () => document.querySelector('.recovery-paths')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(document.querySelector('.recovery-paths')?.textContent).toContain(paths[9999]);
  expect(document.querySelector('.recovery-paths')?.textContent).not.toContain(paths[0]);
  await click(kind === 'import' ? '重新检查' : '重新检查并恢复');
  expect(document.body.textContent).toContain('检查恢复文件 · 20 / 10000');
  expect(document.querySelector('.recovery-actions button')?.hasAttribute('disabled')).toBe(true);
  expect(document.body.textContent).not.toContain('停止任务');
  vi.mocked(window.photography.getFileTask).mockResolvedValue({ id: 'recovery-task', kind: `${kind}-recovery`, running: true, stopRequested: false,
    progress: { operation: 'recovery', phase: 'restoring', completed: 5, total: 6, currentPath: paths[5] } });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.body.textContent).toContain('回滚文件与目录 · 5 / 6');
  const issues = paths.map((path, i) => ({ id: String(i), severity: 'blocking', code: 'changed-since-plan', message: '待核对', path }));
  await act(async () => finish(kind === 'import'
    ? { status: 'needs-attention', message: '待核对', summary: { required: true, needsAttention: true, paths: [...paths] } }
    : { status: 'failed', message: '待核对', moved: 0, issues }));
  expect(onRecovered).not.toHaveBeenCalled();
  expect(document.querySelectorAll('.recovery-paths li').length).toBeLessThan(60);
  expect(document.querySelector('.recovery-paths')?.textContent).toContain(paths[0]);
  expect(document.querySelector('.preparation-status')).toBeNull();
});

test('损坏的导入记录给出原因与路径，未知份数不会表示为 0 / 0', async () => {
  window.photography = {} as PhotographyApi;
  const reason = '复制计划与进度记录不一致';
  await act(async () => root.render(<ImportRecoveryWorkspace
    summary={{ required: true, needsAttention: true, reason, paths: ['/fixture/checkpoint.json'] }}
    onRecovered={vi.fn()} />));
  expect(document.querySelector('.recovery-body')?.textContent).toContain(reason);
  expect(document.querySelector('.recovery-paths')?.textContent).toContain('/fixture/checkpoint.json');
  expect(document.querySelector('.recovery-facts')?.textContent).not.toContain('0 / 0');
  expect(document.querySelector('.recovery-body .recovery-actions')).toBeNull();
  expect(document.querySelector('.recovery-actions')?.textContent).toContain('放弃恢复记录');
});
