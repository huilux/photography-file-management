/** @vitest-environment jsdom */
import { act } from 'react';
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
