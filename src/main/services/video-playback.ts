import { ReadOnlyMediaService } from './read-only-media';
export const VIDEO_SCHEME = 'photo-video';
export class VideoPlaybackService extends ReadOnlyMediaService {
  constructor() { super({ prefix: `${VIDEO_SCHEME}://playback/`, maxLeases: 16,
    unsupported: '只能播放视频素材', changed: '视频文件已变化，请刷新素材后重试',
    types: { MP4: 'video/mp4', M4V: 'video/mp4', MOV: 'video/quicktime', WEBM: 'video/webm', MKV: 'video/x-matroska', AVI: 'video/x-msvideo', MPEG: 'video/mpeg', MPG: 'video/mpeg', MTS: 'video/mp2t', M2TS: 'video/mp2t', '3GP': 'video/3gpp', MXF: 'application/mxf' },
  }); }
}
