import { expect, test } from 'vitest';
import { analyzeTimelapse, auditCaptureTime, type AuditObservation } from '../src/main/services/timelapse-analysis';
import type { MediaMetadata } from '../src/shared/contracts';
function metadata(time: string, extra: Record<string, string> = {}, settings: Record<string, string> = {}): MediaMetadata {
  return { path: '/photos/a.JPG', source: 'exiv2', fields: Object.entries({ 'Exif.Photo.DateTimeOriginal': time, ...extra }).map(([label, value]) => ({ group: 'Exif', label, value })), summary: Object.entries({ '快门': '1/100 s', '光圈': 'F4', ISO: '100', '白平衡': 'Auto', ...settings }).map(([label, value]) => ({ group: '拍摄', label, value })) };
}
function observation(name: string, time = '2026:10:16 10:00:00', folder = '/photos/PANA450', settings: Record<string, string> = {}): AuditObservation {
  const extension = name.split('.').at(-1)!;
  return { file: { path: `${folder}/${name}`, name, stem: name.slice(0, name.lastIndexOf('.')), extension, kind: extension === 'RW2' ? 'raw' : 'image', size: 10, mtimeMs: 1, ctimeMs: 2, identity: { dev: 1, ino: 2, size: 10, mtimeMs: 1 } }, metadata: metadata(time, {}, settings) };
}
const codes = (items: AuditObservation[], expected?: number) => analyzeTimelapse(items, expected).issues.map(issue => issue.code);

test('9999→0001 across ordered camera folders is a normal rollover; JPG+RAW are one frame', () => {
  const items=[observation('P1009998.JPG'), observation('P1009998.RW2'), observation('P1009999.JPG', '2026:10:16 10:00:02'), observation('P1000001.JPG', '2026:10:16 10:00:04', '/photos/PANA451')];
  const result=analyzeTimelapse(items, 2); expect(result.frames).toBe(3); expect(result.captureTimes).toBe(3); expect(result.issues.map(issue => issue.code)).toEqual(['rollover']);
});
test('gaps are reported only between comparable counters, never before first or after last', () => {
  const result=analyzeTimelapse([observation('P1009000.JPG'),observation('P1009003.JPG','2026:10:16 10:00:02')]);
  expect(result.issues).toHaveLength(1); expect(result.issues[0]).toMatchObject({code:'number-gap',message:expect.stringContaining('2 帧')});
  expect(codes([observation('A9000.JPG'),observation('B9999.JPG')])).not.toContain('number-gap');
});
test('wrong directory order and duplicate counters are visible without inventing rollover gaps', () => {
  const result=codes([observation('P1000001.JPG','2026:10:16 10:00:04','/photos/PANA451'),observation('P1009999.JPG','2026:10:16 10:00:02')],2);
  expect(result).toContain('time-order');
  expect(codes([observation('P1009999.JPG'),observation('P1000002.JPG','2026:10:16 10:00:02','/photos/PANA451')])).toContain('number-reset');
  expect(codes([observation('P1009000.JPG'),observation('P1009000.JPG','2026:10:16 10:00:02','/photos/PANA451')])).toContain('number-reset');
});
test('six-digit continuous filenames and a long interval expose separate gap and interval findings', () => {
  const items=[0,1,2,10,11].map((second,i)=>observation(`frame_${String(i+1).padStart(6,'0')}.JPG`, `2026:10:16 10:00:${String(second).padStart(2,'0')}`));
  const result=analyzeTimelapse(items); expect(result.expectedIntervalSeconds).toBe(1); expect(result.intervalSource).toBe('estimated'); expect(result.issues.filter(issue=>issue.code==='interval')).toHaveLength(1); expect(result.issues.find(issue=>issue.code==='number-gap')).toBeUndefined();
});
test('too few positive intervals require a manual interval instead of a confident estimate', () => {
  expect(analyzeTimelapse([observation('a.JPG'),observation('b.JPG','2026:10:16 10:00:10')]).expectedIntervalSeconds).toBeNull();
});
test('exposure and white balance report parameter changes, not brightness or automatic deletion', () => {
  const result=analyzeTimelapse([observation('P1009000.JPG'),observation('P1009001.JPG','2026:10:16 10:00:02','/photos/PANA450',{'快门':'1/200 s','白平衡':'Manual'})],2);
  expect(result.issues.map(issue=>issue.code)).toEqual(['exposure','white-balance']); expect(result.issues[0].message).toContain('不等同于'); expect(result.exposureFrames).toBe(2);
});
test('missing or failed EXIF never substitutes mtime; incomplete fields are counted', () => {
  const item=observation('P1009000.JPG'); item.metadata=undefined;
  const failed=observation('P1009001.JPG'); failed.metadata!.warning='Tool failed';
  const result=analyzeTimelapse([item,failed]); expect(result.captureTimes).toBe(0); expect(result.exposureFrames).toBe(0); expect(result.issues.filter(issue=>issue.code==='missing-time')).toHaveLength(2);
});
test('second precision does not falsely call same-second photos duplicate frames', () => {
  expect(codes([observation('P1009000.JPG'),observation('P1009001.JPG')],0.1)).toEqual(['time-precision']);
});
test('subseconds and timezone offsets produce reliable absolute intervals independent of host timezone', () => {
  const a=metadata('2026:10:16 10:00:00',{'Exif.Photo.SubSecTimeOriginal':'25','Exif.Photo.OffsetTimeOriginal':'+08:00'});
  const b=metadata('2026:10:16 02:00:00.750Z');
  expect(auditCaptureTime(b)!.ms-auditCaptureTime(a)!.ms).toBe(500); expect(auditCaptureTime(a)!.precision).toBe(10);
});
test.each(['2026:02:30 10:00:00','2026:10:16 24:00:00','2026:10:16 10:00:60','2026:00:16 10:00:00','2026:10:16 10:00:00+14:10','not a date'])('rejects invalid EXIF date %s', text => { expect(auditCaptureTime(metadata(text))).toBeNull(); });
test('mixing wall times and offset-aware times warns instead of inventing interval/order', () => {
  const a=observation('a.JPG'),b=observation('b.JPG','2026:10:16 02:00:00Z');
  expect(codes([a,b],2)).toEqual(['time-precision']);
});
test('ambiguous case-folded companion names and mismatched capture times are reported', () => {
  const result=analyzeTimelapse([observation('P1009000.JPG'),observation('p1009000.jpg','2026:10:16 10:00:00'),observation('P1009000.RW2','2026:10:16 10:00:10')]);
  expect(result.frames).toBe(1); expect(result.issues.filter(issue=>issue.code==='companion-mismatch')).toHaveLength(2);
});

