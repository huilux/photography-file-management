import type { MediaKind } from './contracts';

export const IMAGE_EXTENSIONS = new Set([
  'AVIF',
  'BMP',
  'GIF',
  'HEIC',
  'HEIF',
  'JPE',
  'JPEG',
  'JPG',
  'PNG',
  'TIF',
  'TIFF',
  'WEBP',
]);

export const RAW_EXTENSIONS = new Set([
  '3FR',
  'ARW',
  'CR2',
  'CR3',
  'DNG',
  'ERF',
  'FFF',
  'GPR',
  'IIQ',
  'KDC',
  'MEF',
  'MOS',
  'MRW',
  'NEF',
  'NRW',
  'ORF',
  'PEF',
  'RAF',
  'RAW',
  'RW2',
  'RWL',
  'SR2',
  'SRW',
  'X3F',
]);

export const VIDEO_EXTENSIONS = new Set([
  '3GP',
  'AVI',
  'M2TS',
  'M4V',
  'MKV',
  'MOV',
  'MP4',
  'MPEG',
  'MPG',
  'MTS',
  'MXF',
  'WEBM',
]);

export const DEFAULT_SIDECAR_EXTENSIONS = ['XMP', 'ACR', 'PP3'];

export function normalizeExtension(value: string): string {
  return value.trim().replace(/^\.+/, '').toLocaleUpperCase('en-US');
}

export function extensionOf(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === fileName.length - 1) {
    return '';
  }
  return normalizeExtension(fileName.slice(lastDot + 1));
}

export function stemOf(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0) {
    return fileName;
  }
  return fileName.slice(0, lastDot);
}

export function comparisonKey(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('en-US');
}

export function mediaKindForExtension(
  extension: string,
  sidecarExtensions: readonly string[] = DEFAULT_SIDECAR_EXTENSIONS,
): MediaKind {
  const normalized = normalizeExtension(extension);
  if (sidecarExtensions.map(normalizeExtension).includes(normalized)) {
    return 'sidecar';
  }
  if (RAW_EXTENSIONS.has(normalized)) {
    return 'raw';
  }
  if (IMAGE_EXTENSIONS.has(normalized)) {
    return 'image';
  }
  if (VIDEO_EXTENSIONS.has(normalized)) {
    return 'video';
  }
  return 'other';
}

export function normalizeExtensionList(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeExtension).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }),
  );
}

