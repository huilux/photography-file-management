/** @vitest-environment jsdom */
import { act } from 'react';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ImportPlanStep } from '../src/renderer/components/import/ImportPlanStep';
import { PaginatedList } from '../src/renderer/components/PaginatedList';
import type { ImportPlan } from '../src/shared/contracts';

let root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); root = createRoot(document.body.appendChild(document.createElement('div'))); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
async function click(label: string) { await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()); }
function plan(count: number): ImportPlan {
  return { id: 'plan', scanId: 'scan', sourceRoot: '/source', destinationRoot: '/target', createdAt: '',
    entries: Array.from({ length: count }, (_, i) => ({ id: String(i), fileId: String(i), relativePath: `${i}.JPG`, source: `/source/${i}.JPG`, target: `/target/${i}.JPG`, action: 'copy', identity: { size: 1, mtimeMs: 0, dev: 1, ino: i } })),
    issues: [], foldersToCreate: [], summary: { selected: count, copy: count, skipped: 0, conflicts: 0, blocking: 0, selectedBytes: count, copyBytes: count, sourceFolders: 1 } };
}

test('ten thousand plan entries mount only one hundred, filters reset pagination, final confirmation keeps the full scope', async () => {
  const value = plan(10000), execute = vi.fn(); value.entries[9999].action = 'skip-identical';
  value.summary.copy--; value.summary.skipped++;
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={execute} />));
  expect(document.querySelectorAll('.import-plan-entry')).toHaveLength(100);
  expect(document.querySelectorAll('*').length).toBeLessThan(1200);
  await click('复制计划明细下一页');
  expect(document.querySelector('.import-plan-entry')?.textContent).toContain('100.JPG');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('复制计划明细分页');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.import-plan__filters button')].find(b => b.textContent === '相同跳过')!.click());
  expect(document.querySelectorAll('.import-plan-entry')).toHaveLength(1);
  expect(document.querySelector('.import-plan-entry')?.textContent).toContain('9999.JPG');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '最终确认')!.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('复制 9999 个文件');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '复制 9999 个文件')!.click());
  expect(execute).toHaveBeenCalledOnce();
});

test('an off-page conflict still blocks the entire import plan and problem rows are bounded', async () => {
  const value = plan(201); value.entries[200].action = 'conflict'; value.summary.conflicts = 1;
  value.issues = Array.from({ length: 201 }, (_, i) => ({ id: String(i), severity: 'blocking', code: 'target-conflict', message: `问题 ${i}` }));
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={vi.fn()} />));
  expect(document.querySelectorAll('.import-plan__issues .notice')).toHaveLength(100);
  expect([...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '最终确认')?.disabled).toBe(true);
  await click('复制计划问题下一页');
  expect(document.querySelector('.import-plan__issues')?.textContent).toContain('问题 100');
});

test('changing a paginated list resets to the first page and empty lists stay usable', async () => {
  const items = Array.from({ length: 201 }, (_, i) => i);
  const render = (values: number[]) => root.render(<PaginatedList items={values} label="条目">{rows => rows.map(row => <div className="row" key={row}>{row}</div>)}</PaginatedList>);
  await act(async () => render(items)); await click('条目下一页'); await click('条目下一页');
  expect(document.querySelectorAll('.row')).toHaveLength(1);
  expect(document.querySelector('.row')?.textContent).toBe('200');
  await act(async () => render([5, 6]));
  expect(document.querySelectorAll('.row')).toHaveLength(2); expect(document.querySelector('.row')?.textContent).toBe('5');
  await act(async () => render([])); expect(document.querySelectorAll('.row')).toHaveLength(0);
});

test('Vim import confirmation defaults to cancel, supports n/y, and obeys a newly blocking plan', async () => {
  const execute = vi.fn(), value = plan(2);
  const render = (next: ImportPlan) => root.render(<KeyboardModeContext value="vim"><ImportPlanStep plan={next} onBack={vi.fn()} onExecute={execute} /></KeyboardModeContext>);
  const open = () => act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '最终确认')!.click());
  const key = (command: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: command, bubbles: true })));
  await act(async () => render(value)); await open();
  expect(document.activeElement).toBe(document.querySelector('[data-confirmation-cancel]'));
  await key('n'); expect(execute).not.toHaveBeenCalled(); await open();
  await act(async () => render({ ...value, summary: { ...value.summary, blocking: 1 } }));
  await key('y'); expect(execute).not.toHaveBeenCalled();
  await act(async () => render(value)); expect(execute).not.toHaveBeenCalled();
  await key('y'); expect(execute).toHaveBeenCalledOnce();
});
