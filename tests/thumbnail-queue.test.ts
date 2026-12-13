import { describe, expect, test, vi } from 'vitest';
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

test('foreground work overtakes queued thumbnails without interrupting active work', async () => {
  const queue = createThumbnailQueue(1);
  const order: string[] = [];
  let release!: () => void;
  const first = queue.run(() => new Promise<void>((resolve) => { release = resolve; }));
  await Promise.resolve();
  await Promise.resolve();
  const background = queue.run(async () => { order.push('background'); });
  const foreground = queue.run(async () => { order.push('preview'); }, 1);
  release();
  await Promise.all([first, background, foreground]);
  expect(order).toEqual(['preview', 'background']);
});

test('cancelled waiters never start and do not consume the next available slot', async () => {
  const queue = createThumbnailQueue(1), controller = new AbortController(), stale = vi.fn(async () => 'stale');
  let release!: () => void;
  const active = queue.run(() => new Promise<void>(resolve => { release = resolve; }));
  await Promise.resolve();
  const cancelled = queue.run(stale, 2, controller.signal);
  const rejected = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  const next = queue.run(async () => 'current');
  controller.abort(); await rejected;
  release(); await active;
  expect(await next).toBe('current'); expect(stale).not.toHaveBeenCalled();
});

test('cancellation before the admitted callback starts skips work, while started work finishes normally', async () => {
  const queue = createThumbnailQueue(1), controller = new AbortController(), stale = vi.fn(async () => 'stale');
  const admitted = queue.run(stale, 0, controller.signal); controller.abort();
  await expect(admitted).rejects.toMatchObject({ name: 'AbortError' }); expect(stale).not.toHaveBeenCalled();
  const runningController = new AbortController(); let release!: () => void;
  const running = queue.run(() => new Promise<string>(resolve => { release = () => resolve('finished'); }), 0, runningController.signal);
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  runningController.abort(); release(); expect(await running).toBe('finished');
});
