import { beforeEach, expect, test, vi } from 'vitest';
import { registerOriginalImage } from '../src/main/video-playback-ipc';
import { IPC } from '../src/shared/ipc-channels';
const mocks = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), protocol: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: (...args: any[]) => any) => mocks.handlers.set(channel, handler) }, protocol: { handle: mocks.protocol } }));
const url = 'photo-original://image/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let service: { open: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn>; respond: ReturnType<typeof vi.fn> };
let sender: { mainFrame: object }, event: { sender: typeof sender; senderFrame: object };
beforeEach(() => {
  mocks.handlers.clear(); mocks.protocol.mockClear(); service = { open: vi.fn().mockResolvedValue(url), release: vi.fn(), respond: vi.fn() };
  sender = { mainFrame: {} }; event = { sender, senderFrame: sender.mainFrame };
  registerOriginalImage(() => ({ isDestroyed: () => false, webContents: sender }) as never, service as never);
});
test('opens and releases only validated original requests and token URLs through the current main frame', async () => {
  const request = { path: '/photos/photo.JPG', identity: { dev: 1, ino: 2, size: 3, mtimeMs: 4 }, ctimeMs: 5 };
  expect(await mocks.handlers.get(IPC.originalOpen)!(event, request)).toBe(url); expect(service.open).toHaveBeenCalledWith(request);
  mocks.handlers.get(IPC.originalRelease)!(event, url); expect(service.release).toHaveBeenCalledWith(url);
  await expect(mocks.handlers.get(IPC.originalOpen)!(event, { ...request, path: '../photo.JPG' })).rejects.toThrow();
  expect(() => mocks.handlers.get(IPC.originalRelease)!(event, 'file:///etc/passwd')).toThrow(); expect(service.open).toHaveBeenCalledOnce();
  const handler = mocks.protocol.mock.calls[0][1]; const read = new Request(url); handler(read); expect(service.respond).toHaveBeenCalledWith(read);
});
test('rejects another renderer or subframe without granting a stream', async () => {
  await expect(mocks.handlers.get(IPC.originalOpen)!({ ...event, sender: {} }, {})).rejects.toThrow('当前应用');
  await expect(mocks.handlers.get(IPC.originalOpen)!({ ...event, senderFrame: {} }, {})).rejects.toThrow('当前应用'); expect(service.open).not.toHaveBeenCalled();
});
test('a grant completed for a replaced main frame is released instead of returned', async () => {
  let finish!: (url: string) => void; service.open.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = mocks.handlers.get(IPC.originalOpen)!(event, { path: '/photos/photo.JPG', identity: { dev: 1, ino: 2, size: 3, mtimeMs: 4 } });
  sender.mainFrame = {}; finish(url);
  await expect(pending).rejects.toThrow('当前应用'); expect(service.release).toHaveBeenCalledWith(url);
});
