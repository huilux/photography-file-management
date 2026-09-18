import { beforeEach, expect, test, vi } from 'vitest';
import { shell } from 'electron';
import { IPC } from '../src/shared/ipc-channels';
import { registerIpcHandlers } from '../src/main/ipc';
import { scanDuplicates } from '../src/main/services/duplicates';
import { DuplicateService } from '../src/main/services/duplicate-service';
import { FileOperationLock } from '../src/main/services/file-operation-lock';

const electronMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMocks.handlers.set(channel, handler);
    }),
  },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn(), trashItem: vi.fn() },
}));

vi.mock('../src/main/services/duplicates', () => ({
  scanDuplicates: vi.fn(),
}));

beforeEach(() => {
  electronMocks.handlers.clear();
  vi.mocked(scanDuplicates).mockReset();
  vi.mocked(shell.trashItem).mockReset();
});

test('duplicate cleanup uses the system trash after IPC validation', async () => {
  const scanId = '11111111-1111-4111-8111-111111111111';
  const filePath = '/media/photos/duplicate.jpg';
  const trash = vi.fn(async (_request: unknown, trashFile: (file: string) => Promise<void>) => {
    await trashFile(filePath);
    return { trashedPaths: [filePath], trashedSidecarPaths: [], failures: [], result: { groups: [] } };
  });
  registerIpcHandlers(() => null, {
    preferences: {},
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    classification: { setProgressListener: vi.fn() },
    reconcile: {},
    duplicates: { trash },
    thumbnail: {},
  } as never);

  const outcome = await electronMocks.handlers.get(IPC.duplicatesTrash)!(null, {
    scanId, paths: [filePath],
  });

  expect(trash).toHaveBeenCalledWith({ scanId, paths: [filePath] }, expect.any(Function));
  expect(shell.trashItem).toHaveBeenCalledWith(filePath);
  expect(outcome).toMatchObject({ trashedPaths: [filePath] });
});

test('duplicate scan cancellation reaches the matching main-process task', async () => {
  const scanId = '11111111-1111-4111-8111-111111111111';
  vi.mocked(scanDuplicates).mockImplementation((_request, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  registerIpcHandlers(() => null, {
    preferences: {},
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    classification: { setProgressListener: vi.fn() },
    reconcile: {},
    duplicates: new DuplicateService(new FileOperationLock()),
    thumbnail: {},
  } as never);

  const running = electronMocks.handlers.get(IPC.duplicatesScan)!(null, {
    scanId, root: '/media/photos', extensions: ['JPG'], includeHidden: false,
  });
  await electronMocks.handlers.get(IPC.duplicatesScanCancel)!(null, scanId);

  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(scanDuplicates).toHaveBeenCalledWith(expect.objectContaining({ scanId }), expect.any(AbortSignal), expect.any(Function));
});

test('duplicate scan progress is forwarded to the renderer with its scan id', async () => {
  const scanId = '11111111-1111-4111-8111-111111111111';
  const send = vi.fn();
  vi.mocked(scanDuplicates).mockImplementation(async (_request, _signal, onProgress) => {
    onProgress?.({ stage: 'fingerprinting', completed: 2, total: 4 });
    return { root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 4 };
  });
  registerIpcHandlers(() => ({ isDestroyed: () => false, webContents: { send } }) as never, {
    preferences: {},
    importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    classification: { setProgressListener: vi.fn() },
    reconcile: {},
    duplicates: new DuplicateService(new FileOperationLock()),
    thumbnail: {},
  } as never);

  await electronMocks.handlers.get(IPC.duplicatesScan)!(null, {
    scanId, root: '/media/photos', extensions: ['JPG'], includeHidden: false,
  });

  expect(send).toHaveBeenCalledWith(IPC.duplicatesScanProgress, {
    scanId, stage: 'fingerprinting', completed: 2, total: 4,
  });
});
