import { expect, test, vi } from 'vitest';
const electronMocks = vi.hoisted(() => ({ showMessageBox: vi.fn() }));
vi.mock('electron', () => ({
  app: { enableSandbox: vi.fn(), requestSingleInstanceLock: vi.fn(() => true), on: vi.fn(), whenReady: vi.fn(() => new Promise<void>(() => undefined)) },
  BrowserWindow: class {}, dialog: { showMessageBox: electronMocks.showMessageBox },
  ipcMain: { handle: vi.fn() }, session: { defaultSession: {} }, protocol: { registerSchemesAsPrivileged: vi.fn() },
}));
import { installClassificationCloseGuard } from '../src/main/index';

test('closing during classification keeps the window open until the user stops and rollback finishes', async () => {
  let close!: (event: { preventDefault(): void }) => void;
  const window = { on: vi.fn((name, listener) => { if (name === 'close') close = listener; }) };
  let running = true;
  const service = { get isRunning() { return running; }, requestStop: vi.fn() };
  let answer!: (value: { response: number }) => void;
  electronMocks.showMessageBox.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  installClassificationCloseGuard(window as never, service as never);
  const first = { preventDefault: vi.fn() };
  const repeated = { preventDefault: vi.fn() };
  close(first); close(repeated);
  expect(first.preventDefault).toHaveBeenCalledOnce();
  expect(repeated.preventDefault).toHaveBeenCalledOnce();
  expect(electronMocks.showMessageBox).toHaveBeenCalledOnce();
  answer({ response: 0 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(service.requestStop).not.toHaveBeenCalled();
  electronMocks.showMessageBox.mockResolvedValueOnce({ response: 1 });
  close({ preventDefault: vi.fn() });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(service.requestStop).toHaveBeenCalledOnce();
  const duringRollback = { preventDefault: vi.fn() };
  electronMocks.showMessageBox.mockResolvedValueOnce({ response: 0 });
  close(duringRollback);
  expect(duringRollback.preventDefault).toHaveBeenCalledOnce();
  running = false;
  const idle = { preventDefault: vi.fn() };
  close(idle);
  expect(idle.preventDefault).not.toHaveBeenCalled();
});
