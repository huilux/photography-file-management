import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';
import { classificationPlanRequestSchema, preferencesPatchSchema } from '../src/main/validation';
import { DEFAULT_PURPOSE_CONFIG, matchesProxyFolder, createClassificationPurposeResolver } from '../src/shared/classification-purpose';
import type { ClassificationAssignment, ClassificationPlanRequest } from '../src/shared/contracts';

let base: string; let root: string; let service: ClassificationService;
beforeEach(async () => { base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-purpose-')); root = path.join(base, 'media'); await fs.mkdir(root); service = new ClassificationService(path.join(base, 'state')); });
afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });
async function file(relative: string) { const value = path.join(root, relative); await fs.mkdir(path.dirname(value), { recursive: true }); await fs.writeFile(value, relative); return value; }
function request(extra: Partial<ClassificationPlanRequest> = {}): ClassificationPlanRequest { return { root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }, { id: 'mp4', folderName: 'MP4', extensions: ['MP4'] }], sidecarExtensions: ['XMP'], ...extra }; }
const group = { id: 'cloud', name: '积雨云', layout: 'preserve' as const };
const folders = (...values: string[]) => values.map((value) => path.join(root, value));
function assign(relative: string, purpose: ClassificationAssignment['purpose'], scope: 'file' | 'folder' = 'folder'): ClassificationAssignment { return { path: path.join(root, relative), scope, purpose, timeLapseGroupId: purpose === 'timelapse' ? group.id : undefined }; }

test('proxy name matching is case insensitive by default and supports literal wildcard rules', () => {
  const rule = DEFAULT_PURPOSE_CONFIG.proxyRules[0];
  for (const name of ['PROXY', '_Proxy', 'proxy001', 'CAM_PROXY_VIDEO']) expect(matchesProxyFolder(name, rule)).toBe(true);
  expect(matchesProxyFolder('proxy', { ...rule, caseSensitive: true })).toBe(false);
  expect(matchesProxyFolder('PROXY001', { ...rule, match: 'equals' })).toBe(false);
  expect(matchesProxyFolder('CAM.[1]_Proxy07', { ...rule, pattern: 'CAM.[1]*PROXY??', match: 'glob' })).toBe(true);
  expect(matchesProxyFolder('CAMx1_Proxy07', { ...rule, pattern: 'CAM.[1]*PROXY??', match: 'glob' })).toBe(false);
});

test('file override beats folder override and automatic proxy inheritance', () => {
  const dir = '/media/DCIM/Proxy/sub';
  const assignments: ClassificationAssignment[] = [
    { path: '/media/DCIM', scope: 'folder', purpose: 'ordinary' },
    { path: '/media/DCIM/Proxy', scope: 'folder', purpose: 'skip' },
    { path: `${dir}/one.MP4`, scope: 'file', purpose: 'timelapse', timeLapseGroupId: 'shoot' },
  ];
  expect(createClassificationPurposeResolver('/media', [], DEFAULT_PURPOSE_CONFIG).resolve(dir).base).toBe('/media/DCIM/Proxy');
  expect(createClassificationPurposeResolver('/media', assignments.slice(0, 1), DEFAULT_PURPOSE_CONFIG).resolve(dir).purpose).toBe('ordinary');
  expect(createClassificationPurposeResolver('/media', assignments, DEFAULT_PURPOSE_CONFIG).resolve(dir).purpose).toBe('skip');
  expect(createClassificationPurposeResolver('/media', assignments, DEFAULT_PURPOSE_CONFIG).resolve(dir, `${dir}/one.MP4`).timeLapseGroupId).toBe('shoot');
});

