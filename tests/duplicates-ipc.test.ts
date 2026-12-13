import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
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

function registerScan(service = new DuplicateService(new FileOperationLock())) {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  const event = { sender, senderFrame: sender.mainFrame };
  registerIpcHandlers(() => ({ isDestroyed: () => false, webContents: sender }) as never, {
    preferences: {}, importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    classification: { setProgressListener: vi.fn() }, reconcile: {}, duplicates: service, thumbnail: {},
  } as never);
  return { sender, event, service };
}
const request = () => ({ scanId: randomUUID(), root: '/media/photos', extensions: ['JPG'], includeHidden: false });
const empty = { root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 0 };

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
  const { event } = registerScan();

  const running = electronMocks.handlers.get(IPC.duplicatesScan)!(event, {
    scanId, root: '/media/photos', extensions: ['JPG'], includeHidden: false,
  });
  await electronMocks.handlers.get(IPC.duplicatesScanCancel)!(event, scanId);

  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(scanDuplicates).toHaveBeenCalledWith(expect.objectContaining({ scanId }), expect.any(AbortSignal), expect.any(Function));
});

test('duplicate scan progress is forwarded to the renderer with its scan id', async () => {
  const scanId = '11111111-1111-4111-8111-111111111111';
  const { event, sender } = registerScan();
  const send = sender.send;
  vi.mocked(scanDuplicates).mockImplementation(async (_request, _signal, onProgress) => {
    onProgress?.({ stage: 'fingerprinting', completed: 2, total: 4 });
    return { root: '/media/photos', scannedAt: '2026-09-18', groups: [], warnings: [], scannedFiles: 4 };
  });

  await electronMocks.handlers.get(IPC.duplicatesScan)!(event, {
    scanId, root: '/media/photos', extensions: ['JPG'], includeHidden: false,
  });

  expect(send).toHaveBeenCalledWith(IPC.duplicatesScanProgress, {
    scanId, stage: 'fingerprinting', completed: 2, total: 4,
  });
});


test.each(['destroyed', 'render-process-gone', 'navigation'])('%s cancels old scans and allows the next view to scan', async kind => {
  let oldProgress!: (value: any) => void;
  vi.mocked(scanDuplicates).mockImplementationOnce((_request, signal, progress) => new Promise((_resolve, reject) => {
    oldProgress = progress!; signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
  })).mockResolvedValue(empty);
  const { event, sender } = registerScan(); const run = electronMocks.handlers.get(IPC.duplicatesScan)!;
  const running = run(event, request()); const rejected = expect(running).rejects.toMatchObject({ name: 'AbortError' });
  if (kind === 'navigation') sender.emit('did-start-navigation', {}, 'file://reload', false, true); else sender.emit(kind);
  await rejected;
  oldProgress({ stage: 'hashing', completed: 1, total: 1 }); expect(sender.send).not.toHaveBeenCalled();
  expect(sender.eventNames()).toEqual([]);
  await expect(run(event, request())).resolves.toEqual(empty);
  expect(sender.listenerCount('destroyed')).toBe(1);
  sender.emit('destroyed'); expect(sender.eventNames()).toEqual([]);
});

test('completed scan authorization is invalidated when its view exits', async () => {
  vi.mocked(scanDuplicates).mockResolvedValue(empty);
  const { event, sender, service } = registerScan(); const value = request();
  await electronMocks.handlers.get(IPC.duplicatesScan)!(event, value);
  sender.emit('render-process-gone');
  await expect(service.trash({ scanId: value.scanId, paths: [] }, vi.fn())).rejects.toThrow('失效');
});

