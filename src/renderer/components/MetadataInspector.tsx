import { useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { MetadataReadWarning } from './MetadataReadWarning';
import { MetadataRefreshButton } from './MetadataRefreshButton';
import { formatBytes } from '../lib/format';
import { fileWithMetadataInfo } from '../lib/metadata-file-info';
import { MetadataFields, type MetadataViewMode } from './MetadataFields';
import { ExposureSummary, exposureFields } from './ExposureSummary';

interface MetadataProps {
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  onRetry?: () => void;
  loading?: boolean;
  children?: ReactNode;
  captioned?: boolean;
  mode?: MetadataViewMode;
  onModeChange?: (mode: MetadataViewMode) => void;
}

/** The controls and field grid survive file changes. Values belong to the current observation only. */
export function MetadataDetails({ file, metadata, onRetry, loading, mode: controlledMode, onModeChange, embedded = false }: MetadataProps & { embedded?: boolean }) {
  const [localMode, setLocalMode] = useState<MetadataViewMode>('summary');
  const mode = controlledMode ?? localMode;
  const summary = mode === 'summary';
  const excluded = metadata && summary ? exposureFields(metadata) : [];
  const fields = metadata ? (summary ? metadata.summary.filter(item => !excluded.includes(item)) : metadata.fields) : [];
  // Put technical video data first, keeping every original field in the full view.
  if (summary && file?.kind === 'video') fields.sort((a, b) => Number(a.group === '文件') - Number(b.group === '文件'));
  return <>
    <div className={embedded ? 'media-inspector__metadata-toolbar' : 'preview-inspector__tabs'}>
      <div className="tab-switch" role="group" aria-label="元数据显示方式">
        {(['summary', 'all'] as const).map(option => (
          <button type="button" key={option} aria-pressed={mode === option} className={mode === option ? 'is-active' : ''}
            aria-label={option === 'summary' ? '概要' : '全部元数据'}
            onClick={() => { setLocalMode(option); onModeChange?.(option); }}>
            {option === 'summary' ? '概要' : '全部元数据'}
          </button>
        ))}
      </div>
      {file && onRetry && <MetadataRefreshButton onRefresh={onRetry} loading={loading} />}
    </div>
    {file && file.kind !== 'video' && <ExposureSummary metadata={metadata} pending={!metadata} />}
    <div className={embedded ? 'media-inspector__metadata' : 'preview-inspector__metadata'} aria-busy={loading || undefined}>
      {metadata?.warning && <MetadataReadWarning warning={metadata.warning} onRetry={onRetry} loading={loading} />}
      <MetadataFields fields={fields} mode={mode} filePath={file?.path} pending={!metadata && Boolean(file)} />
    </div>
  </>;
}

export function MetadataInspector({ file: sourceFile, children, captioned, ...props }: MetadataProps) {
  const file = sourceFile ? fileWithMetadataInfo(sourceFile, props.metadata) : undefined;
  // The loupe already names the current file. Comparison panels still need
  // a source label, and failed/partial reads may not contain file attributes.
  const showIdentity = !captioned || (props.metadata && !props.metadata.summary.some(field => field.group === '文件'));
  return <aside className="preview-inspector" aria-label="元数据">
    {children}
    <div className="preview-inspector__scroll">
      {file ? <>
        {showIdentity && <div className="preview-inspector__file">
          <strong className="end-ellipsis" title={file.name}><bdi dir="ltr">{file.name}</bdi></strong>
          <span>{file.extension || '无后缀'} · {formatBytes(file.size)}</span>
          <small title={file.path}>{file.path}</small>
        </div>}
        <MetadataDetails file={file} {...props} />
      </> : <p>此侧没有对应文件</p>}
    </div>
  </aside>;
}
