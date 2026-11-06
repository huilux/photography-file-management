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

test('report viewer pages full paths, filters failures, resets scrolling and exports with visible feedback', async () => {
  const exportTaskReport = vi.fn().mockRejectedValueOnce(new Error('不能覆盖已有文件')).mockResolvedValueOnce('/tmp/report.json');
  await render(<TaskReportDialog id={report.id} onClose={vi.fn()} />, { getTaskReport: vi.fn().mockResolvedValue(report), exportTaskReport });
  expect(document.querySelectorAll('tbody tr')).toHaveLength(100);
  document.querySelector('.task-report-body')!.scrollTop = 1000;
  await click('下一页报告'); expect(document.querySelector('.task-report-body')!.scrollTop).toBe(0);
  await click('下一页报告'); expect(document.querySelectorAll('tbody tr')).toHaveLength(5);
  const filter = document.querySelector<HTMLSelectElement>('.task-report-pagination select')!;
  await act(async () => { filter.value = 'failed'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(document.querySelector('.task-report-pagination')?.textContent).toContain('第 1 / 1 页');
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
