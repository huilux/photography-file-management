import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Maximize2, Square } from 'lucide-react';
import type { FileDescriptor } from '../../shared/contracts';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';
import { descriptorMetadata, fileReadKey, fileWithMetadataInfo } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys } from '../lib/preview-shortcuts';
import { useFileMetadata } from '../lib/use-file-metadata';
import { usePreviewFrame } from '../lib/use-preview-frame';
import { InspectorMedia } from './InspectorMedia';
import type { FileLocation } from './FileLocator';
import type { MediaView } from './MediaTools';
import { MetadataDetails } from './MetadataInspector';
import { SingleFilePreview } from './SingleFilePreview';
import { IconButton } from './Ui';
import { VirtualFilmstrip } from './VirtualFilmstrip';

interface Options {
  mode: MediaView;
  enabled: boolean;
  showInspector: boolean;
  scope: unknown;
}

/** Navigation belongs to the displayed order. Import IDs, classification
 * assignments, and their respective Shift-selection rules stay with the caller. */
export function useSelectionViewer<T extends FileDescriptor>(visible: T[], { mode, enabled, showInspector, scope: files }: Options) {
  const loupe = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState('');
  const [location, setLocation] = useState<FileLocation | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const restoreLoupeButton = useRef(false);
  const single = mode === 'single';
  const index = Math.max(0, visible.findIndex(file => file.path === cursor));
  const target = enabled ? visible[index] : undefined;
  const previewIndex = preview === null ? -1 : visible.findIndex(file => file.path === preview);
  const shown = previewIndex >= 0;
  const metadataNeeded = !shown && (single || (showInspector && info));
  const media = target && ['image', 'raw', 'video'].includes(target.kind);
  const read = useFileMetadata(metadataNeeded && media ? target.path : undefined, undefined, fileReadKey(target));
  const metadata = target && (!metadataNeeded || !media) ? descriptorMetadata(target) : read.metadata;
  const { frame, waiting, showProgress } = usePreviewFrame({
    file: target ? fileWithMetadataInfo(target, metadata) : undefined, metadata,
  }, shown ? null : single ? 2048 : showInspector ? 760 : null, files);
  const { file, metadata: displayedMetadata } = frame;
  const oldMode = useRef(mode);
  const locate = useCallback((next: FileLocation | null) => {
    setLocation(next);
    if (next && visible[next.index]) setCursor(visible[next.index].path);
    if (next?.focus) loupe.current?.focus({ preventScroll: true });
  }, [visible]);
  useLayoutEffect(() => {
    if (oldMode.current === mode) return;
    oldMode.current = mode;
    if (!enabled || shown) return;
    if (single) { setLocation(null); loupe.current?.focus({ preventScroll: true }); }
    else if (target) setLocation({ index, focus: true });
  }, [mode, enabled, shown, target, single, index]);
  useEffect(() => {
    if (preview && !shown) setPreview(null);
    if (!shown && restoreLoupeButton.current) {
      restoreLoupeButton.current = false;
      loupe.current?.querySelector<HTMLElement>('[data-loupe-open]')?.focus({ preventScroll: true });
    }
  }, [preview, shown]);
  function move(amount: number) {
    const next = visible[Math.min(visible.length - 1, Math.max(0, index + amount))];
    if (!next || target?.path === next.path) return;
    if (document.activeElement?.closest('.single-file-preview')) loupe.current?.focus({ preventScroll: true });
    setCursor(next.path);
  }
  function open(path: string) {
    setCursor(path);
    setPreview(path);
  }
  const dialog = shown ? {
    file: visible[previewIndex],
    index: previewIndex,
    total: visible.length,
    onClose: () => setPreview(null),
    onMove: (amount: number) => setPreview(visible[Math.max(0, Math.min(visible.length - 1, previewIndex + amount))].path),
  } : null;
  return {
    file, target, visible, index, single, location, locate, setCursor, open, dialog,
    inspector: { showInspector, info, setInfo, media, read, displayedMetadata, waiting },
    loupe: { loupe, restoreLoupeButton, move, showProgress },
  };
}

