/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BrowserFile, PhotographyApi } from '../src/shared/contracts';
import { FilePreviewDialog } from '../src/renderer/components/FilePreviewDialog';
import { ViewerDialog } from '../src/renderer/components/ViewerDialog';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';

const file: BrowserFile = { path: '/photos/a.JPG', name: 'a.JPG', stem: 'a', extension: 'JPG', kind: 'image', size: 20, mtimeMs: 1,
  identity: { size: 20, mtimeMs: 1, ino: 1, dev: 1 }, sidecars: [] };
let root: Root;
const move = vi.fn(), close = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  move.mockReset(); close.mockReset();
  window.photography = { getMetadata: vi.fn(async () => ({ path: file.path, summary: [], fields: [], source: 'filesystem' })),
    getThumbnail: vi.fn(async () => ({ dataUrl: null, width: null, height: null, source: 'unavailable' })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
}
const preview = <FilePreviewDialog file={file} index={2} total={5} onMove={move} onClose={close} />;

test('Vim 预览支持方向别名与首尾，标准模式恢复原有按键', async () => {
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim">{preview}</KeyboardModeContext.Provider>));
  for (const key of ['h', 'k']) { await press(key); expect(move).toHaveBeenLastCalledWith(-1); }
  for (const key of ['j', 'l']) { await press(key); expect(move).toHaveBeenLastCalledWith(1); }
  await press('G', { shiftKey: true }); expect(move).toHaveBeenLastCalledWith(2);
  await press('g'); await press('g'); expect(move).toHaveBeenLastCalledWith(-2);
  await press('q'); expect(close).toHaveBeenCalledOnce();
  await act(async () => root.render(<KeyboardModeContext.Provider value="standard">{preview}</KeyboardModeContext.Provider>));
  move.mockClear(); close.mockClear();
  await press('j'); await press('q'); expect(move).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  await press('ArrowRight'); expect(move).toHaveBeenCalledWith(1);
  await press('Escape'); expect(close).toHaveBeenCalledOnce();
});

test('输入、中文组合、原生媒体控件与顶层对话框不被 Vim 预览按键抢占', async () => {
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim">{preview}</KeyboardModeContext.Provider>));
  const dialog = document.querySelector('[role="dialog"]')!;
  for (const tag of ['input', 'textarea', 'select', 'video', 'audio', 'div']) {
    const control = document.createElement(tag);
    control.tabIndex = 0;
    if (tag === 'div') control.setAttribute('contenteditable', 'true');
    dialog.append(control); control.focus();
    for (const key of ['j', 'q', 'G']) await press(key);
    control.remove();
  }
  document.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')!.focus();
  await press('j', { isComposing: true }); await press('q', { isComposing: true }); await press('q', { ctrlKey: true });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: dialog });
  await press('q'); await press('Escape');
  expect(close).not.toHaveBeenCalled(); expect(move).not.toHaveBeenCalled();
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  const top = document.body.appendChild(document.createElement('div'));
  top.setAttribute('role', 'dialog'); top.setAttribute('aria-modal', 'true');
  await press('j'); await press('q'); expect(move).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
});

test('q 只关闭最上层预览，下一次才关闭其父层', async () => {
  function Nested() {
    const [child, setChild] = useState(true);
    return <ViewerDialog title="父层预览" onClose={close}>{child ? <FilePreviewDialog file={file} index={0} total={1} onMove={move} onClose={() => setChild(false)} /> : null}</ViewerDialog>;
  }
  await act(async () => root.render(<KeyboardModeContext.Provider value="vim"><Nested /></KeyboardModeContext.Provider>));
  await press('q'); expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1); expect(close).not.toHaveBeenCalled();
  await press('q'); expect(close).toHaveBeenCalledOnce();
});
