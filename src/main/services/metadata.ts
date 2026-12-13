import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MediaMetadata, MetadataField } from '../../shared/contracts';
import { mediaKindForExtension, extensionOf } from '../../shared/media-formats';
import { assertRealFile, identitiesEqual, identityFromStats } from './filesystem';

const execFileAsync = promisify(execFile);

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '未知';
  const rounded = Math.max(0, Math.round(seconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const rest = rounded % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${minutes}:${String(rest).padStart(2, '0')}`;
}

function baseFields(filePath: string, size: number, mtimeMs: number): MetadataField[] {
  return [
    { group: '文件', label: '文件名', value: path.basename(filePath) },
    { group: '文件', label: '路径', value: filePath },
    { group: '文件', label: '大小', value: humanSize(size) },
    {
      group: '文件',
      label: '修改时间',
      value: new Date(mtimeMs).toLocaleString('zh-CN'),
    },
  ];
}

function parseExiv2(stdout: string): Array<{ key: string; value: string }> {
  const result: Array<{ key: string; value: string }> = [];
  for (const line of stdout.split(/\r?\n/u)) {
    const match = line.match(/^(\S+)\s+\S+\s+\d+\s+(.*)$/u);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue.trim();
    if (
      !value ||
      value.length > 2_000 ||
      /MakerNote|Thumbnail|Preview|PrintIM|UserComment/iu.test(key)
    ) {
      continue;
    }
    result.push({ key, value });
  }
  return result;
}

function pickExivValue(
  fields: Array<{ key: string; value: string }>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const found = fields.find((field) => field.key === key);
    if (found) return found.value;
  }
  return undefined;
}

export function imageSummary(parsed: Array<{ key: string; value: string }>, base: MetadataField[]): MetadataField[] {
    const fieldMap: Array<[string, readonly string[]]> = [
      ['拍摄时间', ['Exif.Photo.DateTimeOriginal', 'Exif.Image.DateTime']],
      ['相机', ['Exif.Image.Model']],
      ['镜头', ['Exif.Photo.LensModel', 'Exif.CanonCs.LensType']],
      ['快门', ['Exif.Photo.ExposureTime']],
      ['光圈', ['Exif.Photo.FNumber']],
      ['ISO', ['Exif.Photo.PhotographicSensitivity', 'Exif.Photo.ISOSpeedRatings']],
      ['焦距', ['Exif.Photo.FocalLength']],
      ['等效焦距', ['Exif.Photo.FocalLengthIn35mmFilm']],
      ['曝光补偿', ['Exif.Photo.ExposureBiasValue']],
      ['曝光模式', ['Exif.Photo.ExposureProgram', 'Exif.Photo.ExposureMode']],
      ['测光模式', ['Exif.Photo.MeteringMode']],
      ['白平衡', ['Exif.Photo.WhiteBalance']],
      ['闪光灯', ['Exif.Photo.Flash']],
      ['色彩空间', ['Exif.Photo.ColorSpace']],
      ['方向', ['Exif.Image.Orientation']],
    ];
    const summary: MetadataField[] = [];
    for (const [label, keys] of fieldMap) {
      const value = pickExivValue(parsed, keys);
      if (value) {
        summary.push({ group: '拍摄', label, value });
      }
    }
    const width = pickExivValue(parsed, ['Exif.Photo.PixelXDimension', 'Exif.Image.ImageWidth', 'Exif.PanasonicRaw.ImageWidth']);
    const height = pickExivValue(parsed, ['Exif.Photo.PixelYDimension', 'Exif.Image.ImageLength', 'Exif.PanasonicRaw.ImageHeight']);
    if (width && height) summary.push({ group: '拍摄', label: '尺寸', value: `${width} × ${height}` });
    return [...summary, ...base];
}

async function imageMetadata(filePath: string, base: MetadataField[], signal?: AbortSignal): Promise<MediaMetadata> {
  try {
    const { stdout } = await execFileAsync('/usr/bin/exiv2', ['-pa', filePath], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 20_000, signal,
    });
    const parsed = parseExiv2(stdout);
    const summary = imageSummary(parsed, base);
    const fields: MetadataField[] = [
      ...base,
      ...parsed.map(({ key, value }) => {
        const [group] = key.split('.');
        return { group, label: key, value };
      }),
    ];
    return { path: filePath, summary, fields, source: 'exiv2' };
  } catch (error) {
    return {
      path: filePath,
      summary: base,
      fields: base,
      source: 'filesystem',
      warning: `无法读取图片元数据：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

interface FfprobeResult {
  streams?: Array<Record<string, unknown>>;
  format?: Record<string, unknown> & { tags?: Record<string, unknown> };
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function videoMetadata(
  filePath: string,
  base: MetadataField[],
  signal?: AbortSignal,
): Promise<MediaMetadata> {
  try {
    const { stdout } = await execFileAsync(
      '/usr/bin/ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 20_000,
        signal,
      },
    );
    const data = JSON.parse(stdout) as FfprobeResult;
    const video = data.streams?.find((stream) => stream.codec_type === 'video');
    const audio = data.streams?.find((stream) => stream.codec_type === 'audio');
    const summary: MetadataField[] = [...base];
    const videoTags = video?.tags as Record<string, unknown> | undefined;
    const creationTime = data.format?.tags?.creation_time ?? videoTags?.creation_time;
    if (typeof creationTime === 'string') summary.push({ group: '视频', label: '拍摄时间', value: creationTime });
    if (video) {
      const dimensions =
        video.width && video.height ? `${video.width} × ${video.height}` : '';
      const frameRate = displayValue(video.avg_frame_rate || video.r_frame_rate);
      const summaryValues: Array<[string, unknown]> = [
        ['视频编码', video.codec_long_name || video.codec_name],
        ['分辨率', dimensions],
        ['帧率', frameRate],
        ['像素格式', video.pix_fmt],
        ['色深', video.bits_per_raw_sample || video.bits_per_sample],
      ];
      for (const [label, value] of summaryValues) {
        const rendered = displayValue(value);
        if (rendered) summary.push({ group: '视频', label, value: rendered });
      }
    }
    const duration = Number(data.format?.duration);
    if (Number.isFinite(duration)) {
      summary.push({ group: '视频', label: '时长', value: formatDuration(duration) });
    }
    if (data.format?.bit_rate) {
      summary.push({
        group: '视频',
        label: '码率',
        value: `${(Number(data.format.bit_rate) / 1_000_000).toFixed(2)} Mbps`,
      });
    }
    if (audio?.codec_long_name || audio?.codec_name) {
      summary.push({
        group: '音频',
        label: '音频编码',
        value: displayValue(audio.codec_long_name || audio.codec_name),
      });
    }

    const fields: MetadataField[] = [...base];
    for (const [index, stream] of (data.streams ?? []).entries()) {
      for (const [key, value] of Object.entries(stream)) {
        const rendered = displayValue(value);
        if (rendered.length > 0 && rendered.length < 2_000) {
          fields.push({ group: `流 ${index + 1}`, label: key, value: rendered });
        }
      }
    }
    for (const [key, value] of Object.entries(data.format ?? {})) {
      const rendered = displayValue(value);
      if (rendered.length > 0 && rendered.length < 2_000) {
        fields.push({ group: '容器', label: key, value: rendered });
      }
    }
    return { path: filePath, summary, fields, source: 'ffprobe' };
  } catch (error) {
    return {
      path: filePath,
      summary: base,
      fields: base,
      source: 'filesystem',
      warning: `无法读取视频元数据：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function getMediaMetadata(filePath: string, signal?: AbortSignal): Promise<MediaMetadata> {
  signal?.throwIfAborted();
  const stats = await assertRealFile(filePath);
  const base = baseFields(filePath, stats.size, stats.mtimeMs);
  const kind = mediaKindForExtension(extensionOf(path.basename(filePath)));
  let metadata: MediaMetadata;
  if (kind === 'video') metadata = await videoMetadata(filePath, base, signal);
  else if (kind === 'image' || kind === 'raw') metadata = await imageMetadata(filePath, base, signal);
  else metadata = { path: filePath, summary: base, fields: base, source: 'filesystem' };

  signal?.throwIfAborted();
  let current;
  try { current = await assertRealFile(filePath); } catch (error) {
    throw new Error(`文件在元数据读取期间已不可用，请重新读取：${error instanceof Error ? error.message : String(error)}`);
  }
  const fileInfo = { size: current.size, mtimeMs: current.mtimeMs, ctimeMs: current.ctimeMs, identity: identityFromStats(current) };
  if (!identitiesEqual(identityFromStats(stats), fileInfo.identity) || stats.ctimeMs !== current.ctimeMs) {
    const fields = baseFields(filePath, current.size, current.mtimeMs);
    return { path: filePath, summary: fields, fields, source: 'filesystem', fileInfo, warning: '文件在元数据读取期间发生变化，请重试读取' };
  }
  return { ...metadata, fileInfo };
}
