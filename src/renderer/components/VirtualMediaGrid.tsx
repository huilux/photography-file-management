import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { FileLocation } from './FileLocator';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';

// Keep CSS gaps, focus clearance and the two caption lines in the same geometry
// as keyboard paging and reflow. Density is the preferred width, not a minimum.
const inset = 4;
const gap = 8;
const frame = 2;
const caption = 38;
export const gridStyle = {
  '--sheet-inset': `${inset}px`,
  '--sheet-gap': `${gap}px`,
  '--sheet-frame': `${frame}px`,
  '--sheet-caption': `${caption}px`,
} as CSSProperties;

export function mediaGridLayout(width: number, thumbSize: number, height = Infinity) {
  const space = width - 2 * inset + gap;
  const columns = Math.max(1, Math.min(Math.floor(space / (128 + gap)), Math.round(space / (thumbSize + gap))));
  const imageWidth = Math.max(0, space / columns - gap - 2 * frame);
  // On short, zoomed windows fit one whole photograph with its caption. The
  // thumbnail uses object-fit: contain, including when the cell gets wider.
  const fixed = 2 * frame + caption + gap;
  const rowHeight = Math.min(Math.ceil(imageWidth * 2 / 3) + fixed, Math.max(fixed + 64, height - 2 * inset + gap));
  return { columns, rowHeight };
}

