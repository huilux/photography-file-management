/** @vitest-environment jsdom */
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { ImportScanEvent, ImportSourceFile, PhotographyApi } from '../src/shared/contracts';
import { App } from '../src/renderer/App';

vi.mock('../src/renderer/screens/ReconcileWorkspace', () => ({ ReconcileWorkspace: () => <div>对账</div> }));

const image = (id: string, ino: number, ctimeMs = 10): ImportSourceFile => ({
  id, path: '/card/' + id, name: id, stem: id.slice(0, -4), extension: 'JPG', relativePath: id,
  folderRelativePath: '', kind: 'image', size: 100, mtimeMs: 5, ctimeMs,
  identity: { dev: 3, ino, size: 100, mtimeMs: 5 },
});
let root: Root;
const scans = () => vi.mocked(window.photography.startImportScan).mock.calls.map(([request]) => request);
let listener: ((event: ImportScanEvent) => void) | undefined;
let preferences: typeof DEFAULT_PREFERENCES;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text)!;
const field = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
const click = (el: HTMLElement) => act(async () => { el.click(); });
const switchTo = (n: number) => act(async () => window.dispatchEvent(new KeyboardEvent('keydown', {key: String(n), altKey: true, bubbles: true})));
const begin = async () => {
  await click(field('选择素材来源 · 只读'));
  await click(field('选择拍摄批次目录 · 电脑'));
};
const complete = (files: ImportSourceFile[], scanId = scans().at(-1)!.scanId) => act(async () => {
  listener?.({ type: 'progress', files, scanId, scannedFiles: files.length, scannedBytes: files.length * 100 });
  listener?.({ type: 'complete', sourceRoot: '/card', scanId, folders: [], extensions: [{extension: 'JPG', count: files.length}],
    issues: [], summary: { files: files.length, bytes: 100 * files.length, blocking: 0 } });
});
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  preferences = { ...structuredClone(DEFAULT_PREFERENCES), lastWorkspace: 'import',
    importer: { sourceRoot: '/saved/source', destinationParent: '/saved/destination', includeHidden: false } };
  window.photography = {
    getPreferences: vi.fn(async () => preferences),
    updatePreferences: vi.fn(async patch => {
      preferences = { ...preferences, ...patch, importer: { ...preferences.importer, ...patch.importer } };
      return preferences;
    }),
    getFileTask: vi.fn().mockResolvedValue(null),
    getRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    getImportRecoverySummary: vi.fn().mockResolvedValue({ required: false }),
    chooseDirectory: vi.fn().mockResolvedValueOnce({ path: '/card' }).mockResolvedValueOnce({ path: '/shoot' }),
    onImportProgress: vi.fn(() => () => {}),
    onImportScanEvent: vi.fn(handler => { listener = handler; return () => { listener = undefined; }; }),
    cancelImportScan: vi.fn().mockResolvedValue(undefined),
    startImportScan: vi.fn(async request => ({ scanId: request.scanId, sourceRoot: request.sourceRoot })),
    createImportPlan: vi.fn(() => new Promise(() => {})),
    invalidateImportPlan: vi.fn().mockResolvedValue(undefined),
    cancelPreparation: vi.fn().mockResolvedValue(undefined),
    executeImport: vi.fn(),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, source: 'unavailable' }),
    getMetadata: vi.fn(async path => ({path, fields: [], summary: [], source: 'filesystem'})),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<StrictMode><App /></StrictMode>));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

test('只选一端或两端均可跨区保留，偏好起点不等于本次授权，冷启动和未扫描的草稿不自动读取', async () => {
  expect(document.querySelectorAll('.import-path-step .path-picker__path.is-empty')).toHaveLength(2);
  await click(field('选择素材来源 · 只读'));
  await switchTo(1); await switchTo(3);
  expect(document.querySelector('.import-path-step')!.textContent).toContain('/card');
  expect(button('开始扫描').disabled).toBe(true);
  await click(field('选择拍摄批次目录 · 电脑'));
  await click(field('显示隐藏项目'));
  await switchTo(1); await switchTo(3);
  expect(document.querySelector('.import-path-step')!.textContent).toContain('/shoot');
  expect(field('显示隐藏项目').checked).toBe(true);
  expect(scans()).toHaveLength(0);
  expect(button('开始扫描').disabled).toBe(false);
  await act(async () => root.render(<App key="fresh" />));
  expect(document.querySelectorAll('.import-path-step .path-picker__path.is-empty')).toHaveLength(2);
  expect(scans()).toHaveLength(0);
});

