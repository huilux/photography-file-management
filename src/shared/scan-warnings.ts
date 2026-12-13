import type { ScanWarning } from './contracts';

/** Only known policy skips are complete observations; legacy or unknown warnings fail closed. */
export const isIncompleteScanWarning = (warning: ScanWarning): boolean =>
  warning.code !== 'symlink-skipped' && warning.code !== 'special-file-skipped';
