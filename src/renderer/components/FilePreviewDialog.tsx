import { canTabTo, isolateDialog } from '../lib/modal-focus';
import { useEffect, useRef, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { SingleFilePreview } from './SingleFilePreview';
import { modifiedShortcut, ownsPreviewKeys, previewCloseKey } from '../lib/preview-shortcuts';
import { useKeyboardMode, useNavigationKey, useTrashKey } from '../lib/keyboard-mode';
import { isTopViewer } from './ViewerDialog';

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
  const focusBoundary = (last: boolean) => {
    const controls = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, video[controls], [tabindex]:not([tabindex="-1"]):not([data-preview-focus-guard])',
    ) ?? [])].filter(canTabTo);
    (last ? controls.at(-1) : controls[0])?.focus();
  };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!isTopViewer(dialogRef.current)) return;
      if (trashKey(event, Boolean(dialogRef.current?.querySelector('[data-frame-pending]')))) {
        onRequestTrash?.();
        return;
      }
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
    dialog.querySelector<HTMLButtonElement>('[aria-label="关闭快速预览"]')?.focus();
    const restoreBackground = isolateDialog(dialog);
    return () => {
      restoreBackground();
      if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isTopViewer(dialog)) return;
    if (dialog.contains(document.activeElement) && !document.activeElement?.closest(':disabled, [inert]')) return;
    // At an endpoint the focused arrow becomes disabled. Move to the position.
    const direction = navigationFocus.current;
    const target = direction
      ? dialog.querySelector<HTMLElement>(`[data-preview-step="${direction}"]:enabled`)
        ?? dialog.querySelector<HTMLElement>('.file-preview__position')
      : dialog.querySelector<HTMLElement>('[aria-label="关闭快速预览"]');
    target?.focus();
  }, [file.path]);

  const trashTitle = keyboardMode === 'vim' ? '移入回收站（Delete / dd）' : '移入回收站（Delete）';
  const closeTitle = keyboardMode === 'vim' ? '关闭预览（q / Esc）' : '关闭预览（Esc）';

  return <div ref={dialogRef} className={`file-preview-dialog file-preview-dialog--unified ${footer ? 'has-footer' : ''}`} role="dialog" aria-modal="true" aria-label="快速预览"
    onFocusCapture={event => { navigationFocus.current = event.target.dataset.previewStep; }}>
    <span tabIndex={0} data-preview-focus-guard="start" onFocus={() => focusBoundary(true)} />
    <div className="file-preview-dialog__body">
      <SingleFilePreview file={file} compact suspended={suspended}
        position={{ index, total, move: onMove, displayPath, details }}
        headerActions={toolbarAction} onRequestTrash={onRequestTrash} trashTitle={trashTitle}
        onClose={onClose} closeTitle={closeTitle} onMetadataRead={onMetadataRead} />
    </div>
    {footer}
    <span tabIndex={0} data-preview-focus-guard="end" onFocus={() => focusBoundary(false)} />
  </div>;
}
