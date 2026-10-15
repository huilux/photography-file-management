import type { ReactNode } from 'react';
import { PanelRightClose } from 'lucide-react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { IconButton } from './Ui';
import { MetadataReadWarning } from './MetadataReadWarning';
import { MetadataRefreshButton } from './MetadataRefreshButton';
import { formatBytes } from '../lib/format';
import { fileWithMetadataInfo } from '../lib/metadata-file-info';

export function MetadataInspector({ file: sourceFile, metadata, onClose, onRetry, loading, children }: {
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  onClose: () => void;
  onRetry?: () => void;
  loading?: boolean;
  children?: ReactNode;
}) {
  const file = sourceFile ? fileWithMetadataInfo(sourceFile, metadata) : undefined;
  return <aside className="preview-inspector" aria-label="元数据">
    <header className="preview-inspector__header"><strong>文件信息</strong><div className="preview-inspector__tools">
      {file && onRetry ? <MetadataRefreshButton onRefresh={onRetry} loading={loading} /> : null}
      <IconButton label="收起元数据" onClick={onClose}><PanelRightClose size={18} /></IconButton>
    </div></header>
    {children}
    <div className="preview-inspector__scroll">
      {file ? <>
        <div className="preview-inspector__file"><strong>{file.name}</strong><span>{file.extension || '无后缀'} · {formatBytes(file.size)}</span><small>{file.path}</small></div>
        {!metadata ? <p role="status">正在读取元数据…</p> : null}
        {metadata?.warning ? <MetadataReadWarning warning={metadata.warning} onRetry={onRetry} loading={loading} /> : null}
        <div className="compare-preview__metadata">
          {(metadata?.summary ?? []).map((field, index) => <div key={`${field.group}:${field.label}:${index}`}><span>{field.label}</span><strong title={field.value}>{field.value}</strong></div>)}
        </div>
        {metadata?.fields.length ? <details><summary>全部元数据（{metadata.fields.length} 项）</summary><div className="compare-preview__metadata">
          {metadata.fields.map((field, index) => <div key={`${field.group}:${field.label}:${index}`}><span>{field.label}</span><strong>{field.value}</strong></div>)}
        </div></details> : null}
        {metadata && !metadata.warning && !metadata.summary.length && !metadata.fields.length ? <p>没有额外的媒体元数据</p> : null}
      </> : <p>此侧没有对应文件</p>}
    </div>
  </aside>;
}
