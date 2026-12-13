import { errorMessage } from './format';

/** Electron includes the internal channel in rejected IPC calls. Surface
 * actionable filesystem errors consistently across the tree and task form. */
export function directoryReadMessage(error: unknown): string {
  const reason = errorMessage(error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  if (/\b(?:ENOENT|ENOTDIR|ENODEV|ESTALE)\b/u.test(reason)) return '目录不存在或存储设备未连接，请重新选择目录。';
  if (/\b(?:EACCES|EPERM)\b/u.test(reason)) return '没有权限读取目录，请检查权限或重新选择目录。';
  if (/\bEIO\b/u.test(reason)) return '读取存储设备失败，请检查连接后重试。';
  if (reason.includes('符号链接或非目录') || reason.includes('不是可用的真实目录')) {
    return '所选路径不是可用的真实目录，请重新选择目录。';
  }
  return reason;
}

/** UI comparisons on absolute Linux paths. The main process still resolves
 * and validates the real directories before every file operation. */
export function withinDirectory(path: string, root: string) {
  return path === root || path.startsWith(root === '/' ? '/' : root + '/');
}

export function folderName(path: string) {
  return path.split('/').filter(Boolean).at(-1) ?? '/';
}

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
