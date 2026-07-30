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
});
