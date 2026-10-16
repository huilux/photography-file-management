import path from 'node:path';
import type { FileDescriptor, MediaMetadata, TimelapseIssue } from '../../shared/contracts';

export interface AuditObservation { file: FileDescriptor; metadata?: MediaMetadata }
interface CaptureTime { ms: number; precision: number; basis: 'absolute' | 'local' }
const value = (metadata: MediaMetadata | undefined, label: string) => metadata?.fields.find(field => field.label === label)?.value;
const summary = (metadata: MediaMetadata | undefined, label: string) => metadata?.summary.find(field => field.label === label)?.value;

/** Compare common EXIF display forms without treating equivalent fractions as changed settings. */
function parameterKey(label: string, value: string): string {
  const text = value.trim().toLowerCase().replace(/\s+/gu, ' ');
  let numeric = text.replace(/\s/gu, '');
  if (label === '快门') numeric = numeric.replace(/s$/u, '');
  else if (label === '光圈') numeric = numeric.replace(/^f\/?/u, '');
  else if (label === 'ISO') numeric = numeric.replace(/^iso/u, '');
  else return `text:${text}`;
  if (/^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?$/u.test(numeric)) {
    const [numerator, denominator = 1] = numeric.split('/').map(Number);
    const result = numerator / denominator;
    if (Number.isFinite(result) && result > 0) return `number:${result.toPrecision(12)}`;
  }
  return `text:${text}`;
}

