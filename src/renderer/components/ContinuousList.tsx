import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { FileLocation } from './FileLocator';
import { ListGeometry } from '../lib/list-geometry';

interface Props<T> {
  items: readonly T[];
  label: string;
  className?: string;
  estimate: number;
  /** Change to reset the viewport. Expanding a group need not reset a whole plan. */
  resetKey?: unknown;
  itemKey?: (item: T, index: number) => string;
  children: (item: T, index: number) => ReactNode;
  table?: { className: string; header: ReactNode };
  onExtend?: (item: T) => void;
  location?: FileLocation | null;
}

const rowSelector = '[data-list-index]';
const focusSelector = 'summary,button:enabled,input:enabled,select:enabled,[href]';

/** One scroll range for the whole list, including variable-height details.
 * Only rendering is windowed. Filtering, selection and authorization belong to the caller. */
export function ContinuousList<T>({
  items, label, className = '', estimate, resetKey = items, itemKey, children, table, onExtend, location,
}: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => new ListGeometry(items.length, estimate), [items, estimate]);
  const [viewport, setViewport] = useState({ top: 0, height: 560 });
  const [, redraw] = useState(0);
  const lastKey = useRef(resetKey);
  const destination = useRef<{ index: number; checkbox: boolean } | null>(null);
  const top = lastKey.current === resetKey ? Math.min(viewport.top, layout.height) : 0;
  const { begin, end } = layout.range(top, viewport.height);

  function observeViewport(element: HTMLElement) {
    const height = element.clientHeight || 560;
    const top = element.scrollTop;
    setViewport(previous => previous.top === top && previous.height === height ? previous : { top, height });
  }

  useLayoutEffect(() => {
    const element = ref.current!;
    if (lastKey.current !== resetKey) {
      lastKey.current = resetKey;
      destination.current = null;
      element.scrollTop = 0;
    }
    observeViewport(element);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => observeViewport(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, [layout, resetKey]);

  useLayoutEffect(() => {
    const element = ref.current!;
    const rows = [...element.querySelectorAll<HTMLElement>(rowSelector)];
    const measure = (nodes: HTMLElement[]) => {
      const anchor = layout.at(element.scrollTop);
      const previousTop = layout.top(anchor);
      const atEnd = element.scrollTop > 0 && element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
      if (!layout.measure(nodes.map(node => [Number(node.dataset.listIndex), node.getBoundingClientRect().height] as const))) return;
      const delta = layout.top(anchor) - previousTop;
      if (atEnd) {
        const head = element.querySelector('thead')?.getBoundingClientRect().height ?? 0;
        element.scrollTop = Math.max(0, layout.height + head - element.clientHeight);
      } else if (delta) element.scrollTop += delta;
      observeViewport(element);
      redraw(value => value + 1);
    };
    measure(rows);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => measure(entries.map(entry => entry.target as HTMLElement)));
    for (const row of rows) observer.observe(row);
    return () => observer.disconnect();
  }, [layout, begin, end]);

  useLayoutEffect(() => {
    if (!location || location.index >= layout.count) return;
    const element = ref.current!;
    const y = layout.top(location.index);
    const height = element.clientHeight || viewport.height;
    if (y < element.scrollTop || layout.top(location.index + 1) > element.scrollTop + height) {
      element.scrollTop = Math.max(0, y - (height - estimate) / 2);
      observeViewport(element);
    }
    if (location.focus) destination.current = { index: location.index, checkbox: false };
  }, [location, layout, estimate]);

  useLayoutEffect(() => {
    if (destination.current === null) return;
    const row = ref.current?.querySelector<HTMLElement>(`[data-list-index="${destination.current.index}"]`);
    if (!row) return;
    const checkbox = destination.current.checkbox && row.querySelector<HTMLElement>('input[type="checkbox"]:enabled');
    destination.current = null;
    (checkbox || row.querySelector<HTMLElement>(focusSelector) || row).focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
    // Mounting the new range replaces estimated heights with measured values.
    // Record the final physical position before that measurement's redraw can
    // recycle the newly focused row. The native scroll event comes too late.
    observeViewport(ref.current!);
  });

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!items.length || event.nativeEvent.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
      || (event.shiftKey && !onExtend) || !(event.target instanceof HTMLElement)
      || event.target.closest('input:not([type="checkbox"]),textarea,select,[contenteditable=true]')) return;
    const current = event.target.closest<HTMLElement>(rowSelector);
    const index = current ? Number(current.dataset.listIndex) : layout.at(viewport.top);
    const keys: Record<string, number> = {
      ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1,
      PageDown: Math.max(index + 1, layout.at(layout.top(index) + viewport.height - estimate)),
      PageUp: Math.min(index - 1, layout.at(layout.top(index) - viewport.height + estimate)),
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = Math.max(0, Math.min(items.length - 1, keys[event.key]));
    const element = event.currentTarget;
    const head = element.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const top = layout.top(next), bottom = layout.top(next + 1);
    const height = Math.max(1, viewport.height - head);
    let nextTop = element.scrollTop;
    if (event.key === 'End') nextTop = Math.max(0, layout.height - height);
    else if (top < nextTop || bottom - top > height) nextTop = top;
    else if (bottom > nextTop + height) nextTop = bottom - height;
    element.scrollTop = nextTop;
    destination.current = { index: next, checkbox: event.target.matches('input[type="checkbox"]') };
    if (event.shiftKey) onExtend?.(items[next]);
    setViewport({ top: nextTop, height: viewport.height });
  }

  const before = layout.top(begin);
  const after = layout.height - layout.top(end);
  const visible = items.slice(begin, end).map((item, i) => {
    const index = begin + i;
    const key = itemKey?.(item, index) ?? index;
    return table
      ? <tr key={key} data-list-index={index} aria-rowindex={index + 2} tabIndex={-1}>{children(item, index)}</tr>
      : <li key={key} data-list-index={index} data-located={location?.index === index || undefined} aria-posinset={index + 1} aria-setsize={items.length} tabIndex={-1}>
          {children(item, index)}
        </li>;
  });
  return <div ref={ref} className={`continuous-list ${className}`} role="region" aria-label={label}
    data-list-count={items.length} tabIndex={0} onScroll={event => observeViewport(event.currentTarget)} onKeyDown={navigate}>
    {table ? <table className={table.className} aria-rowcount={items.length + 1}>
      <thead>{table.header}</thead>
      <tbody style={{ '--space-before': `${before}px`, '--space-after': `${after}px` } as CSSProperties}>{visible}</tbody>
    </table> : <ul style={{ paddingTop: before, paddingBottom: after }}>{visible}</ul>}
  </div>;
}
