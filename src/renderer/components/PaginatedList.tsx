import { useRef, useState, type ReactNode } from 'react';
import { Button } from './Ui';

export function PaginatedList<T>({ items, label, children, disabled = false }: {
  items: readonly T[];
  label: string;
  children: (visible: readonly T[]) => ReactNode;
  disabled?: boolean;
}) {
  const [view, setView] = useState({ items, page: 0 });
  if (view.items !== items) setView({ items, page: 0 });
  const pages = Math.max(1, Math.ceil(items.length / 100));
  const page = view.items === items ? Math.min(view.page, pages - 1) : 0;
  const list = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  function changePage(next: number) {
    setView({ items, page: next });
    // A sticky navigation bar is already visible even hundreds of rows down.
    // Align its in-flow parent so the new page starts at the first entry.
    list.current?.scrollIntoView?.({ block: 'start' });
    navigation.current?.focus({ preventScroll: true });
  }
  return <div className="paginated-list" ref={list}>
    {pages > 1 ? <nav className="list-pagination" aria-label={`${label}分页`} tabIndex={-1} ref={navigation}>
      <span aria-live="polite">本页 {page * 100 + 1}–{Math.min(items.length, (page + 1) * 100)} · 共 {items.length} 项 · 第 {page + 1} / {pages} 页</span>
      <Button tone="quiet" aria-label={`${label}上一页`} disabled={disabled || page === 0} onClick={() => changePage(page - 1)}>上一页</Button>
      <Button tone="quiet" aria-label={`${label}下一页`} disabled={disabled || page + 1 >= pages} onClick={() => changePage(page + 1)}>下一页</Button>
    </nav> : null}
    {children(items.slice(page * 100, (page + 1) * 100))}
  </div>;
}
