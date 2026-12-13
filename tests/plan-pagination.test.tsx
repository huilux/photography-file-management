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

test('万份复制计划可连续定位和搜索，确认范围不受视口限制', async () => {
  const value = plan(10000), execute = vi.fn(); value.entries[9999].action = 'skip-identical';
  value.summary.copy--; value.summary.skipped++;
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={execute} />));
  expect(document.querySelectorAll('.import-plan-entry').length).toBeLessThan(60);
  expect(document.querySelectorAll('*').length).toBeLessThan(1200);
  expect(document.querySelector('.list-pagination')).toBeNull();
  const sheet = document.querySelector<HTMLElement>('.import-plan__sheet')!;
  expect(sheet.textContent).toContain('0.JPG');
  await act(async () => sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(document.activeElement?.closest('.import-plan-entry')?.textContent).toContain('9999.JPG');
  expect(document.querySelectorAll('.import-plan-entry').length).toBeLessThan(60);
  await act(async () => sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
  expect(sheet.scrollTop).toBe(0);
  expect(sheet.textContent).toContain('0.JPG');
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索复制计划明细"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '/source/8456');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('.import-plan-entry')).toHaveLength(1);
  expect(sheet.textContent).toContain('8456.JPG');
  expect(document.querySelector('.stage-actions__scope')?.textContent).toContain('复制 9999 份');
  await click('清除计划搜索');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.import-plan__filters button')].find(b => b.getAttribute('aria-label') === '相同跳过')!.click());
  expect(document.querySelectorAll('.import-plan-entry')).toHaveLength(1);
  expect(document.querySelector('.import-plan-entry')?.textContent).toContain('9999.JPG');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '最终确认')!.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('复制 9999 个文件');
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '复制 9999 个文件')!.click());
  expect(execute).toHaveBeenCalledOnce();
});

test('不在视口内的冲突仍阻止整批，问题列表按需挂载', async () => {
  const value = plan(201); value.entries[200].action = 'conflict'; value.summary.conflicts = 1;
  value.issues = Array.from({ length: 201 }, (_, i) => ({ id: String(i), severity: 'blocking', code: 'target-conflict', message: `问题 ${i}` }));
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={vi.fn()} />));
  expect(document.querySelectorAll('.import-plan__issues .plan-issue').length).toBeLessThan(40);
  expect([...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === '最终确认')?.disabled).toBe(true);
  await act(async () => document.querySelector('.import-plan__issues')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(document.querySelector('.import-plan__issues')?.textContent).toContain('问题 200');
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

test('同名来源按目录分组，打开明细可核对两个绝对路径，折叠不影响确认范围', async () => {
  const value = plan(2);
  value.entries = value.entries.map((entry, index) => ({
    ...entry,
    relativePath: `相机${index}/IMG_0001.JPG`,
    source: `/source/相机${index}/IMG_0001.JPG`,
    target: `/target/相机${index}/IMG_0001.JPG`,
  }));
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={vi.fn()} />));
  expect(document.querySelectorAll('.import-plan-folder')).toHaveLength(2);
  const line = document.querySelector<HTMLDetailsElement>('.import-plan-entry')!;
  await act(async () => { line.open = true; line.dispatchEvent(new Event('toggle')); });
  expect(line.querySelector('.transfer-detail')?.textContent).toContain(value.entries[0].source);
  expect(line.querySelector('.transfer-detail')?.textContent).toContain(value.entries[0].target);
  await click('折叠所有目录组');
  expect(document.querySelector('.import-plan-entry')).toBeNull();
  await click('展开所有目录组');
  expect(document.querySelector('.transfer-detail')?.textContent).toContain(value.entries[0].source);
  expect(document.querySelector('.import-plan__actions')?.textContent).toContain('复制 2 份');
});

test('即使统计缺少冲突，远端冲突条目仍禁止执行，并可直接定位核对', async () => {
  const value = plan(101);
  value.entries[100].action = 'conflict';
  const execute = vi.fn();
  await act(async () => root.render(<ImportPlanStep plan={value} onBack={vi.fn()} onExecute={execute} />));
  const confirm = document.querySelector<HTMLButtonElement>('.import-plan__actions .button--primary')!;
  expect(confirm.disabled).toBe(true);
  await click('受阻文件');
  expect(document.querySelectorAll('.import-plan-entry')).toHaveLength(1);
  expect(document.querySelector('.import-plan-entry')?.textContent).toContain('100.JPG');
  expect(confirm.disabled).toBe(true);
  expect(execute).not.toHaveBeenCalled();
});
