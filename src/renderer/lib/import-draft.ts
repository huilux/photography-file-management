import type { ImportSourceFile, ImportVerificationMode } from '../../shared/contracts';
import { fileReadKey } from './metadata-file-info';

/** Session-only editing intent. Never carry a directory listing, a scan or
 * plan ID, an execution result or a confirmation across workspace mounts. */
export interface ImportDraft {
  sourceRoot: string;
  destinationRoot: string;
  includeHidden: boolean;
  verification: ImportVerificationMode;
  folderTreeWidth?: number;
  inspectorWidth?: number;
  density: number;
  /** Present, even when empty, only after a completed scan under review. */
  review?: ReadonlyMap<string, string>;
}

export function rememberImportSelection(files: ReadonlyMap<string, ImportSourceFile>, selected: ReadonlySet<string>) {
  const keys = new Map<string, string>();
  for (const id of selected) {
    const file = files.get(id);
    if (file) keys.set(id, fileReadKey(file));
  }
  return keys;
}

/** The new scan is authoritative. A same-name replacement or a new file in
 * a previously selected subtree must never be added to the selection. */
export function restoreImportSelection(review: ReadonlyMap<string, string>, files: ReadonlyMap<string, ImportSourceFile>) {
  const kept = new Set<string>();
  for (const [id, key] of review) {
    const file = files.get(id);
    if (file && fileReadKey(file) === key) kept.add(id);
  }
  return kept;
}
