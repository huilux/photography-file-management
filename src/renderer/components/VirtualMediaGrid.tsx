import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';

// Keep CSS gaps, focus clearance and the two caption lines in the same geometry
// as keyboard paging and reflow. Density is the preferred width, not a minimum.
const inset = 4;
const gap = 8;
const frame = 2;
const caption = 38;
const gridStyle = {
  '--sheet-inset': `${inset}px`,
  '--sheet-gap': `${gap}px`,
  '--sheet-frame': `${frame}px`,
  '--sheet-caption': `${caption}px`,
} as CSSProperties;

export function mediaGridLayout(width: number, thumbSize: number) {
  const space = width - 2 * inset + gap;
  const columns = Math.max(1, Math.min(Math.floor(space / (128 + gap)), Math.round(space / (thumbSize + gap))));
  const imageWidth = Math.max(0, space / columns - gap - 2 * frame);
  const rowHeight = Math.ceil(imageWidth * 2 / 3) + 2 * frame + caption + gap;
  return { columns, rowHeight };
}

/** Fixed-height rows keep rendering proportional to the viewport, not the directory. */
export function VirtualMediaGrid<T extends { path: string }>({ files, thumbSize, gridRef, selectedPath, onSelect, renderFile, preserveAnchorRevision = 0, onRangeSelect }: {
  files: T[];
  thumbSize: number;
  gridRef: RefObject<HTMLDivElement | null>;
  selectedPath: string;
  onSelect: (path: string) => void;
  renderFile: (file: T, index: number) => ReactNode;
  preserveAnchorRevision?: number;
  onRangeSelect?: (path: string) => void;
}) {
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const [viewport, setViewport] = useState({ width: 760, height: 640 });
  const [scrollTop, setScrollTop] = useState(0);
  const scrollAnchor = useRef({ index: 0, rowOffset: 0 });
  const programmaticScroll = useRef<number | null>(null);
  const { columns, rowHeight } = mediaGridLayout(viewport.width, thumbSize);
  const rowCount = Math.ceil(files.length / columns);
  const totalHeight = Math.max(0, rowCount * rowHeight - gap);
  const maxScrollTop = Math.max(0, totalHeight + 2 * inset - viewport.height);
  const top = Math.min(scrollTop, maxScrollTop);
  const firstRow = Math.max(0, Math.floor(top / rowHeight) - 1);
  const lastRow = Math.min(rowCount, Math.ceil((top + viewport.height) / rowHeight) + 1);
  const selectedIndex = files.findIndex(file => file.path === selectedPath);
  const selectedMounted = selectedIndex >= firstRow * columns && selectedIndex < lastRow * columns;
  const pendingFocus = useRef<{ files: T[]; index: number } | null>(null);
  const focusedBeforeResize = useRef<HTMLElement | null>(null);

  function navigate(index: number, extend = false) {
    const element = gridRef.current;
    if (!element || !files.length) return;
    index = Math.max(0, Math.min(files.length - 1, index));
    pendingFocus.current = { files, index };
    if (extend && onRangeSelect) onRangeSelect(files[index].path); else onSelect(files[index].path);
    const rowTop = Math.floor(index / columns) * rowHeight + inset;
    const rowBottom = rowTop + rowHeight - gap;
    const nextTop = Math.min(maxScrollTop, Math.max(0, rowTop - inset < element.scrollTop
      ? rowTop - inset : rowBottom + inset > element.scrollTop + viewport.height ? rowBottom + inset - viewport.height : element.scrollTop));
    element.scrollTop = nextTop;
    programmaticScroll.current = nextTop;
    scrollAnchor.current = { index: Math.floor(nextTop / rowHeight) * columns, rowOffset: nextTop % rowHeight };
    setScrollTop(nextTop);
    const card = element.querySelector<HTMLButtonElement>(`[data-grid-index="${index}"]`);
    if (card) { pendingFocus.current = null; card.focus({ preventScroll: true }); }
  }

  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const measure = () => {
      focusedBeforeResize.current = element.querySelector('[data-grid-index]:focus');
      setViewport({ width: element.clientWidth || 760, height: element.clientHeight || 640 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [gridRef]);
  const previousLayout = useRef<{ files: T[]; columns: number; rowHeight: number; revision: number } | null>(null);
  useLayoutEffect(() => {
    const element = gridRef.current;
    const previous = previousLayout.current;
    const oldFocus = focusedBeforeResize.current;
    focusedBeforeResize.current = null;
    previousLayout.current = { files, columns, rowHeight, revision: preserveAnchorRevision };
    if (!element) return;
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
    const nextTop = Math.min(maxScrollTop, Math.floor(anchor / columns) * rowHeight + rowOffset);
    element.scrollTop = nextTop;
    // Changing columns can move a focused card to another row and unmount its button.
    if (oldFocus && !oldFocus.isConnected && document.activeElement === document.body && previous.files === files) {
      navigate(Number(oldFocus.dataset.gridIndex));
      return;
    }
    const focused = element.querySelector<HTMLElement>('[data-grid-index]:focus');
    if (focused) {
      const card = focused.getBoundingClientRect(), bounds = element.getBoundingClientRect();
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
  }, [files, columns, rowHeight, viewport, maxScrollTop, gridRef, preserveAnchorRevision]);

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    if (pending.files !== files) { pendingFocus.current = null; return; }
    const card = gridRef.current?.querySelector<HTMLButtonElement>(`[data-grid-index="${pending.index}"]`);
    if (card) { pendingFocus.current = null; card.focus({ preventScroll: true }); }
  }, [files, selectedPath, firstRow, lastRow, gridRef]);

  return <div className="media-grid media-grid--virtual" ref={gridRef} style={gridStyle}
    role="group" aria-label="素材缩略图" tabIndex={selectedMounted ? -1 : 0}
    onFocus={event => { if (event.target === event.currentTarget) navigate(selectedIndex < 0 ? Math.floor(top / rowHeight) * columns : selectedIndex); }}
    onKeyDown={event => {
      const key = navigationKey(event);
      if (!key || (event.shiftKey && !onRangeSelect && !(keyboardMode === 'vim' && event.key === 'G'))) return;
      const page = Math.max(1, Math.floor(viewport.height / rowHeight / (event.ctrlKey ? 2 : 1))) * columns;
      const index = Math.max(0, selectedIndex);
      const destinations: Record<string, number> = {
        ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - columns, ArrowDown: index + columns,
        Home: 0, End: files.length - 1, PageUp: index - page, PageDown: index + page,
      };
      if (!(key in destinations)) return;
      event.preventDefault();
      navigate(destinations[key], event.shiftKey && event.key !== 'G');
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
