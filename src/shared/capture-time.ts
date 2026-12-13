import type { MediaMetadata, SortDirection } from './contracts';

export interface CaptureTime { ms: number; precision: number; basis: 'absolute' | 'local' }
const value = (metadata: MediaMetadata, label: string) => metadata.fields.find(field => field.label === label)?.value;

/** Unknown zones remain wall time; never interpret them in the host timezone. */
export function parseCaptureTime(text?: string, subsecond?: string, offsetTime?: string): CaptureTime | null {
  const match = text && /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/u.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  let ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const subseconds = match[7] ?? subsecond;
  if (subseconds && !/^\d{1,9}$/u.test(subseconds)) return null;
  if (subseconds) ms += Number(`0.${subseconds}`) * 1000;
  const zone = match[8] ?? offsetTime;
  if (zone && zone !== 'Z') {
    const offset = /^([+-])(\d{2}):(\d{2})$/u.exec(zone);
    if (!offset || Number(offset[2]) > 14 || Number(offset[3]) > 59 || (Number(offset[2]) === 14 && Number(offset[3]) !== 0)) return null;
    ms -= (offset[1] === '+' ? 1 : -1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000;
  }
  return { ms, precision: subseconds ? 1000 * 10 ** -subseconds.length : 1000, basis: zone ? 'absolute' : 'local' };
}

/** Audits require original EXIF, while browsing also accepts image/video display time. */
export function auditCaptureTime(metadata?: MediaMetadata): CaptureTime | null {
  if (!metadata || metadata.warning) return null;
  return parseCaptureTime(value(metadata, 'Exif.Photo.DateTimeOriginal'), value(metadata, 'Exif.Photo.SubSecTimeOriginal'), value(metadata, 'Exif.Photo.OffsetTimeOriginal'));
}

export function metadataCaptureTime(metadata: MediaMetadata): CaptureTime | null {
  const original = value(metadata, 'Exif.Photo.DateTimeOriginal');
  if (original !== undefined) return parseCaptureTime(original, value(metadata, 'Exif.Photo.SubSecTimeOriginal'), value(metadata, 'Exif.Photo.OffsetTimeOriginal'));
  const imageTime = value(metadata, 'Exif.Image.DateTime');
  if (imageTime !== undefined) return parseCaptureTime(imageTime, value(metadata, 'Exif.Photo.SubSecTime'), value(metadata, 'Exif.Photo.OffsetTime'));
  return parseCaptureTime(metadata.summary.find(field => field.label === '拍摄时间')?.value);
}

/** Keep incomparable bases in fixed groups and missing times last in either direction. */
export function compareCaptureTimes(left: CaptureTime | null | undefined, right: CaptureTime | null | undefined, direction: SortDirection): number {
  if (!left) return right ? 1 : 0;
  if (!right) return -1;
  if (left.basis !== right.basis) return left.basis === 'absolute' ? -1 : 1;
  return (left.ms - right.ms) * (direction === 'asc' ? 1 : -1);
}
