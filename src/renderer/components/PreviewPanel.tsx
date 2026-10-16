import { PanelRightOpen, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { Thumbnail } from './Thumbnail';
import { MetadataInspector } from './MetadataInspector';
import { OpenWithDialog } from './OpenWithDialog';
import { PreviewFileActions } from './PreviewFileActions';
import { IconButton, Notice } from './Ui';
import { fileReadKey, fileWithMetadataInfo } from '../lib/metadata-file-info';
import { scaleForWheel, zoomAtPoint } from '../lib/preview-zoom';
import { OriginalImage } from './OriginalImage';
import { VideoPreview } from './VideoPreview';

const inspectorStorageKey = 'photography.preview.showInspector';
const legacyImportInspectorStorageKey = 'photography.importPreview.showInspector';
let inspectorVisibilityInMemory = false;

function initialInspectorVisibility(compact: boolean): boolean {
  if (!compact) return true;
  try {
    return (window.localStorage.getItem(inspectorStorageKey)
      ?? window.localStorage.getItem(legacyImportInspectorStorageKey)) === 'true';
  } catch {
    return inspectorVisibilityInMemory;
  }
}

export function PreviewPanel({
  label,
  file: sourceFile,
  metadata,
  metadataLoading,
  onRetryMetadata,
  view,
  onViewChange,
  externalInspector = false,
  compact = false,
  toolbar,
  onClose,
}: {
  label?: string;
  externalInspector?: boolean;
  compact?: boolean;
  toolbar?: ReactNode;
  onClose?: () => void;
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  metadataLoading?: boolean;
  onRetryMetadata?: () => void;
  view: CompareView;
  onViewChange: (updater: (current: CompareView) => CompareView) => void;
}) {
  const file = sourceFile ? fileWithMetadataInfo(sourceFile, metadata) : undefined;
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const viewChangeRef = useRef(onViewChange);
  viewChangeRef.current = onViewChange;
  const [chooseApplication, setChooseApplication] = useState(false);
  const [openError, setOpenError] = useState('');
  const [showInspector, setShowInspector] = useState(() => initialInspectorVisibility(compact));
  const quarterTurn = view.rotation % 180 !== 0;
  useEffect(() => {
    const canvas = canvasRef.current;
    dragOrigin.current = null;
    canvas?.classList.remove('is-dragging');
    if (!canvas || file?.kind === 'video') return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || !Number.isFinite(event.deltaY) || (event.target instanceof Element && event.target.closest('button, input, select, textarea, a, summary'))) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      viewChangeRef.current((current) => zoomAtPoint(current,
        scaleForWheel(current.scale, event.deltaY, event.deltaMode, rect.height || window.innerHeight),
        { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 }));
    };
    // React's delegated wheel listener is passive; a local listener can also stop browser page zoom.
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [file?.path, file?.kind]);
  const changeInspectorVisibility = (visible: boolean) => {
    setShowInspector(visible);
    if (!compact) return;
    inspectorVisibilityInMemory = visible;
    try {
      window.localStorage.setItem(inspectorStorageKey, String(visible));
    } catch {
      // Keep the choice for this session when persistent storage is unavailable.
    }
  };

  if (!file) {
    return (
      <div className="compare-preview__panel compare-preview__panel--missing">
        <X size={34} />
        <strong>{label} 缺少对应文件</strong>
        <span>当前磁盘上没有同名主体</span>
      </div>
    );
  }

  return (
    <div className={`compare-preview__panel ${!externalInspector && showInspector ? 'has-inspector' : ''} ${compact ? 'is-compact' : ''}`}>
      <div
        ref={canvasRef}
        tabIndex={-1}
        role="group"
        aria-label={`预览画布：${file.name}`}
        className={`compare-preview__canvas ${
          dragOrigin.current ? 'is-dragging' : ''
        }`}
        onPointerDown={(event) => {
          if (file.kind === 'video' || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.classList.add('is-dragging');
        }}
        onPointerMove={(event) => {
          if (!dragOrigin.current) return;
          const deltaX = event.clientX - dragOrigin.current.x;
          const deltaY = event.clientY - dragOrigin.current.y;
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          onViewChange((current) => ({
            ...current,
            offsetX: current.offsetX + deltaX,
            offsetY: current.offsetY + deltaY,
          }));
        }}
        onPointerUp={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
        }}
        onLostPointerCapture={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
        }}
        onDoubleClick={() => file.kind !== 'video' &&
          onViewChange((current) => ({
            ...current,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
          }))
        }
      >
        {file.kind === 'video' ? <VideoPreview key={fileReadKey(file)} file={file} /> : <div
          className={`compare-preview__media compare-preview__media--${view.mode} ${quarterTurn ? 'is-quarter-turn' : ''}`}
          style={{
            transform: quarterTurn
              ? `translate3d(calc(-50% + ${view.offsetX}px), calc(-50% + ${view.offsetY}px), 0) rotate(${view.rotation}deg) scale(${view.scale})`
              : `translate3d(${view.offsetX}px, ${view.offsetY}px, 0) rotate(${view.rotation}deg) scale(${view.scale})`,
          }}
        >
          {view.mode === 'actual' && file.kind === 'image' ? <OriginalImage key={fileReadKey(file)} file={file} onReturnToFit={() => { canvasRef.current?.focus(); onViewChange(current => ({ ...initialCompareView('fit'), rotation: current.rotation })); }} /> : <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={2048} alt={file.name} retryable />}
        </div>}
        {file.kind !== 'video' ? <span className="compare-preview__zoom-readout">
          {view.mode === 'fit' ? '适应' : file.kind === 'raw' ? 'RAW 内嵌预览' : '原图'} · {Math.round(view.scale * 100)}%{view.rotation ? ` · ${view.rotation}°` : ''}
        </span> : null}
      </div>
      <div className="compare-preview__caption">
        {toolbar ?? <div>
          <span className="eyebrow">{label ? `目录 ${label}` : file.kind === 'video' ? '视频海报帧 · 不自动播放' : file.kind === 'raw' ? 'RAW 内嵌预览' : '图片预览'}</span>
          <strong>{file.name}</strong>
          <small title={file.path}>{file.path}</small>
        </div>}
        {!externalInspector && (compact || !showInspector) ? (
          <div className="compare-preview__view-actions">
            <IconButton
              label={showInspector ? '收起元数据' : '显示元数据'}
              aria-pressed={showInspector}
              onClick={() => changeInspectorVisibility(!showInspector)}
            ><PanelRightOpen size={17} /></IconButton>
          </div>
        ) : null}
        <PreviewFileActions path={file.path} onError={setOpenError} onChooseApplication={() => setChooseApplication(true)} />
        {onClose ? <IconButton label="关闭快速预览" onClick={onClose}><X size={19} /></IconButton> : null}
      </div>
      {openError ? <div className="preview-open-error" role="alert"><Notice tone="danger">{openError}</Notice></div> : null}
      {!externalInspector && showInspector ? <MetadataInspector file={file} metadata={metadata} loading={metadataLoading} onRetry={onRetryMetadata} onClose={() => changeInspectorVisibility(false)} /> : null}
      {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
    </div>
  );
}

export interface CompareView {
  mode: 'fit' | 'actual';
  scale: number;
  offsetX: number;
  offsetY: number;
  rotation: 0 | 90 | 180 | 270;
}

export function initialCompareView(mode: CompareView['mode'] = 'fit'): CompareView {
  return {
    mode,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
  };
}
