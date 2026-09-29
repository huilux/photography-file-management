/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

test('附属文件设置保存回包不覆盖较新的工作区偏好', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = { ...structuredClone(DEFAULT_PREFERENCES), lastWorkspace: 'settings' as const, sidecarExtensions: ['XMP'] };
  window.photography = {
    updatePreferences: vi.fn(async (patch) => ({ ...preferences, sidecarExtensions: patch.sidecarExtensions })),
  } as unknown as PhotographyApi;
  let current: AppPreferences = { ...preferences, lastWorkspace: 'browser' };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={(next) => {
      current = (typeof next === 'function' ? next(current) : next) ?? current;
    }} />));
    const click = async (label: string) => {
      const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label));
      expect(button, `按钮 ${label} 不存在`).toBeDefined();
      await act(async () => button!.click());
    };
    await click('恢复默认值');
    await click('保存更改');
    expect(current.lastWorkspace).toBe('browser');
    expect(current.sidecarExtensions).toContain('ACR');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('归类默认设置保存回包只更新归类字段', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  window.photography = {
    updatePreferences: vi.fn(async (patch) => ({
      ...preferences,
      classification: { ...preferences.classification!, ...patch.classification },
    })),
  } as unknown as PhotographyApi;
  let current: AppPreferences = { ...preferences, lastWorkspace: 'browser' };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={(next) => {
      current = (typeof next === 'function' ? next(current) : next) ?? current;
    }} />));
    const keepEmpty = host.querySelector<HTMLInputElement>('.classification-cleanup-option input')!;
    await act(async () => keepEmpty.click());
    const save = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes('保存归类设置'))!;
    await act(async () => save.click());
    expect(current.lastWorkspace).toBe('browser');
    expect(current.classification?.keepEmptySourceFolders).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
