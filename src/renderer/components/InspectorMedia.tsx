import { FileText, Maximize2 } from 'lucide-react';
import type { FileDescriptor } from '../../shared/contracts';
import { formatBytes, formatDate } from '../lib/format';
import { IconButton, Spinner } from './Ui';
import { Thumbnail } from './Thumbnail';

/** Paint the image and its caption from the same committed preview frame.
 * All file actions and selection rules stay in the owning workspace. */
export function InspectorMedia({ file, single, covered, waiting, status, onOpen }: {
  file: FileDescriptor;
  single: boolean;
  covered: boolean;
  waiting: boolean;
  status?: string;
  onOpen: (path: string) => void;
}) {
  const blocked = waiting || Boolean(status);
  const open = () => { if (!blocked && !covered) onOpen(file.path); };
  const generic = file.kind === 'other' || file.kind === 'sidecar';
  return <>
    {!single && <div className="media-inspector__preview" inert={blocked} onDoubleClick={open}>
      {covered ? null : status ? <Spinner label={status} /> : generic ? <FileText size={32} aria-hidden="true" /> :
        <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs}
          size={760} alt={file.name} progressive retryable />}
      <IconButton label="全窗口预览" data-inspector-open disabled={waiting} onClick={open}><Maximize2 size={16} /></IconButton>
    </div>}
    <div className="media-inspector__title">
      <span className={`format-stamp format-stamp--${file.kind}`}>{file.kind === 'raw' ? 'RAW · 内嵌预览' : file.extension || '无后缀'}</span>
      <strong className="end-ellipsis" title={file.name}><bdi dir="ltr">{file.name}</bdi></strong>
      <small>{formatBytes(file.size)} · {formatDate(file.mtimeMs)}</small>
    </div>
  </>;
}
