export interface ThumbnailQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export function createThumbnailQueue(concurrency: number): ThumbnailQueue {
  let active = 0;
  const waiters: Array<() => void> = [];

  const next = (): void => {
    if (active >= concurrency || waiters.length === 0) return;
    const resolve = waiters.shift()!;
    active += 1;
    resolve();
  };

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const acquire = active < concurrency;
      if (acquire) active += 1;
      const wait = acquire ? Promise.resolve() : new Promise<void>((resolve) => waiters.push(resolve));
      return wait.then(() =>
        task().finally(() => {
          active -= 1;
          next();
        }),
      );
    },
  };
}
