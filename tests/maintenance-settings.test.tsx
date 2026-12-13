/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { EnvironmentDiagnostics, PhotographyApi } from '../src/shared/contracts';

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

test('diagnostics show per-tool impact, allow retry, and reject late results from an unmounted module', async () => {
  const diagnostics: EnvironmentDiagnostics = {
    checkedAt: '2026-11-06T01:00:00.000Z', tools: [
      { name: 'exiv2', path: '/usr/bin/exiv2', status: 'missing', message: '未找到程序，请通过系统包管理器安装。' },
      { name: 'ffmpeg', path: '/usr/bin/ffmpeg', status: 'available', version: 'ffmpeg version 7.1' },
      { name: 'ffprobe', path: '/usr/bin/ffprobe', status: 'error', message: '检查失败或超时' },
    ],
  };
  let finish!: (value: EnvironmentDiagnostics) => void;
  const getEnvironmentDiagnostics = vi.fn().mockRejectedValueOnce(new Error('诊断读取失败'))
    .mockResolvedValueOnce(diagnostics).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render({ getEnvironmentDiagnostics, getThumbnailCacheSummary: vi.fn().mockResolvedValue({ bytes: 0, files: 0, limitBytes: 1024 }) });
  expect(getEnvironmentDiagnostics).not.toHaveBeenCalled();
  await click('环境诊断');
  expect(document.body.textContent).toContain('诊断读取失败');
  await click('重新检查环境');
  expect(document.querySelectorAll('.diagnostic-tools>li')).toHaveLength(3);
  expect(document.querySelector('.diagnostic-tools')?.textContent).toContain('RAW 内嵌预览');
  expect(document.querySelector('.diagnostic-tools')?.textContent).toContain('ffmpeg version 7.1');
  expect(document.querySelectorAll('.diagnostic-tool__status')[0].textContent).toBe('未安装');
  await click('重新检查环境');
  await click('预览缓存');
  await act(async () => finish(diagnostics));
  expect(document.querySelector('.diagnostic-tools')).toBeNull();
  expect(document.querySelector('[aria-label="预览缓存管理"]')).not.toBeNull();
});
