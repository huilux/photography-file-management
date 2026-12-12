import { PanelRight, RotateCw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { usePreviewFrame } from '../lib/use-preview-frame';
import { useFileMetadata } from '../lib/use-file-metadata';
import { descriptorMetadata, fileReadKey, fileWithMetadataInfo } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys, zoomPreview } from '../lib/preview-shortcuts';
import { zoomAtPoint } from '../lib/preview-zoom';
import {
  PreviewPanel,
  initialCompareView,
  initialInspectorVisibility,
  persistInspectorVisibility,
} from './PreviewPanel';
import { PreviewIdentity, type PreviewPosition } from './PreviewIdentity';
import { MetadataInspector } from './MetadataInspector';
import { PreviewFileActions } from './PreviewFileActions';
import { OpenWithDialog } from './OpenWithDialog';
import { Button, IconButton, Notice } from './Ui';
import { isTopViewer } from './ViewerDialog';
import type { MetadataViewMode } from './MetadataFields';

/** Shared single-bar viewing surface reused by modals and embedded browser loupe. */
export function SingleFilePreview({
  file: requested,
  compact = false,
  externalInspector = false,
  externalMetadata,
  externalMetadataLoading,
  onRetryExternalMetadata,
  position,
  pending = false,
  progressName,
  suspended = false,
  covered = false,
  headerActions,
  onRequestTrash,
  trashTitle,
  trashDisabled = false,
  onClose,
  closeTitle,
  onMetadataRead,
}: {
  file: FileDescriptor;
  compact?: boolean;
  externalInspector?: boolean;
  externalMetadata?: MediaMetadata | null;
  externalMetadataLoading?: boolean;
  onRetryExternalMetadata?: () => void;
  position?: PreviewPosition;
  pending?: boolean;
  progressName?: string;
  suspended?: boolean;
  covered?: boolean;
  headerActions?: ReactNode;
  onRequestTrash?: () => void;
  trashTitle?: string;
  trashDisabled?: boolean;
  onClose?: () => void;
  closeTitle?: string;
  onMetadataRead?: (metadata: MediaMetadata) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [displayedPath, setDisplayedPath] = useState(requested.path);
  const [view, setView] = useState(initialCompareView);
  const [showInspector, setShowInspector] = useState(() => initialInspectorVisibility(compact));
  const [chooseApplication, setChooseApplication] = useState(false);
  const [openError, setOpenError] = useState('');
  const [metadataMode, setMetadataMode] = useState<MetadataViewMode>('summary');
  const useExternal = externalMetadata !== undefined;
  const hasPreview = ['image', 'raw', 'video'].includes(requested.kind);
  const loaded = useFileMetadata(useExternal || !hasPreview || suspended || covered ? undefined : requested.path, onMetadataRead, fileReadKey(requested));
  const requestedMetadata = useExternal ? externalMetadata : hasPreview ? loaded.metadata : descriptorMetadata(requested);
  const { frame, waiting, showProgress } = usePreviewFrame({
    file: fileWithMetadataInfo(requested, requestedMetadata),
    metadata: requestedMetadata,
    displayPath: position?.displayPath,
    details: position?.details,
  }, suspended || covered || externalInspector ? null : 2048);
  const { file, metadata } = frame;
  const switching = waiting || pending;
  const picture = file.kind === 'image' || file.kind === 'raw';
  const media = picture || file.kind === 'video';
  const metadataLoading = switching || (useExternal ? Boolean(externalMetadataLoading) : loaded.loading);
  const retryMetadata = useExternal ? onRetryExternalMetadata : loaded.retry;

  // Reset only file-specific state before paint. Keep the viewer, inspector
  // and toolbar mounted so navigating doesn't destroy focus or field layout.
  if (displayedPath !== file.path) {
    setDisplayedPath(file.path);
    setView(initialCompareView());
    setChooseApplication(false);
    setOpenError('');
  }

  const rotate = (degrees: 90 | -90) => setView((current) => ({
    ...current,
    rotation: ((current.rotation + degrees + 360) % 360) as typeof current.rotation,
  }));

  const isZoomed = view.mode === 'actual' || Math.abs(view.scale - 1) > 0.001;
  const toggleFitActual = () => setView((current) => ({
    ...initialCompareView(current.mode === 'actual' || Math.abs(current.scale - 1) > 0.001 ? 'fit' : 'actual'),
    rotation: current.rotation,
  }));

  const changeInspector = (visible: boolean) => {
    setShowInspector(visible);
    if (compact) persistInspectorVisibility(visible);
  };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!picture || suspended || covered || switching || document.querySelector('.open-with-overlay') || modifiedShortcut(event) || ownsPreviewKeys(event.target)) return;
      const dialog = sectionRef.current?.closest<HTMLElement>('[role="dialog"][aria-modal="true"]');
      if (dialog) {
        if (!isTopViewer(dialog)) return;
      } else if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      if (['0', '1', '+', '=', '-'].includes(event.key) || event.key.toLowerCase() === 'r') event.preventDefault();
      if (event.key === '0') setView((current) => ({ ...initialCompareView('fit'), rotation: current.rotation }));
      if (event.key === '1') setView((current) => ({ ...initialCompareView('actual'), rotation: current.rotation }));
      if (event.key === '+' || event.key === '=') setView((current) => zoomAtPoint(current, zoomPreview(current.scale, 1)));
      if (event.key === '-') setView((current) => zoomAtPoint(current, zoomPreview(current.scale, -1)));
      if (event.key.toLowerCase() === 'r') rotate(event.shiftKey ? -90 : 90);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [picture, suspended, covered, switching]);

  // A full-window preview owns decoding and playback while covering the loupe.
  if (covered) return null;

  const zoomControls = picture && !suspended ? (
    <div className="single-file-preview__zoom-controls" inert={switching}>
      <Button
        tone="quiet"
        aria-pressed={view.mode === 'actual'}
        title={isZoomed ? '适应窗口（快捷键 0 / 双击）' : file.kind === 'raw' ? 'RAW 内嵌预览 · 缓存图 100%（1 / 双击）' : '原文件 100% 尺寸（快捷键 1 / 双击）'}
        onClick={toggleFitActual}
      >
        {isZoomed ? '适应窗口' : '100%'}
      </Button>
      <IconButton
        label="顺时针旋转 90°"
        title="顺时针旋转 90°（R，Shift+R 逆时针）"
        onClick={() => rotate(90)}
      >
        <RotateCw size={17} />
      </IconButton>
    </div>
  ) : null;

  return (
    <section ref={sectionRef} className={`single-file-preview ${compact ? 'single-file-preview--compact' : ''} ${media ? '' : 'file-preview__generic-layout'}`} aria-label="文件预览" data-frame-pending={switching || undefined} aria-busy={switching || undefined}>
      <header className={`single-file-preview__bar${media ? '' : ' file-preview__generic-bar'}`}>
        {position && <PreviewIdentity position={{ ...position, displayPath: frame.displayPath, details: frame.details }} embedded={externalInspector} file={file} />}
        <div className="single-file-preview__controls">
          {!externalInspector && !suspended ? (
            <div className="compare-preview__view-actions">
              <IconButton
                label={showInspector ? '收起元数据' : '显示元数据'}
                aria-pressed={showInspector}
                onClick={() => changeInspector(!showInspector)}
              >
                <PanelRight size={17} />
              </IconButton>
            </div>
          ) : null}
          {headerActions}
          {!suspended && <PreviewFileActions disabled={switching} path={file.path} onError={setOpenError} onChooseApplication={() => setChooseApplication(true)} />}
          {onRequestTrash ? (
            <IconButton label="移入回收站" title={trashTitle} disabled={switching || suspended || trashDisabled} onClick={onRequestTrash}>
              <Trash2 size={17} />
            </IconButton>
          ) : null}
          {onClose ? (
            <IconButton label="关闭快速预览" title={closeTitle} onClick={onClose}>
              <X size={19} />
            </IconButton>
          ) : null}
        </div>
      </header>
      {suspended ? <div className="inline-empty" role="status">正在移入回收站…</div>
        : <PreviewPanel
        file={file}
        metadata={metadata}
        metadataLoading={metadataLoading}
        view={view}
        onViewChange={setView}
        compact={compact}
        hideCaption
        switching={switching}
        progressName={showProgress ? requested.name : progressName}
        viewActions={zoomControls}
        inspector={!externalInspector && showInspector ? (
          <MetadataInspector file={file} captioned={Boolean(position)} metadata={metadata} loading={metadataLoading} onRetry={media ? retryMetadata : undefined}
            mode={metadataMode} onModeChange={setMetadataMode} />
        ) : null}
      />}
      {openError ? <div className="preview-open-error" role="alert"><Notice tone="danger">{openError}</Notice></div> : null}
      {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
    </section>
  );
}
