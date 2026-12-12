/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ConfirmationHint, ConfirmationModal } from '../src/renderer/components/ConfirmationModal';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
let root: Root;
const confirm = vi.fn(), cancel = vi.fn(), retry = vi.fn();
function Harness({ vim = true, busy = false, ready = true, fieldsetDisabled = false, hidden = false, ariaDisabled = false }: {
  vim?: boolean; busy?: boolean; ready?: boolean; fieldsetDisabled?: boolean; hidden?: boolean; ariaDisabled?: boolean;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  return <KeyboardModeContext value={vim ? 'vim' : 'standard'}>
    <ConfirmationModal labelledBy="confirm-title" onCancel={cancel} busy={busy}>
      <section><h2 id="confirm-title">测试确认</h2><ConfirmationHint />
        <button onClick={retry}>重新读取</button><input aria-label="文本" />
        <input type="checkbox" aria-label="必要确认" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
        <input type="radio" name="mode" aria-label="删除方式" defaultChecked />
        <button data-confirmation-cancel disabled={busy} onClick={cancel}>取消</button>
        <fieldset disabled={fieldsetDisabled} hidden={hidden}>
          <button data-confirmation-confirm disabled={!acknowledged || !ready || busy} aria-disabled={ariaDisabled || undefined} onClick={confirm}>执行</button>
        </fieldset>
      </section>
    </ConfirmationModal>
  </KeyboardModeContext>;
}
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
async function key(key: string, options: KeyboardEventInit = {}, target = el('[data-confirmation-cancel]')) {
  await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options })));
}
async function acknowledge() { await act(async () => el('[aria-label="必要确认"]').click()); }
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); confirm.mockClear(); cancel.mockClear(); retry.mockClear(); root = createRoot(document.body.appendChild(document.createElement('div'))); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('y activates the marked button only after its required acknowledgement and preparation', async () => {
  await act(async () => root.render(<Harness ready={false} />));
  expect(document.activeElement).toBe(el('[data-confirmation-cancel]'));
  expect(el('[data-confirmation-confirm]').getAttribute('aria-keyshortcuts')).toBe('Y');
  await key('y'); expect(confirm).not.toHaveBeenCalled();
  await acknowledge(); await key('y'); expect(confirm).not.toHaveBeenCalled();
  await act(async () => root.render(<Harness ready />));
  expect(confirm).not.toHaveBeenCalled();
  await key('y', { repeat: true }); expect(confirm).not.toHaveBeenCalled();
  await key('y', {}, el('[aria-label="必要确认"]'));
  expect(confirm).toHaveBeenCalledOnce(); expect(retry).not.toHaveBeenCalled();
  expect((el('[aria-label="必要确认"]') as HTMLInputElement).checked).toBe(true);
});

test.each(['n', 'Escape'])('%s cancels from a radio without changing the selected choice', async command => {
  await act(async () => root.render(<Harness />)); await key(command, {}, el('[aria-label="删除方式"]'));
  expect(cancel).toHaveBeenCalledOnce(); expect(confirm).not.toHaveBeenCalled();
  expect((el('[aria-label="删除方式"]') as HTMLInputElement).checked).toBe(true);
});

test('text editing and composing or modified keys cannot confirm or cancel', async () => {
  await act(async () => root.render(<Harness />)); await acknowledge();
  for (const command of ['y', 'n']) await key(command, {}, el('[aria-label="文本"]'));
  for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { repeat: true }]) {
    for (const command of ['y', 'n', 'Escape']) await key(command, options);
  }
  expect(confirm).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  await key('Escape', {}, el('[aria-label="文本"]')); expect(cancel).toHaveBeenCalledOnce();
});

test.each([{ fieldsetDisabled: true }, { hidden: true }, { ariaDisabled: true }])('y respects unavailable confirm controls: %s', async props => {
  await act(async () => root.render(<Harness {...props} />)); await acknowledge(); await key('y');
  expect(confirm).not.toHaveBeenCalled();
});

test('busy confirmation ignores y/n/Escape and retains a keyboard boundary', async () => {
  await act(async () => root.render(<Harness />)); await acknowledge();
  await act(async () => root.render(<Harness busy />));
  for (const command of ['y', 'n', 'Escape']) await key(command, {}, el('[role="dialog"]'));
  expect(confirm).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  await key('Tab', {}, el('[role="dialog"]'));
  expect(el('[role="dialog"]').contains(document.activeElement)).toBe(true);
});

test('standard mode leaves y/n unused and mode switches remove the advertised Vim shortcut', async () => {
  await act(async () => root.render(<Harness />)); await acknowledge();
  await act(async () => root.render(<Harness vim={false} />));
  await key('y'); await key('n'); expect(confirm).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  expect(el('[data-confirmation-confirm]').hasAttribute('aria-keyshortcuts')).toBe(false);
  await key('Escape'); expect(cancel).toHaveBeenCalledOnce();
});

test('a higher modal owns the keys and focus until it closes', async () => {
  await act(async () => root.render(<Harness />)); await acknowledge();
  const higher = document.body.appendChild(document.createElement('div')); higher.setAttribute('role', 'dialog'); higher.setAttribute('aria-modal', 'true'); higher.tabIndex = -1;
  await act(async () => higher.focus()); expect(document.activeElement).toBe(higher);
  await key('y'); await key('n'); await key('Escape'); await key('Tab');
  expect(document.activeElement).toBe(higher);
  expect(confirm).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  higher.remove(); await key('y'); expect(confirm).toHaveBeenCalledOnce();
});

test('confirmation isolates its launcher, skips collapsed rows and restores previous visibility', async () => {
  const opener = document.body.appendChild(document.createElement('button'));
  opener.setAttribute('aria-hidden', 'false');
  opener.focus();
  await act(async () => root.render(
    <ConfirmationModal labelledBy="title" onCancel={cancel}>
      <section>
        <h2 id="title">范围</h2>
        <button data-confirmation-cancel>返回</button>
        <details><summary>路径</summary><button>下一页</button></details>
      </section>
    </ConfirmationModal>,
  ));
  expect(opener.inert).toBe(true);
  expect(opener.getAttribute('aria-hidden')).toBe('true');
  const summary = el('summary');
  summary.focus();
  await key('Tab', {}, summary);
  expect(document.activeElement).toBe(el('[data-confirmation-cancel]'));
  await act(async () => root.render(null));
  expect(opener.inert).toBe(false);
  expect(opener.getAttribute('aria-hidden')).toBe('false');
  expect(document.activeElement).toBe(opener);
});