test('ordinary, multi-folder timelapse and proxy files route separately with sidecars; cleanup and undo restore all', async () => {
  const originals = await Promise.all(['100CAM/a.JPG', '100CAM/a.JPG.XMP', '101CAM/a.JPG', 'normal.JPG', 'proxy001/sub/clip.MP4', 'proxy001/sub/clip.MP4.XMP', 'normal.MP4'].map(file));
  const plan = await service.createPlan(request({ sourceFolders: folders('100CAM', '101CAM', 'proxy001', 'proxy001/sub'),
    assignments: [assign('100CAM', 'timelapse'), assign('101CAM', 'timelapse')], timeLapseGroups: [group], keepEmptySourceFolders: false }));
  expect(plan.issues).toEqual([]);
  expect(plan.moves.map((move) => path.relative(root, move.target))).toEqual(expect.arrayContaining([
    'TimeLapse/积雨云/100CAM/a.JPG', 'TimeLapse/积雨云/100CAM/a.JPG.XMP', 'TimeLapse/积雨云/101CAM/a.JPG',
    'JPG/normal.JPG', 'Video/_Proxy/sub/clip.MP4', 'Video/_Proxy/sub/clip.MP4.XMP', 'MP4/normal.MP4',
  ]));
  expect(plan.moves.find((move) => move.source.endsWith('proxy001/sub/clip.MP4'))).toMatchObject({ purpose: 'proxy', purposeReason: expect.stringContaining('PROXY') });
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  await expect(fs.stat(path.join(root, '100CAM'))).rejects.toMatchObject({ code: 'ENOENT' });
  const restarted = new ClassificationService(path.join(base, 'state'));
  expect((await restarted.undoLast()).status).toBe('completed');
  for (const source of originals) expect(await fs.readFile(source, 'utf8')).toBe(path.relative(root, source));
});

test('partial-file timelapse overrides folder purpose while skipped files stay in place', async () => {
  await Promise.all(['mixed/one.JPG', 'mixed/two.JPG', 'mixed/two.JPG.XMP', 'mixed/three.JPG'].map(file));
  const plan = await service.createPlan(request({ sourceFolders: folders('mixed'), timeLapseGroups: [group],
    assignments: [assign('mixed/two.JPG', 'timelapse', 'file'), assign('mixed/three.JPG', 'skip', 'file')] }));
  expect(plan.summary.blocking).toBe(0);
  expect(plan.moves.map((move) => path.relative(root, move.target))).toEqual(expect.arrayContaining(['JPG/one.JPG', 'TimeLapse/积雨云/mixed/two.JPG', 'TimeLapse/积雨云/mixed/two.JPG.XMP']));
  expect(plan.staying).toContain(path.join(root, 'mixed/three.JPG'));
});

test('flat timelapse allows unique names but blocks camera counter collisions without moving anything', async () => {
  const first = await file('100CAM/a.JPG'); await file('101CAM/a.JPG');
  const plan = await service.createPlan(request({ rules: [], sourceFolders: folders('100CAM', '101CAM'), timeLapseGroups: [{ ...group, layout: 'flat' }], assignments: [assign('100CAM', 'timelapse'), assign('101CAM', 'timelapse')] }));
  expect(plan.issues.some((item) => item.code === 'duplicate-target')).toBe(true);
  expect((await service.executePlan(plan.id)).status).toBe('blocked'); expect(await fs.readFile(first, 'utf8')).toBe('100CAM/a.JPG');
  await fs.rename(path.join(root, '101CAM/a.JPG'), path.join(root, '101CAM/b.JPG'));
  const unique = await service.createPlan(request({ rules: [], sourceFolders: folders('100CAM', '101CAM'), timeLapseGroups: [{ ...group, layout: 'flat' }], assignments: [assign('100CAM', 'timelapse'), assign('101CAM', 'timelapse')] }));
  expect(unique.summary.blocking).toBe(0);
  expect(unique.moves.map((move) => path.relative(root, move.target))).toEqual(['TimeLapse/积雨云/a.JPG', 'TimeLapse/积雨云/b.JPG']);
});

