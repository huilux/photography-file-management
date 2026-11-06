/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { PhotographyApi } from '../src/shared/contracts';

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  document.body.replaceChildren(); root = undefined;
});
async function render(api: Partial<PhotographyApi>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = api as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<SettingsWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} setPreferences={vi.fn()} />));
}
async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes(label))!;
  expect(button).toBeDefined();
  await act(async () => button.click());
}

test('cache management loads on demand, locks duplicate operations and reports the refreshed usage', async () => {
  let finish!: (value: { bytes: number; files: number; limitBytes: number }) => void;
  const getThumbnailCacheSummary = vi.fn().mockResolvedValue({ bytes: 1024, files: 2, limitBytes: 1024 ** 3 });
  const clearThumbnailCache = vi.fn(() => new Promise<{ bytes: number; files: number; limitBytes: number }>(resolve => { finish = resolve; }));
  await render({ getThumbnailCacheSummary, clearThumbnailCache });
  expect(getThumbnailCacheSummary).not.toHaveBeenCalled();
  await click('预览缓存');
  expect(document.querySelector('.maintenance-facts')?.textContent).toContain('1.00 KB');
  await click('清理磁盘预览缓存');
  expect(document.querySelector<HTMLElement>('[aria-label="预览缓存管理"]')?.getAttribute('aria-busy')).toBe('true');
  expect([...document.querySelectorAll<HTMLButtonElement>('.maintenance-actions button')].every(button => button.disabled)).toBe(true);
  await act(async () => finish({ bytes: 0, files: 0, limitBytes: 1024 ** 3 }));
  expect(document.body.textContent).toContain('磁盘预览缓存已清理');
  expect(document.querySelector('.maintenance-facts')?.textContent).toContain('0 个');
  expect(clearThumbnailCache).toHaveBeenCalledTimes(1);
});

test('cache read and clear errors stay visible and can be retried without losing other settings drafts', async () => {
  const getThumbnailCacheSummary = vi.fn().mockRejectedValueOnce(new Error('缓存目录不可读'))
    .mockResolvedValue({ bytes: 100, files: 1, limitBytes: 1024 });
  const clearThumbnailCache = vi.fn().mockRejectedValue(new Error('缓存文件不可删除'));
  await render({ getThumbnailCacheSummary, clearThumbnailCache });
  await act(async () => document.querySelector<HTMLInputElement>('.classification-cleanup-option input')!.click());
  await click('预览缓存');
  expect(document.body.textContent).toContain('缓存目录不可读');
  await click('刷新缓存用量');
  await click('清理磁盘预览缓存');
  expect(document.body.textContent).toContain('缓存文件不可删除');
  await click('导入归类');
  expect(document.querySelector<HTMLInputElement>('.classification-cleanup-option input')?.checked).toBe(false);
  expect(document.querySelector('.settings-unsaved')?.textContent).toBe('未保存');
});
