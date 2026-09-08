import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';

/** Fixed-height rows keep rendering proportional to the viewport, not the directory. */
export function VirtualMediaGrid<T extends { path: string }>({ files, thumbSize, gridRef, renderFile }: {
  files: T[];
  thumbSize: number;
  gridRef: RefObject<HTMLDivElement | null>;
  renderFile: (file: T) => ReactNode;
}) {
  const [viewport, setViewport] = useState({ width: 760, height: 640 });
  const [scrollTop, setScrollTop] = useState(0);
  const columns = Math.max(1, Math.floor((viewport.width - 22 + 10) / (thumbSize + 10)));
  const cardWidth = Math.max(0, (viewport.width - 22 - (columns - 1) * 10) / columns);
  const rowHeight = Math.ceil((cardWidth - 14) * 0.75 + 76);
  const rowCount = Math.ceil(files.length / columns);
  const totalHeight = rowCount * rowHeight;
  const top = Math.min(scrollTop, Math.max(0, totalHeight - viewport.height));
  const firstRow = Math.max(0, Math.floor(top / rowHeight) - 1);
  const lastRow = Math.min(rowCount, Math.ceil((top + viewport.height) / rowHeight) + 1);

  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const measure = () => setViewport({ width: element.clientWidth || 760, height: element.clientHeight || 640 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [gridRef]);
  useLayoutEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [files, thumbSize, gridRef]);

  return <div className="media-grid media-grid--virtual" ref={gridRef}
    onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
    <div style={{ height: totalHeight, position: 'relative' }}>
      {Array.from({ length: lastRow - firstRow }, (_, offset) => {
        const row = firstRow + offset;
        return <div key={row} className="media-grid__row" style={{
          top: row * rowHeight, height: rowHeight - 10,
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        }}>
          {files.slice(row * columns, (row + 1) * columns).map((file) => renderFile(file))}
        </div>;
      })}
    </div>
  </div>;
}