test('opt-in timelapse numbering stays continuous across camera counter rollover and undo restores originals', async () => {
  const originals = await Promise.all([
    'PANA450/PANA9000.JPG', 'PANA450/PANA9999.JPG', 'PANA450/PANA9999.RW2',
    'PANA450/PANA9999.RW2.XMP', 'PANA450/PANA9999_01.RW2.XMP', 'PANA451/PANA0001.JPG', 'PANA451/PANA0001.RW2',
    'PANA451/PANA0001.XMP', 'PANA451/PANA0002.JPG',
  ].map(file));
  const originalJpeg = path.join(root, 'PANA450/PANA9000.JPG');
  const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0a, ...Buffer.from('Exif\0\0'), 0xff, 0xd9]);
  await fs.writeFile(originalJpeg, photoBytes);
  await fs.chmod(originalJpeg, 0o640);
  const shotTime = new Date('2023-04-05T06:07:08.000Z');
  await fs.utimes(originalJpeg, shotTime, shotTime);
  const originalStats = await fs.stat(originalJpeg);
  const plan = await service.createPlan(classificationPlanRequestSchema.parse(request({
    rules: [], sourceFolders: folders('PANA451', 'PANA450'),
    timeLapseGroups: [{ ...group, layout: 'flat', splitFormats: true, sequenceNaming: true }],
    assignments: [assign('PANA450', 'timelapse'), assign('PANA451', 'timelapse')],
  })));
  expect(plan.summary.blocking).toBe(0);
  const target = (source: string) => path.relative(root, plan.moves.find((move) => move.source === path.join(root, source))!.target);
  expect(target('PANA450/PANA9000.JPG')).toBe('TimeLapse/积雨云/JPG/frame_000001.JPG');
  expect(target('PANA450/PANA9999.JPG')).toBe('TimeLapse/积雨云/JPG/frame_000002.JPG');
  expect(target('PANA451/PANA0001.JPG')).toBe('TimeLapse/积雨云/JPG/frame_000003.JPG');
  expect(target('PANA451/PANA0002.JPG')).toBe('TimeLapse/积雨云/JPG/frame_000004.JPG');
  expect(target('PANA450/PANA9999.RW2')).toBe('TimeLapse/积雨云/RAW/frame_000001.RW2');
  expect(target('PANA451/PANA0001.RW2')).toBe('TimeLapse/积雨云/RAW/frame_000002.RW2');
  expect(target('PANA450/PANA9999.RW2.XMP')).toBe('TimeLapse/积雨云/RAW/frame_000001.RW2.XMP');
  expect(target('PANA450/PANA9999_01.RW2.XMP')).toBe('TimeLapse/积雨云/RAW/frame_000001_01.RW2.XMP');
  expect(target('PANA451/PANA0001.XMP')).toBe('TimeLapse/积雨云/RAW/frame_000002.XMP');
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  const numberedJpeg = plan.moves.find((move) => move.source === originalJpeg)!.target;
  const numberedStats = await fs.stat(numberedJpeg);
  expect({ ino: numberedStats.ino, dev: numberedStats.dev, size: numberedStats.size, atimeMs: numberedStats.atimeMs, mtimeMs: numberedStats.mtimeMs,
    mode: numberedStats.mode, uid: numberedStats.uid, gid: numberedStats.gid }).toEqual({
    ino: originalStats.ino, dev: originalStats.dev, size: originalStats.size, atimeMs: originalStats.atimeMs, mtimeMs: originalStats.mtimeMs,
    mode: originalStats.mode, uid: originalStats.uid, gid: originalStats.gid,
  });
  expect(await fs.readFile(numberedJpeg)).toEqual(photoBytes);
  const restarted = new ClassificationService(path.join(base, 'state'));
  expect((await restarted.undoLast()).status).toBe('completed');
  for (const source of originals) {
    if (source === originalJpeg) expect(await fs.readFile(source)).toEqual(photoBytes);
    else expect(await fs.readFile(source, 'utf8')).toBe(path.relative(root, source));
  }
  const restoredStats = await fs.stat(originalJpeg);
  expect(restoredStats.ino).toBe(originalStats.ino);
  expect(restoredStats.mtimeMs).toBe(originalStats.mtimeMs);
  expect(restoredStats.mode).toBe(originalStats.mode);
});

