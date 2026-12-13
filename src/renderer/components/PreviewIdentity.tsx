import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { formatBytes, formatDate } from '../lib/format';
import { IconButton } from './Ui';

export interface PreviewPosition {
  index: number;
  total: number;
  move: (amount: number) => void;
  displayPath?: string;
  details?: ReactNode;
}

/** Same controls and order for contact-sheet loupe, quick look and movie playback. */
export function PreviewIdentity({ file, position, embedded }: {
  file: FileDescriptor;
  position: PreviewPosition;
  embedded: boolean;
}) {
  const { index, total, move, displayPath = embedded ? file.name : file.path, details } = position;
  const prefix = displayPath.endsWith(file.name) ? displayPath.slice(0, -file.name.length) : '';
  return <div className="single-file-preview__bar-left">
    <div className="file-preview__navigation" role="group" aria-label={embedded ? '切换浏览文件' : '切换预览文件'}>
      <IconButton label="上一项" data-preview-step="previous" title="上一项（←）" disabled={index <= 0} onClick={() => move(-1)}>
        <ChevronLeft size={18} />
      </IconButton>
      <span className="file-preview__position" style={{ minWidth: `${String(total).length * 2 + 3}ch` }} tabIndex={-1} aria-live="polite">{index + 1} / {total}</span>
      <IconButton label="下一项" data-preview-step="next" title="下一项（→）" disabled={index >= total - 1} onClick={() => move(1)}>
        <ChevronRight size={18} />
      </IconButton>
    </div>
    <div className="file-preview__identity" title={file.path}>
      <code>
        {prefix && <span className="end-ellipsis"><bdi dir="ltr">{prefix}</bdi></span>}
        <strong className="end-ellipsis"><bdi dir="ltr">{file.name}</bdi></strong>
      </code>
      <span className="file-preview__stat">{formatBytes(file.size)}</span>
      {details}
      {!embedded && <span className="file-preview__stat">{formatDate(file.mtimeMs)}</span>}
    </div>
  </div>;
}
