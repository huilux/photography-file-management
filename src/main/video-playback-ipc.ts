import { ipcMain, protocol, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc-channels';
import { parseOrThrow, videoPlaybackRequestSchema, videoPlaybackUrlSchema, originalImageUrlSchema } from './validation';
import { VIDEO_SCHEME, VideoPlaybackService } from './services/video-playback';

import { ORIGINAL_SCHEME, OriginalImageService } from './services/original-image';
import type { ReadOnlyMediaService } from './services/read-only-media';

export function registerVideoPlayback(getWindow: () => BrowserWindow | null, playback: VideoPlaybackService): void {
  registerMediaStream(getWindow, playback, IPC.videoOpen, IPC.videoRelease, VIDEO_SCHEME, videoPlaybackUrlSchema);
}

export function registerOriginalImage(getWindow: () => BrowserWindow | null, images: OriginalImageService): void {
  registerMediaStream(getWindow, images, IPC.originalOpen, IPC.originalRelease, ORIGINAL_SCHEME, originalImageUrlSchema);
}

function registerMediaStream(getWindow: () => BrowserWindow | null, playback: ReadOnlyMediaService, openChannel: string, releaseChannel: string, scheme: string, urlSchema: typeof videoPlaybackUrlSchema): void {
  const assertSender = (event: IpcMainInvokeEvent) => {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('素材读取只能由当前应用窗口请求');
    }
  };
  ipcMain.handle(openChannel, async (event, raw: unknown) => {
    assertSender(event);
    const url = await playback.open(parseOrThrow(videoPlaybackRequestSchema, raw));
    try { assertSender(event); return url; } catch (error) { playback.release(url); throw error; }
  });
  ipcMain.handle(releaseChannel, (event, raw: unknown) => {
    assertSender(event);
    playback.release(parseOrThrow(urlSchema, raw));
  });
  protocol.handle(scheme, (request) => playback.respond(request));
}
