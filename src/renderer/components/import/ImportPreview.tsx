import { useCallback } from 'react';
import type { ImportSourceFile } from '../../../shared/contracts';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { VideoDuration } from './VideoDuration';

export function ImportPreview({
  orderedFileIds,
  filesById,
  activeFileId,
  onActiveFileChange,
  onClose,
}: {
  orderedFileIds: readonly string[];
  filesById: ReadonlyMap<string, ImportSourceFile>;
  activeFileId: string;
  onActiveFileChange: (fileId: string) => void;
  onClose: () => void;
}) {
  const index = Math.max(0, orderedFileIds.indexOf(activeFileId));
  const file = filesById.get(orderedFileIds[index]);
  const move = useCallback((amount: number) => {
    const next = orderedFileIds[Math.max(0, Math.min(orderedFileIds.length - 1, index + amount))];
    if (next) onActiveFileChange(next);
  }, [index, onActiveFileChange, orderedFileIds]);

  if (!file) return null;
  return <FilePreviewDialog
    file={file}
    index={index}
    total={orderedFileIds.length}
    onMove={move}
    onClose={onClose}
    displayPath={`${file.folderRelativePath ? `${file.folderRelativePath}/` : ''}${file.name}`}
    details={file.kind === 'video' ? <VideoDuration path={file.path} labelled /> : null}
  />;
}