/** EXIF wall time, never host-timezone parsing or filesystem mtime. */
export function auditCaptureTime(metadata?: MediaMetadata): CaptureTime | null {
  if (!metadata || metadata.warning) return null;
  const text = value(metadata, 'Exif.Photo.DateTimeOriginal');
  const match = text && /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/u.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  let ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const subseconds = match[7] ?? value(metadata, 'Exif.Photo.SubSecTimeOriginal');
  if (subseconds && !/^\d{1,9}$/u.test(subseconds)) return null;
  if (subseconds) ms += Number(`0.${subseconds}`) * 1000;
  const zone = match[8] ?? value(metadata, 'Exif.Photo.OffsetTimeOriginal');
  if (zone && zone !== 'Z') {
    const offset = /^([+-])(\d{2}):(\d{2})$/u.exec(zone);
    if (!offset || Number(offset[2]) > 14 || Number(offset[3]) > 59 || (Number(offset[2]) === 14 && Number(offset[3]) !== 0)) return null;
    ms -= (offset[1] === '+' ? 1 : -1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000;
  }
  return { ms, precision: subseconds ? 1000 * 10 ** -subseconds.length : 1000, basis: zone ? 'absolute' : 'local' };
}

export function analyzeTimelapse(observations: AuditObservation[], expected?: number) {
  const issues: TimelapseIssue[] = [];
  const emit = (code: TimelapseIssue['code'], message: string, files: FileDescriptor[], severity: TimelapseIssue['severity'] = 'warning') => issues.push({ code, severity, message, paths: files.map(file => file.path) });
  // Same folder + case-insensitive stem: JPEG/RAW companions are one frame, not two exposures.
  const groups = new Map<string, AuditObservation[]>();
  for (const observation of observations) {
    const key = `${path.dirname(observation.file.path)}\0${observation.file.stem.toLocaleLowerCase()}`;
    const group = groups.get(key) ?? []; group.push(observation); groups.set(key, group);
  }
  const frames = [...groups.values()].map(group => {
    const files = group.map(item => item.file);
    const usable = group.filter(item => item.metadata && !item.metadata.warning);
    const times = usable.map(item => auditCaptureTime(item.metadata)).filter((time): time is CaptureTime => time !== null);
    const bestTime = times.sort((a, b) => a.precision - b.precision || Number(b.basis === 'absolute') - Number(a.basis === 'absolute'))[0] ?? null;
    const conflictingTimes = bestTime !== null && times.some(other => other.basis === bestTime.basis
      && Math.abs(other.ms - bestTime.ms) > Math.max(bestTime.precision, other.precision));
    const extensions = new Set(files.map(file => file.extension.toUpperCase()));
    const ambiguous = extensions.size < files.length;
    const time = conflictingTimes || ambiguous ? null : bestTime;
    const conflictingParameters: string[] = [];
    const parameter = (label: string): string | undefined => {
      if (conflictingTimes || ambiguous) return undefined;
      const values = usable.map(item => summary(item.metadata, label)?.trim()).filter((text): text is string => Boolean(text));
      if (new Set(values.map(text => parameterKey(label, text))).size > 1) {
        conflictingParameters.push(label); return undefined;
      }
      return values[0];
    };
    const exposure = ['快门', '光圈', 'ISO'].map(label => parameter(label) ?? '');
    const whiteBalance = parameter('白平衡');
    if (conflictingParameters.length) emit('companion-mismatch', `同名 JPG/RAW 的${conflictingParameters.join('、')}不一致，这些参数未用于前后比较。`, files);
    if (ambiguous) emit('companion-mismatch', '同一主体具有重复格式，无法确定是否为同一帧。', files);
    if (conflictingTimes) emit('companion-mismatch', '同名 JPG/RAW 的拍摄时间不一致，请确认配对。', files);
    if (!time) emit('missing-time', '缺少可靠的 EXIF 拍摄时间，未使用修改时间替代。', files);
    const number = /^(.*?)(\d{4,})$/u.exec(files[0].stem);
    const counter = number && Number.isSafeInteger(Number(number[2])) ? { prefix: number[1].toLocaleLowerCase(), width: number[2].length, n: Number(number[2]) } : null;
    return { files, time, exposure, whiteBalance, counter };
  });
  const deltas = frames.slice(1).flatMap((frame, i) => {
    const prev = frames[i];
    return frame.time && prev.time && frame.time.basis === prev.time.basis && frame.time.ms > prev.time.ms ? [(frame.time.ms - prev.time.ms) / 1000] : [];
  }).sort((a, b) => a - b);
  const coarseEqualTimes = frames.some((frame, i) => i > 0 && frame.time && frames[i - 1].time
    && frame.time.basis === frames[i - 1].time!.basis && frame.time.ms === frames[i - 1].time!.ms
    && Math.max(frame.time.precision, frames[i - 1].time!.precision) >= 1000);
  const median = deltas.length >= 3 && !coarseEqualTimes ? (deltas[Math.floor((deltas.length - 1) / 2)] + deltas[Math.floor(deltas.length / 2)]) / 2 : null;
  const interval = expected ?? median;
  let imprecise = false;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i]; const files = [a.files[0], b.files[0]];
    if (a.counter && b.counter && a.counter.prefix === b.counter.prefix && a.counter.width === b.counter.width) {
      const delta = b.counter.n - a.counter.n;
      if (a.counter.width >= 4 && a.counter.prefix !== 'frame_' && a.counter.n % 10_000 === 9999 && b.counter.n % 10_000 === 1
        && [Math.floor(a.counter.n / 10_000), Math.floor(a.counter.n / 10_000) + 1].includes(Math.floor(b.counter.n / 10_000))
        && path.dirname(files[0].path) !== path.dirname(files[1].path)) emit('rollover', '9999 → 0001 为正常跨文件夹编号回绕。', files, 'info');
      else if (a.counter.width > 4 && a.counter.prefix !== 'frame_' && Math.floor(a.counter.n / 10_000) !== Math.floor(b.counter.n / 10_000)) emit('number-reset', '相机数字前缀变化，可能发生编号回绕；请确认文件夹顺序和边界素材。', files);
      else if (delta > 1) emit('number-gap', `编号从 ${a.counter.n} 到 ${b.counter.n}，中间疑似缺少 ${delta - 1} 帧；请结合拍摄时间确认。`, files);
      else if (delta <= 0) emit('number-reset', '编号重复或倒退，请检查文件夹顺序、回绕或是否混入另一组拍摄。', files);
    }
    if (a.time && b.time) {
      if (a.time.basis !== b.time.basis) emit('time-precision', '相邻照片时区信息不一致，未比较拍摄间隔。', files, 'info');
      else {
        const delta = (b.time.ms - a.time.ms) / 1000;
        if (delta < 0) emit('time-order', '拍摄时间倒退，请检查文件夹顺序或相机时钟。', files);
        else if (delta === 0 && Math.max(a.time.precision, b.time.precision) >= 1000) {
          if (!imprecise) { emit('time-precision', '部分照片时间只有秒精度；同秒照片无法可靠判断间隔，不能据此认定重复帧。', files, 'info'); imprecise = true; }
        } else if (interval !== null && (delta > interval * 1.5 || delta < interval * 0.5)) {
          // EXIF quantization can straddle a second boundary during a subsecond shoot.
          // Report an anomaly only when the full uncertainty window is outside tolerance.
          const uncertainty = Math.max(a.time.precision, b.time.precision) / 1000;
          if (delta - uncertainty > interval * 1.5 || delta + uncertainty < interval * 0.5) {
            emit('interval', `相邻拍摄间隔 ${Number(delta.toFixed(4))} 秒，偏离参考 ${Number(interval.toFixed(4))} 秒。`, files);
          } else if (!imprecise) {
            emit('time-precision', `记录间隔 ${Number(delta.toFixed(4))} 秒，但时间精度不足，无法确认是否偏离参考 ${Number(interval.toFixed(4))} 秒。`, files, 'info');
            imprecise = true;
          }
        }
      }
    }
    const changed = ['快门', '光圈', 'ISO'].filter((_, j) => a.exposure[j] && b.exposure[j] && parameterKey(['快门', '光圈', 'ISO'][j], a.exposure[j]) !== parameterKey(['快门', '光圈', 'ISO'][j], b.exposure[j]));
    if (changed.length) emit('exposure', `曝光参数变化：${changed.map(label => { const j=['快门','光圈','ISO'].indexOf(label); return `${label} ${a.exposure[j]} → ${b.exposure[j]}`; }).join('，')}。这不等同于已检测到亮度闪烁。`, files);
    if (a.whiteBalance && b.whiteBalance && parameterKey('白平衡', a.whiteBalance) !== parameterKey('白平衡', b.whiteBalance)) emit('white-balance', `白平衡设置变化：${a.whiteBalance} → ${b.whiteBalance}。`, files);
  }
  return { frames: frames.length, captureTimes: frames.filter(frame => frame.time).length, exposureFrames: frames.filter(frame => frame.exposure.every(Boolean)).length,
    expectedIntervalSeconds: interval, intervalSource: expected !== undefined ? 'manual' as const : median !== null ? 'estimated' as const : 'unavailable' as const, issues };
}