test('timelapse sequence source order can be chosen and unsafe order blocks execution', async () => {
  await Promise.all(['PANA450/PANA9999.JPG', 'PANA451/PANA0001.JPG'].map(file));
  const input = { rules: [], sourceFolders: folders('PANA450', 'PANA451'),
    assignments: [assign('PANA450', 'timelapse'), assign('PANA451', 'timelapse')] };
  const ordered = await service.createPlan(request({ ...input, timeLapseGroups: [{ ...group, layout: 'flat', sequenceNaming: true, sourceOrder: folders('PANA451', 'PANA450') }] }));
  expect(path.basename(ordered.moves.find((move) => move.source.endsWith('PANA0001.JPG'))!.target)).toBe('frame_000001.JPG');
  const unsafe = await service.createPlan(request({ ...input, timeLapseGroups: [{ ...group, layout: 'flat', sequenceNaming: true, sourceOrder: [base] }] }));
  expect(unsafe.summary.blocking).toBeGreaterThan(0);
  expect((await service.executePlan(unsafe.id)).status).toBe('blocked');
});

test('a full PANA450 9000–9999 folder continues at PANA451 0001', async () => {
  await fs.mkdir(path.join(root, 'PANA450'));
  await fs.mkdir(path.join(root, 'PANA451'));
  for (let first = 9000; first < 10000; first += 100) {
    await Promise.all(Array.from({ length: 100 }, (_, offset) =>
      fs.writeFile(path.join(root, 'PANA450', `PANA${first + offset}.JPG`), 'frame')));
  }
  await fs.writeFile(path.join(root, 'PANA451/PANA0001.JPG'), 'frame');
  const plan = await service.createPlan(request({ rules: [], sourceFolders: folders('PANA451', 'PANA450'),
    timeLapseGroups: [{ ...group, layout: 'flat', sequenceNaming: true }],
    assignments: [assign('PANA450', 'timelapse'), assign('PANA451', 'timelapse')] }));
  expect(plan.summary.blocking).toBe(0);
  expect(plan.moves.filter((move) => move.kind === 'media')).toHaveLength(1001);
  expect(path.basename(plan.moves.find((move) => move.source.endsWith('PANA9999.JPG'))!.target)).toBe('frame_001000.JPG');
  expect(path.basename(plan.moves.find((move) => move.source.endsWith('PANA0001.JPG'))!.target)).toBe('frame_001001.JPG');
});

test('existing timelapse groups are not merged and proxy collisions block execution', async () => {
  await file('100CAM/a.JPG'); await fs.mkdir(path.join(root, 'TimeLapse/积雨云'), { recursive: true });
  const plan = await service.createPlan(request({ sourceFolders: folders('100CAM'), timeLapseGroups: [group], assignments: [assign('100CAM', 'timelapse')] }));
  expect(plan.issues.some((item) => item.message.includes('不会自动合并'))).toBe(true);
  await file('ProxyA/a.MP4'); await file('ProxyB/a.MP4');
  const proxy = await service.createPlan(request({ sourceFolders: folders('ProxyA', 'ProxyB') }));
  expect(proxy.issues.some((item) => item.code === 'duplicate-target')).toBe(true);
});

