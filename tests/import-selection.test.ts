import { describe, expect, test } from 'vitest';
import type { ImportSourceFile, ImportSourceFolderNode } from '../src/shared/contracts';
import {
  createImportProjectionIndex,
  createImportSelectionIndex,
  selectionState,
  selectionSummary,
  setSelected,
} from '../src/renderer/lib/import-selection';

function file(id: string, size: number): ImportSourceFile {
  const slash = id.lastIndexOf('/');
  const name = slash === -1 ? id : id.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  return {
    id,
    relativePath: id,
    folderRelativePath: slash === -1 ? '' : id.slice(0, slash),
    path: `/mounted/${id}`,
    name,
    stem: dot === -1 ? name : name.slice(0, dot),
    extension: dot === -1 ? '' : name.slice(dot + 1).toLocaleUpperCase('en-US'),
    size,
    mtimeMs: 0,
    kind: 'image',
    identity: { size, mtimeMs: 0, ino: 0, dev: 0 },
  };
}

function folder(
  id: string,
  directFileIds: string[],
  children: ImportSourceFolderNode[] = [],
): ImportSourceFolderNode {
  return {
    id,
    path: `/mounted/${id}`,
    relativePath: id,
    name: id.split('/').at(-1) ?? id,
    directFileIds,
    totalFileCount: directFileIds.length + children.reduce((total, child) => total + child.totalFileCount, 0),
    totalBytes: 0,
    extensions: [],
    children,
  };
}

describe('import selection model', () => {
  test('indexes extensions and every descendant of a parent folder without grouping same-stem files', () => {
    const files = new Map([
      ['A/one.MP4', file('A/one.MP4', 10)],
      ['A/sub/one.RW2', file('A/sub/one.RW2', 20)],
      ['A/sub/one.JPG', file('A/sub/one.JPG', 30)],
      ['B/two.MP4', file('B/two.MP4', 40)],
      ['B/three.PNG', file('B/three.PNG', 50)],
    ]);
    const folders = [
      folder('B', ['B/two.MP4', 'B/three.PNG']),
      folder('A', ['A/one.MP4'], [folder('A/sub', ['A/sub/one.RW2', 'A/sub/one.JPG'])]),
    ];

    const index = createImportSelectionIndex(createImportProjectionIndex(files, folders));

    expect(index.byExtension.get('MP4')).toEqual(['A/one.MP4', 'B/two.MP4']);
    expect(index.byExtension.get('PNG')).toEqual(['B/three.PNG']);
    expect(index.byFolderSubtree.get('A')).toEqual([
      'A/one.MP4',
      'A/sub/one.RW2',
      'A/sub/one.JPG',
    ]);
    expect(index.byFolderSubtree.get('A/sub')).toEqual(['A/sub/one.RW2', 'A/sub/one.JPG']);
  });

  test('changes selection immutably by extension, folder subtree, and individual file', () => {
    const files = new Map([
      ['A/one.MP4', file('A/one.MP4', 10)],
      ['A/sub/one.RW2', file('A/sub/one.RW2', 20)],
      ['A/sub/one.JPG', file('A/sub/one.JPG', 30)],
      ['B/two.MP4', file('B/two.MP4', 40)],
    ]);
    const folders = [
      folder('A', ['A/one.MP4'], [folder('A/sub', ['A/sub/one.RW2', 'A/sub/one.JPG'])]),
      folder('B', ['B/two.MP4']),
    ];
    const index = createImportSelectionIndex(createImportProjectionIndex(files, folders));
    const empty = new Set<string>();

    let selected = setSelected(empty, index.byExtension.get('MP4') ?? [], true);
    expect([...selected]).toEqual(['A/one.MP4', 'B/two.MP4']);
    expect(empty).toEqual(new Set());

    selected = setSelected(selected, index.byFolderSubtree.get('A') ?? [], true);
    expect(selectionState(selected, index.byFolderSubtree.get('A') ?? [])).toBe('all');

    selected = setSelected(selected, ['A/one.MP4'], false);
    expect(selectionState(selected, index.byFolderSubtree.get('A') ?? [])).toBe('partial');
    expect(selected.has('A/sub/one.RW2')).toBe(true);
    expect(selected.has('A/sub/one.JPG')).toBe(true);
    expect(selectionSummary(selected, index.filesById)).toEqual({ files: 3, bytes: 90 });
  });

  test('reports none for empty targets and excludes IDs absent from the active scan from its summary', () => {
    const files = new Map([
      ['A/one.MOV', file('A/one.MOV', 12)],
      ['A/README', file('A/README', 3)],
    ]);
    const index = createImportSelectionIndex(createImportProjectionIndex(
      files,
      [folder('A', ['A/one.MOV', 'A/README'])],
    ));

    expect(selectionState(new Set(), [])).toBe('none');
    expect(index.byExtension.get('（无后缀）')).toEqual(['A/README']);
    expect(selectionSummary(new Set(['A/one.MOV', 'old-scan/file.JPG']), index.filesById)).toEqual({
      files: 1,
      bytes: 12,
    });
  });
});
