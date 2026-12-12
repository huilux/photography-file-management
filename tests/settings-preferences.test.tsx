/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

test.each(['success', 'failure'])('键位设置保存锁定本模块，%s 后保留独立偏好和草稿', async outcome => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  let finish!: () => void;
  window.photography = { updatePreferences: vi.fn(patch => new Promise((resolve, reject) => {
    finish = () => outcome === 'success' ? resolve({ ...preferences, keyboardMode: patch.keyboardMode! }) : reject(new Error('keyboard disk unavailable'));
  })) } as unknown as PhotographyApi;
  let current: AppPreferences = { ...preferences, theme: 'light', lastWorkspace: 'browser' };
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const click = async (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes(text))!.click());
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={next => { current = (typeof next === 'function' ? next(current) : next) ?? current; }} />));
    await click('键位方式');
    const vim = host.querySelector<HTMLInputElement>('[name="keyboard-mode"][value="vim"]')!;
    await act(async () => vim.click());
    await click('保存键位设置');
    expect(window.photography.updatePreferences).toHaveBeenCalledWith({ keyboardMode: 'vim' });
    expect(host.querySelector<HTMLFieldSetElement>('.keyboard-mode-options')!.disabled).toBe(true);
    await click('附属文件');
    await act(async () => finish());
    await click('键位方式');
    expect(host.querySelector<HTMLFieldSetElement>('.keyboard-mode-options')!.disabled).toBe(false);
    expect(vim.checked).toBe(true);
    expect(current).toMatchObject({ theme: 'light', lastWorkspace: 'browser', keyboardMode: outcome === 'success' ? 'vim' : 'standard' });
    expect(host.textContent).toContain(outcome === 'success' ? '键位设置已保存并生效' : 'keyboard disk unavailable');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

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

test('附属设置保存期间锁定编辑，避免保存回包覆盖后续输入', async () => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const preferences={...structuredClone(DEFAULT_PREFERENCES),sidecarExtensions:['XMP']};
  let finish!: (value: AppPreferences)=>void;
  window.photography={updatePreferences:vi.fn(()=>new Promise(resolve=>{finish=resolve;}))} as unknown as PhotographyApi;
  const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);
  const click=async(label:string)=>act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(e=>e.textContent?.includes(label))!.click());
  try {
    await act(async()=>root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    await click('恢复默认值');await click('保存更改');
    expect(host.querySelector<HTMLInputElement>('[placeholder="输入后缀，例如 COS"]')?.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="删除 XMP"]')?.disabled).toBe(true);
    expect([...host.querySelectorAll<HTMLButtonElement>('button')].find(e=>e.textContent?.includes('恢复默认值'))?.disabled).toBe(true);
    await act(async()=>finish({...preferences,sidecarExtensions:['XMP','ACR','PP3']}));
    expect(host.querySelector<HTMLInputElement>('[placeholder="输入后缀，例如 COS"]')?.disabled).toBe(false);
  } finally {await act(async()=>root.unmount());host.remove();}
});

test('归类设置保存期间空目录偏好不可继续编辑', async () => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const preferences=structuredClone(DEFAULT_PREFERENCES);
  window.photography={updatePreferences:vi.fn(()=>new Promise(()=>undefined))} as unknown as PhotographyApi;
  const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);
  try {
    await act(async()=>root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    const keepEmpty=host.querySelector<HTMLInputElement>('.classification-cleanup-option input')!;
    await act(async()=>keepEmpty.click());
    await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(e=>e.textContent?.includes('保存归类设置'))!.click());
    expect(keepEmpty.disabled).toBe(true);
  } finally {await act(async()=>root.unmount());host.remove();}
});