test('Panasonic numeric prefix can advance at rollover while generated frame_ counters stay continuous', () => {
  expect(codes([observation('P1009999.JPG'), observation('P1010001.JPG', '2026:10:16 10:00:02', '/photos/PANA451')])).toEqual(['rollover']);
  expect(codes([observation('frame_009999.JPG'), observation('frame_000001.JPG', '2026:10:16 10:00:02', '/photos/PANA451')])).toEqual(['number-reset']);
});

test('partial camera rollover does not count the nonexistent 0000 as a missing frame', () => {
  expect(codes([observation('P1009998.JPG'), observation('P1010002.JPG', '2026:10:16 10:00:06', '/photos/PANA451')])).toEqual(['number-reset']);
});
test('coarse equal-second timestamps disable automatic interval estimates', () => {
  const items=[0,0,1,1,2,2,3].map((second,i)=>observation(`P${String(i).padStart(4,'0')}.JPG`, `2026:10:16 10:00:0${second}`));
  expect(analyzeTimelapse(items).expectedIntervalSeconds).toBeNull();
});

test('second-only timestamps crossing a second boundary cannot prove a subsecond interval anomaly', () => {
  const result = analyzeTimelapse([observation('P1009000.JPG'), observation('P1009001.JPG', '2026:10:16 10:00:01')], 0.4);
  expect(result.issues.some(issue => issue.code === 'interval')).toBe(false);
  expect(result.issues.some(issue => issue.code === 'time-precision')).toBe(true);
});
test('a real long gap is still detected with second-only timestamps', () => {
  expect(codes([observation('P1009000.JPG'), observation('P1009001.JPG', '2026:10:16 10:00:06')], 2)).toContain('interval');
});
test('available RAW subseconds take precedence over a coarse companion JPEG time', () => {
  const a = observation('P1009000.JPG');
  const rawA = observation('P1009000.RW2'); rawA.metadata = metadata('2026:10:16 10:00:00', { 'Exif.Photo.SubSecTimeOriginal': '900' });
  const b = observation('P1009001.JPG', '2026:10:16 10:00:01');
  const rawB = observation('P1009001.RW2', '2026:10:16 10:00:01'); rawB.metadata = metadata('2026:10:16 10:00:01', { 'Exif.Photo.SubSecTimeOriginal': '300' });
  const result = analyzeTimelapse([a, rawA, b, rawB], 0.4);
  expect(result.captureTimes).toBe(2); expect(result.issues).toEqual([]);
});
test('contradictory companion capture times cannot supply a trustworthy interval', () => {
  const items = [observation('P1009000.JPG'), observation('P1009000.RW2', '2026:10:16 10:00:10'), observation('P1009001.JPG', '2026:10:16 10:00:20')];
  const result = analyzeTimelapse(items, 2);
  expect(result.captureTimes).toBe(1);
  expect(result.issues.some(issue => issue.code === 'companion-mismatch')).toBe(true);
  expect(result.issues.some(issue => issue.code === 'interval')).toBe(false);
});
test('subsecond EXIF still distinguishes a genuine interval anomaly precisely', () => {
  const a = observation('P1009000.JPG'); a.metadata = metadata('2026:10:16 10:00:00.100');
  const b = observation('P1009001.JPG'); b.metadata = metadata('2026:10:16 10:00:01.100');
  expect(codes([a, b], 0.4)).toContain('interval');
});

