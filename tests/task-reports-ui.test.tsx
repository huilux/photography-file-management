/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type { PhotographyApi, TaskReport } from '../src/shared/contracts';
import { TaskReportAction, TaskReportDialog } from '../src/renderer/components/TaskReportDialog';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';

let root: Root;
afterEach(async () => { if (root) await act(async () => root.unmount()); document.body.replaceChildren(); });
const report: TaskReport = { version: 1, id: '10101010-1010-4010-8010-101010101010', kind: 'import', status: 'failed',
  sourceRoot: '/source', destinationRoot: '/target', startedAt: '2026-11-06T00:00:00.000Z', finishedAt: '2026-11-06T00:01:00.000Z', message: '未完整完成', verification: 'sha256', issues: [],
  files: Array.from({ length: 205 }, (_, index) => ({ source: `/source/${index}.JPG`, target: `/target/${index}.JPG`, status: index < 200 ? 'copied' : 'failed', verification: index < 200 ? 'sha256' : undefined })),
};
async function render(element: React.ReactNode, api: Partial<PhotographyApi>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.photography = api as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(element));
}
async function click(label: string) { await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes(label))!.click()); }

test.each(['import', 'classification'] as const)('%s 报告连续定位、筛选及完整导出', async kind => {
  const exportTaskReport = vi.fn().mockRejectedValueOnce(new Error('不能覆盖已有文件')).mockResolvedValueOnce('/tmp/report.json');
  await render(<TaskReportDialog id={report.id} onClose={vi.fn()} />, { getTaskReport: vi.fn().mockResolvedValue({ ...report, kind }), exportTaskReport });
  expect(document.querySelectorAll('tbody tr').length).toBeLessThan(50);
  expect(document.body.textContent).not.toContain('下一页报告');
  const list = document.querySelector<HTMLElement>('.report-table-scroll')!;
  await act(async () => list.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(list.textContent).toContain('/source/204.JPG');
  expect(document.activeElement?.closest('tr')?.getAttribute('aria-rowindex')).toBe('206');
  document.querySelector('.task-report-body')!.scrollTop = 1000;
  const filter = document.querySelector<HTMLSelectElement>('.task-report-pagination select')!;
  expect([...filter.options].map(item => [item.value, item.textContent])).toEqual([
    ['all', '全部结果'], ['copied', '已复制 · 200'], ['failed', '失败 · 5'],
  ]);
  await act(async () => { filter.value = 'failed'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(document.querySelector('.task-report-body')!.scrollTop).toBe(0);
  expect(list.scrollTop).toBe(0);
  expect(document.querySelectorAll('tbody tr')).toHaveLength(5);
  expect(document.querySelector('.task-report-pagination')?.textContent).toContain('5 个文件');
  expect(document.querySelector('tbody')?.textContent).toContain('/source/200.JPG');
  await click('导出报告'); expect(document.body.textContent).toContain('不能覆盖已有文件');
  await click('导出报告'); expect(document.body.textContent).toContain('报告已导出：/tmp/report.json');
});

test('report history loads only when opened and preserves readable results when one report is damaged', async () => {
  const listTaskReports = vi.fn().mockResolvedValue({ reports: [{ ...report, fileCount: report.files.length }], warnings: ['另一份报告无法读取'] });
  await render(<SettingsWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} setPreferences={vi.fn()} />, { listTaskReports, getTaskReport: vi.fn().mockResolvedValue(report) });
  expect(listTaskReports).not.toHaveBeenCalled();
  await click('任务报告'); expect(document.body.textContent).toContain('另一份报告无法读取');
  await click('查看报告'); expect(document.querySelector('[role="dialog"]')?.textContent).toContain('/source/0.JPG');
});

test('result report dialog is outside live result announcements and restores focus after closing', async () => {
  await render(<section role="status"><TaskReportAction reportId={report.id} /></section>, { getTaskReport: vi.fn().mockResolvedValue(report) });
  const opener = document.querySelector<HTMLButtonElement>('button')!; opener.focus();
  await click('查看任务报告');
  expect(document.querySelector('[role="dialog"]')?.closest('[role="status"]')).toBeNull();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement).toBe(opener);
});

test.each(['reconcile-cleanup', 'duplicate-cleanup'] as const)('%s report distinguishes deletion mode and file roles, paginates problems and filters actual removals', async kind => {
  const cleanup: TaskReport = { ...report, kind, deletionMode: kind === 'reconcile-cleanup' ? 'permanent' : 'trash', verification: undefined,
    files: Array.from({ length: 205 }, (_, index) => ({ source: `/source/${index}.JPG`, role: index % 2 ? 'sidecar' : 'subject',
      status: index < 200 ? kind === 'reconcile-cleanup' ? 'deleted' : 'trashed' : 'not-started' })),
    issues: Array.from({ length: 205 }, (_, index) => ({ message: `核对问题 ${index}`, path: `/source/${index}.JPG` })),
  };
  await render(<TaskReportDialog id={cleanup.id} onClose={vi.fn()} />, { getTaskReport: vi.fn().mockResolvedValue(cleanup) });
  expect(document.querySelector('h2')?.textContent).toContain(kind === 'reconcile-cleanup' ? '对账清理' : '重复清理');
  expect(document.querySelector('.task-report-facts')?.textContent).toContain(kind === 'reconcile-cleanup' ? '永久删除' : '系统回收站');
  expect(document.querySelectorAll('tbody tr')).toHaveLength(100);
  expect(document.querySelector('tbody')?.textContent).toContain('主体文件');
  expect(document.querySelector('tbody')?.textContent).toContain('附属文件');
  expect(document.querySelector('thead')?.textContent).not.toContain('计划目标');
  expect(document.querySelectorAll('.task-report-body .notice')).toHaveLength(100);
  const next = document.querySelector<HTMLButtonElement>('[aria-label="任务报告问题下一页"]')!;
  await act(async () => next.click());
  expect(document.querySelector('.notice')?.textContent).toContain('核对问题 100');
  const filter = document.querySelector<HTMLSelectElement>('.task-report-pagination select')!;
  await act(async () => { filter.value = 'not-started'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(document.querySelectorAll('tbody tr')).toHaveLength(5);
  expect(document.querySelector('tbody')?.textContent).toContain('/source/200.JPG');
});

test('任务报告历史按目录、任务状态和类型组合筛选，只在打开时读取对应详情', async () => {
  const stopped = { ...report, id: '20202020-2020-4020-8020-202020202020', kind: 'reconcile-cleanup', status: 'stopped',
    sourceRoot: '/照片/RAW', destinationRoot: '/照片/JPG', fileCount: 2 };
  const listTaskReports = vi.fn().mockResolvedValue({ reports: [stopped, { ...report, fileCount: report.files.length }], warnings: [] });
  const getTaskReport = vi.fn().mockResolvedValue(stopped);
  await render(<SettingsWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} setPreferences={vi.fn()} />, { listTaskReports, getTaskReport });
  await click('任务报告');
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索报告目录或状态"]')!;
  const filter = document.querySelector<HTMLSelectElement>('[aria-label="报告任务类型"]')!;
  const search = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const results = () => [...document.querySelectorAll('.task-report-history > li')].map(item => item.textContent);
  await search('照片/raw');
  expect(results()).toEqual([expect.stringContaining('/照片/JPG')]);
  await act(async () => { filter.value = 'import'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(results()).toEqual([]);
  expect(document.body.textContent).toContain('没有匹配的报告');
  await click('清除筛选');
  expect(results()).toHaveLength(2);
  await search('TARGET');
  expect(results()).toEqual([expect.stringContaining('素材导入')]);
  await search('已停止');
  expect(results()).toEqual([expect.stringContaining('对账清理')]);
  expect(listTaskReports).toHaveBeenCalledTimes(1);
  expect(getTaskReport).not.toHaveBeenCalled();
  await click('查看报告');
  expect(getTaskReport).toHaveBeenCalledWith(stopped.id);
});

test('报告按真实结果计数，选择状态不限制导出，取消时明确未写入', async () => {
  const exportTaskReport = vi.fn().mockResolvedValue(null);
  await render(<TaskReportDialog id={report.id} onClose={vi.fn()} />, {
    getTaskReport: vi.fn().mockResolvedValue(report), exportTaskReport,
  });
  expect(document.querySelector('.report-export-note')?.textContent).toContain('完整路径');
  const failed = document.querySelector<HTMLButtonElement>('.report-counts .is-failed')!;
  expect(failed.textContent).toContain('5');
  await act(async () => failed.click());
  expect(document.querySelectorAll('tbody tr')).toHaveLength(5);
  await click('导出报告');
  expect(exportTaskReport).toHaveBeenCalledWith(report.id);
  expect(document.body.textContent).toContain('导出已取消');
  expect(document.body.textContent).not.toContain('报告已导出');
  expect(document.querySelectorAll('tbody tr')).toHaveLength(5);
});
