import { ReadOnlyMediaService } from './read-only-media';
export const ORIGINAL_SCHEME = 'photo-original';
/** Original bytes, never a resized cache or a RAW sensor decoder. */
export class OriginalImageService extends ReadOnlyMediaService {
  constructor() { super({ prefix: `${ORIGINAL_SCHEME}://image/`, maxLeases: 8,
    unsupported: '此格式不能直接查看原图', changed: '照片文件已变化，请刷新素材后重试',
    types: { JPG: 'image/jpeg', JPEG: 'image/jpeg', JPE: 'image/jpeg', PNG: 'image/png', WEBP: 'image/webp', AVIF: 'image/avif', GIF: 'image/gif', BMP: 'image/bmp', HEIC: 'image/heic', HEIF: 'image/heif', TIF: 'image/tiff', TIFF: 'image/tiff' },
  }); }
}
