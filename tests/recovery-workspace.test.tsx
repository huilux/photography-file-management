/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RecoveryWorkspace } from '../src/renderer/screens/RecoveryWorkspace';
import type { PhotographyApi } from '../src/shared/contracts';

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test.each(['blocked', 'failed'] as const)('%s recovery keeps workspaces locked and shows the paths requiring attention', async (status) => {
  const onRecovered = vi.fn();
  window.photography = { rollbackRecovery: vi.fn().mockResolvedValue({
    status, moved: 0, message: '原片位置需要核对', issues: [{
      id: 'changed', severity: 'blocking', code: 'changed-since-plan', message: '目标已被替换',
      path: '/media/JPG/shot.JPG', candidates: ['/media/shot.JPG', '/media/JPG/shot.JPG'],
    }],
  }) } as unknown as PhotographyApi;
  await act(async () => root.render(<RecoveryWorkspace summary={{ required: true, root: '/media' }} onRecovered={onRecovered} />));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('检查并回滚'))!.click());
  expect(onRecovered).not.toHaveBeenCalled();
  expect(document.querySelector('.notice--danger')?.textContent).toContain('原片位置需要核对');
  expect(document.querySelector('[aria-label="需要核对的恢复路径"]')?.textContent).toContain('/media/shot.JPG');
  expect(document.querySelector('[aria-label="需要核对的恢复路径"]')?.textContent).toContain('/media/JPG/shot.JPG');
});

test('a verified completed rollback unlocks the ordinary workspaces', async () => {
  const onRecovered = vi.fn();
  window.photography = { rollbackRecovery: vi.fn().mockResolvedValue({ status: 'rolled-back', moved: 1, issues: [], message: '已恢复原片' }) } as unknown as PhotographyApi;
  await act(async () => root.render(<RecoveryWorkspace summary={{ required: true, root: '/media' }} onRecovered={onRecovered} />));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('检查并回滚'))!.click());
  expect(onRecovered).toHaveBeenCalledOnce();
});

test('a committed operation offers metadata finalization instead of rolling files back', async () => {
  const onRecovered = vi.fn();
  window.photography = { rollbackRecovery: vi.fn().mockResolvedValue({ status: 'completed', moved: 0, issues: [], message: '安全收尾已完成' }) } as unknown as PhotographyApi;
  await act(async () => root.render(<RecoveryWorkspace summary={{ required: true, root: '/media', phase: 'committed' }} onRecovered={onRecovered} />));
  expect(document.body.textContent).toContain('素材保持在已完成的位置');
  const finish = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('完成安全收尾'))!;
  expect(finish).toBeTruthy();
  await act(async () => finish.click());
  expect(onRecovered).toHaveBeenCalledOnce();
});

test('unreadable records show their location and preserve the explicit discard action', async () => {
  const onRecovered = vi.fn();
  window.photography = { discardRecovery: vi.fn().mockResolvedValue(undefined) } as unknown as PhotographyApi;
  await act(async () => root.render(<RecoveryWorkspace summary={{ required: true, needsAttention: true,
    reason: '归类恢复记录内容不完整', paths: ['/state/classification-recovery.json'] }} onRecovered={onRecovered} />));
  expect(document.body.textContent).toContain('归类恢复记录内容不完整');
  expect(document.querySelector('[aria-label="恢复记录路径"]')?.textContent).toContain('/state/classification-recovery.json');
  expect(onRecovered).not.toHaveBeenCalled();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('放弃恢复记录'))!.click());
  expect(window.photography.discardRecovery).toHaveBeenCalledOnce();
  expect(onRecovered).toHaveBeenCalledOnce();
});