type Viewer = ReturnType<typeof useSelectionViewer>;

export function SelectionLoupe({ viewer, checked, disabled = false, onCheck }: {
  viewer: Viewer;
  checked: boolean;
  disabled?: boolean;
  onCheck: (extend: boolean) => void;
}) {
  const { file, index, target, visible, open, dialog } = viewer;
  const { read, waiting, displayedMetadata } = viewer.inspector;
  const { loupe, restoreLoupeButton, move, showProgress } = viewer.loupe;
  const keyboard = useKeyboardMode();
  const navKey = useNavigationKey();
  const shown = Boolean(dialog);
  if (!file) return null;
  return <div className="browser-single-view" ref={loupe} tabIndex={-1} role="group" aria-label="单图浏览"
    onKeyDown={event => {
      if (shown || modifiedShortcut(event.nativeEvent) || ownsPreviewKeys(event.target)) return;
      const key = navKey(event);
      if (key === 'ArrowRight' || (keyboard === 'vim' && key === 'ArrowDown')) move(1);
      else if (key === 'ArrowLeft' || (keyboard === 'vim' && key === 'ArrowUp')) move(-1);
      else if (key === 'Home') move(-index);
      else if (key === 'End') move(visible.length - 1 - index);
      else if (key === 'Enter' && event.target === loupe.current && !event.repeat && !waiting) open(file.path);
      else if (key === ' ' && event.target === loupe.current && !event.repeat && !waiting && !disabled) onCheck(event.shiftKey);
      else return;
      event.preventDefault();
    }}>
    <SingleFilePreview compact externalInspector file={file} covered={shown} pending={waiting}
      externalMetadata={displayedMetadata} externalMetadataLoading={read.loading}
      progressName={showProgress ? target?.name : undefined}
      position={{ index, total: visible.length, move }}
      headerActions={<>
        <IconButton label={checked ? '取消勾选当前文件' : '勾选当前文件'} aria-pressed={checked}
          disabled={waiting || disabled} onClick={() => onCheck(false)}>
          {checked ? <Check size={16} /> : <Square size={16} />}
        </IconButton>
        <IconButton label="全窗口预览" disabled={waiting} data-loupe-open onClick={() => {
          restoreLoupeButton.current = true;
          open(file.path);
        }}><Maximize2 size={16} /></IconButton>
      </>} />
    {!shown && <VirtualFilmstrip files={visible} index={index} onSelect={next => move(next - index)} />}
  </div>;
}

export function SelectionInspector({ id, viewer, children, afterMetadata }: {
  id: string;
  viewer: Viewer;
  children: ReactNode;
  afterMetadata?: ReactNode;
}) {
  const { file, single, open } = viewer;
  const { showInspector, waiting, info, setInfo, media, read, displayedMetadata } = viewer.inspector;
  const showMetadata = info || single;
  return <aside id={id} className="media-inspector subject-inspector" hidden={!showInspector}
    aria-label="素材检查器" aria-busy={waiting || undefined}>
    <header className="browser-inspector-heading"><h2>检查器</h2>
      {!single && viewer.loupe.showProgress && <span role="status">正在切换…</span>}
    </header>
    {file && showInspector && <InspectorMedia file={file} single={single}
      waiting={waiting} covered={Boolean(viewer.dialog)} onOpen={open} />}
    {children}
    {file && showInspector && <>
      {!single && <button type="button" className="subject-metadata-toggle" aria-label="文件信息"
        aria-expanded={info} onClick={() => setInfo(value => !value)}>
        拍摄参数与元数据<ChevronDown size={15} />
      </button>}
      {showMetadata && <MetadataDetails embedded file={file} metadata={displayedMetadata}
        onRetry={media ? read.retry : undefined} loading={waiting || read.loading} />}
      {afterMetadata}
    </>}
  </aside>;
}