test('trusted RAW companion fills missing JPEG exposure fields and preserves real parameter changes', () => {
  const a = observation('P1009000.JPG'); a.metadata!.summary = [];
  const rawA = observation('P1009000.RW2');
  const b = observation('P1009001.JPG', '2026:10:16 10:00:02'); b.metadata!.summary = [];
  const rawB = observation('P1009001.RW2', '2026:10:16 10:00:02', '/photos/PANA450', { ISO: '200' });
  const result = analyzeTimelapse([a, rawA, b, rawB], 2);
  expect(result.exposureFrames).toBe(2); expect(result.issues.map(issue => issue.code)).toEqual(['exposure']);
  expect(result.issues[0].message).toContain('ISO 100 → 200');
});
test('conflicting companion parameters are reported and cannot produce trusted exposure comparisons', () => {
  const a = observation('P1009000.JPG');
  const raw = observation('P1009000.RW2', '2026:10:16 10:00:00', '/photos/PANA450', { ISO: '200' });
  const b = observation('P1009001.JPG', '2026:10:16 10:00:02');
  const result = analyzeTimelapse([a, raw, b], 2);
  expect(result.exposureFrames).toBe(1);
  expect(result.issues.some(issue => issue.code === 'companion-mismatch' && issue.message.includes('ISO'))).toBe(true);
  expect(result.issues.some(issue => issue.code === 'exposure')).toBe(false);
});
test('equivalent shutter, aperture and ISO spellings are not exposure changes', () => {
  const a = observation('P1009000.JPG');
  const b = observation('P1009001.JPG', '2026:10:16 10:00:02', '/photos/PANA450', { '快门': '0.01 s', '光圈': 'f/4.0', ISO: '100.0', '白平衡': 'auto' });
  expect(analyzeTimelapse([a, b], 2).issues).toEqual([]);
});
test('untrusted companion metadata never fills missing exposure fields', () => {
  const a = observation('P1009000.JPG'); a.metadata!.summary = [];
  const raw = observation('P1009000.RW2'); raw.metadata!.warning = 'incomplete EXIF';
  expect(analyzeTimelapse([a, raw]).exposureFrames).toBe(0);
});
test('capture-time contradictions prevent merging exposure fields from potentially different frames', () => {
  const a = observation('P1009000.JPG');
  const raw = observation('P1009000.RW2', '2026:10:16 10:00:10');
  expect(analyzeTimelapse([a, raw]).exposureFrames).toBe(0);
});

test('ambiguous duplicate formats do not provide trusted frame time or exposure', () => {
  const a = observation('P1009000.JPG'); const duplicate = observation('p1009000.jpg');
  const result = analyzeTimelapse([a, duplicate]);
  expect(result.captureTimes).toBe(0); expect(result.exposureFrames).toBe(0);
  expect(result.issues.some(issue => issue.code === 'companion-mismatch')).toBe(true);
});
