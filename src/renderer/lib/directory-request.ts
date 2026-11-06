export function requestDirectoryListing(directory: string, sidecarExtensions: string[]) {
  const id = crypto.randomUUID();
  let settled = false, cancelled = false;
  let operation: ReturnType<typeof window.photography.listDirectory>;
  try { operation = window.photography.listDirectory(directory, sidecarExtensions, id); }
  catch (error) { operation = Promise.reject(error); }
  const promise = operation.finally(() => { settled = true; });
  return { promise, cancel() {
    if (settled || cancelled) return;
    cancelled = true; void window.photography.cancelPreparation?.(id).catch(() => undefined);
  } };
}
