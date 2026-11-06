import { expect, test } from 'vitest';
import { createClassificationPurposeResolver, DEFAULT_PURPOSE_CONFIG } from '../src/shared/classification-purpose';
import type { ClassificationAssignment } from '../src/shared/contracts';

test('indexed resolution preserves exact file, directory-only, nearest folder and outer proxy precedence', () => {
  const assignments: ClassificationAssignment[] = [
    { path: '/media', scope: 'folder', purpose: 'ordinary' },
    { path: '/media/DCIM', scope: 'folder', purpose: 'skip' },
    { path: '/media/DCIM/sub', scope: 'directory', purpose: 'proxy' },
    { path: '/media/DCIM/sub/a.JPG', scope: 'file', purpose: 'timelapse', timeLapseGroupId: 'cloud' },
  ];
  const index = createClassificationPurposeResolver('/media', assignments, DEFAULT_PURPOSE_CONFIG);
  expect(index.resolve('/media/DCIM/sub', '/media/DCIM/sub/a.JPG')).toMatchObject({ purpose: 'timelapse', base: '/media/DCIM/sub', timeLapseGroupId: 'cloud' });
  expect(index.resolve('/media/DCIM/sub')).toMatchObject({ purpose: 'proxy', base: '/media/DCIM/sub' });
  expect(index.resolve('/media/DCIM/sub/child')).toMatchObject({ purpose: 'skip', base: '/media/DCIM' });
  expect(index.resolve('/media/Proxy')).toMatchObject({ purpose: 'ordinary', base: '/media' });
  expect(index.resolve('/media/DCIM-neighbor')).toMatchObject({ purpose: 'ordinary' });
  const automatic = createClassificationPurposeResolver('/media', [], DEFAULT_PURPOSE_CONFIG);
  expect(automatic.resolve('/media/Proxy/anotherProxy/child')).toMatchObject({ purpose: 'proxy', base: '/media/Proxy' });
  expect(automatic.resolve('/outside/Proxy')).toMatchObject({ purpose: 'ordinary' });
  expect(createClassificationPurposeResolver('/', [], DEFAULT_PURPOSE_CONFIG).resolve('/Proxy/sub').base).toBe('/Proxy');
});

test('group and direct-file indexes retain selection scope and refreshed snapshots replace old results', () => {
  const assignments: ClassificationAssignment[] = [
    { path: '/media/DCIM', scope: 'folder', purpose: 'timelapse', timeLapseGroupId: 'cloud' },
    { path: '/media/DCIM/a.JPG', scope: 'file', purpose: 'timelapse', timeLapseGroupId: 'cloud' },
    { path: '/media/b.JPG', scope: 'file', purpose: 'skip' },
  ];
  const first = createClassificationPurposeResolver('/media', assignments, DEFAULT_PURPOSE_CONFIG);
  expect(first.fileAssignmentsByDirectory.get('/media/DCIM')).toEqual([assignments[1]]);
  expect(first.assignmentsByGroup.get('cloud')).toEqual(assignments.slice(0, 2));
  expect(first.resolve('/media/DCIM').purpose).toBe('timelapse');
  const changed = createClassificationPurposeResolver('/media', assignments.slice(1), DEFAULT_PURPOSE_CONFIG);
  expect(changed.resolve('/media/DCIM').purpose).toBe('ordinary');
  expect(first.resolve('/media/DCIM').purpose).toBe('timelapse');
  const rootFile = createClassificationPurposeResolver('/', [{ path: '/a.JPG', scope: 'file', purpose: 'skip' }], DEFAULT_PURPOSE_CONFIG);
  expect(rootFile.fileAssignmentsByDirectory.get('/')).toHaveLength(1);
});

test('20,000 per-file overrides and repeated directory resolution do not rescan all assignments or proxy patterns', () => {
  let scopeReads = 0, pathReads = 0, patternReads = 0;
  const assignments: ClassificationAssignment[] = Array.from({ length: 20000 }, (_, index) => ({
    get path() { pathReads++; return `/media/${index % 100}/${index}.JPG`; },
    get scope() { scopeReads++; return 'file' as const; }, purpose: 'skip',
  }));
  const config = { ...DEFAULT_PURPOSE_CONFIG, proxyRules: [{ id: 'proxy', match: 'contains' as const, caseSensitive: false,
    get pattern() { patternReads++; return 'PROXY'; } }] };
  const index = createClassificationPurposeResolver('/media', assignments, config);
  const builtReads = { scopeReads, pathReads };
  for (let file = 0; file < 20000; file++) {
    expect(index.resolve(`/media/${file % 100}`, `/media/${file % 100}/${file}.JPG`).purpose).toBe('skip');
    expect(index.fileAssignmentsByDirectory.get(`/media/${file % 100}`)).toHaveLength(200);
  }
  expect(scopeReads - builtReads.scopeReads).toBe(20000);
  expect(pathReads - builtReads.pathReads).toBe(20000);
  expect(scopeReads).toBeLessThanOrEqual(60000); expect(pathReads).toBeLessThanOrEqual(100000);
  for (let i = 0; i < 10000; i++) index.resolve('/media/Proxy/sub');
  expect(patternReads).toBeLessThan(20);
});
