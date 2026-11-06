import { beforeEach, expect, test, vi } from 'vitest';
import { registerIpcHandlers } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc-channels';

const mocks = vi.hoisted(() => ({ handlers: new Map<string, (...args: unknown[]) => unknown>(), save: vi.fn() }));
vi.mock('electron', () => ({ clipboard: {}, dialog: { showSaveDialog: mocks.save }, shell: {}, ipcMain: {
  handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(channel, handler)),
} }));
beforeEach(() => { mocks.handlers.clear(); mocks.save.mockReset(); });
const id = '10101010-1010-4010-8010-101010101010';
function setup() {
  const mainFrame = {}; const webContents = { mainFrame };
  const window = { isDestroyed: () => false, webContents };
  const event = { sender: webContents, senderFrame: mainFrame };
  const get = vi.fn().mockResolvedValue({ kind: 'import', finishedAt: '2026-11-06T00:00:00.000Z' });
  const list = vi.fn().mockResolvedValue({ reports: [], warnings: [] });
  const exportReport = vi.fn().mockResolvedValue('/chosen/report.json');
  registerIpcHandlers(() => window as never, {
    classification: { setProgressListener: vi.fn() }, importer: { setScanListener: vi.fn(), setProgressListener: vi.fn() },
    taskReports: { get, list, export: exportReport },
  } as never);
  return { event, window, get, list, exportReport };
}
test('report IPC rejects foreign frames, caller paths and invalid ids before loading or choosing a file', async () => {
  const { event, get, list } = setup();
  expect(() => mocks.handlers.get(IPC.taskReportsList)!({ ...event, senderFrame: {} })).toThrow('主窗口');
  expect(() => mocks.handlers.get(IPC.taskReportsList)!(event, '/any/path')).toThrow();
  expect(() => mocks.handlers.get(IPC.taskReportGet)!(event, '../preferences')).toThrow();
  await expect(mocks.handlers.get(IPC.taskReportExport)!(event, { id, path: '/unapproved' })).rejects.toThrow();
  expect(get).not.toHaveBeenCalled(); expect(list).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
test('report export uses only the native picker result and cancellation writes nothing', async () => {
  const { event, exportReport } = setup();
  mocks.save.mockResolvedValueOnce({ canceled: true });
  await expect(mocks.handlers.get(IPC.taskReportExport)!(event, id)).resolves.toBeNull();
  expect(exportReport).not.toHaveBeenCalled();
  mocks.save.mockResolvedValueOnce({ canceled: false, filePath: '/chosen/report.json' });
  await expect(mocks.handlers.get(IPC.taskReportExport)!(event, id)).resolves.toBe('/chosen/report.json');
  expect(exportReport).toHaveBeenCalledWith(id, '/chosen/report.json');
});
test('a picker result cannot authorize export after its requesting window was destroyed', async () => {
  const { event, window, exportReport } = setup();
  mocks.save.mockImplementation(async () => { window.isDestroyed = () => true; return { canceled: false, filePath: '/chosen/report.json' }; });
  await expect(mocks.handlers.get(IPC.taskReportExport)!(event, id)).rejects.toThrow('主窗口');
  expect(exportReport).not.toHaveBeenCalled();
});
