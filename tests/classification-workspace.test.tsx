/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClassificationWorkspace } from '../src/renderer/screens/ClassificationWorkspace';
import { SettingsWorkspace } from '../src/renderer/screens/SettingsWorkspace';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { AppPreferences, PhotographyApi } from '../src/shared/contracts';

let root: Root;
let preferences: AppPreferences;
const folder = (name: string, extension: string, children: ReturnType<typeof leaf>[] = []) => ({
  path: `/photos/${name}`, name: name.split('/').at(-1)!, fileCount: 1, extensions: [{ extension, count: 1 }], children,
});
function leaf(name: string, extension: string) { return { path: `/photos/${name}`, name: name.split('/').at(-1)!, fileCount: 1, extensions: [{ extension, count: 1 }], children: [] }; }
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(text))!;
async function click(element: HTMLElement) { expect(element).toBeTruthy(); await act(async () => element.click()); }
async function input(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  preferences = structuredClone(DEFAULT_PREFERENCES);
  window.photography = {
    getUndoSummary: vi.fn().mockResolvedValue({ available: false }),
    onClassificationProgress: vi.fn().mockReturnValue(() => {}),
    scanSourceFolders: vi.fn().mockResolvedValue({
      topLevelFolders: [folder('DCIM', 'JPG', [leaf('DCIM/RAW', 'RW2'), leaf('DCIM/Video', 'MP4')])],
      rootExtensions: [{ extension: 'TXT', count: 1 }], warnings: [],
    }),
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', directories: [], files: [], warnings: [] }),
    createClassificationPlan: vi.fn().mockImplementation(async (request) => ({
      ...request, id: 'plan', createdAt: '', foldersToCreate: [], moves: [], staying: [], issues: [],
      summary: { mediaMoves: 0, sidecarMoves: 0, staying: 0, foldersToCreate: 0, warnings: 0, blocking: 0 },
    })),
    updatePreferences: vi.fn().mockImplementation(async (patch) => ({ ...preferences, ...patch })),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('parent selection cascades, partial selection remains visible, and planning includes the exact chosen scope', async () => {
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  expect(document.querySelector('[aria-label="导入归类步骤"]')?.classList.contains('workflow-stepper')).toBe(true);
  expect(document.body.textContent).toContain('素材目录');
  expect(document.body.textContent).not.toContain('相机导入目录');
  const parent = document.querySelector<HTMLInputElement>('[aria-label="选择 DCIM 及子文件夹"]')!;
  const raw = document.querySelector<HTMLInputElement>('[aria-label="选择 RAW 及子文件夹"]')!;
  const video = document.querySelector<HTMLInputElement>('[aria-label="选择 Video 及子文件夹"]')!;
  await click(parent);
  expect(raw.checked).toBe(true);
  expect(video.checked).toBe(true);
  await click(raw);
  expect(parent.indeterminate).toBe(true);
  expect(video.checked).toBe(true);
  await click(button('配置归类规则'));
  expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('归类规则');
  await click(button('生成可编辑的建议'));
  const names = [...document.querySelectorAll<HTMLInputElement>('.rule-card__folder input')].map((item) => item.value);
  expect(names).toEqual(['JPG', 'MP4']);
  const keepEmpty = document.querySelector<HTMLInputElement>('.classification-cleanup-option input')!;
  expect(keepEmpty.checked).toBe(true);
  await click(keepEmpty);
  await click(button('检查移动计划'));
  expect(window.photography.createClassificationPlan).toHaveBeenCalledWith(expect.objectContaining({
    sourceFolders: ['/photos/DCIM', '/photos/DCIM/Video'], keepEmptySourceFolders: false,
    rules: expect.arrayContaining([expect.objectContaining({ folderName: 'MP4', extensions: ['MP4'] })]),
  }));
  expect(document.body.textContent).toContain('归类成功后清理，撤销时恢复');
});

test('configured nested defaults are used when generating editable suggestions', async () => {
  preferences.classification = { defaultRules: [{ id: 'custom', folderName: 'Photo/JPG', extensions: ['JPG'] }], keepEmptySourceFolders: true };
  await act(async () => root.render(<ClassificationWorkspace preferences={preferences} initialRoot="/photos" />));
  await click(document.querySelector<HTMLElement>('[aria-label="选择 DCIM 及子文件夹"]')!);
  await click(button('配置归类规则'));
  await click(button('生成可编辑的建议'));
  expect(document.querySelector<HTMLInputElement>('.rule-card__folder input')?.value).toBe('Photo/JPG');
  expect(document.querySelectorAll('.rule-card')).toHaveLength(1);
});

test('settings saves nested default paths and prevents duplicate extension assignments', async () => {
  function Harness() {
    const [value, setValue] = useState<AppPreferences | null>(preferences);
    return <SettingsWorkspace preferences={value!} setPreferences={setValue} />;
  }
  await act(async () => root.render(<Harness />));
  await input(document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!, 'Photo/JPG');
  await click(button('保存归类设置'));
  expect(window.photography.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({
    classification: expect.objectContaining({ defaultRules: expect.arrayContaining([expect.objectContaining({ folderName: 'Photo/JPG' })]) }),
  }));
  vi.mocked(window.photography.updatePreferences).mockClear();
  await input(document.querySelector<HTMLInputElement>('[aria-label="规则 2 文件后缀"]')!, 'JPG');
  await click(button('保存归类设置'));
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('后缀 JPG 只能分配到一个目标目录');
});

test('settings module switch keeps unsaved classification draft', async () => {
  function Harness() {
    const [value, setValue] = useState<AppPreferences | null>(preferences);
    return <SettingsWorkspace preferences={value!} setPreferences={setValue} />;
  }
  await act(async () => root.render(<Harness />));
  const target = document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')!;
  await input(target, 'Photo/JPG');
  const moduleButtons = document.querySelectorAll<HTMLButtonElement>('.settings-sidebar nav button');
  await click(moduleButtons[1]);
  expect(moduleButtons[1].getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelectorAll('.settings-module:not([hidden])')).toHaveLength(1);
  await click(moduleButtons[0]);
  expect(document.querySelector<HTMLInputElement>('[aria-label="规则 1 目标目录"]')?.value).toBe('Photo/JPG');
  expect(window.photography.updatePreferences).not.toHaveBeenCalled();
});
