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
