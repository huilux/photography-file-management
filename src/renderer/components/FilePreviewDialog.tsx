import { ChevronLeft, ChevronRight, File, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { formatBytes, formatDate } from '../lib/format';
import { SingleFilePreview } from './SingleFilePreview';
import { OpenWithDialog } from './OpenWithDialog';
import { PreviewFileActions } from './PreviewFileActions';
import { IconButton, Notice } from './Ui';
import { fileReadKey, fileWithMetadataInfo } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys, previewCloseKey } from '../lib/preview-shortcuts';
import { useKeyboardMode, useNavigationKey, useTrashKey } from '../lib/keyboard-mode';
import { isTopViewer } from './ViewerDialog';
import type { MetadataViewMode } from './MetadataFields';

/** The single-file preview shell shared by import, browsing, classification, and duplicate results. */
export function FilePreviewDialog({
  file,
  index,
  total,
  onMove,
  onClose,
  displayPath = file.path,
  details,
  toolbarAction,
  footer,
  onMetadataRead,
  onRequestTrash,
  suspended = false,
}: {
  file: FileDescriptor;
  index: number;
  total: number;
  onMove: (amount: number) => void;
  onClose: () => void;
  displayPath?: string;
  details?: ReactNode;
  toolbarAction?: ReactNode;
  footer?: ReactNode;
  onMetadataRead?: (metadata: MediaMetadata) => void;
  onRequestTrash?: () => void;
  suspended?: boolean;
}) {
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const trashKey = useTrashKey(Boolean(onRequestTrash) && !suspended);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const navigationFocus = useRef<string | undefined>(undefined);
  const openerRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const [chooseApplication, setChooseApplication] = useState(false);
  const [metadataMode, setMetadataMode] = useState<MetadataViewMode>('summary');
  const [openError, setOpenError] = useState('');
  const [observation, setObservation] = useState<{ key: string; metadata: MediaMetadata } | null>(null);
  const readKey = fileReadKey(file);
  const observedFile = observation?.key === readKey ? fileWithMetadataInfo(file, observation.metadata) : file;
  const receiveMetadata = (metadata: MediaMetadata) => {
    if (metadata.fileInfo) setObservation({ key: readKey, metadata });
    onMetadataRead?.(metadata);
  };
  const canPreview = ['image', 'raw', 'video'].includes(file.kind);
  const focusBoundary = (last: boolean) => {
    const controls = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, video[controls], [tabindex]:not([tabindex="-1"]):not([data-preview-focus-guard])',
    ) ?? [])];
    (last ? controls.at(-1) : controls[0])?.focus();
  };

  useEffect(() => {
    setChooseApplication(false);
    setOpenError('');
  }, [file.path]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!isTopViewer(dialogRef.current)) return;
      if (trashKey(event)) { onRequestTrash?.(); return; }
      const blocked = modifiedShortcut(event);
      const key = navigationKey(event);
      if (blocked) return;
      if (previewCloseKey(event, keyboardMode) && !document.fullscreenElement) { event.preventDefault(); onClose(); return; }
      if (!ownsPreviewKeys(event.target)) {
        if (key === 'ArrowLeft' || (keyboardMode === 'vim' && key === 'ArrowUp')) { event.preventDefault(); onMove(-1); }
        if (key === 'ArrowRight' || (keyboardMode === 'vim' && key === 'ArrowDown')) { event.preventDefault(); onMove(1); }
        if (keyboardMode === 'vim' && key === 'Home') { event.preventDefault(); onMove(-index); }
        if (keyboardMode === 'vim' && key === 'End') { event.preventDefault(); onMove(total - 1 - index); }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, onMove, index, total, keyboardMode, navigationKey, trashKey, onRequestTrash]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const background: Array<{ element: HTMLElement; inert: boolean; ariaHidden: string | null }> = [];
    let branch: HTMLElement = dialog;
    while (branch.parentElement) {
      const parent = branch.parentElement;
      for (const sibling of parent.children) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        background.push({
          element: sibling,
          inert: sibling.inert === true,
          ariaHidden: sibling.getAttribute('aria-hidden'),
        });
        sibling.inert = true;
        sibling.setAttribute('aria-hidden', 'true');
      }
      if (parent === document.body) break;
      branch = parent;
    }
    dialog.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')?.focus();
    return () => {
      for (const item of background) {
        item.element.inert = item.inert;
        if (item.ariaHidden === null) item.element.removeAttribute('aria-hidden');
        else item.element.setAttribute('aria-hidden', item.ariaHidden);
      }
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.contains(document.activeElement) || !isTopViewer(dialog)) return;
    // Remounting the viewer resets the zoom and rotation. Keep the operator on the
    // same arrow, or on the position at an endpoint where that arrow is disabled.
    const direction = navigationFocus.current;
    const target = direction
      ? dialog.querySelector<HTMLElement>(`[data-preview-step="${direction}"]:enabled`)
        ?? dialog.querySelector<HTMLElement>('.file-preview__position')
      : dialog.querySelector<HTMLElement>('[aria-label="关闭快速预览"]');
    target?.focus();
  }, [file.path]);

  const navigation = <div className="file-preview__navigation" role="group" aria-label="切换预览文件">
    <IconButton label="上一项" data-preview-step="previous" title="上一项（←）" disabled={index === 0} onClick={() => onMove(-1)}>
      <ChevronLeft size={19} />
    </IconButton>
    <span className="file-preview__position" tabIndex={-1} aria-live="polite">{index + 1} / {total}</span>
    <IconButton label="下一项" data-preview-step="next" title="下一项（→）" disabled={index === total - 1} onClick={() => onMove(1)}>
      <ChevronRight size={19} />
    </IconButton>
  </div>;
  const prefix = displayPath.endsWith(file.name)
    ? displayPath.slice(0, -file.name.length)
    : '';
  const identity = <div className="file-preview__identity" title={displayPath}>
    <code>{prefix ? <span>{prefix}</span> : null}<strong>{file.name}</strong></code>
    <span className="file-preview__stat">{formatBytes(observedFile.size)}</span>
    {details}
    <span className="file-preview__stat">{formatDate(observedFile.mtimeMs)}</span>
  </div>;
  const headerLeft = <>{navigation}{identity}</>;
  const trashTitle = keyboardMode === 'vim' ? '移入回收站（Delete / dd）' : '移入回收站（Delete）';
  const closeTitle = keyboardMode === 'vim' ? '关闭预览（q / Esc）' : '关闭预览（Esc）';

  return <div ref={dialogRef} className={`file-preview-dialog file-preview-dialog--unified ${footer ? 'has-footer' : ''}`} role="dialog" aria-modal="true" aria-label="快速预览"
    onFocusCapture={event => { navigationFocus.current = event.target.dataset.previewStep; }}>
    <span tabIndex={0} aria-hidden="true" data-preview-focus-guard="start" onFocus={() => focusBoundary(true)} />
    <div className="file-preview-dialog__body">
      {!suspended && canPreview ? (
        <SingleFilePreview
          key={file.path}
          file={file}
          compact
          headerLeft={headerLeft}
          headerActions={toolbarAction}
          onRequestTrash={onRequestTrash}
          trashTitle={trashTitle}
          trashDisabled={suspended}
          onClose={onClose}
          closeTitle={closeTitle}
          onMetadataRead={receiveMetadata}
          metadataMode={metadataMode}
          onMetadataModeChange={setMetadataMode}
        />
      ) : (
        <div className="file-preview__generic-layout">
          <header className="single-file-preview__bar file-preview__generic-bar">
            <div className="single-file-preview__bar-left">{headerLeft}</div>
            <div className="single-file-preview__controls">
              {toolbarAction}
              {!suspended ? <PreviewFileActions path={file.path} onError={setOpenError} onChooseApplication={() => setChooseApplication(true)} /> : null}
              {onRequestTrash ? <IconButton label="移入回收站" title={trashTitle} disabled={suspended} onClick={onRequestTrash}><Trash2 size={17} /></IconButton> : null}
              <IconButton label="关闭快速预览" title={closeTitle} onClick={onClose}><X size={19} /></IconButton>
            </div>
          </header>
          {suspended ? (
            <div className="inline-empty" role="status">正在移入回收站…</div>
          ) : (
            <div className="file-preview__paper is-generic"><div className="file-preview__generic">
              <File size={68} strokeWidth={1.2} /><strong>{file.extension || '无后缀'}</strong><span>此格式使用通用文件预览</span>
            </div></div>
          )}
          {openError ? <div className="preview-open-error" role="alert"><Notice tone="danger">{openError}</Notice></div> : null}
          {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
        </div>
      )}
    </div>
    {footer}
    <span tabIndex={0} aria-hidden="true" data-preview-focus-guard="end" onFocus={() => focusBoundary(false)} />
  </div>;
}
