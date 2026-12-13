import { expect, test } from 'vitest';
import { auditCaptureTime, compareCaptureTimes, metadataCaptureTime, parseCaptureTime } from '../src/shared/capture-time';
import type { MediaMetadata } from '../src/shared/contracts';

const metadata = (values: Record<string, string>, summary?: string): MediaMetadata => ({ path: '/photo.JPG', source: 'exiv2',
  fields: Object.entries(values).map(([label, value]) => ({ group: 'Exif', label, value })),
  summary: summary ? [{ group: '拍摄', label: '拍摄时间', value: summary }] : [],
});

test('browsing and auditing share original EXIF subsecond and timezone parsing', () => {
  const a = metadata({ 'Exif.Photo.DateTimeOriginal': '2026:11:06 12:00:00', 'Exif.Photo.SubSecTimeOriginal': '100', 'Exif.Photo.OffsetTimeOriginal': '+08:00' });
  const b = metadata({ 'Exif.Photo.DateTimeOriginal': '2026:11:06 12:00:00', 'Exif.Photo.SubSecTimeOriginal': '900', 'Exif.Photo.OffsetTimeOriginal': '+08:00' });
  expect(metadataCaptureTime(a)).toEqual(auditCaptureTime(a));
  expect(metadataCaptureTime(b)!.ms - metadataCaptureTime(a)!.ms).toBe(800);
  b.fields.find(field => field.label === 'Exif.Photo.OffsetTimeOriginal')!.value = '+09:00';
  expect(metadataCaptureTime(b)!.ms - metadataCaptureTime(a)!.ms).toBe(-3_599_200);
});

test.each(['2026:02:30 12:00:00', '2025-02-29 00:00:00Z', '2026-04-31 00:00:00', '2026-11-06 24:00:00', '2026-11-06 12:00:60', '2026-11-06 12:00:00+14:01', '2026-11-06 12:00:00.1234567890', 'garbage'])('rejects invalid time %s', text => {
  expect(parseCaptureTime(text)).toBeNull();
  expect(metadataCaptureTime(metadata({ 'Exif.Photo.DateTimeOriginal': text }, '2026-11-06 00:00:00'))).toBeNull();
});

test('fallbacks support legacy image tags and ISO video creation time, but audits stay strict', () => {
  const image = metadata({ 'Exif.Image.DateTime': '2026:11:06 12:00:00', 'Exif.Photo.SubSecTime': '25', 'Exif.Photo.OffsetTime': '+08:00' });
  const video = metadata({}, '2026-11-06T04:00:00.250000Z');
  expect(metadataCaptureTime(image)!.ms).toBe(metadataCaptureTime(video)!.ms);
  expect(auditCaptureTime(image)).toBeNull();
  expect(auditCaptureTime(video)).toBeNull();
  expect(metadataCaptureTime({ ...image, warning: 'partial' })).toEqual(metadataCaptureTime(image));
  expect(auditCaptureTime({ ...image, warning: 'partial' })).toBeNull();
});

test('unknown timezone stays wall time and fixed basis groups give a transitive order in both directions', () => {
  const local = parseCaptureTime('2026:11:06 12:00:00')!;
  expect(local).toEqual({ ms: Date.UTC(2026, 10, 6, 12), precision: 1000, basis: 'local' });
  const early = parseCaptureTime('2026-11-06T12:00:00+09:00')!;
  const late = parseCaptureTime('2026-11-06T12:00:00+08:00')!;
  const input = [local, null, late, early];
  expect([...input].sort((a, b) => compareCaptureTimes(a, b, 'asc'))).toEqual([early, late, local, null]);
  expect([...input].sort((a, b) => compareCaptureTimes(a, b, 'desc'))).toEqual([late, early, local, null]);
});
