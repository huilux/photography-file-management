import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { Thumbnail } from './Thumbnail';
import { SingleFilePreview } from './SingleFilePreview';
import { IconButton } from './Ui';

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
  const initialIndex = Math.max(0, files.findIndex((file) => file.path === initialPath));
  const [index, setIndex] = useState(initialIndex);
  const file = files[index];

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('.open-with-overlay')) return;
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
      if (event.key === 'ArrowRight') {
        setIndex((value) => Math.min(files.length - 1, value + 1));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [files.length, onClose]);

  useEffect(() => { if (file) onSelect?.(file); }, [file, onSelect]);

  if (!file) return null;

  return (
    <div className="preview-overlay media-lightbox" role="dialog" aria-modal="true">
      <header className="preview-overlay__bar">
        <div>
          <span className="eyebrow">{file.kind === 'raw' ? 'RAW 内嵌预览' : '全窗口预览'}</span>
          <strong>{file.name}</strong>
        </div>
        <div className="preview-overlay__tools">
          <IconButton label="关闭预览" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </div>
      </header>
      <div className="media-lightbox__body unified-preview-body">
        <button
          className="lightbox-arrow lightbox-arrow--left"
          disabled={index === 0}
          onClick={() => setIndex((value) => Math.max(0, value - 1))}
          aria-label="上一张"
        >
          <ChevronLeft />
        </button>
        <SingleFilePreview key={file.path} file={file} />
        <button
          className="lightbox-arrow lightbox-arrow--right"
          disabled={index === files.length - 1}
          onClick={() => setIndex((value) => Math.min(files.length - 1, value + 1))}
          aria-label="下一张"
        >
          <ChevronRight />
        </button>
      </div>
      <div className="filmstrip" aria-label="当前筛选结果">
        {files.map((item, itemIndex) => (
          <button
            key={item.path}
            className={itemIndex === index ? 'is-active' : ''}
            onClick={() => setIndex(itemIndex)}
            title={item.name}
          >
            <Thumbnail path={item.path} kind={item.kind} size={160} alt="" />
            <span>{itemIndex + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
