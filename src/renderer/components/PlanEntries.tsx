import { ChevronDown, ChevronsDownUp, ChevronsUpDown, Folder, Search, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useFindField } from './FileLocator';
import { ContinuousList } from './ContinuousList';
import { IconButton } from './Ui';

interface FileMapping {
  id: string;
  source: string;
  target: string;
}

interface PlanFolder {
  key: string;
  name: string;
  path: string;
  purpose?: string;
  tone?: string;
}

type Row<T> =
  | { type: 'folder'; folder: PlanFolder; count: number }
  | { type: 'file'; entry: T };

/** These controls operate on a view of a plan. They never select files for execution. */
export function PlanEntries<T extends FileMapping>({
  entries, label, className, heading, folderFor, children, empty, estimate,
}: {
  entries: readonly T[];
  label: string;
  className: string;
  heading: ReactNode;
  folderFor: (entry: T) => PlanFolder;
  children: (entry: T, expanded: Set<string>, reviewEntries: () => T[]) => ReactNode;
  empty: string;
  estimate: number;
}) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const expanded = useRef(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  useFindField(search);
  const needle = query.trim().toLocaleLowerCase('zh-CN');
  const folders = useMemo(() => {
    const groups = new Map<string, { folder: PlanFolder; files: T[] }>();
    for (const entry of entries) {
      if (needle && !entry.source.toLocaleLowerCase('zh-CN').includes(needle)
        && !entry.target.toLocaleLowerCase('zh-CN').includes(needle)) continue;
      const folder = folderFor(entry);
      const group = groups.get(folder.key);
      if (group) group.files.push(entry);
      else groups.set(folder.key, { folder, files: [entry] });
    }
    return groups;
  }, [entries, folderFor, needle]);
  const { rows, matches } = useMemo(() => {
    const rows: Row<T>[] = [];
    let matches = 0;
    for (const { folder, files } of folders.values()) {
      rows.push({ type: 'folder', folder, count: files.length });
      matches += files.length;
      if (!collapsed.has(folder.key)) for (const entry of files) rows.push({ type: 'file', entry });
    }
    return { rows, matches };
  }, [collapsed, folders]);
  // Only build a gallery when requested, in the exact on-screen order.
  // Search and collapsed folders affect this view, never the frozen plan.
  const reviewEntries = () => rows.flatMap(row => row.type === 'file' ? [row.entry] : []);
  const folded = !!folders.size && collapsed.size === folders.size;
  function toggle(key: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  function changeQuery(value: string) {
    setQuery(value);
    setCollapsed(new Set());
  }
  return <>
    <header className="plan-find">
      <label className="search-field">
        <Search size={15} aria-hidden="true" />
        <input ref={search} type="search" aria-label={`搜索${label}`} placeholder="查找文件名或路径"
          aria-keyshortcuts="Control+f" title="Ctrl+F 搜索计划 · Esc 清空"
          value={query} onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape' || !query || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            changeQuery('');
          }} />
        {query && <IconButton label="清除计划搜索" onClick={() => { changeQuery(''); search.current?.focus(); }}>
          <X size={14} />
        </IconButton>}
      </label>
      <span role="status">{needle ? `匹配 ${matches} / ${entries.length} 个文件` : `${folders.size} 个目录 · ${matches} 个文件`}</span>
      <IconButton label={folded ? '展开所有目录组' : '折叠所有目录组'} disabled={!folders.size}
        onClick={() => setCollapsed(folded ? new Set() : new Set(folders.keys()))}>
        {folded ? <ChevronsUpDown size={16} /> : <ChevronsDownUp size={16} />}
      </IconButton>
    </header>
    {heading}
    {rows.length ? <ContinuousList items={rows} label={label} className={className} estimate={estimate}
      resetKey={needle} itemKey={row => row.type === 'file' ? 'file:' + row.entry.id : 'folder:' + row.folder.key}>
      {row => {
        if (row.type === 'file') return children(row.entry, expanded.current, reviewEntries);
        const { folder, count } = row;
        return <button type="button" className={`plan-group ${folder.tone ?? ''}`} title={folder.path}
          aria-expanded={!collapsed.has(folder.key)} onClick={() => toggle(folder.key)}>
          <ChevronDown size={15} /><Folder size={16} />
          {folder.purpose && <span className="plan-group-purpose">{folder.purpose}</span>}
          <strong className="end-ellipsis"><bdi dir="ltr">{folder.name}</bdi></strong>
          <small>{count} 项</small>
        </button>;
      }}
    </ContinuousList> : <div className="inline-empty">
      {needle ? '没有匹配的计划条目，搜索不会改变本次执行范围。' : empty}
    </div>}
  </>;
}

/** Keep expanded paths available if a row leaves the mounted range and comes back. */
export function MappingDetails({ id, expanded, className, summary, children }: {
  id: string; expanded: Set<string>; className: string; summary: ReactNode; children: ReactNode;
}) {
  const [open, setOpen] = useState(() => expanded.has(id));
  return <details className={className} open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next) expanded.add(id); else expanded.delete(id);
    setOpen(next);
  }}>
    {summary}
    {open && <div className="transfer-detail">{children}</div>}
  </details>;
}
