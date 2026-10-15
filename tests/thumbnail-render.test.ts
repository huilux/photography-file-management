import { describe, expect, test } from 'vitest';
import sharp from 'sharp';
import { renderThumbnail } from '../src/main/services/thumbnail-render';

async function syntheticImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 50, b: 50 } },
  })
    .png()
    .toBuffer();
}

const palette = [[240, 20, 20], [20, 240, 20], [20, 20, 240], [240, 240, 20]];
async function quadrantImage(orientation?: number) {
  const width = 120; const height = 80; const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = palette[(y >= height / 2 ? 2 : 0) + (x >= width / 2 ? 1 : 0)];
    data.set(color, (y * width + x) * 3);
  }
  let image = sharp(data, { raw: { width, height, channels: 3 } });
  if (orientation) image = image.withMetadata({ orientation });
  return image.jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
}

async function quadrantOrder(buffer: Buffer) {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => {
    const offset = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
    const distance = palette.map((color) => color.reduce((sum, value, channel) => sum + (value - data[offset + channel]) ** 2, 0));
    return distance.indexOf(Math.min(...distance));
  });
}

const orientations = [
  [1, [0, 1, 2, 3]], [2, [1, 0, 3, 2]], [3, [3, 2, 1, 0]], [4, [2, 3, 0, 1]],
  [5, [0, 2, 1, 3]], [6, [2, 0, 3, 1]], [7, [3, 1, 2, 0]], [8, [1, 3, 0, 2]],
] as const;

describe('renderThumbnail', () => {
  test('downscales to bucket while preserving aspect ratio', async () => {
    const source = await syntheticImage(1000, 800);
    const result = await renderThumbnail(source, 256);
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.width).toBeLessThanOrEqual(256);
    expect(result.height).toBeLessThanOrEqual(256);
    // aspect ratio 1000:800 = 1.25 → width touches the bucket
    expect(result.width).toBe(256);
    expect(result.height).toBeLessThan(256);
  });

  test('does not enlarge small sources beyond original size', async () => {
    const source = await syntheticImage(120, 90);
    const result = await renderThumbnail(source, 512);
    expect(result.width).toBe(120);
    expect(result.height).toBe(90);
  });

  test('portrait EXIF orientation is applied before resizing and the generated JPEG is upright', async () => {
    const source = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#c83232' } })
      .withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const original = Buffer.from(source);
    const result = await renderThumbnail(source, 256);
    expect([result.width, result.height]).toEqual([80, 120]);
    expect((await sharp(result.buffer).metadata()).orientation).toBeUndefined();
    expect(source).toEqual(original);
    expect((await sharp(source).metadata()).orientation).toBe(6);
  });

  test.each(orientations)('EXIF orientation %i preserves the correct corner order including mirroring', async (orientation, order) => {
    const result = await renderThumbnail(await quadrantImage(orientation), 256);
    expect(await quadrantOrder(result.buffer)).toEqual(order);
    expect([result.width, result.height]).toEqual(orientation >= 5 ? [80, 120] : [120, 80]);
  });

  test.each(orientations)('RAW preview without its own tag uses parent orientation %i', async (orientation, order) => {
    const result = await renderThumbnail(await quadrantImage(), 256, orientation);
    expect(await quadrantOrder(result.buffer)).toEqual(order);
  });

  test('a preview with its own valid orientation does not receive the parent orientation a second time', async () => {
    const result = await renderThumbnail(await quadrantImage(6), 256, 8);
    expect(await quadrantOrder(result.buffer)).toEqual([2, 0, 3, 1]);
  });
});
