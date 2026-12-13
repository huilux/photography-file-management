import { expect, test, vi } from 'vitest';
import { createClassificationDraft, revalidateClassificationDraft } from '../src/renderer/lib/classification-draft';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { BrowserFile, DirectoryListing, SourceFolderNode } from '../src/shared/contracts';
const folder = (path: string): SourceFolderNode => ({ path, name: path.split('/').at(-1)!, fileCount: 1, extensions: [{ extension: 'JPG', count: 1 }], children: [] });
const listing = (directory: string, names: string[] = []): DirectoryListing => ({ directory, parent: '/photos', sidecarCount: 0, directories: [], warnings: [],
  files: names.map((name, index): BrowserFile => ({ path: `${directory}/${name}`, name, stem: name.split('.')[0], extension: 'JPG', kind: 'image', size: 1, mtimeMs: 1, identity: { size: 1, mtimeMs: 1, ino: index, dev: 1 }, sidecars: [] })) });

test('restoration filters vanished directory/file marks while retaining rules, groups and current path intent', async () => {
  const draft = { ...createClassificationDraft(DEFAULT_PREFERENCES), root: '/photos', activeFolder: '/photos/gone',
    selectedFolders: new Set(['/photos/DCIM', '/photos/gone']), expanded: new Set(['/photos/DCIM', '/photos/gone']),
    assignments: [
      { path: '/photos/DCIM', scope: 'folder' as const, purpose: 'timelapse' as const, timeLapseGroupId: 'cloud' },
      { path: '/photos/DCIM/a.JPG', scope: 'file' as const, purpose: 'ordinary' as const },
      { path: '/photos/DCIM/missing.JPG', scope: 'file' as const, purpose: 'skip' as const },
      { path: '/photos/DCIM/.hidden.JPG', scope: 'file' as const, purpose: 'skip' as const },
      { path: '/elsewhere/a.JPG', scope: 'file' as const, purpose: 'skip' as const },
    ], timeLapseGroups: [{ id: 'cloud', name: '积雨云', layout: 'flat' as const, sourceOrder: ['/photos/gone', '/photos/DCIM'] }],
    rules: [{ id: 'jpg', folderName: 'Photo/JPG', extensions: ['JPG'] }], keepEmptySourceFolders: false,
  };
  const list = vi.fn(async path => listing(path, ['a.JPG', '.hidden.JPG']));
  const result = await revalidateClassificationDraft(draft, [folder('/photos/DCIM')], list);
  expect(result.removed).toBe(4);
  expect(result.draft.selectedFolders).toEqual(new Set(['/photos/DCIM']));
  expect(result.draft.activeFolder).toBe('/photos');
  expect(result.draft.assignments).toEqual(draft.assignments.slice(0, 2));
  expect(result.draft.timeLapseGroups[0]).toMatchObject({ name: '积雨云', sourceOrder: ['/photos/DCIM'] });
  expect(result.draft.rules).toEqual(draft.rules); expect(result.draft.keepEmptySourceFolders).toBe(false);
  expect(list).toHaveBeenCalledTimes(1); expect(list).toHaveBeenCalledWith('/photos/DCIM');
  expect(draft.assignments).toHaveLength(5); expect(draft.selectedFolders.size).toBe(2);
});

test('an incomplete directory observation rejects restoration rather than deleting unreadable marks', async () => {
  const draft = { ...createClassificationDraft(DEFAULT_PREFERENCES), root: '/photos', assignments: [{ path: '/photos/a.JPG', scope: 'file' as const, purpose: 'skip' as const }] };
  await expect(revalidateClassificationDraft(draft, [], async path => ({ ...listing(path), warnings: [{ path: '/photos/a.JPG', reason: 'not readable' }] }))).rejects.toThrow('尚未完整核对');
  expect(draft.assignments).toHaveLength(1);
});

test('file-mark validation groups by parent directory and limits simultaneous listing requests', async () => {
  const nodes = Array.from({ length: 9 }, (_, i) => folder(`/photos/${i}`));
  const draft = { ...createClassificationDraft(DEFAULT_PREFERENCES), root: '/photos', assignments: nodes.flatMap(node => ['a.JPG', 'b.JPG'].map(name => ({ path: `${node.path}/${name}`, scope: 'file' as const, purpose: 'skip' as const }))) };
  const releases: Array<() => void> = []; let active = 0, max = 0;
  const list = vi.fn((path: string) => new Promise<DirectoryListing>(resolve => { active++; max = Math.max(active, max);
    releases.push(() => { active--; resolve(listing(path, ['a.JPG', 'b.JPG'])); }); }));
  const restoring = revalidateClassificationDraft(draft, nodes, list);
  expect(list).toHaveBeenCalledTimes(4);
  while (releases.length) { releases.shift()!(); await Promise.resolve(); await Promise.resolve(); }
  expect((await restoring).draft.assignments).toHaveLength(18);
  expect(list).toHaveBeenCalledTimes(9); expect(max).toBe(4);
});
