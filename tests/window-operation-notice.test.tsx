/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WindowOperationNotice } from '../src/renderer/components/WindowOperationNotice';
import type { PhotographyApi } from '../src/shared/contracts';

let root: Root;
let blocked: () => void;
const unsubscribe = vi.fn();
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers(); unsubscribe.mockClear();
  window.photography = { onWindowUnloadBlocked: vi.fn((listener) => { blocked = listener; return unsubscribe; }) } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<WindowOperationNotice />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); });

test('cancelled reload gives a dismissible explanation without stealing keyboard focus', async () => {
  const input = document.body.appendChild(document.createElement('input')); input.focus();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => blocked());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('本次窗口刷新或关闭已取消');
  expect(document.activeElement).toBe(input);
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="关闭窗口操作提示"]')!.click());
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test('a repeated cancellation refreshes the notice lifetime and unmount unsubscribes', async () => {
  await act(async () => blocked());
  await act(async () => vi.advanceTimersByTime(7_000));
  await act(async () => blocked());
  await act(async () => vi.advanceTimersByTime(1_000));
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTime(7_000));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await act(async () => root.render(null));
  expect(unsubscribe).toHaveBeenCalledOnce();
});