test.each(['success', 'failure'])('归类规则保存期间锁定全部编辑，%s 后恢复并保留已提交草稿', async outcome => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  let finish!: () => void;
  window.photography = { updatePreferences: vi.fn(patch => new Promise((resolve, reject) => {
    finish = () => outcome === 'success'
      ? resolve({ ...preferences, classification: { ...preferences.classification!, ...patch.classification } })
      : reject(new Error('settings disk unavailable'));
  })) } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    const target = host.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, 'Photo/Edited');
      target.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const save = [...host.querySelectorAll<HTMLButtonElement>('button')].find(e => e.textContent?.includes('保存归类设置'))!;
    await act(async () => save.click());
    const controls = [...host.querySelectorAll<HTMLInputElement | HTMLButtonElement>('.classification-default-rules input,.classification-default-rules textarea,.classification-default-rules button')];
    expect(controls.every(control => control.disabled)).toBe(true);
    const count = host.querySelectorAll('.classification-default-rules__row').length;
    await act(async () => controls.filter(control => control instanceof HTMLButtonElement).forEach(control => control.click()));
    expect(host.querySelectorAll('.classification-default-rules__row')).toHaveLength(count);
    await act(async () => finish());
    expect(controls.every(control => !control.disabled)).toBe(true);
    expect(target.value).toBe('Photo/Edited');
    expect(host.textContent).toContain(outcome === 'success' ? '归类设置已保存' : 'settings disk unavailable');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test('Ctrl+S 只保存当前模块，忽略合成输入、长按、弹窗和已锁定的保存动作', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  const updatePreferences = vi.fn(() => new Promise<AppPreferences>(() => undefined));
  window.photography = { updatePreferences } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const pressSave = async (options: KeyboardEventInit = {}) => act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true, ...options }));
  });
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    await pressSave();
    await act(async () => host.querySelector<HTMLInputElement>('.classification-cleanup-option input')!.click());
    const keyboard = [...host.querySelectorAll<HTMLButtonElement>('.settings-sidebar button')].find(button => button.textContent === '键位方式')!;
    await act(async () => keyboard.click());
    const vim = host.querySelector<HTMLInputElement>('[name="keyboard-mode"][value="vim"]')!;
    await act(async () => vim.click());
    expect(host.querySelectorAll('.settings-unsaved')).toHaveLength(2);
    await pressSave({ repeat: true });
    await pressSave({ isComposing: true });
    await pressSave({ shiftKey: true });
    const modal = host.appendChild(document.createElement('div'));
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    await pressSave();
    modal.remove();
    expect(updatePreferences).not.toHaveBeenCalled();
    await pressSave();
    await pressSave();
    expect(updatePreferences.mock.calls).toEqual([[{ keyboardMode: 'vim' }]]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('新建规则后聚焦新输入，保存失败在操作栏提示并随编辑清除', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  const updatePreferences = vi.fn();
  window.photography = { updatePreferences } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    const add = host.querySelector<HTMLButtonElement>('.classification-default-rules .button')!;
    await act(async () => add.click());
    const fields = host.querySelectorAll('.classification-default-rules__extensions-input');
    expect(document.activeElement).toBe(fields[fields.length - 1]);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })));
    expect(updatePreferences).not.toHaveBeenCalled();
    expect(host.querySelector('.settings-save-bar [role="alert"]')?.textContent).toContain('目标路径不能为空');
    const remove = fields[fields.length - 1].parentElement!.querySelector<HTMLButtonElement>('button')!;
    await act(async () => remove.click());
    expect(host.querySelector('.settings-save-bar [role="alert"]')).toBeNull();
    expect(host.querySelector('.settings-unsaved')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('.purpose-settings > .button')!.click());
    expect(document.activeElement).toBe([...host.querySelectorAll('.proxy-rule-row input:not([type="checkbox"])')].at(-1));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('附属后缀区分待添加输入和已修改列表，合成输入不触发添加', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const preferences = structuredClone(DEFAULT_PREFERENCES);
  const updatePreferences = vi.fn().mockResolvedValue({ ...preferences, sidecarExtensions: ['ACR', 'PP3'] });
  window.photography = { updatePreferences } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={preferences} setPreferences={vi.fn()} />));
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.settings-sidebar button')[1].click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="删除 XMP"]')!.click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="新增附属文件后缀"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '.cos');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
    const status = host.querySelector('#settings-sidecars .settings-save-state')!;
    expect(status.textContent).toContain('尚未添加');
    expect(host.querySelector('[aria-label="删除 COS"]')).toBeNull();
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })));
    expect(updatePreferences).toHaveBeenCalledWith({ sidecarExtensions: ['ACR', 'PP3'] });
    expect(input.value).toBe('.cos');
    expect(status.textContent).toContain('尚未添加');
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(host.querySelector('[aria-label="删除 COS"]')).not.toBeNull();
    expect(status.textContent).toBe('有未保存的修改');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test('侧栏方向键与首尾键切换模块，不保存或丢弃草稿', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const updatePreferences = vi.fn();
  window.photography = { updatePreferences } as unknown as PhotographyApi;
  const step = (key: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  try {
    await act(async () => root.render(<SettingsWorkspace preferences={structuredClone(DEFAULT_PREFERENCES)} setPreferences={vi.fn()} />));
    const buttons = host.querySelectorAll<HTMLButtonElement>('.settings-sidebar button');
    const target = host.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, 'Photo/Fuji');
      target.dispatchEvent(new Event('input', { bubbles: true }));
    });
    buttons[0].focus();
    await step('ArrowDown');
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.settings-sidebar [role=status]')?.textContent).toContain('1 个模块');
    await step('ArrowDown');
    await step('Home');
    expect(document.activeElement).toBe(buttons[0]);
    expect(target.value).toBe('Photo/Fuji');
    expect(updatePreferences).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
