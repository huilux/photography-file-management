/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SingleFilePreview } from '../src/renderer/components/SingleFilePreview';
import { FilePreviewDialog } from '../src/renderer/components/FilePreviewDialog';
import { BrowserWorkspace } from '../src/renderer/screens/BrowserWorkspace';
import { formatDate } from '../src/renderer/lib/format';
import type { AppPreferences, BrowserFile, MediaMetadata, PhotographyApi } from '../src/shared/contracts';

const originalTime = new Date(2024, 0, 2, 12).getTime();
const updatedTime = new Date(2025, 1, 3, 12).getTime();
const file: BrowserFile = Object.freeze({ path: '/photos/shot.JPG', name: 'shot.JPG', stem: 'shot', extension: 'JPG', kind: 'image',
  size: 9, mtimeMs: originalTime, ctimeMs: 1, identity: Object.freeze({ size: 9, mtimeMs: originalTime, ino: 11, dev: 1 }), sidecars: [] });
const info = (size = 20, ino = 11, ctimeMs = 2): NonNullable<MediaMetadata['fileInfo']> => ({ size, mtimeMs: updatedTime, ctimeMs,
  identity: { size, mtimeMs: updatedTime, ino, dev: 1 } });
const metadata = (fileInfo = info(), model = 'Current camera'): MediaMetadata => ({ path: file.path, fileInfo, source: 'exiv2', fields: [],
  summary: [{ group: '拍摄', label: '相机', value: model }] });
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} } });
  window.localStorage.setItem('photography.preview.showInspector', 'true');
  window.photography = {
    getMetadata: vi.fn().mockResolvedValue(metadata()),
    getThumbnail: vi.fn().mockResolvedValue({ dataUrl: null, width: null, height: null, source: 'unavailable' }),
    listDirectory: vi.fn().mockResolvedValue({ directory: '/photos', parent: '/', files: [file], sidecarCount: 0, directories: [], warnings: [] }),
    updatePreferences: vi.fn().mockResolvedValue({}),
  } as unknown as PhotographyApi;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); window.localStorage.clear(); });
async function click(label: string) {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`); expect(button).not.toBeNull();
  await act(async () => button!.click());
}

test('preview file properties and image cache follow the observed metadata without mutating the source descriptor', async () => {
  vi.mocked(window.photography.getThumbnail).mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,OLD', width: 10, height: 10, source: 'cache' })
    .mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,NEW', width: 10, height: 10, source: 'cache' });
  await act(async () => root.render(<SingleFilePreview file={file} compact />));
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('20 B');
  expect(document.querySelector('.compare-preview__media img')?.getAttribute('src')).toContain('NEW');
  expect(file.size).toBe(9); expect(file.identity.size).toBe(9); expect(file.ctimeMs).toBe(1);
});

test('browser inspector updates size and modified time from the same read without rescanning the directory', async () => {
  await act(async () => root.render(<BrowserWorkspace preferences={{ browser: { root: '/photos', sortField: 'name', sortDirection: 'asc' }, sidecarExtensions: [] } as unknown as AppPreferences} setPreferences={vi.fn()} />));
  expect(document.querySelector('.media-inspector__title small')?.textContent).toBe(`20 B · ${formatDate(updatedTime)}`);
  expect(window.photography.listDirectory).toHaveBeenCalledTimes(1);
  expect(file.mtimeMs).toBe(originalTime); expect(file.identity.size).toBe(9);
});

test('dialog caption and inspector refresh together while preserving rotation and metadata read count', async () => {
  await act(async () => root.render(<FilePreviewDialog file={file} index={0} total={1} onMove={vi.fn()} onClose={vi.fn()} />));
  expect(document.querySelector('.file-preview__stat')?.textContent).toBe('20 B');
  expect([...document.querySelectorAll('.file-preview__stat')].at(-1)?.textContent).toBe(formatDate(updatedTime));
  await click('顺时针旋转 90°');
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(metadata(info(30, 11, 3)));
  await click('刷新元数据');
  expect(document.querySelector('.file-preview__stat')?.textContent).toBe('30 B');
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('30 B');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});

test('a new observation of a replacement file cannot retain the old physical file metadata', async () => {
  await act(async () => root.render(<SingleFilePreview file={file} compact />));
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce({ path: file.path, fileInfo: info(30, 22), source: 'filesystem', summary: [], fields: [], warning: '文件已替换，请重试' });
  await click('刷新元数据');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('Current camera');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('文件已替换');
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('30 B');
});

test('a failed refresh retains the last observed properties with the unconfirmed warning', async () => {
  await act(async () => root.render(<FilePreviewDialog file={file} index={0} total={1} onMove={vi.fn()} onClose={vi.fn()} />));
  vi.mocked(window.photography.getMetadata).mockRejectedValueOnce(new Error('暂时无法读取文件'));
  await click('刷新元数据');
  expect(document.querySelector('.file-preview__stat')?.textContent).toBe('20 B');
  expect(document.querySelector('.preview-inspector__file')?.textContent).toContain('20 B');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('保留上次读取的信息');
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('暂时无法读取文件');
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});

test('same-path file revision changes reload metadata and discard old fields while keeping the view', async () => {
  const initialInfo = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: 1, identity: file.identity };
  vi.mocked(window.photography.getMetadata).mockResolvedValueOnce(metadata(initialInfo, 'Previous camera'));
  await act(async () => root.render(<SingleFilePreview file={file} compact />));
  await click('顺时针旋转 90°');
  let finish!: (value: MediaMetadata) => void;
  vi.mocked(window.photography.getMetadata).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const updated = { ...file, ctimeMs: 3 };
  await act(async () => root.render(<SingleFilePreview file={updated} compact />));
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).not.toContain('Previous camera');
  await act(async () => finish(metadata({ ...initialInfo, ctimeMs: 3 })));
  expect(document.querySelector('aside[aria-label="元数据"]')?.textContent).toContain('Current camera');
  expect(document.querySelector('.compare-preview__media')?.getAttribute('style')).toContain('rotate(90deg)');
  await act(async () => root.render(<SingleFilePreview file={{ ...updated, identity: { ...updated.identity } }} compact />));
  expect(window.photography.getMetadata).toHaveBeenCalledTimes(2);
});