test('purpose-only plans pass IPC validation and custom camera naming is persisted safely', async () => {
  const source = await file('SUB/c.MP4');
  const config = { ...DEFAULT_PURPOSE_CONFIG, proxyTarget: 'Proxies', proxyRules: [{ id: 'camera', pattern: 'SUB', match: 'equals' as const, caseSensitive: true }] };
  const parsed = classificationPlanRequestSchema.parse(request({ rules: [], sourceFolders: folders('SUB'), purposeConfig: config }));
  const plan = await service.createPlan(parsed);
  expect(plan.summary.blocking).toBe(0); expect(plan.moves[0].target).toBe(path.join(root, 'Proxies/c.MP4'));
  expect(preferencesPatchSchema.parse({ classification: { defaultRules: [], keepEmptySourceFolders: true, purposeConfig: config } }).classification?.purposeConfig).toEqual(config);
  expect(() => preferencesPatchSchema.parse({ classification: { defaultRules: [], keepEmptySourceFolders: true, purposeConfig: { ...config, proxyTarget: '../outside' } } })).toThrow();
  expect((await service.executePlan(plan.id)).status).toBe('completed'); expect((await service.undoLast()).status).toBe('completed'); expect(await fs.readFile(source, 'utf8')).toBe('SUB/c.MP4');
});

test('target symlink inserted after proxy planning blocks execution', async () => {
  const source = await file('Proxy/a.MP4');
  const plan = await service.createPlan(request({ rules: [], sourceFolders: folders('Proxy') }));
  await fs.mkdir(path.join(base, 'outside')); await fs.symlink(path.join(base, 'outside'), path.join(root, 'Video'));
  expect((await service.executePlan(plan.id)).status).toBe('blocked');
  expect(await fs.readFile(source, 'utf8')).toBe('Proxy/a.MP4'); expect(await fs.readdir(path.join(base, 'outside'))).toEqual([]);
});

test('ambiguous or unsafe group assignments block instead of falling through to ordinary rules', async () => {
  await file('one.JPG');
  for (const assignments of [[assign('one.JPG', 'timelapse', 'file')], [assign('one.JPG', 'skip', 'file'), assign('one.JPG', 'proxy', 'file')], [{ ...assign('one.JPG', 'skip', 'file'), path: '/outside' }]]) {
    const plan = await service.createPlan(request({ assignments })); expect(plan.summary.blocking).toBeGreaterThan(0);
  }
});

test('proxy descendants inherit their first matched folder and skipped empty sources are retained', async () => {
  await file('Proxy/ProxyTrack/a.MP4');
  await fs.mkdir(path.join(root, 'ignored'));
  const plan = await service.createPlan(request({ rules: [], sourceFolders: folders('Proxy', 'Proxy/ProxyTrack', 'ignored'), assignments: [assign('ignored', 'skip')], keepEmptySourceFolders: false }));
  expect(plan.moves[0].target).toBe(path.join(root, 'Video/_Proxy/ProxyTrack/a.MP4'));
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect((await fs.stat(path.join(root, 'ignored'))).isDirectory()).toBe(true);
});

test.each(['preserve', 'flat'] as const)('timelapse %s splits JPG and RAW, keeps sidecars with their owner and supports undo', async (layout) => {
  const originals = await Promise.all(['100CAM/001.JPG', '100CAM/001.RW2', '100CAM/001.RW2.XMP', '101CAM/002.JPEG', '101CAM/002.ARW', '100CAM/readme.TXT'].map(file));
  const plan = await service.createPlan(classificationPlanRequestSchema.parse(request({
    sourceFolders: folders('100CAM', '101CAM'), timeLapseGroups: [{ ...group, layout, splitFormats: true }],
    assignments: [assign('100CAM', 'timelapse'), assign('101CAM', 'timelapse')],
  })));
  expect(plan.issues).toEqual([]);
  const first = layout === 'preserve' ? '100CAM/' : '';
  const second = layout === 'preserve' ? '101CAM/' : '';
  expect(plan.moves.map((move) => path.relative(root, move.target))).toEqual(expect.arrayContaining([
    `TimeLapse/积雨云/JPG/${first}001.JPG`, `TimeLapse/积雨云/RAW/${first}001.RW2`,
    `TimeLapse/积雨云/RAW/${first}001.RW2.XMP`, `TimeLapse/积雨云/JPG/${second}002.JPEG`,
    `TimeLapse/积雨云/RAW/${second}002.ARW`, `TimeLapse/积雨云/${first}readme.TXT`,
  ]));
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect((await service.undoLast()).status).toBe('completed');
  for (const source of originals) expect(await fs.readFile(source, 'utf8')).toBe(path.relative(root, source));
});

