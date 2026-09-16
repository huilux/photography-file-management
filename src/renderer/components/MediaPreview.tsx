import { Film } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { FilePreviewDialog } from './FilePreviewDialog';
import { VirtualFilmstrip } from './VirtualFilmstrip';
import { IconButton } from './Ui';

/** Browsing and duplicate-result adapter for the shared preview dialog. */
export function MediaPreview({
  files,
  initialPath,
  onSelect,
  onClose,
}: {
  files: FileDescriptor[];
  initialPath: string;
  onSelect?: (file: FileDescriptor) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(() => Math.max(0, files.findIndex((file) => file.path === initialPath)));
  const [showFilmstrip, setShowFilmstrip] = useState(false);
  const file = files[index];
  const move = useCallback((amount: number) => {
    setIndex((current) => Math.max(0, Math.min(files.length - 1, current + amount)));
  }, [files.length]);

  useEffect(() => { if (file) onSelect?.(file); }, [file, onSelect]);

  if (!file) return null;
  return <FilePreviewDialog
    file={file}
    index={index}
    total={files.length}
    onMove={move}
    onClose={onClose}
    toolbarAction={<IconButton
      label={showFilmstrip ? '隐藏胶片栏' : '显示胶片栏'}
      aria-pressed={showFilmstrip}
      onClick={() => setShowFilmstrip((current) => !current)}
    ><Film size={17} /></IconButton>}
    footer={showFilmstrip ? <VirtualFilmstrip files={files} index={index} onSelect={setIndex} /> : null}
  />;
}
