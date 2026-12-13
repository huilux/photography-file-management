/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { KeyboardModeContext } from '../src/renderer/lib/keyboard-mode';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { OpenWithDialog } from '../src/renderer/components/OpenWithDialog';

test('读取应用失败可原位重试，弹层隔离背景并在关闭时归还焦点', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const listOpenApplications = vi.fn().mockRejectedValueOnce(new Error('应用列表暂时不可读'))
    .mockResolvedValueOnce({ applications: [], defaultApplicationId: null });
  Object.assign(window, { photography: { listOpenApplications } });
  const host = document.body.appendChild(document.createElement('div'));
  const opener = document.body.appendChild(document.createElement('button')); opener.focus();
  const root = createRoot(host);
  try {
    await act(async () => root.render(<OpenWithDialog path="/照片/说明.txt" onClose={vi.fn()} />));
    expect(opener.inert).toBe(true);
    expect(opener.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('应用列表暂时不可读');
    const retry = [...host.querySelectorAll('button')].find(button => button.textContent === '重新读取应用')!;
    expect(retry).toBeDefined();
    await act(async () => retry.click());
    expect(listOpenApplications).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('没有匹配的应用');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('搜索应用');
    await act(async () => root.unmount());
    expect(opener.inert).toBe(false);
    expect(opener.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(opener);
  } finally { await act(async () => root.unmount()); host.remove(); opener.remove(); }
});

test('关闭并重新打开应用选择窗口后，旧打开请求不能关闭新窗口', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let finish!: () => void;
  Object.assign(window, { photography: {
    listOpenApplications: vi.fn().mockResolvedValue({ applications: [], defaultApplicationId: null }),
    openWith: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })),
  } });
  function Harness() {
    const [open, setOpen] = useState(true);
    return <><button onClick={() => setOpen(true)}>重新选择应用</button>{open ? <OpenWithDialog path="/照片/说明.txt" onClose={() => setOpen(false)} /> : null}</>;
  }
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const click = async (label: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(e => e.textContent === label)!.click());
  try {
    await act(async () => root.render(<Harness />));
    await click('打开'); await click('取消'); await click('重新选择应用');
    await act(async () => finish());
    expect(host.querySelector('.open-with-overlay')).not.toBeNull();
    expect(host.querySelector<HTMLButtonElement>('.modal-actions button:last-child')?.disabled).toBe(false);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test.each(['resolve', 'reject'])('应用选择范围改变后忽略旧打开请求的 %s 结果', async result => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let finish!: () => void;
  Object.assign(window, { photography: {
    listOpenApplications: vi.fn().mockResolvedValue({ applications: [], defaultApplicationId: null }),
    openWith: vi.fn(() => new Promise<void>((resolve, reject) => { finish = () => result === 'resolve' ? resolve() : reject(new Error('old launch failed')); })),
  } });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), close = vi.fn();
  try {
    await act(async () => root.render(<OpenWithDialog path="/照片/旧图.jpg" onClose={close} />));
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(e => e.textContent === '打开')!.click());
    await act(async () => root.render(<OpenWithDialog path="/照片/新图.jpg" onClose={close} />));
    await act(async () => finish());
    expect(close).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('old launch failed');
    expect(host.querySelector<HTMLButtonElement>('.modal-actions button:last-child')?.disabled).toBe(false);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test('Vim app confirmation preserves search editing, readiness, selection and the explicit remember checkbox', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let load!: (value: unknown) => void, opened!: () => void;
  const listOpenApplications = vi.fn(() => new Promise(resolve => { load = resolve; }));
  const openWith = vi.fn(() => new Promise<void>(resolve => { opened = resolve; })), closed = vi.fn();
  Object.assign(window, { photography: { listOpenApplications, openWith } });
  function Harness() {
    const [show, setShow] = useState(true);
    return <KeyboardModeContext value="vim">{show ? <OpenWithDialog path="/photos/A.JPG" onClose={() => { closed(); setShow(false); }} /> : null}</KeyboardModeContext>;
  }
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const key = (target: Element, command: string) => act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key: command, bubbles: true })));
  try {
    await act(async () => root.render(<Harness />));
    await key(host.querySelector('[data-confirmation-cancel]')!, 'y'); expect(openWith).not.toHaveBeenCalled();
    await act(async () => load({ applications: [{ id: 'viewer.desktop', name: '测试查看器' }], defaultApplicationId: null }));
    await key(host.querySelector('[type="search"]')!, 'y'); await key(host.querySelector('[type="search"]')!, 'n');
    expect(openWith).not.toHaveBeenCalled(); expect(closed).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="选择应用 测试查看器"]')!.click());
    const remember = host.querySelector<HTMLInputElement>('[type="checkbox"]')!;
    await act(async () => remember.click()); await key(remember, 'y');
    expect(openWith).toHaveBeenCalledOnce(); expect(openWith).toHaveBeenCalledWith({ path: '/photos/A.JPG', applicationId: 'viewer.desktop', remember: true });
    expect(document.activeElement).toBe(host.querySelector('[data-confirmation-cancel]'));
    await key(document.activeElement!, 'y'); expect(openWith).toHaveBeenCalledOnce();
    await key(document.activeElement!, 'n'); expect(closed).toHaveBeenCalledOnce();
    await act(async () => opened()); expect(closed).toHaveBeenCalledOnce();
  } finally { await act(async () => root.unmount()); host.remove(); }
});