test('返回后只通过新扫描恢复观察相同的文件，不带回旧计划，变化、新增和消失均不自动选', async () => {
  const one = image('a.JPG', 1), other = image('b.JPG', 2);
  await begin(); await click(button('开始扫描'));
  await complete([one, other, image('removed.JPG', 3), image('changed.JPG', 4)]);
  await click(button('全选来源'));
  await click(field('完整内容校验（SHA-256）'));
  await click(button('检查复制计划'));
  const original = scans()[0];
  await switchTo(1);
  expect(window.photography.cancelImportScan).toHaveBeenCalledWith(original.scanId);
  await switchTo(3);
  expect(scans()).toHaveLength(2);
  expect(scans()[1].scanId).not.toBe(original.scanId);
  expect(scans()[1]).toMatchObject({ sourceRoot: '/card', destinationRoot: '/shoot' });
  await complete([other], original.scanId);
  expect(document.querySelector('.import-selection')).toBeNull();
  await complete([one, image('b.JPG', 9), image('added.JPG', 5), image('changed.JPG', 4, 11)]);
  expect(field('选择文件 a.JPG').checked).toBe(true);
  expect(field('选择文件 b.JPG').checked).toBe(false);
  expect(field('选择文件 changed.JPG').checked).toBe(false);
  expect(field('选择文件 added.JPG').checked).toBe(false);
  expect(document.body.textContent).toContain('3 个文件已变化或不可用');
  expect(field('完整内容校验（SHA-256）').checked).toBe(true);
  expect(window.photography.createImportPlan).toHaveBeenCalledOnce();
  await click(button('检查复制计划'));
  expect(window.photography.createImportPlan).toHaveBeenLastCalledWith(expect.objectContaining({
    scanId: scans()[1].scanId, selectedFileIds: ['a.JPG'], verification: 'sha256',
  }));
  expect(window.photography.executeImport).not.toHaveBeenCalled();
});

test('复核被切走会撤销旧扫描，再次返回仍能复核，主动取消后只留目录', async () => {
  await begin(); await click(button('开始扫描'));
  await complete([image('a.JPG', 1)]); await click(field('选择文件 a.JPG'));
  await switchTo(1); await switchTo(3);
  await switchTo(1); await switchTo(3);
  expect(scans()).toHaveLength(3);
  await complete([image('a.JPG', 1)]);
  expect(field('选择文件 a.JPG').checked).toBe(true);
  await switchTo(1); await switchTo(3); await click(button('取消扫描'));
  await switchTo(1); await switchTo(3);
  expect(scans()).toHaveLength(4);
  expect(document.querySelector('.import-path-step')!.textContent).toContain('/card');
  expect(document.querySelector('.import-selection')).toBeNull();
});

test('换卡或移除来源导致复核失败时仍可更换路径，不能从上次扫描开始复制', async () => {
  await begin(); await click(button('开始扫描')); await complete([image('a.JPG', 1)]);
  await click(button('全选来源'));
  vi.mocked(window.photography.startImportScan).mockRejectedValueOnce(new Error('来源不可用'));
  await switchTo(1); await switchTo(3);
  expect(document.body.textContent).toContain('来源不可用');
  expect(field('更换素材来源 · 只读')).toBeTruthy();
  expect(document.querySelector('.import-gallery')).toBeNull();
  await switchTo(1); await switchTo(3);
  expect(scans()).toHaveLength(2);
  expect(window.photography.createImportPlan).not.toHaveBeenCalled();
});
