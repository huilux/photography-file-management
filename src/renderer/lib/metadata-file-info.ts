import { formatBytes, formatDate } from './format';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';

export function fileReadKey(file?: FileDescriptor): string {
  if (!file) return '';
  const { dev, ino, size, mtimeMs } = file.identity;
  return `${file.path}\0${dev}:${ino}:${size}:${mtimeMs}:${file.ctimeMs ?? ''}`;
}

/** Only update a view copy; prepared file-operation descriptors remain unchanged. */
export function fileWithMetadataInfo<T extends FileDescriptor>(file: T, metadata: MediaMetadata | null): T {
  return metadata?.path === file.path && metadata.fileInfo ? { ...file, ...metadata.fileInfo } : file;
}

/** The scan already provides these facts for XMP, text and other non-media files. */
export function descriptorMetadata(file: FileDescriptor): MediaMetadata {
  const fields = [
    { group: '文件', label: '文件名', value: file.name },
    { group: '文件', label: '路径', value: file.path },
    { group: '文件', label: '大小', value: formatBytes(file.size) },
    { group: '文件', label: '修改时间', value: formatDate(file.mtimeMs) },
  ];
  return { path: file.path, source: 'filesystem', fields, summary: fields };
}
