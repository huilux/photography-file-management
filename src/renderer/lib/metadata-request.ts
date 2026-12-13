export function requestMetadata(path: string, refresh = false) {
  const id = crypto.randomUUID(); let settled = false, cancelled = false;
  let operation: ReturnType<typeof window.photography.getMetadata>;
  try { operation = window.photography.getMetadata(path, id, refresh); } catch (error) { operation = Promise.reject(error); }
  const promise = operation.finally(() => { settled = true; });
  return { promise, cancel() {
    if (settled || cancelled) return;
    cancelled = true; void window.photography.cancelMetadata?.(id).catch(() => undefined);
  } };
}
