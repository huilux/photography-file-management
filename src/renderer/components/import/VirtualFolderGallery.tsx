import { FolderOpen } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { ImportSourceFile } from '../../../shared/contracts';
import {
  buildGalleryRows,
  type GalleryRow,
  visibleGalleryRows,
} from '../../lib/import-gallery';
import type { ImportProjectionIndex } from '../../lib/import-selection';
import { BrowserThumbnail } from '../BrowserThumbnail';
import { gridStyle, mediaGridLayout } from '../VirtualMediaGrid';
import { formatBytes } from '../../lib/format';
import { useNavigationKey } from '../../lib/keyboard-mode';
import { ThumbnailCheck } from '../ThumbnailCheck';
import type { FileLocation } from '../FileLocator';
import { VideoDuration } from './VideoDuration';

type GalleryFocus = { id: string; checkbox: boolean };

function rowForFile(rows: GalleryRow[], id: string) {
  return rows.find(row => row.kind === 'file-row' && row.files.some(file => file.id === id));
}

function relocatedRow(rows: GalleryRow[], previous: GalleryRow) {
  if (previous.kind === 'file-row') return rowForFile(rows, previous.files[0].id);
  if (previous.kind === 'folder-header') {
    return rows.find(row => row.kind === 'folder-header' && row.folder.id === previous.folder.id);
  }
  return rows.find(row => row.kind === 'group-gap' && row.folderId === previous.folderId);
}

