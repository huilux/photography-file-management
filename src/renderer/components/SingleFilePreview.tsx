import { Maximize2, RotateCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { useFileMetadata } from '../lib/use-file-metadata';
import { fileReadKey } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys, zoomPreview } from '../lib/preview-shortcuts';
import { zoomAtPoint } from '../lib/preview-zoom';
import { PreviewPanel, initialCompareView } from './PreviewPanel';
import { Button, IconButton } from './Ui';
import type { MetadataViewMode } from './MetadataFields';

/** Shared viewing and file actions for browsing and import; keyed by path by callers. */
export function SingleFilePreview({
  file,
  compact = false,
  toolbarInfo,
  onClose,
  onMetadataRead,
  metadataMode,
  onMetadataModeChange,
}: {
  file: FileDescriptor;
  compact?: boolean;
  toolbarInfo?: ReactNode;
  onClose?: () => void;
  onMetadataRead?: (metadata: MediaMetadata) => void;
  metadataMode?: MetadataViewMode;
  onMetadataModeChange?: (mode: MetadataViewMode) => void;
}) {
  const [view, setView] = useState(initialCompareView);
  const { metadata, loading: metadataLoading, retry: retryMetadata } = useFileMetadata(file.path, onMetadataRead, fileReadKey(file));
  const rotate = (degrees: 90 | -90) => setView((current) => ({
    ...current,
    rotation: ((current.rotation + degrees + 360) % 360) as typeof current.rotation,
  }));
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (file.kind === 'video' || document.querySelector('.open-with-overlay') || modifiedShortcut(event) || ownsPreviewKeys(event.target)) return;
      if (['0', '1', '+', '=', '-'].includes(event.key) || (compact && event.key.toLowerCase() === 'r')) event.preventDefault();
      if (event.key === '0') setView((current) => ({ ...initialCompareView('fit'), rotation: current.rotation }));
      if (event.key === '1') setView((current) => ({ ...initialCompareView('actual'), rotation: current.rotation }));
      if (event.key === '+' || event.key === '=') setView((current) => zoomAtPoint(current, zoomPreview(current.scale, 1)));
      if (event.key === '-') setView((current) => zoomAtPoint(current, zoomPreview(current.scale, -1)));
      if (compact && event.key.toLowerCase() === 'r') rotate(event.shiftKey ? -90 : 90);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [compact, file.kind]);
  const zoomControls = <div className="single-file-preview__zoom-controls">
    <Button tone="quiet" aria-pressed={view.mode === 'fit'} title="快捷键 0" onClick={() => setView((current) => ({ ...initialCompareView('fit'), rotation: current.rotation }))}><Maximize2 size={16} />适应窗口</Button>
      <Button tone="quiet" aria-pressed={view.mode === 'actual'} title={file.kind === 'raw' ? 'RAW 内嵌图原始尺寸（快捷键 1）' : '原文件像素尺寸（快捷键 1）'} onClick={() => setView((current) => ({ ...initialCompareView('actual'), rotation: current.rotation }))}>100%</Button>
      <IconButton label="缩小" title="缩小（−）" disabled={view.scale <= 0.25} onClick={() => setView((current) => zoomAtPoint(current, zoomPreview(current.scale, -1)))}><ZoomOut size={17} /></IconButton>
      <IconButton label="放大" title="放大（+）" disabled={view.scale >= 8} onClick={() => setView((current) => zoomAtPoint(current, zoomPreview(current.scale, 1)))}><ZoomIn size={17} /></IconButton>
    {compact ? <>
      <IconButton label="逆时针旋转 90°" title="逆时针旋转 90°（Shift+R）" onClick={() => rotate(-90)}><RotateCcw size={17} /></IconButton>
      <IconButton label="顺时针旋转 90°" title="顺时针旋转 90°（R）" onClick={() => rotate(90)}><RotateCw size={17} /></IconButton>
    </> : null}
  </div>;
  return <section className={`single-file-preview ${compact ? 'single-file-preview--compact' : ''}`} aria-label="文件预览">
    {!compact && file.kind !== 'video' ? <div className="single-file-preview__tools">
      {zoomControls}
      <span>滚轮缩放 · 拖动平移 · 双击切换适应/100%</span>
    </div> : null}
    <PreviewPanel
      file={file}
      metadata={metadata}
      metadataLoading={metadataLoading}
      onRetryMetadata={retryMetadata}
      view={view}
      onViewChange={setView}
      compact={compact}
      toolbar={compact ? <>{toolbarInfo}{file.kind !== 'video' ? zoomControls : null}</> : undefined}
      onClose={onClose}
      metadataMode={metadataMode}
      onMetadataModeChange={onMetadataModeChange}
    />
  </section>;
}
