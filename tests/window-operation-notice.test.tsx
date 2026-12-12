/** @vitest-environment jsdom */
import { act } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WindowOperationNotice } from '../src/renderer/components/WindowOperationNotice';
import { ConfirmationModal } from '../src/renderer/components/ConfirmationModal';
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

test('浏览清理正在执行时，拦截刷新提示可在当前确认框内关闭', async () => {
  const cancel = vi.fn();
  await act(async () => root.render(<><WindowOperationNotice />{createPortal(
    <ConfirmationModal labelledBy="scope" busy onCancel={cancel}>
      <h2 id="scope">正在清理</h2><button>停止清理</button>
    </ConfirmationModal>, document.body,
  )}</>));
  await act(async () => blocked());
  const close = document.querySelector<HTMLButtonElement>('button[aria-label="关闭窗口操作提示"]')!;
  expect(close.closest('[aria-modal=true]')).toBeTruthy();
  expect(close.closest('[aria-hidden=true]')).toBeNull();
  await act(async () => close.click());
  expect(document.querySelector('.window-operation-notice')).toBeNull();
  expect(document.querySelector('[aria-modal=true]')).toBeTruthy();
  expect(cancel).not.toHaveBeenCalled();
});
