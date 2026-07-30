import sharp, { type OutputInfo } from 'sharp';

export interface RenderedThumbnail {
  buffer: Buffer;
  width: number;
  height: number;
}

const JPEG_OPTIONS = { quality: 80, mozjpeg: true } as const;
const JPEG_OPTIONS_FALLBACK = { quality: 80 } as const;

export async function renderThumbnail(
  source: string | Buffer,
  bucket: number,
): Promise<RenderedThumbnail> {
  const pipeline = sharp(source, { failOn: 'none' }).resize({
    width: bucket,
    height: bucket,
    fit: 'inside',
    withoutEnlargement: true,
  });

  let info: OutputInfo;
  let data: Buffer;
  try {
    ({ data, info } = await pipeline.jpeg(JPEG_OPTIONS).toBuffer({ resolveWithObject: true }));
  } catch {
    ({ data, info } = await pipeline.jpeg(JPEG_OPTIONS_FALLBACK).toBuffer({ resolveWithObject: true }));
  }

  return { buffer: data, width: info.width, height: info.height };
}
