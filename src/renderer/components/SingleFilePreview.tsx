import { PanelRightOpen, RotateCw, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { useFileMetadata } from '../lib/use-file-metadata';
import { fileReadKey } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys, zoomPreview } from '../lib/preview-shortcuts';
import { zoomAtPoint } from '../lib/preview-zoom';
import {
  PreviewPanel,
  initialCompareView,
  initialInspectorVisibility,
  persistInspectorVisibility,
} from './PreviewPanel';
import { PreviewFileActions } from './PreviewFileActions';
import { OpenWithDialog } from './OpenWithDialog';
import { Button, IconButton, Notice } from './Ui';
import { isTopViewer } from './ViewerDialog';
import type { MetadataViewMode } from './MetadataFields';

/** Shared single-bar viewing surface reused by modals and embedded browser loupe. */
export function SingleFilePreview({
  file,
  compact = false,
  externalInspector = false,
  externalMetadata,
  externalMetadataLoading,
  onRetryExternalMetadata,
  headerLeft,
  headerActions,
  onRequestTrash,
  trashTitle,
  trashDisabled = false,
  onClose,
  closeTitle,
  onMetadataRead,
  metadataMode,
  onMetadataModeChange,
}: {
  file: FileDescriptor;
  compact?: boolean;
  externalInspector?: boolean;
  externalMetadata?: MediaMetadata | null;
  externalMetadataLoading?: boolean;
  onRetryExternalMetadata?: () => void;
  headerLeft?: ReactNode;
  headerActions?: ReactNode;
  onRequestTrash?: () => void;
  trashTitle?: string;
  trashDisabled?: boolean;
  onClose?: () => void;
  closeTitle?: string;
  onMetadataRead?: (metadata: MediaMetadata) => void;
  metadataMode?: MetadataViewMode;
  onMetadataModeChange?: (mode: MetadataViewMode) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const inspectorToggleRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(initialCompareView);
  const [showInspector, setShowInspector] = useState(() => initialInspectorVisibility(compact));
  const [chooseApplication, setChooseApplication] = useState(false);
  const [openError, setOpenError] = useState('');
  const useExternal = externalMetadata !== undefined;
  const loaded = useFileMetadata(useExternal ? undefined : file.path, onMetadataRead, fileReadKey(file));
  const metadata = useExternal ? externalMetadata : loaded.metadata;
  const metadataLoading = useExternal ? Boolean(externalMetadataLoading) : loaded.loading;
  const retryMetadata = useExternal ? onRetryExternalMetadata : loaded.retry;

  useEffect(() => {
    setChooseApplication(false);
    setOpenError('');
  }, [file.path]);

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

  const restoreInspectorToggleFocus = useCallback(() => {
    inspectorToggleRef.current?.querySelector('button')?.focus();
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (file.kind === 'video' || document.querySelector('.open-with-overlay') || modifiedShortcut(event) || ownsPreviewKeys(event.target)) return;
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
  }, [compact, file.kind]);

  return (
    <section ref={sectionRef} className={`single-file-preview ${compact ? 'single-file-preview--compact' : ''}`} aria-label="文件预览">
      <header className="single-file-preview__bar">
        <div className="single-file-preview__bar-left">{headerLeft}</div>
        <div className="single-file-preview__controls">
          {file.kind !== 'video' ? (
            <div className="single-file-preview__zoom-controls">
              <Button
                tone="quiet"
                aria-pressed={view.mode === 'actual'}
                title={isZoomed ? '适应窗口（快捷键 0 / 双击）' : file.kind === 'raw' ? 'RAW 内嵌图 100%（快捷键 1 / 双击）' : '原文件 100% 尺寸（快捷键 1 / 双击）'}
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
          ) : null}
          {!externalInspector ? (
            <div ref={inspectorToggleRef} className="compare-preview__view-actions">
              <IconButton
                label={showInspector ? '收起元数据' : '显示元数据'}
                aria-pressed={showInspector}
                onClick={() => changeInspector(!showInspector)}
              >
                <PanelRightOpen size={17} />
              </IconButton>
            </div>
          ) : null}
          {headerActions}
          <PreviewFileActions path={file.path} onError={setOpenError} onChooseApplication={() => setChooseApplication(true)} />
          {onRequestTrash ? (
            <IconButton label="移入回收站" title={trashTitle} disabled={trashDisabled} onClick={onRequestTrash}>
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
      <PreviewPanel
        file={file}
        metadata={metadata}
        metadataLoading={metadataLoading}
        onRetryMetadata={retryMetadata}
        view={view}
        onViewChange={setView}
        compact={compact}
        hideCaption
        externalInspector={externalInspector}
        showInspector={showInspector}
        onShowInspectorChange={changeInspector}
        onCloseInspectorFocus={restoreInspectorToggleFocus}
        metadataMode={metadataMode}
        onMetadataModeChange={onMetadataModeChange}
      />
      {openError ? <div className="preview-open-error" role="alert"><Notice tone="danger">{openError}</Notice></div> : null}
      {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
    </section>
  );
}