test('root files can be deselected independently of child folders', async () => {
  const untouched = await file('root.JPG'); await file('child/shot.JPG');
  const plan = await service.createPlan(classificationPlanRequestSchema.parse(request({ includeRootFiles: false, sourceFolders: folders('child') })));
  expect(plan.moves.map((move) => path.relative(root, move.source))).toEqual(['child/shot.JPG']);
  expect(plan.staying).not.toContain(untouched); expect(plan.includeRootFiles).toBe(false);
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect(await fs.readFile(untouched, 'utf8')).toBe('root.JPG');
});

test('inherited suffix exclusions override timelapse assignments and keep their sidecars in place', async () => {
  await Promise.all(['100CAM/a.JPG', '100CAM/a.JPG.XMP', '100CAM/a.RW2', '100CAM/a.RW2.XMP', '101CAM/sub/b.JPG', 'Proxy/c.MP4'].map(file));
  const plan = await service.createPlan(classificationPlanRequestSchema.parse(request({ includeRootFiles: false, sourceFolders: folders('100CAM', '101CAM', '101CAM/sub', 'Proxy'),
    exclusions: [{ path: root, extensions: ['.jpg'] }, { path: path.join(root, 'Proxy'), extensions: ['mp4'] }],
    timeLapseGroups: [{ ...group, splitFormats: true }], assignments: [assign('100CAM', 'timelapse'), assign('100CAM/a.JPG', 'proxy', 'file')],
  })));
  expect(plan.summary.blocking).toBe(0);
  expect(plan.moves.map((move) => path.relative(root, move.source))).toEqual(['100CAM/a.RW2', '100CAM/a.RW2.XMP']);
  expect(plan.staying.map((value) => path.relative(root, value))).toEqual(expect.arrayContaining(['100CAM/a.JPG', '100CAM/a.JPG.XMP', '101CAM/sub/b.JPG', 'Proxy/c.MP4']));
  expect((await service.executePlan(plan.id)).status).toBe('completed');
  expect(await fs.readFile(path.join(root, '100CAM/a.JPG'), 'utf8')).toBe('100CAM/a.JPG');
  expect((await service.undoLast()).status).toBe('completed');
});

test('sidecar suffixes can be excluded independently within a subtree', async () => {
  await Promise.all(['child/a.JPG', 'child/a.JPG.XMP', 'other/b.JPG', 'other/b.JPG.XMP'].map(file));
  const plan = await service.createPlan(request({ sourceFolders: folders('child', 'other'), exclusions: [{ path: path.join(root, 'child'), extensions: ['XMP'] }] }));
  expect(plan.summary.blocking).toBe(0);
  expect(plan.staying).toContain(path.join(root, 'child/a.JPG.XMP'));
  expect(plan.moves.some((move) => move.source === path.join(root, 'other/b.JPG.XMP'))).toBe(true);
  expect(plan.moves.some((move) => move.source === path.join(root, 'child/a.JPG'))).toBe(true);
});

test('direct-directory assignments only change files in that exact directory', async () => {
  await file('a.JPG'); await file('100CAM/b.JPG');
  const plan = await service.createPlan(classificationPlanRequestSchema.parse(request({ sourceFolders: folders('100CAM'), assignments: [{ path: root, scope: 'directory', purpose: 'skip' }] })));
  expect(plan.moves.map((move) => path.relative(root, move.source))).toEqual(['100CAM/b.JPG']);
  expect(plan.staying).toContain(path.join(root, 'a.JPG'));
});
