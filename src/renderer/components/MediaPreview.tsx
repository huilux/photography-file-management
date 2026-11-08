import { Film } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { FilePreviewDialog } from './FilePreviewDialog';
import { VirtualFilmstrip } from './VirtualFilmstrip';
import { IconButton } from './Ui';

/** Browsing and duplicate-result adapter for the shared preview dialog. */
export function MediaPreview({
  files,
  initialPath,
  onSelect,
  onClose,
  onMetadataRead,
  onRequestTrash,
  suspended,
  feedback,
}: {
  files: FileDescriptor[];
  initialPath: string;
  onSelect?: (file: FileDescriptor) => void;
  onClose: () => void;
  onMetadataRead?: (metadata: MediaMetadata) => void;
  onRequestTrash?: (file: FileDescriptor) => void;
  suspended?: boolean;
  feedback?: ReactNode;
}) {
  const [selection, setSelection] = useState(() => ({ origin: initialPath, path: files.find((file) => file.path === initialPath)?.path ?? files[0]?.path ?? initialPath }));
  const selectedPath = selection.origin === initialPath ? selection.path : initialPath;
  const [showFilmstrip, setShowFilmstrip] = useState(false);
  const closeRequested = useRef(false);
  const index = files.findIndex((file) => file.path === selectedPath);
  const file = files[index];
  const move = useCallback((amount: number) => {
    setSelection((current) => {
      const currentIndex = files.findIndex((item) => item.path === (current.origin === initialPath ? current.path : initialPath));
      if (currentIndex < 0) return current;
      return { origin: initialPath, path: files[Math.max(0, Math.min(files.length - 1, currentIndex + amount))].path };
    });
  }, [files, initialPath]);

  useEffect(() => { setSelection(current => current.origin === initialPath ? current : { origin: initialPath, path: initialPath }); }, [initialPath]);
  useEffect(() => { if (file) onSelect?.(file); }, [file, onSelect]);
  useEffect(() => {
    if (file) closeRequested.current = false;
    else if (!closeRequested.current) { closeRequested.current = true; onClose(); }
  }, [file, onClose]);

  if (!file) return null;
  return <FilePreviewDialog
    file={file}
    index={index}
    total={files.length}
    onMove={move}
    onClose={onClose}
    onMetadataRead={onMetadataRead}
    onRequestTrash={onRequestTrash ? () => onRequestTrash(file) : undefined}
    suspended={suspended}
    toolbarAction={<IconButton
      label={showFilmstrip ? '隐藏胶片栏' : '显示胶片栏'}
      aria-pressed={showFilmstrip}
      onClick={() => setShowFilmstrip((current) => !current)}
    ><Film size={17} /></IconButton>}
    footer={feedback || showFilmstrip ? <div>{feedback}{showFilmstrip ? <VirtualFilmstrip files={files} index={index} onSelect={(nextIndex) => {
      const next = files[nextIndex];
      if (next) setSelection({ origin: initialPath, path: next.path });
    }} /> : null}</div> : null}
  />;
}
