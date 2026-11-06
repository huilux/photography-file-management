export interface SharedRead<T> { read(signal?: AbortSignal): Promise<T> }

export function shareRead<T>(promise: Promise<T>, onUnused: () => void): SharedRead<T> {
  let consumers = 0, settled = false;
  void promise.then(() => { settled = true; }, () => { settled = true; });
  return { read(signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    consumers += 1;
    return new Promise<T>((resolve, reject) => {
      let active = true;
      const release = () => {
        if (!active) return;
        active = false; signal?.removeEventListener('abort', abort); consumers -= 1;
        if (!consumers && !settled) onUnused();
      };
      const abort = () => { release(); reject(signal?.reason); };
      signal?.addEventListener('abort', abort, { once: true });
      promise.then(value => { if (active) { release(); resolve(value); } }, error => { if (active) { release(); reject(error); } });
      if (signal?.aborted) abort();
    });
  } };
}
