import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { ImportService } from '../src/main/services/import-service';
import { ImportExecutor } from '../src/main/services/import-executor';
import { buildImportPlan } from '../src/main/services/import-plan';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { IPC } from '../src/shared/ipc-channels';
const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>());
vi.mock('electron', () => ({ clipboard: {}, dialog: {}, shell: {}, ipcMain: { handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler) } }));
let root: string, source: string, destination: string, storage: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'import-scan-owner-'));
  source = path.join(root, 'source'); destination = path.join(root, 'destination'); storage = path.join(root, 'storage');
  await Promise.all([source, destination, storage].map(dir => fs.mkdir(dir)));
  await fs.writeFile(path.join(source, 'photo.JPG'), 'source fixture');
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
function setup(service = new ImportService(storage, new FileOperationLock())) {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() });
  registerIpcHandlers(() => ({ webContents: sender, isDestroyed: () => false }) as never,
    { importer: service, classification: { setProgressListener: vi.fn() } } as never);
  const event = { sender, senderFrame: sender.mainFrame };
  const request = { scanId: randomUUID(), sourceRoot: source, destinationRoot: destination, includeHidden: false };
  return { service, sender, event, request };
}
function pause() {
  let release!: () => void, enter!: () => void;
  const wait = new Promise<void>(r => { release = r; }), entered = new Promise<void>(r => { enter = r; });
  return { release, entered, block: async () => { enter(); await wait; } };
}

test.each(['cancel', 'destroyed', 'render-process-gone', 'navigation'])('%s stops scanning, invalidates authorization and drops late events', async kind => {
  const { service, sender, event, request } = setup(), gate = pause();
  const realLstat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => { if (args[0] === path.join(source, 'photo.JPG')) await gate.block(); return realLstat(...args); });
  await handlers.get(IPC.importScanStart)!(event, request); await gate.entered;
  if (kind === 'cancel') handlers.get(IPC.importScanCancel)!(event, request.scanId);
  else if (kind === 'navigation') sender.emit('did-start-navigation', {}, 'file://reload', false, true);
  else sender.emit(kind);
  sender.send.mockClear(); gate.release(); await service.waitForScanForTests(request.scanId);
  expect(sender.send).not.toHaveBeenCalled(); expect(sender.eventNames()).toEqual([]);
  await expect(service.createPlan({ scanId: request.scanId, destinationRoot: destination, selectedFileIds: ['photo.JPG'] })).rejects.toThrow('扫描尚未完成');
  sender.mainFrame = {};
  const nextEvent = { sender, senderFrame: sender.mainFrame }, next = { ...request, scanId: randomUUID() };
  await handlers.get(IPC.importScanStart)!(nextEvent, next); await service.waitForScanForTests(next.scanId);
  expect(sender.send).toHaveBeenCalledWith(IPC.importScanEvent, expect.objectContaining({ type: 'complete', scanId: next.scanId }));
  expect(() => handlers.get(IPC.importScanCancel)!(event, next.scanId)).toThrow('主窗口');
  handlers.get(IPC.importScanCancel)!(nextEvent, request.scanId);
  expect(sender.listenerCount('destroyed')).toBe(1);
  handlers.get(IPC.importScanCancel)!(nextEvent, next.scanId); expect(sender.eventNames()).toEqual([]);
});

test('renderer exit during root validation prevents a late scan start', async () => {
  const { service, sender, event, request } = setup(), gate = pause(), realLstat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => { if (args[0] === source) await gate.block(); return realLstat(...args); });
  const started = handlers.get(IPC.importScanStart)!(event, request);
  const rejected = expect(started).rejects.toThrow('取消');
  await gate.entered; sender.emit('render-process-gone'); gate.release(); await rejected;
  expect(sender.send).not.toHaveBeenCalled(); expect(sender.eventNames()).toEqual([]);
  await expect(service.waitForScanForTests(request.scanId)).rejects.toThrow('过期');
});

test('completed plans are invalidated on exit while already confirmed copy execution continues', async () => {
  const gate = pause(), lock = new FileOperationLock(), executor = new ImportExecutor(storage, lock, { afterChunk: () => gate.block() });
  const { service, sender, event, request } = setup(new ImportService(storage, lock, { buildPlan: buildImportPlan, executor }));
  await handlers.get(IPC.importScanStart)!(event, request); await service.waitForScanForTests(request.scanId);
  const plan = await service.createPlan({ scanId: request.scanId, destinationRoot: destination, selectedFileIds: ['photo.JPG'] });
  const executing = handlers.get(IPC.importExecute)!(event, plan.id); await gate.entered;
  sender.emit('render-process-gone'); gate.release();
  expect(await executing).toMatchObject({ status: 'completed', copied: 1 });
  expect(await fs.readFile(path.join(source, 'photo.JPG'), 'utf8')).toBe('source fixture');
  expect(await fs.readFile(path.join(destination, 'photo.JPG'), 'utf8')).toBe('source fixture');
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
});

test('a completed snapshot and unexecuted plan lose authorization when the renderer exits', async () => {
  const { service, sender, event, request } = setup();
  await handlers.get(IPC.importScanStart)!(event, request); await service.waitForScanForTests(request.scanId);
  const plan = await service.createPlan({ scanId: request.scanId, destinationRoot: destination, selectedFileIds: ['photo.JPG'] });
  sender.emit('render-process-gone');
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
  expect(await fs.readdir(destination)).toEqual([]); expect(sender.eventNames()).toEqual([]);
});

test('reusing a UUID cannot forward an old cancelled scan into its replacement', async () => {
  const { service, sender, event, request } = setup(), gate = pause(), realLstat = fs.lstat.bind(fs);
  vi.spyOn(fs, 'lstat').mockImplementation(async (...args) => { if (args[0] === path.join(source, 'photo.JPG')) await gate.block(); return realLstat(...args); });
  await handlers.get(IPC.importScanStart)!(event, request); await gate.entered;
  const old = service.waitForScanForTests(request.scanId);
  await handlers.get(IPC.importScanStart)!(event, request);
  gate.release(); await old; await service.waitForScanForTests(request.scanId);
  const events = sender.send.mock.calls.filter(([channel]) => channel === IPC.importScanEvent).map(([, value]) => value);
  expect(events.filter(value => value.type === 'complete')).toHaveLength(1);
  expect(events.some(value => value.type === 'cancelled')).toBe(false);
  sender.emit('destroyed');
});