/** Fixed-height rows keep rendering proportional to the viewport, not the directory. */
export function VirtualMediaGrid<T extends { path: string }>({ files, thumbSize, gridRef, selectedPath, onSelect, renderFile, preserveAnchorRevision = 0, onRangeSelect,
  location, className = '', listMode = false, retainSortPosition = false }: {
  files: T[];
  thumbSize: number;
  gridRef: RefObject<HTMLDivElement | null>;
  selectedPath: string;
  onSelect: (path: string) => void;
  renderFile: (file: T, index: number) => ReactNode;
  preserveAnchorRevision?: number;
  onRangeSelect?: (path: string) => void;
  location?: FileLocation | null;
  className?: string;
  listMode?: boolean;
  retainSortPosition?: boolean;
}) {
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const [viewport, setViewport] = useState({ width: 760, height: 640 });
  const [scrollTop, setScrollTop] = useState(0);
  const scrollAnchor = useRef({ index: 0, rowOffset: 0 });
  const programmaticScroll = useRef<number | null>(null);
  const { columns, rowHeight } = listMode
    ? { columns: 1, rowHeight: 72 } : mediaGridLayout(viewport.width, thumbSize, viewport.height);
  const rowCount = Math.ceil(files.length / columns);
  const totalHeight = Math.max(0, rowCount * rowHeight - gap);
  const maxScrollTop = Math.max(0, totalHeight + 2 * inset - viewport.height);
  const top = Math.min(scrollTop, maxScrollTop);
  const firstRow = Math.max(0, Math.floor(top / rowHeight) - 1);
  const lastRow = Math.min(rowCount, Math.ceil((top + viewport.height) / rowHeight) + 1);
  const selectedIndex = files.findIndex(file => file.path === selectedPath);
  const selectedMounted = selectedIndex >= firstRow * columns && selectedIndex < lastRow * columns;
  const pendingFocus = useRef<{ files: T[]; index: number; checkbox: boolean } | null>(null);
  const focusedBeforeResize = useRef<{ node: HTMLElement; index: number; checkbox: boolean } | null>(null);

  function targetAt(index: number, checkbox: boolean) {
    const card = gridRef.current?.querySelector<HTMLElement>(`[data-grid-index="${index}"]`);
    const mark = checkbox && card?.closest('[data-list-index]')?.querySelector<HTMLInputElement>('input[type=checkbox]:enabled');
    return mark || card;
  }

  function revealTop(index: number, top: number) {
    const rowTop = Math.floor(index / columns) * rowHeight + inset;
    const rowBottom = rowTop + rowHeight - gap;
    return Math.min(maxScrollTop, Math.max(0, rowTop - inset < top
      ? rowTop - inset : rowBottom + inset > top + viewport.height ? rowBottom + inset - viewport.height : top));
  }

  function navigate(index: number, extend = false, focus = true, checkbox = false) {
    const element = gridRef.current;
    if (!element || !files.length) return;
    index = Math.max(0, Math.min(files.length - 1, index));
    pendingFocus.current = focus ? { files, index, checkbox } : null;
    if (extend && onRangeSelect) onRangeSelect(files[index].path); else onSelect(files[index].path);
    const nextTop = revealTop(index, element.scrollTop);
    element.scrollTop = nextTop;
    programmaticScroll.current = nextTop;
    scrollAnchor.current = { index: Math.floor(nextTop / rowHeight) * columns, rowOffset: nextTop % rowHeight };
    setScrollTop(nextTop);
    const card = focus && targetAt(index, checkbox);
    if (card) { pendingFocus.current = null; card.focus({ preventScroll: true }); }
  }

  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const measure = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      const node = element.querySelector<HTMLElement>('[data-grid-index]:focus, [data-list-index] input:focus');
      focusedBeforeResize.current = node ? {
        node, index: Number(node.dataset.gridIndex ?? node.closest<HTMLElement>('[data-list-index]')?.dataset.listIndex),
        checkbox: node instanceof HTMLInputElement,
      } : null;
      setViewport({ width: element.clientWidth, height: element.clientHeight });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [gridRef]);
  const previousLayout = useRef<{ files: T[]; columns: number; rowHeight: number; height: number; revision: number } | null>(null);
  useLayoutEffect(() => {
    const element = gridRef.current;
    const previous = previousLayout.current;
    const oldFocus = focusedBeforeResize.current;
    focusedBeforeResize.current = null;
    previousLayout.current = { files, columns, rowHeight, height: viewport.height, revision: preserveAnchorRevision };
    if (!element) return;
    if (previous && previous.files !== files && retainSortPosition && previous.files.length === files.length) {
      const retained = Math.min(maxScrollTop, element.scrollTop);
      scrollAnchor.current = { index: Math.floor(retained / rowHeight) * columns, rowOffset: retained % rowHeight };
      setScrollTop(retained);
      return;
    }
    if (!previous || (previous.files !== files && previous.revision === preserveAnchorRevision)) {
      scrollAnchor.current = { index: 0, rowOffset: 0 };
      programmaticScroll.current = 0;
      element.scrollTop = 0;
      setScrollTop(0);
      return;
    }
    // Reflow around the old top photo, rather than the old pixel offset.
    // This also keeps browsing context when changing thumbnail density.
    const oldPath = previous.files[scrollAnchor.current.index]?.path;
    const retainedIndex = previous.files !== files ? files.findIndex(file => file.path === oldPath) : -1;
    const anchor = Math.min(Math.max(0, files.length - 1), retainedIndex < 0 ? scrollAnchor.current.index : retainedIndex);
    scrollAnchor.current.index = anchor;
    const rowOffset = Math.min(scrollAnchor.current.rowOffset, Math.max(0, rowHeight - gap - 1));
    let nextTop = Math.min(maxScrollTop, Math.floor(anchor / columns) * rowHeight + rowOffset);
    // If the photographer was viewing the current card while resizing the
    // classification panels, keep it in sight. Never pull a scrolled-away
    // selection back into a different part of the grid.
    const oldCardTop = Math.floor(selectedIndex / previous.columns) * previous.rowHeight;
    if (retainSortPosition && previous.files === files && selectedIndex >= 0 &&
        oldCardTop >= scrollTop && oldCardTop + previous.rowHeight <= scrollTop + previous.height + 1) {
      nextTop = revealTop(selectedIndex, nextTop);
    }
    element.scrollTop = nextTop;
    // Changing columns can move a focused card to another row and unmount its button.
    if (oldFocus && !oldFocus.node.isConnected && document.activeElement === document.body && previous.files === files) {
      navigate(oldFocus.index, false, true, oldFocus.checkbox);
      return;
    }
    const focused = element.querySelector<HTMLElement>('[data-grid-index]:focus, [data-list-index] input:focus');
    if (focused) {
      const card = (focused.closest('[data-list-index]') ?? focused).getBoundingClientRect(), bounds = element.getBoundingClientRect();
      const delta = card.top < bounds.top + inset
        ? card.top - bounds.top - inset
        : Math.max(0, card.bottom + inset - bounds.bottom);
      if (delta) {
        element.scrollTop += delta;
        scrollAnchor.current = { index: Math.floor(element.scrollTop / rowHeight) * columns, rowOffset: element.scrollTop % rowHeight };
      }
    }
    programmaticScroll.current = element.scrollTop;
    setScrollTop(element.scrollTop);
  }, [files, columns, rowHeight, viewport, maxScrollTop, gridRef, preserveAnchorRevision, retainSortPosition]);

  useLayoutEffect(() => {
    if (location && location.index >= 0 && location.index < files.length) navigate(location.index, false, location.focus);
    // A location is an explicit command, not an anchor for later scrolling.
  }, [location]);

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    if (pending.files !== files) { pendingFocus.current = null; return; }
    const card = targetAt(pending.index, pending.checkbox);
    if (card) { pendingFocus.current = null; card.focus({ preventScroll: true }); }
  }, [files, selectedPath, firstRow, lastRow, gridRef]);

  return <div className={`media-grid media-grid--virtual ${className}`} data-list-count={files.length} data-columns={columns} ref={gridRef} style={gridStyle}
    role="group" aria-label="素材缩略图" tabIndex={selectedMounted ? -1 : 0}
    onFocus={event => { if (event.target === event.currentTarget) navigate(selectedIndex < 0 ? Math.floor(top / rowHeight) * columns : selectedIndex); }}
    onKeyDown={event => {
      const checkbox = event.target instanceof HTMLInputElement && event.target.type === 'checkbox';
      const key = checkbox && !event.defaultPrevented && !event.altKey && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing
        ? event.key : navigationKey(event);
      if (!key || (event.shiftKey && !onRangeSelect && !(keyboardMode === 'vim' && event.key === 'G'))) return;
      const page = Math.max(1, Math.floor(viewport.height / rowHeight / (event.ctrlKey ? 2 : 1))) * columns;
      const from = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-list-index]')?.dataset.listIndex : undefined;
      const index = from === undefined ? Math.max(0, selectedIndex) : Number(from);
      const destinations: Record<string, number> = {
        ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - columns, ArrowDown: index + columns,
        Home: 0, End: files.length - 1, PageUp: index - page, PageDown: index + page,
      };
      if (!(key in destinations)) return;
      event.preventDefault();
      navigate(destinations[key], event.shiftKey && event.key !== 'G', true, checkbox);
    }}
    onScroll={(event) => {
      const nextTop = event.currentTarget.scrollTop;
      if (nextTop !== programmaticScroll.current) {
        programmaticScroll.current = null;
        scrollAnchor.current = { index: Math.floor(nextTop / rowHeight) * columns, rowOffset: nextTop % rowHeight };
      }
      setScrollTop(nextTop);
    }}>
    <div style={{ height: totalHeight, position: 'relative' }}>
      {Array.from({ length: lastRow - firstRow }, (_, offset) => {
        const row = firstRow + offset;
        return <div key={row} className="media-grid__row" style={{
          top: row * rowHeight, height: rowHeight - gap,
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        }}>
          {files.slice(row * columns, (row + 1) * columns).map((file, offset) => renderFile(file, row * columns + offset))}
        </div>;
      })}
    </div>
  </div>;
}
