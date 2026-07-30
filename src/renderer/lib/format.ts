import type { FileDescriptor } from '../../shared/contracts';

export const naturalCollator = new Intl.Collator('zh-CN', {
  numeric: true,
  sensitivity: 'base',
});

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`;
}

export function formatDate(timestamp: number | string | undefined): string {
  if (timestamp === undefined) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function shortPath(pathValue: string, max = 42): string {
  if (pathValue.length <= max) return pathValue;
  const parts = pathValue.split('/');
  if (parts.length < 3) return `…${pathValue.slice(-(max - 1))}`;
  const tail = parts.slice(-2).join('/');
  const head = parts[1] ?? '';
  return `/${head}/…/${tail}`;
}

export function compareFilesByName(left: FileDescriptor, right: FileDescriptor): number {
  return naturalCollator.compare(left.name, right.name);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseExtensionInput(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[\s,，;；]+/u)
        .map((item) => item.trim().replace(/^\.+/u, '').toLocaleUpperCase('en-US'))
        .filter(Boolean),
    ),
  ];
}

