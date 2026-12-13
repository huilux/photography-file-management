import sharp, { type OutputInfo } from 'sharp';

export interface RenderedThumbnail {
  buffer: Buffer;
  width: number;
  height: number;
}

const JPEG_OPTIONS = { quality: 80, mozjpeg: true } as const;
const JPEG_OPTIONS_FALLBACK = { quality: 80 } as const;

export type PreviewOrientationFallback = number | (() => Promise<number | undefined>);

function validOrientation(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 8;
}

export async function renderThumbnail(
  source: string | Buffer,
  bucket: number,
  fallbackOrientation?: PreviewOrientationFallback,
): Promise<RenderedThumbnail> {
  const pipeline = sharp(source, { failOn: 'none' });
  let resolvedFallback: number | undefined;
  if (fallbackOrientation !== undefined) {
    const { orientation } = await pipeline.metadata();
    if (!validOrientation(orientation)) {
      resolvedFallback = typeof fallbackOrientation === 'function' ? await fallbackOrientation() : fallbackOrientation;
    }
  }
  if (validOrientation(resolvedFallback)) {
    // Some RAW embedded JPEGs omit the orientation carried by their parent.
    switch (resolvedFallback) {
      case 2: pipeline.flop(); break;
      case 3: pipeline.rotate(180); break;
      case 4: pipeline.flip(); break;
      case 5: pipeline.rotate(90).flip(); break;
      case 6: pipeline.rotate(90); break;
      case 7: pipeline.rotate(90).flop(); break;
      case 8: pipeline.rotate(270); break;
    }
  } else {
    pipeline.autoOrient();
  }
  pipeline.resize({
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
