export interface ThumbnailQueue {
  run<T>(task: () => Promise<T>, priority?: number, signal?: AbortSignal): Promise<T>;
}

export function createThumbnailQueue(concurrency: number): ThumbnailQueue {
  let active = 0;
  const waiters: Array<{ start: () => void; priority: number }> = [];

  const next = (): void => {
    if (active >= concurrency || waiters.length === 0) return;
    waiters.shift()!.start();
  };

  return {
    run<T>(task: () => Promise<T>, priority = 0, signal?: AbortSignal): Promise<T> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise<T>((resolve, reject) => {
        const waiter = { priority, start: () => {
          signal?.removeEventListener('abort', abort);
          active += 1;
          void Promise.resolve().then(() => { signal?.throwIfAborted(); return task(); })
            .then(resolve, reject).finally(() => { active -= 1; next(); });
        } };
        const abort = () => {
          const index = waiters.indexOf(waiter);
          if (index < 0) return;
          waiters.splice(index, 1);
          signal?.removeEventListener('abort', abort);
          reject(signal?.reason);
        };
        if (active < concurrency) waiter.start();
        else {
          const index = waiters.findIndex(item => item.priority < priority);
          waiters.splice(index < 0 ? waiters.length : index, 0, waiter);
          signal?.addEventListener('abort', abort, { once: true });
        }
      });
    },
  };
}
