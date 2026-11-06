import { useState, type ReactNode } from 'react';
import { PanelRightClose } from 'lucide-react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { IconButton } from './Ui';
import { MetadataReadWarning } from './MetadataReadWarning';
import { MetadataRefreshButton } from './MetadataRefreshButton';
import { formatBytes } from '../lib/format';
import { fileWithMetadataInfo } from '../lib/metadata-file-info';
import { MetadataFields, type MetadataViewMode } from './MetadataFields';
import { ExposureSummary, exposureFields } from './ExposureSummary';

export function MetadataInspector({ file: sourceFile, metadata, onClose, onRetry, loading, children, mode: controlledMode, onModeChange }: {
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  onClose: () => void;
  onRetry?: () => void;
  loading?: boolean;
  children?: ReactNode;
  mode?: MetadataViewMode;
  onModeChange?: (mode: MetadataViewMode) => void;
}) {
  const file = sourceFile ? fileWithMetadataInfo(sourceFile, metadata) : undefined;
  const [localMode, setLocalMode] = useState<MetadataViewMode>('summary');
  const mode = controlledMode ?? localMode;
  const setMode = (next: MetadataViewMode) => { setLocalMode(next); onModeChange?.(next); };
  return <aside className="preview-inspector" aria-label="元数据">
    <header className="preview-inspector__header"><h2>文件信息</h2><div className="preview-inspector__tools">
      {file && onRetry ? <MetadataRefreshButton onRefresh={onRetry} loading={loading} /> : null}
      <IconButton label="收起元数据" onClick={onClose}><PanelRightClose size={18} /></IconButton>
    </div></header>
    {children}
    <div className="preview-inspector__scroll">
      {file ? <>
        <div className="preview-inspector__file"><strong>{file.name}</strong><span>{file.extension || '无后缀'} · {formatBytes(file.size)}</span><small>{file.path}</small></div>
        {!metadata ? <p role="status">正在读取元数据…</p> : null}
        {metadata?.warning ? <MetadataReadWarning warning={metadata.warning} onRetry={onRetry} loading={loading} /> : null}
        {metadata ? <>
          {file.kind !== 'video' ? <ExposureSummary metadata={metadata} /> : null}
          <div className="tab-switch preview-inspector__tabs" role="group" aria-label="元数据显示方式">
            <button type="button" aria-label="概要" aria-pressed={mode === 'summary'} className={mode === 'summary' ? 'is-active' : ''} onClick={() => setMode('summary')}>概要</button>
            <button type="button" aria-label="全部元数据" aria-pressed={mode === 'all'} className={mode === 'all' ? 'is-active' : ''} onClick={() => setMode('all')}>全部元数据</button>
          </div>
          <MetadataFields key={file.path} fields={mode === 'summary' ? metadata.summary.filter(field => !exposureFields(metadata).includes(field)) : metadata.fields} mode={mode} />
        </> : null}
      </> : <p>此侧没有对应文件</p>}
    </div>
  </aside>;
}
