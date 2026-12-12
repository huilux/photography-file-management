import type { ImportSourceFile, ImportSourceFolderNode } from '../../shared/contracts';
import type { ImportProjectionIndex } from './import-selection';

export const FOLDER_HEADER_HEIGHT = 36;
export const GALLERY_THUMB_SIZE = 116;
export const GALLERY_FILE_ROW_HEIGHT = GALLERY_THUMB_SIZE + 52;
export const GROUP_GAP_HEIGHT = 8;

export interface GalleryFolderHeaderRow {
  kind: 'folder-header';
  folder: ImportSourceFolderNode;
  top: number;
  height: typeof FOLDER_HEADER_HEIGHT;
}

export interface GalleryFileRow {
  kind: 'file-row';
  folderId: string;
  files: ImportSourceFile[];
  top: number;
  height: number;
}

export interface GalleryGroupGapRow {
  kind: 'group-gap';
  folderId: string;
  top: number;
  height: typeof GROUP_GAP_HEIGHT;
}

export type GalleryRow = GalleryFolderHeaderRow | GalleryFileRow | GalleryGroupGapRow;

interface FolderGroup {
  folder: ImportSourceFolderNode;
  fileIds: string[];
}

function flattenedGroups(
  projection: ImportProjectionIndex,
): FolderGroup[] {
  const groups: FolderGroup[] = [];
  const assigned = new Set<string>();
  const visited = new Set<string>();

  const visit = (folderId: string): void => {
    if (visited.has(folderId)) return;
    const folder = projection.foldersById.get(folderId);
    if (!folder) return;
    visited.add(folderId);
    const directIds = (projection.galleryFileIdsByFolder.get(folderId) ?? [])
      .filter((id) => !assigned.has(id));
    for (const id of directIds) assigned.add(id);
    groups.push({ folder, fileIds: directIds });
    for (const childId of projection.childFolderIds.get(folderId) ?? []) visit(childId);
  };

  for (const folderId of projection.topLevelFolderIds) visit(folderId);

  const rootIds = projection.orderedFileIds.filter((id) => !assigned.has(id));
  if (rootIds.length > 0) {
    groups.unshift({
      folder: {
        id: '',
        path: '',
        relativePath: '',
        name: '根目录',
        directFileIds: rootIds,
        totalFileCount: rootIds.length,
        totalBytes: rootIds.reduce(
          (total, id) => total + (projection.filesById.get(id)?.size ?? 0),
          0,
        ),
        extensions: [],
        children: [],
      },
      fileIds: rootIds,
    });
  }
  return groups;
}

/** The loupe, Shift selection and keyboard navigation follow the order of
 * direct children first, then subfolders, independent of grid density. */
export function galleryFiles(projection: ImportProjectionIndex) {
  return flattenedGroups(projection).flatMap(group => group.fileIds.map(id => projection.filesById.get(id)!));
}

function normalizedColumns(columns: number): number {
  return Number.isFinite(columns) ? Math.max(1, Math.floor(columns)) : 1;
}

/** Precomputes absolute row offsets for the mounted-media gallery. */
export function buildGalleryRows(
  projection: ImportProjectionIndex,
  columns: number,
  display?: { rowHeight: number; visibleIds?: ReadonlySet<string> },
): GalleryRow[] {
  const groups = flattenedGroups(projection);
  const countPerRow = normalizedColumns(columns);
  const rows: GalleryRow[] = [];
  let top = 0;

  const add = <Row extends GalleryRow>(row: Omit<Row, 'top'>): void => {
    rows.push({ ...row, top } as Row);
    top += row.height;
  };

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex];
    const ids = display?.visibleIds ? group.fileIds.filter(id => display.visibleIds!.has(id)) : group.fileIds;
    // Empty ancestors are already included in the child's relative path.
    if (display && !ids.length) continue;
    add<GalleryFolderHeaderRow>({ kind: 'folder-header', folder: group.folder, height: FOLDER_HEADER_HEIGHT });
    for (let index = 0; index < ids.length; index += countPerRow) {
      const groupFiles = ids
        .slice(index, index + countPerRow)
        .map((id) => projection.filesById.get(id))
        .filter((file): file is ImportSourceFile => file !== undefined);
      add<GalleryFileRow>({
        kind: 'file-row',
        folderId: group.folder.id,
        files: groupFiles,
        height: display?.rowHeight ?? GALLERY_FILE_ROW_HEIGHT,
      });
    }
    if (groupIndex < groups.length - 1) {
      add<GalleryGroupGapRow>({ kind: 'group-gap', folderId: group.folder.id, height: GROUP_GAP_HEIGHT });
    }
  }
  return rows;
}

function firstIndexWithEndAfter(rows: readonly GalleryRow[], offset: number): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const row = rows[middle];
    if (row.top + row.height <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function firstIndexWithTopAtOrAfter(rows: readonly GalleryRow[], offset: number): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (rows[middle].top < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Returns rows intersecting the viewport after the caller's pixel overscan is applied. */
export function visibleGalleryRows(
  rows: readonly GalleryRow[],
  scrollTop: number,
  viewportHeight: number,
  overscan: number,
): GalleryRow[] {
  const viewportStart = Math.max(0, scrollTop);
  const viewportEnd = viewportStart + Math.max(0, viewportHeight);
  const padding = Math.max(0, overscan);
  const start = firstIndexWithEndAfter(rows, Math.max(0, viewportStart - padding));
  const end = firstIndexWithTopAtOrAfter(rows, viewportEnd + padding);
  return rows.slice(start, end);
}
