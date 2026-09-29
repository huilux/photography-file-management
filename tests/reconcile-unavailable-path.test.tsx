/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { ReconcileWorkspace } from '../src/renderer/screens/ReconcileWorkspace';
import type { PhotographyApi } from '../src/shared/contracts';

test('上次对账目录已不可用时阻止开始扫描并提示重新选择', async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  preferences.reconcile = {
    directoryA: '/missing-a', directoryB: '/missing-b',
    extensionsA: ['JPG'], extensionsB: ['RW2'],
  };
  const reconcile = vi.fn();
  window.photography = {
    detectExtensions: vi.fn(async ({ root }) => ({
      extensions: [], warnings: [{ path: root, reason: 'ENOENT: no such file or directory' }],
    })),
    reconcile,
  } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ReconcileWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    const start = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('开始对账'))!;
    expect(start.disabled).toBe(true);
    expect(host.textContent).toContain('目录不存在或存储设备未连接，请重新选择目录');
    expect(reconcile).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
