import { useLayoutEffect, useRef, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { Thumbnail } from './Thumbnail';

const STEP = 86; // 80px frame + 6px gap

export function VirtualFilmstrip({ files, index, onSelect }: {
  files: FileDescriptor[];
  index: number;
  onSelect: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const followFocus = useRef(false);
  const [width, setWidth] = useState(1000);
  const [left, setLeft] = useState(Math.max(0, index * STEP - 390));
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth || 1000));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const viewport = width - 24;
    const start = index * STEP;
    let next = element.scrollLeft;
    if (start < next || start + 80 > next + viewport) {
      next = Math.max(0, Math.min(start - (viewport - 80) / 2, files.length * STEP - viewport));
    }
    element.scrollLeft = next;
    setLeft(next);
  }, [index, width, files.length]);
  const start = Math.max(0, Math.floor(left / STEP) - 2);
  const end = Math.min(files.length, Math.ceil((left + width) / STEP) + 2);
  useLayoutEffect(() => {
    if (followFocus.current && (document.activeElement === document.body || ref.current?.contains(document.activeElement))) {
      ref.current?.querySelector<HTMLButtonElement>('[aria-current]')?.focus({ preventScroll: true });
    }
  }, [index, start, end]);
  return <div className="filmstrip" ref={ref} role="group" aria-label="当前筛选结果"
    onFocus={() => { followFocus.current = true; }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) followFocus.current = false; }}
    onScroll={(event) => setLeft(event.currentTarget.scrollLeft)}>
    <div className="filmstrip__spacer" style={{ width: Math.max(0, files.length * STEP - 6) }}>
      {files.slice(start, end).map((item, offset) => {
        const itemIndex = start + offset;
        return <button key={item.path} style={{ left: itemIndex * STEP }}
          className={itemIndex === index ? 'is-active' : ''}
          tabIndex={itemIndex === index ? 0 : -1} aria-current={itemIndex === index || undefined} onClick={() => onSelect(itemIndex)} title={item.name} aria-label={`预览 ${item.name}`}>
          <Thumbnail path={item.path} kind={item.kind} identity={item.identity} ctimeMs={item.ctimeMs} size={160} alt="" />
          <span>{itemIndex + 1}</span>
        </button>;
      })}
    </div>
  </div>;
}
