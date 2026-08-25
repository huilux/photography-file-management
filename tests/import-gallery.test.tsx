import { describe, expect, test } from 'vitest';
import type { ImportSourceFile, ImportSourceFolderNode } from '../src/shared/contracts';
import {
  FOLDER_HEADER_HEIGHT,
  GALLERY_FILE_ROW_HEIGHT,
  GROUP_GAP_HEIGHT,
  buildGalleryRows,
  visibleGalleryRows,
} from '../src/renderer/lib/import-gallery';
import { createImportProjectionIndex } from '../src/renderer/lib/import-selection';

function file(id: string): ImportSourceFile {
  const slash = id.lastIndexOf('/');
  const name = slash === -1 ? id : id.slice(slash + 1);
  return {
    id,
    relativePath: id,
    folderRelativePath: slash === -1 ? '' : id.slice(0, slash),
    path: `/mounted/${id}`,
    name,
    stem: name.split('.')[0] ?? name,
    extension: name.split('.').at(-1)?.toLocaleUpperCase('en-US') ?? '',
    size: 1,
    mtimeMs: 0,
    kind: 'image',
    identity: { size: 1, mtimeMs: 0, ino: 0, dev: 0 },
  };
}

function folder(id: string, directFileIds: string[]): ImportSourceFolderNode {
  return {
    id,
    path: `/mounted/${id}`,
    relativePath: id,
    name: id,
    directFileIds,
    totalFileCount: directFileIds.length,
    totalBytes: directFileIds.length,
    extensions: [],
    children: [],
  };
}

describe('virtual import gallery rows', () => {
  test('creates deterministic fixed-height header, file, and inter-group rows at the requested column count', () => {
    const files = new Map([
      ...Array.from({ length: 5 }, (_, index) => [`A/${index + 1}.JPG`, file(`A/${index + 1}.JPG`)] as const),
      ...Array.from({ length: 4 }, (_, index) => [`B/${index + 1}.MOV`, file(`B/${index + 1}.MOV`)] as const),
      ...Array.from({ length: 1 }, (_, index) => [`C/${index + 1}.PNG`, file(`C/${index + 1}.PNG`)] as const),
    ]);
    const projection = createImportProjectionIndex(files, [
      folder('C', ['C/1.PNG']),
      folder('A', ['A/1.JPG', 'A/2.JPG', 'A/3.JPG', 'A/4.JPG', 'A/5.JPG']),
      folder('B', ['B/1.MOV', 'B/2.MOV', 'B/3.MOV', 'B/4.MOV']),
    ]);
    const rows = buildGalleryRows(projection, 4);

    expect(rows.map((row) => row.kind)).toEqual([
      'folder-header', 'file-row', 'file-row', 'group-gap',
      'folder-header', 'file-row', 'group-gap',
      'folder-header', 'file-row',
    ]);
    expect(rows.filter((row) => row.kind === 'folder-header').map((row) => row.folder.id)).toEqual(['A', 'B', 'C']);
    expect(rows.filter((row) => row.kind === 'file-row').map((row) => row.files.map((item) => item.id))).toEqual([
      ['A/1.JPG', 'A/2.JPG', 'A/3.JPG', 'A/4.JPG'],
      ['A/5.JPG'],
      ['B/1.MOV', 'B/2.MOV', 'B/3.MOV', 'B/4.MOV'],
      ['C/1.PNG'],
    ]);
    expect(rows.map((row) => row.height)).toEqual([
      FOLDER_HEADER_HEIGHT,
      GALLERY_FILE_ROW_HEIGHT,
      GALLERY_FILE_ROW_HEIGHT,
      GROUP_GAP_HEIGHT,
      FOLDER_HEADER_HEIGHT,
      GALLERY_FILE_ROW_HEIGHT,
      GROUP_GAP_HEIGHT,
      FOLDER_HEADER_HEIGHT,
      GALLERY_FILE_ROW_HEIGHT,
    ]);
    expect(rows.map((row) => row.top)).toEqual(rows.map((_row, index) => rows.slice(0, index).reduce(
      (offset, row) => offset + row.height,
      0,
    )));
  });

  test('returns only rows that intersect the viewport expanded by the requested overscan', () => {
    const files = new Map(Array.from({ length: 24 }, (_, index) => {
      const id = `A/${index + 1}.JPG`;
      return [id, file(id)] as const;
    }));
    const projection = createImportProjectionIndex(files, [folder('A', [...files.keys()])]);
    const rows = buildGalleryRows(projection, 4);
    const visible = visibleGalleryRows(rows, 500, 600, 100);

    expect(visible.length).toBeLessThan(rows.length);
    expect(visible.every((row) => row.top + row.height > 400 && row.top < 1_200)).toBe(true);
    expect(visible.map((row) => row.top)).toEqual([...visible.map((row) => row.top)].sort((left, right) => left - right));
  });
});
