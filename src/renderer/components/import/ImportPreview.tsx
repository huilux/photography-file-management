import { ArrowLeft, ArrowRight, File, X } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import type { ImportSourceFile } from '../../../shared/contracts';
import { formatBytes, formatDate } from '../../lib/format';
import { Thumbnail } from '../Thumbnail';
import { IconButton } from '../Ui';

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
  const canPreview = file && ['image', 'raw', 'video'].includes(file.kind);

  const move = useMemo(() => (amount: number) => {
    const next = orderedFileIds[Math.max(0, Math.min(orderedFileIds.length - 1, index + amount))];
    if (next) onActiveFileChange(next);
  }, [index, onActiveFileChange, orderedFileIds]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') move(-1);
      if (event.key === 'ArrowRight') move(1);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [move, onClose]);

  if (!file) return null;

  return (
    <div className="import-preview" role="dialog" aria-modal="true" aria-label="快速预览">
      <header className="import-preview__bar">
        <div>
          <span className="eyebrow">QUICK CONTACT / {index + 1} OF {orderedFileIds.length}</span>
          <strong>{file.name}</strong>
        </div>
        <IconButton label="关闭快速预览" onClick={onClose}><X size={19} /></IconButton>
      </header>
      <div className="import-preview__body">
        <IconButton label="上一个文件" disabled={index === 0} onClick={() => move(-1)}>
          <ArrowLeft size={22} />
        </IconButton>
        <div className={`import-preview__paper ${canPreview ? '' : 'is-generic'}`}>
          {canPreview ? (
            <Thumbnail path={file.path} kind={file.kind} size={1800} alt={file.name} />
          ) : (
            <div className="import-preview__generic">
              <File size={68} strokeWidth={1.2} />
              <strong>{file.extension || '无后缀'}</strong>
              <span>此格式使用通用文件预览</span>
            </div>
          )}
          {file.kind === 'raw' ? <span className="import-preview__raw">RAW 内嵌预览</span> : null}
          {file.kind === 'video' ? <span className="import-preview__poster">视频海报帧 · 不自动播放</span> : null}
        </div>
        <IconButton
          label="下一个文件"
          disabled={index === orderedFileIds.length - 1}
          onClick={() => move(1)}
        >
          <ArrowRight size={22} />
        </IconButton>
      </div>
      <footer className="import-preview__meta">
        <code>{file.relativePath}</code>
        <span>{file.extension || '无后缀'}</span>
        <span>{formatBytes(file.size)}</span>
        <span>{formatDate(file.mtimeMs)}</span>
      </footer>
    </div>
  );
}
