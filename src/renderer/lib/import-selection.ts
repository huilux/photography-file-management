import type { ImportSourceFile, ImportSourceFolderNode } from '../../shared/contracts';

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const EMPTY_EXTENSION = '（无后缀）';

export type SelectionState = 'none' | 'partial' | 'all';

export interface ImportSelectionIndex {
  filesById: Map<string, ImportSourceFile>;
  byExtension: Map<string, string[]>;
  byFolderSubtree: Map<string, string[]>;
  foldersById: Map<string, ImportSourceFolderNode>;
  topLevelFolderIds: string[];
  childFolderIds: Map<string, string[]>;
}

type FilesInput = ReadonlyMap<string, ImportSourceFile> | Iterable<ImportSourceFile>;

function fileEntries(files: FilesInput): Array<[string, ImportSourceFile]> {
  const values = files instanceof Map ? [...files.values()] : [...files];
  return values
    .map((file) => [file.id, file] as [string, ImportSourceFile])
    .sort(([left], [right]) => naturalCollator.compare(left, right));
}

function orderedFolders(folders: readonly ImportSourceFolderNode[]): ImportSourceFolderNode[] {
  return [...folders].sort((left, right) => naturalCollator.compare(left.relativePath, right.relativePath));
}

/**
 * Builds scan-scoped lookup tables once so checkbox changes only copy the selected IDs.
 * The scanner's file IDs are the sole identity; companion files sharing a stem remain separate.
 */
export function createImportSelectionIndex(
  files: FilesInput,
  folders: readonly ImportSourceFolderNode[],
): ImportSelectionIndex {
  const filesById = new Map(fileEntries(files));
  const byExtension = new Map<string, string[]>();
  const byFolderSubtree = new Map<string, string[]>();
  const foldersById = new Map<string, ImportSourceFolderNode>();
  const childFolderIds = new Map<string, string[]>();

  for (const [id, file] of filesById) {
    const extension = file.extension
      ? file.extension.toLocaleUpperCase('en-US')
      : EMPTY_EXTENSION;
    const ids = byExtension.get(extension);
    if (ids) ids.push(id);
    else byExtension.set(extension, [id]);
  }

  const visiting = new Set<string>();
  const indexFolder = (folder: ImportSourceFolderNode): string[] => {
    if (byFolderSubtree.has(folder.id)) return byFolderSubtree.get(folder.id) ?? [];
    if (visiting.has(folder.id)) return [];

    visiting.add(folder.id);
    foldersById.set(folder.id, folder);
    const directIds = folder.directFileIds.filter((id) => filesById.has(id));
    const children = orderedFolders(folder.children);
    childFolderIds.set(folder.id, children.map((child) => child.id));
    const ids = [...directIds];
    for (const child of children) ids.push(...indexFolder(child));
    visiting.delete(folder.id);
    byFolderSubtree.set(folder.id, ids);
    return ids;
  };

  const topLevelFolders = orderedFolders(folders);
  for (const folder of topLevelFolders) indexFolder(folder);

  return {
    filesById,
    byExtension,
    byFolderSubtree,
    foldersById,
    topLevelFolderIds: topLevelFolders.map((folder) => folder.id),
    childFolderIds,
  };
}

export function setSelected(
  current: ReadonlySet<string>,
  ids: readonly string[],
  checked: boolean,
): Set<string> {
  const next = new Set(current);
  for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function selectionState(current: ReadonlySet<string>, ids: readonly string[]): SelectionState {
  if (ids.length === 0) return 'none';
  let selected = 0;
  for (const id of ids) if (current.has(id)) selected += 1;
  return selected === 0 ? 'none' : selected === ids.length ? 'all' : 'partial';
}

export function selectionSummary(
  current: ReadonlySet<string>,
  filesById: ReadonlyMap<string, ImportSourceFile>,
): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const id of current) {
    const file = filesById.get(id);
    if (!file) continue;
    files += 1;
    bytes += file.size;
  }
  return { files, bytes };
}
