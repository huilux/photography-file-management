export interface ThumbnailQueue {
  run<T>(task: () => Promise<T>, priority?: number): Promise<T>;
}

export function createThumbnailQueue(concurrency: number): ThumbnailQueue {
  let active = 0;
  const waiters: Array<{ resolve: () => void; priority: number }> = [];

  const next = (): void => {
    if (active >= concurrency || waiters.length === 0) return;
    const { resolve } = waiters.shift()!;
    active += 1;
    resolve();
  };

  return {
    run<T>(task: () => Promise<T>, priority = 0): Promise<T> {
      const acquire = active < concurrency;
      if (acquire) active += 1;
      const wait = acquire ? Promise.resolve() : new Promise<void>((resolve) => {
        const index = waiters.findIndex((waiter) => waiter.priority < priority);
        waiters.splice(index < 0 ? waiters.length : index, 0, { resolve, priority });
      });
      return wait.then(() =>
        Promise.resolve().then(task).finally(() => {
          active -= 1;
          next();
        }),
      );
    },
  };
}
