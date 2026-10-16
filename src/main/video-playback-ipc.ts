import { ipcMain, protocol, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import { parseOrThrow, videoPlaybackRequestSchema, videoPlaybackUrlSchema } from './validation';
import { VIDEO_SCHEME, VideoPlaybackService } from './services/video-playback';

export function registerVideoPlayback(getWindow: () => BrowserWindow | null, playback: VideoPlaybackService): void {
  const assertSender = (event: IpcMainInvokeEvent) => {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('视频播放只能由当前应用窗口请求');
    }
  };
  ipcMain.handle(IPC.videoOpen, async (event, raw: unknown) => {
    assertSender(event);
    const url = await playback.open(parseOrThrow(videoPlaybackRequestSchema, raw));
    try { assertSender(event); return url; } catch (error) { playback.release(url); throw error; }
  });
  ipcMain.handle(IPC.videoRelease, (event, raw: unknown) => {
    assertSender(event);
    playback.release(parseOrThrow(videoPlaybackUrlSchema, raw));
  });
  protocol.handle(VIDEO_SCHEME, (request) => playback.respond(request));
}
