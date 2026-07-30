import { describe, expect, test } from 'vitest';
import { createThumbnailQueue } from '../src/main/services/thumbnail-queue';

describe('thumbnail-queue', () => {
  test('limits concurrency and releases slots', async () => {
    const queue = createThumbnailQueue(2);
    let active = 0;
    let peak = 0;
    const task = async (label: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return label;
    };

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((label) => queue.run(() => task(label))),
    );

    expect(results).toEqual([1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });

  test('releases the slot when a task rejects', async () => {
    const queue = createThumbnailQueue(1);
    await expect(queue.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok');
  });
});
