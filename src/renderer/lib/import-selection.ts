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

export interface ImportProjectionIndex {
  filesById: Map<string, ImportSourceFile>;
  orderedFileIds: string[];
  foldersById: Map<string, ImportSourceFolderNode>;
  topLevelFolderIds: string[];
  childFolderIds: Map<string, string[]>;
  directFileIdsByFolder: Map<string, string[]>;
  galleryFileIdsByFolder: Map<string, string[]>;
}

function orderedFileEntries(files: FilesInput): Array<[string, ImportSourceFile]> {
  const values = files instanceof Map ? [...files.values()] : [...files];
  return values
    .map((file) => [file.id, file] as [string, ImportSourceFile])
    .sort(([left], [right]) => naturalCollator.compare(left, right));
}

/**
 * Sorts the scan model once. Selection, preview and gallery projections reuse this
 * cache and perform only linear passes over its deterministic order.
 */
export function createImportProjectionIndex(
  files: FilesInput,
  folders: readonly ImportSourceFolderNode[],
): ImportProjectionIndex {
  const filesById = new Map(orderedFileEntries(files));
  const orderedFileIds = [...filesById.keys()];
  const foldersById = new Map<string, ImportSourceFolderNode>();
  const topLevelIds = new Set(folders.map((folder) => folder.id));
  const parentIdsByChild = new Map<string, Set<string>>();

  const collectFolder = (folder: ImportSourceFolderNode): void => {
    if (foldersById.has(folder.id)) return;
    foldersById.set(folder.id, folder);
    for (const child of folder.children) {
      const parentIds = parentIdsByChild.get(child.id);
      if (parentIds) parentIds.add(folder.id);
      else parentIdsByChild.set(child.id, new Set([folder.id]));
      collectFolder(child);
    }
  };
  for (const folder of folders) collectFolder(folder);

  const orderedFolders = [...foldersById.values()]
    .sort((left, right) => naturalCollator.compare(left.relativePath, right.relativePath));
  const childFolderIds = new Map<string, string[]>(
    orderedFolders.map((folder) => [folder.id, []]),
  );
  for (const folder of orderedFolders) {
    for (const parentId of parentIdsByChild.get(folder.id) ?? []) {
      childFolderIds.get(parentId)?.push(folder.id);
    }
  }

  const directFileIdsByFolder = new Map<string, string[]>();
  const galleryFileIdsByFolder = new Map<string, string[]>(
    orderedFolders.map((folder) => [folder.id, []]),
  );
  const folderClaimsByFileId = new Map<string, Set<string>>();
  for (const folder of orderedFolders) {
    directFileIdsByFolder.set(
      folder.id,
      folder.directFileIds.filter((id) => filesById.has(id)),
    );
    for (const id of folder.directFileIds) {
      if (!filesById.has(id)) continue;
      const claims = folderClaimsByFileId.get(id);
      if (claims) claims.add(folder.id);
      else folderClaimsByFileId.set(id, new Set([folder.id]));
    }
  }
  for (const id of orderedFileIds) {
    for (const folderId of folderClaimsByFileId.get(id) ?? []) {
      galleryFileIdsByFolder.get(folderId)?.push(id);
    }
  }

  return {
    filesById,
    orderedFileIds,
    foldersById,
    topLevelFolderIds: orderedFolders
      .filter((folder) => topLevelIds.has(folder.id))
      .map((folder) => folder.id),
    childFolderIds,
    directFileIdsByFolder,
    galleryFileIdsByFolder,
  };
}

/**
 * Builds scan-scoped lookup tables once so checkbox changes only copy the selected IDs.
 * The scanner's file IDs are the sole identity; companion files sharing a stem remain separate.
 */
export function createImportSelectionIndex(
  projection: ImportProjectionIndex,
): ImportSelectionIndex {
  const byExtension = new Map<string, string[]>();
  const byFolderSubtree = new Map<string, string[]>();

  for (const id of projection.orderedFileIds) {
    const file = projection.filesById.get(id);
    if (!file) continue;
    const extension = file.extension
      ? file.extension.toLocaleUpperCase('en-US')
      : EMPTY_EXTENSION;
    const ids = byExtension.get(extension);
    if (ids) ids.push(id);
    else byExtension.set(extension, [id]);
  }

  const visiting = new Set<string>();
  const indexFolder = (folderId: string): string[] => {
    if (byFolderSubtree.has(folderId)) return byFolderSubtree.get(folderId) ?? [];
    if (visiting.has(folderId)) return [];

    visiting.add(folderId);
    const ids = [...(projection.directFileIdsByFolder.get(folderId) ?? [])];
    for (const childId of projection.childFolderIds.get(folderId) ?? []) {
      ids.push(...indexFolder(childId));
    }
    visiting.delete(folderId);
    byFolderSubtree.set(folderId, ids);
    return ids;
  };

  for (const folderId of projection.topLevelFolderIds) indexFolder(folderId);

  return {
    filesById: projection.filesById,
    byExtension,
    byFolderSubtree,
    foldersById: projection.foldersById,
    topLevelFolderIds: projection.topLevelFolderIds,
    childFolderIds: projection.childFolderIds,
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
  if (ids.length === 0 || !current.size) return 'none';
  const first = current.has(ids[0]);
  for (let i = 1; i < ids.length; i++) if (current.has(ids[i]) !== first) return 'partial';
  return first ? 'all' : 'none';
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