export function VirtualFolderGallery({
  projection, density, list, visibleIds, currentId, onActivate,
  selected,
  previewOpen,
  location,
  locatedId,
  focusedFolderId,
  folderNavigationActivation,
  onFileSelectionChange,
  onOpenPreview,
}: {
  projection: ImportProjectionIndex;
  density: number;
  list: boolean;
  visibleIds?: ReadonlySet<string>;
  currentId?: string;
  onActivate: (file: ImportSourceFile) => void;
  selected: ReadonlySet<string>;
  previewOpen: boolean;
  location?: FileLocation | null;
  locatedId?: string;
  focusedFolderId: string | null;
  folderNavigationActivation: number;
  onFileSelectionChange: (fileId: string, checked: boolean, shift: boolean) => void;
  onOpenPreview: (fileId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 760, height: 640 });
  const { width, height: viewportHeight } = viewport;
  const [scrollTop, setScrollTop] = useState(0);
  const navigationKey = useNavigationKey();
  const [focusRequest, setFocusRequest] = useState<GalleryFocus | null>(null);
  const pendingFocus = useRef<GalleryFocus | null>(null);
  const previewOpener = useRef<GalleryFocus | null>(null);
  const { columns, rowHeight } = list ? { columns: 1, rowHeight: 72 }
    : mediaGridLayout(width, density, viewportHeight);
  const rows = useMemo(
    () => buildGalleryRows(projection, columns, { rowHeight, visibleIds }),
    [columns, rowHeight, projection, visibleIds],
  );
  const lines = useMemo(() => rows.filter(row => row.kind === 'file-row'), [rows]);
  const positions = useMemo(() => {
    const map = new Map<string, number>();
    lines.forEach((row, index) => row.files.forEach(file => map.set(file.id, index)));
    return map;
  }, [lines]);
  const totalHeight = rows.at(-1)
    ? (rows.at(-1)?.top ?? 0) + (rows.at(-1)?.height ?? 0)
    : 0;
  const visibleRows = useMemo(
    () => visibleGalleryRows(rows, scrollTop, viewportHeight, viewportHeight * 2),
    [rows, scrollTop, viewportHeight],
  );
  const currentMounted = currentId && rowForFile(visibleRows, currentId);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0) return;
      // The same file can move to a different virtual row and lose its DOM node.
      const active = document.activeElement;
      const id = container.contains(active) && active?.closest<HTMLElement>('[data-file-id]')?.dataset.fileId;
      pendingFocus.current = id ? { id, checkbox: active instanceof HTMLInputElement } : null;
      setViewport({ width: rect.width, height: rect.height || container.clientHeight || 640 });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // A resize is not a new folder command. Follow the visible file across column changes.
  const previousLayout = useRef({ rows, viewport, visibleIds });
  const anchor = useRef<{ row: GalleryRow; offset: number; top: number } | null>(null);
  // Reopening the grid from the loupe must not repeat an earlier folder jump.
  const lastNavigation = useRef(folderNavigationActivation);
  useLayoutEffect(() => {
    if (currentId) reveal(currentId, false);
  }, []);
  useLayoutEffect(() => {
    const previous = previousLayout.current;
    previousLayout.current = { rows, viewport, visibleIds };
    const container = containerRef.current;
    if (!container || folderNavigationActivation !== lastNavigation.current) {
      pendingFocus.current = null;
      anchor.current = null;
      return;
    }
    if (previous.rows === rows && previous.viewport === viewport) return;
    if (previous.visibleIds !== visibleIds && currentId) {
      anchor.current = null;
      reveal(currentId, false);
      setScrollTop(container.scrollTop);
      return;
    }
    // Keep the original anchor through successive resizes until the user scrolls.
    const first = visibleGalleryRows(previous.rows, scrollTop, 1, 0)[0];
    if (!first) return;
    const saved = anchor.current?.top === scrollTop ? anchor.current : { row: first, offset: scrollTop - first.top, top: scrollTop };
    const next = relocatedRow(rows, saved.row);
    let top = next ? next.top + Math.min(saved.offset, next.height - 1) : scrollTop;
    // A change of density, panel width or UI zoom can split the old first
    // row. Follow a visible current photo, but respect scrolling away from it.
    if (currentId) {
      const original = rowForFile(previous.rows, currentId);
      const current = lines[positions.get(currentId) ?? -1];
      if (current && original && original.top >= scrollTop - 1
        && original.top + original.height <= scrollTop + previous.viewport.height + 1) {
        top = Math.min(current.top, Math.max(top, current.top + current.height - viewport.height));
      }
    }
    const anchorFocus = pendingFocus.current ?? previewOpener.current;
    if (anchorFocus) {
      const focused = rowForFile(rows, anchorFocus.id);
      if (focused) top = Math.min(focused.top, Math.max(top, focused.top + focused.height - viewport.height));
      else pendingFocus.current = null;
    }
    container.scrollTop = top;
    anchor.current = { ...saved, top: container.scrollTop };
    setScrollTop(container.scrollTop);
  }, [rows, viewport, visibleIds, scrollTop, folderNavigationActivation]);

  function reveal(id: string, focus: boolean, checkbox = false) {
    const element = containerRef.current;
    const row = lines[positions.get(id) ?? -1];
    if (!element || !row) return;
    const height = element.clientHeight || viewportHeight;
    if (row.top < element.scrollTop || row.top + row.height > element.scrollTop + height) {
      element.scrollTop = Math.max(0, row.top - Math.max(0, (height - row.height) / 2));
      setScrollTop(element.scrollTop);
    }
    if (focus) setFocusRequest({ id, checkbox });
  }

  useLayoutEffect(() => {
    if (location && locatedId !== undefined) reveal(locatedId, location.focus);
  }, [location, locatedId]);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!focusRequest || !element || previewOpen) return;
    const card = [...element.querySelectorAll<HTMLElement>('[data-file-id]')].find(item => item.dataset.fileId === focusRequest.id);
    if (!card) return;
    (focusRequest.checkbox ? card.querySelector('input') : card)?.focus({ preventScroll: true });
    setFocusRequest(null);
  }, [focusRequest, visibleRows, previewOpen]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (previewOpen || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.altKey
      || !(event.target instanceof HTMLElement)) return;
    const id = event.target.closest<HTMLElement>('[data-file-id]')?.dataset.fileId;
    const index = id === undefined ? undefined : positions.get(id);
    if (index === undefined) return;
    const checkbox = event.target instanceof HTMLInputElement;
    const key = checkbox ? event.ctrlKey ? null : event.key : navigationKey(event);
    const line = lines[index];
    const column = line.files.findIndex(file => file.id === id);
    const page = Math.max(1, Math.floor(viewportHeight / line.height / (event.ctrlKey ? 2 : 1)));
    let target: ImportSourceFile | undefined;
    if (key === 'Home') target = lines[0].files[0];
    else if (key === 'End') target = lines.at(-1)?.files.at(-1);
    else if (key === 'ArrowLeft') target = line.files[column - 1] ?? lines[index - 1]?.files.at(-1);
    else if (key === 'ArrowRight') target = line.files[column + 1] ?? lines[index + 1]?.files[0];
    else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'PageDown' || key === 'PageUp') {
      const count = key.startsWith('Page') ? page : 1;
      const to = index + (key.endsWith('Down') ? count : -count);
      const row = lines[Math.max(0, Math.min(lines.length - 1, to))];
      target = row.files[Math.min(column, row.files.length - 1)];
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (target) {
      if (event.shiftKey && event.key !== 'G') onFileSelectionChange(target.id, true, true);
      onActivate(target);
      reveal(target.id, true, checkbox);
    }
  }

  // The original DOM node may have been recycled while the modal owned focus.
  // Wait until its cleanup has restored the background before focusing a replacement.
  useEffect(() => {
    const focus = pendingFocus.current ?? previewOpener.current;
    const container = containerRef.current;
    if (previewOpen || !container || !focus) return;
    // A deep reflow may need the new scroll position before the card mounts.
    const card = [...container.querySelectorAll<HTMLElement>('[data-file-id]')].find(item => item.dataset.fileId === focus.id);
    if (!card) return;
    pendingFocus.current = null;
    previewOpener.current = null;
    if (document.activeElement === document.body) {
      (focus.checkbox ? card.querySelector('input') : card)?.focus({ preventScroll: true });
    }
  }, [visibleRows, viewport, previewOpen]);

  useEffect(() => {
    if (focusedFolderId === null || !containerRef.current || folderNavigationActivation === lastNavigation.current) return;
    lastNavigation.current = folderNavigationActivation;
    const header = rows.find(row => row.kind === 'folder-header' && (
      focusedFolderId === '' || row.folder.id === focusedFolderId || row.folder.relativePath.startsWith(focusedFolderId + '/')
    ));
    if (header) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      containerRef.current.scrollTo({
        top: header.top,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [focusedFolderId, folderNavigationActivation, rows]);

  return (
    <div
      className={`import-gallery media-grid ${list ? 'is-list' : 'is-sheet'}`}
      style={gridStyle} data-columns={columns}
      onKeyDown={navigate}
      ref={containerRef}
      tabIndex={currentMounted ? -1 : 0}
      onFocus={event => {
        if (event.target === event.currentTarget && currentId) reveal(currentId, true);
      }}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      role="region"
      aria-label="按来源文件夹分组的素材图库"
    >
      <div className="import-gallery__spacer" style={{ height: totalHeight }}>
        {visibleRows.map((row) => {
          const style: CSSProperties = { top: row.top, height: row.height };
          if (row.kind === 'group-gap') {
            return <div className="import-gallery__gap" key={`gap:${row.folderId}`} style={style} />;
          }
          if (row.kind === 'folder-header') {
            return (
              <div className="import-gallery__folder-header" key={`folder:${row.folder.id}`} style={style}>
                <FolderOpen size={15} />
                <strong className="end-ellipsis" title={row.folder.path}><bdi dir="ltr">{row.folder.relativePath || '来源根目录'}</bdi></strong>
                <span>{row.folder.directFileIds.length} 个当前层文件</span>
              </div>
            );
          }
          return (
            <div
              className="import-gallery__file-row"
              key={`row:${row.folderId}:${row.top}`}
              style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {row.files.map((file) => (
                <ImportFileCard
                  key={file.id}
                  file={file} current={file.id === currentId} onActivate={() => onActivate(file)}
                  located={locatedId === file.id}
                  selected={selected.has(file.id)}
                  galleryRef={containerRef}
                  onSelectionChange={(checked, shift) => onFileSelectionChange(file.id, checked, shift)}
                  onOpen={() => {
                    onActivate(file);
                    previewOpener.current = { id: file.id, checkbox: document.activeElement instanceof HTMLInputElement };
                    onOpenPreview(file.id);
                  }}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ImportFileCard({
  file, current, onActivate,
  located,
  selected,
  galleryRef,
  onSelectionChange,
  onOpen,
}: {
  file: ImportSourceFile;
  current: boolean;
  onActivate: () => void;
  located: boolean;
  selected: boolean;
  galleryRef: RefObject<HTMLDivElement | null>;
  onSelectionChange: (checked: boolean, shift: boolean) => void;
  onOpen: () => void;
}) {
  return (
    <article
      className={`import-file-card media-card${current ? ' is-selected' : ''}${selected ? ' is-batch-selected' : ''}`}
      aria-current={current || undefined}
      onFocus={onActivate}
      onClick={event => {
        if (event.detail > 1 || (event.target as Element).closest('label')) return;
        onActivate();
        if (event.shiftKey || event.ctrlKey || event.metaKey) onSelectionChange(!selected, event.shiftKey);
      }}
      data-file-id={file.id}
      data-located={located || undefined}
      tabIndex={current ? 0 : -1}
      aria-label={`${file.name}，${file.extension || '无后缀'}，${formatBytes(file.size)}`}
      title={file.path}
      onDoubleClick={(event) => {
        event.currentTarget.focus();
        onOpen();
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (event.key === ' ' && event.target === event.currentTarget) {
          event.preventDefault();
          if (!event.repeat) onSelectionChange(!selected, event.shiftKey);
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          if (!event.repeat) onOpen();
        }
      }}
    >
      <ThumbnailCheck className="import-file-card__check" name={file.name} checked={selected} tabIndex={current ? 0 : -1}
        title={selected ? '取消选择文件' : '选择文件'} onChange={(checked, extend) => {
          onActivate(); onSelectionChange(checked, extend);
        }} />
      <BrowserThumbnail file={file} root={galleryRef} comparison={0} captureStatus=""
        detail={file.kind === 'video' ? <VideoDuration path={file.path} lazy root={galleryRef} /> : null} />
    </article>
  );
}