test('foreign frames cannot scan or cancel, and in-place or subframe navigation retains the owner', async () => {
  let signal!: AbortSignal;
  vi.mocked(scanDuplicates).mockImplementation((_request, current) => new Promise((_resolve, reject) => {
    signal = current!; signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const { event, sender } = registerScan(); const value = request(); const run = electronMocks.handlers.get(IPC.duplicatesScan)!;
  await expect(run({ ...event, senderFrame: {} }, value)).rejects.toThrow('主窗口');
  const running = run(event, value); const rejected = expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(() => electronMocks.handlers.get(IPC.duplicatesScanCancel)!({ ...event, senderFrame: {} }, value.scanId)).toThrow('主窗口');
  sender.emit('did-start-navigation', {}, 'file://frame', false, false); sender.emit('did-start-navigation', {}, 'file://same#hash', true, true);
  expect(signal.aborted).toBe(false);
  electronMocks.handlers.get(IPC.duplicatesScanCancel)!(event, value.scanId); await rejected;
});

test('a new view waits for aborted I/O and supersedes intermediate queued scans without reopening readers', async () => {
  let release!: () => void;
  vi.mocked(scanDuplicates).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(empty); })).mockResolvedValue(empty);
  const { event, sender } = registerScan(); const run = electronMocks.handlers.get(IPC.duplicatesScan)!;
  const first = run(event, request()); const firstRejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  sender.emit('render-process-gone');
  const middle = run(event, request()); const middleRejected = expect(middle).rejects.toMatchObject({ name: 'AbortError' });
  const last = run(event, request());
  expect(scanDuplicates).toHaveBeenCalledTimes(1); release();
  await firstRejected; await middleRejected; await expect(last).resolves.toEqual(empty);
  expect(scanDuplicates).toHaveBeenCalledTimes(2); sender.emit('destroyed');
});

test('byte progress retains UUID and path while high-frequency chunks are throttled', async () => {
  const { event, sender } = registerScan(), value = request();
  let now = 0; const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    vi.mocked(scanDuplicates).mockImplementation(async (_request, _signal, progress) => {
      for (now = 0; now < 250; now++) progress?.({ stage: 'hashing', completed: 0, total: 1,
        bytesRead: now, totalBytes: 250, currentPath: '/media/large.MOV' });
      progress?.({ stage: 'hashing', completed: 1, total: 1, bytesRead: 250, totalBytes: 250, currentPath: '/media/large.MOV' });
      return empty;
    });
    await electronMocks.handlers.get(IPC.duplicatesScan)!(event, value);
    const delivered = sender.send.mock.calls.map(([, progress]) => progress);
    expect(delivered.map(progress => progress.bytesRead)).toEqual([0, 100, 200, 250]);
    expect(delivered.every(progress => progress.scanId === value.scanId && progress.currentPath === '/media/large.MOV')).toBe(true);
  } finally { clock.mockRestore(); sender.emit('destroyed'); }
});

test('the last partial byte update is delivered after 100 ms even if I/O stalls; cancellation drops pending updates', async () => {
  vi.useFakeTimers();
  const { event, sender } = registerScan(), value = request();
  let emit!: (progress: Omit<import('../src/shared/contracts').DuplicateScanProgress, 'scanId'>) => void;
  let finish!: (result: typeof empty) => void;
  vi.mocked(scanDuplicates).mockImplementation((_request, _signal, progress) => { emit = progress!; return new Promise(resolve => { finish = resolve; }); });
  try {
    const running = electronMocks.handlers.get(IPC.duplicatesScan)!(event, value);
    const initial = { stage: 'hashing' as const, completed: 0, total: 3, bytesRead: 0, totalBytes: 1000 };
    emit(initial); emit({ ...initial, bytesRead: 64, currentPath: '/media/large.MOV' });
    expect(sender.send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(100);
    expect(sender.send).toHaveBeenLastCalledWith(IPC.duplicatesScanProgress, expect.objectContaining({ bytesRead: 64, currentPath: '/media/large.MOV', scanId: value.scanId }));
    emit({ ...initial, bytesRead: 128 });
    const rejected = expect(running).rejects.toMatchObject({ name: 'AbortError' });
    electronMocks.handlers.get(IPC.duplicatesScanCancel)!(event, value.scanId); finish(empty); await rejected;
    await vi.advanceTimersByTimeAsync(500);
    expect(sender.send).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
