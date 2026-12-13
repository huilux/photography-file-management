import { Check, CircleAlert, FileText, Paperclip } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type { BrowserFile, FileDescriptor } from '../../shared/contracts';
import { formatBytes } from '../lib/format';
import { Thumbnail } from './Thumbnail';

type Props = {
  file: FileDescriptor & Partial<Pick<BrowserFile, 'sidecars' | 'possibleSidecars' | 'sidecarStatus'>>;
  root: RefObject<HTMLDivElement | null>;
  checked?: boolean;
  comparison: number;
  captureStatus: string;
  detail?: ReactNode;
};

/** Keep the photograph clear. Only the two independent selection modes use its corners. */
export function BrowserThumbnail({ file, root, checked, comparison, captureStatus, detail }: Props) {
  const uncertain = file.sidecarStatus === 'incomplete';
  const candidates = file.possibleSidecars?.length ?? 0;
  const count = file.sidecars?.length ?? 0;
  const ownership = uncertain ? '归属未确认' : `${count}${candidates ? ` · 待确认 ${candidates}` : ''}`;
  const description = uncertain ? '附属文件归属未完整核对，请刷新目录'
    : `${count} 个唯一归属附属文件${candidates ? `，${candidates} 个归属待确认` : ''}`;
  return <>
    <div className="media-card__visual">
      {/* Every 132–260 px grid setting maps to the same 512 px cache bucket. */}
      {file.kind === 'other' || file.kind === 'sidecar' ? <FileText className="document-icon" size={28} aria-hidden="true" /> :
        <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs}
        size={512} alt={file.name} lazy root={root} />}
      {checked !== undefined && <span className={`browser-batch-check ${checked ? 'is-checked' : ''}`} aria-hidden="true">
        {checked && <Check size={16} />}
      </span>}
      {comparison > 0 && <span className="comparison-check" role="img" aria-label={`对比第 ${comparison} 张`}>{comparison}</span>}
    </div>
    <div className="media-card__caption">
      <strong className="end-ellipsis" title={file.name}><bdi dir="ltr">{file.name}</bdi></strong>
      {(uncertain || count > 0 || candidates > 0) && <span
        className={`sidecar-badge ${uncertain || candidates ? 'is-uncertain' : ''}`}
        role="img" title={description} aria-label={description}>
        <Paperclip size={13} aria-hidden="true" /><span>{ownership}</span>
        {(uncertain || candidates > 0) && <span className="sidecar-badge__short" aria-hidden="true">{!uncertain && count > 0 ? count : ''}?</span>}
      </span>}
      <span className="media-card__facts">
        <span className={`format-stamp format-stamp--${file.kind}`}>{file.extension || 'FILE'}</span>
        {captureStatus && <span className="capture-status" title={captureStatus}>
          <CircleAlert size={14} aria-hidden="true" /><span>{captureStatus}</span>
        </span>}
        {detail}
        <span className="media-card__size">{formatBytes(file.size)}</span>
      </span>
    </div>
  </>;
}
