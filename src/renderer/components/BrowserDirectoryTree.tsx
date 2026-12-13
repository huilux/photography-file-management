import { requestDirectoryListing, withinDirectory, folderName, directoryReadMessage } from '../lib/directory-request';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Crosshair,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { DirectoryListing } from '../../shared/contracts';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';

type Node = { directories: DirectoryListing['directories']; fileCount: number; sidecarCount: number; incomplete: boolean };
function ancestors(path: string, root: string): string[] {
  if (!withinDirectory(path, root)) return [];
  const result = [root];
  let current = root.replace(/\/$/u, '');
  for (const part of path.slice(root.length).split('/').filter(Boolean)) {
    current += `/${part}`;
    result.push(current);
  }
  return result;
}

/** Session-only, lazy directory observations; never crawls unexpanded descendants. */
export function BrowserDirectoryTree({ root, listing, sidecarExtensions, onNavigate, picker, navigation }: {
  root: string;
  listing: DirectoryListing | null;
  sidecarExtensions: string[];
  onNavigate: (path: string) => void;
  navigation?: ReactNode;
  /** A task picker never reads sibling directories just to display counts. */
  picker?: { includeHidden: boolean; marks: ReadonlyMap<string, string>; places: ReactNode };
}) {
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const [nodes, setNodes] = useState<Map<string, Node>>(new Map());
  const [expanded, setExpanded] = useState(new Set([root]));
  const [pending, setPending] = useState(new Set<string>());
  const [errors, setErrors] = useState(new Map<string, string>());
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const errorsRef = useRef(errors); errorsRef.current = errors;
  const scope = `${root}\0${sidecarExtensions.join('\0')}\0${picker?.includeHidden}`;
  const activeScope = useRef(scope);
  const observations = useRef(new Map<string, Node>());
  const requests = useRef(new Map<string, { promise: Promise<void>; cancel(): void }>());
  const generation = useRef(0);
  const treeRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const [focusedPath, setFocusedPath] = useState(listing?.directory ?? root);
  const focusInside = useRef(false);
  const visible = useRef(new Set<string>());
  const queue = useRef(new Map<string, Element>());
  const backgroundReads = useRef(0);

  function observe(next: DirectoryListing) {
    if (!withinDirectory(next.directory, root)) return;
    const node = {
      directories: next.directories.filter(child => withinDirectory(child.path, root) && child.path !== next.directory
        && (!picker || picker.includeHidden || !child.name.startsWith('.'))),
      fileCount: next.files.length + next.sidecarCount, sidecarCount: next.sidecarCount, incomplete: next.warnings.length > 0,
    };
    observations.current.set(next.directory, node);
    // A newer authoritative observation supersedes the old loading state as well.
    requests.current.get(next.directory)?.cancel();
    requests.current.delete(next.directory);
    setPending(current => { const nextPending = new Set(current); nextPending.delete(next.directory); return nextPending; });
    setNodes(new Map(observations.current));
    setErrors(current => { const nextErrors = new Map(current); nextErrors.delete(next.directory); return nextErrors; });
  }

  function read(path: string): Promise<void> {
    if (!withinDirectory(path, root)) return Promise.resolve();
    const existing = requests.current.get(path);
    if (existing) return existing.promise;
    const requestGeneration = generation.current;
    const previousObservation = observations.current.get(path);
    setPending(current => new Set(current).add(path));
    const operation = requestDirectoryListing(path, sidecarExtensions);
    const request = operation.promise.then(next => {
      if (requestGeneration === generation.current && next.directory === path && observations.current.get(path) === previousObservation) observe(next);
    }).catch((error: unknown) => {
      if (requestGeneration === generation.current && observations.current.get(path) === previousObservation) setErrors(current => new Map(current).set(path, directoryReadMessage(error)));
    }).finally(() => {
      if (requestGeneration !== generation.current || requests.current.get(path)?.promise !== request) return;
      requests.current.delete(path);
      setPending(current => { const next = new Set(current); next.delete(path); return next; });
    });
    requests.current.set(path, { promise: request, cancel: operation.cancel });
    return request;
  }

  function drain() {
    while (backgroundReads.current < 2 && queue.current.size) {
      const [path, element] = queue.current.entries().next().value!;
      queue.current.delete(path);
      if (!element.isConnected || !visible.current.has(path) || observations.current.has(path) || requests.current.has(path) || errorsRef.current.has(path)) continue;
      const scopeGeneration = generation.current;
      backgroundReads.current += 1;
      void read(path).finally(() => {
        if (generation.current !== scopeGeneration) return;
        backgroundReads.current -= 1;
        drain();
      });
    }
  }

  useEffect(() => {
    if (activeScope.current !== scope) {
      activeScope.current = scope;
      generation.current += 1;
      observations.current.clear();
      for (const request of requests.current.values()) request.cancel();
      requests.current.clear();
      visible.current.clear(); queue.current.clear(); backgroundReads.current = 0;
      setFocusedPath(listing?.directory ?? root);
      setNodes(new Map()); setErrors(new Map()); setPending(new Set()); setExpanded(new Set([root]));
      setFilterQuery('');
    }
    if (!listing || !withinDirectory(listing.directory, root)) return;
    observe(listing);
    const parents = ancestors(listing.directory, root);
    setExpanded(current => new Set([...current, ...parents.slice(0, -1)]));
    // Restore only the route to the current directory, not siblings or their descendants.
    let active = true;
    void (async () => {
      for (const parent of parents.slice(0, -1)) {
        if (!active) return;
        if (!observations.current.has(parent)) await read(parent);
      }
    })();
    return () => { active = false; };
  }, [scope, listing]);

  useEffect(() => () => {
    generation.current += 1;
    for (const request of requests.current.values()) request.cancel();
    requests.current.clear(); queue.current.clear(); visible.current.clear(); backgroundReads.current = 0;
  }, []);

  const needle = filterQuery.trim().toLocaleLowerCase();
  const visibleByFilter = useMemo(() => {
    if (!needle || !root) return null;
    const allowed = new Set<string>();
    const visit = (path: string, name: string): boolean => {
      const selfMatches = name.toLocaleLowerCase().includes(needle);
      const node = nodes.get(path);
      let descendantMatches = false;
      if (node) {
        for (const child of node.directories) {
          if (visit(child.path, child.name)) descendantMatches = true;
        }
      }
      if (selfMatches || descendantMatches) {
        allowed.add(path);
        return true;
      }
      return false;
    };
    const rootName = folderName(root);
    visit(root, rootName);
    return allowed;
  }, [needle, root, nodes]);

  useEffect(() => {
    if (picker || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active || activeScope.current !== scope) return;
      for (const entry of entries) {
        const path = entry.target.getAttribute('data-tree-path');
        if (!path) continue;
        if (entry.isIntersecting) {
          visible.current.add(path);
          if (!observations.current.has(path)) queue.current.set(path, entry.target);
        } else { visible.current.delete(path); queue.current.delete(path); }
      }
      drain();
    }, { root: scrollRef.current });
    treeRef.current?.querySelectorAll('[data-tree-path]').forEach(row => observer.observe(row));
    return () => { active = false; observer.disconnect(); };
  }, [scope, expanded, nodes, visibleByFilter]);

  useEffect(() => {
    const rows = [...(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    if (!rows.length) return;
    if (!rows.some(row => row.dataset.treePath === focusedPath)) {
      const path = rows.find(row => row.dataset.treePath === listing?.directory)?.dataset.treePath ?? rows[0].dataset.treePath ?? root;
      setFocusedPath(path);
      if (focusInside.current && document.activeElement === document.body) focusPath(path);
    }
  }, [nodes, expanded, focusedPath, listing?.directory, root, visibleByFilter]);

  function toggle(path: string) {
    if (expanded.has(path)) {
      setExpanded(current => { const next = new Set(current); next.delete(path); return next; });
    } else {
      setExpanded(current => new Set(current).add(path));
      if (!observations.current.has(path)) void read(path);
    }
  }

  function enter(path: string) {
    setFocusedPath(path);
    onNavigate(path);
  }

  const focusPath = (path: string, scroll = false) => {
    setFocusedPath(path);
    const target = [...(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find(row => row.dataset.treePath === path);
    if (scroll) target?.scrollIntoView?.({ block: 'nearest' });
    target?.focus();
  };

  function locateCurrent() {
    if (!listing?.directory || !withinDirectory(listing.directory, root)) return;
    if (filterQuery) setFilterQuery('');
    const parents = ancestors(listing.directory, root);
    setExpanded(current => new Set([...current, ...parents.slice(0, -1)]));
    requestAnimationFrame(() => focusPath(listing.directory, true));
  }

  function collapseAll() {
    setExpanded(new Set([root]));
    if (focusedPath !== root) setFocusedPath(root);
  }

  const hasExpandedSubfolders = [...expanded].some(path => path !== root);
  const typeahead = useRef({ query: '', time: 0 });
  function onTreeKey(event: KeyboardEvent<HTMLDivElement>, path: string) {
    const key = navigationKey(event);
    if (!key) return;
    if (keyboardMode === 'vim' && key === '/') return;
    const rows = [...(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const index = rows.findIndex(row => row.dataset.treePath === path);
    const node = observations.current.get(path);
    const open = expanded.has(path);
    let next: HTMLElement | undefined;
    if (key === 'ArrowDown') next = rows[index + 1];
    else if (key === 'ArrowUp') next = rows[index - 1];
    else if (key === 'Home') next = rows[0];
    else if (key === 'End') next = rows.at(-1);
    else if (key === 'ArrowRight') {
      if (!open && (!node || node.directories.length)) toggle(path);
      else if (node?.directories.length) focusPath(node.directories[0].path);
    } else if (key === 'ArrowLeft') {
      if (open && node?.directories.length) toggle(path);
      else focusPath(path === root ? root : path.slice(0, path.lastIndexOf('/')) || '/');
    } else if ((key === 'Enter' || key === ' ') && event.target === event.currentTarget) enter(path);
    else if (key.length === 1 && key !== ' ' && !event.nativeEvent.isComposing) {
      const now = Date.now();
      const previous = now - typeahead.current.time < 700 ? typeahead.current.query : '';
      const query = previous === event.key.toLocaleLowerCase() ? previous : previous + event.key.toLocaleLowerCase();
      typeahead.current = { query, time: now };
      next = [...rows.slice(index + 1), ...rows.slice(0, index + 1)].find(row => row.dataset.treeName?.toLocaleLowerCase().startsWith(query));
    } else return;
    event.preventDefault(); event.stopPropagation();
    next?.focus();
  }

  function renderNode(path: string, name: string, depth: number, position = 1, siblings = 1) {
    if (visibleByFilter && !visibleByFilter.has(path)) return null;
    const node = nodes.get(path);
    const visibleChildren = node ? (visibleByFilter ? node.directories.filter(child => visibleByFilter.has(child.path)) : node.directories) : [];
    const open = Boolean(visibleByFilter ? visibleChildren.length > 0 : expanded.has(path));
    const selected = listing?.directory === path;
    const mark = picker?.marks.get(path);
    const mayExpand = !node || node.directories.length > 0;
    const status = errors.get(path) ?? (pending.has(path) ? '正在读取本层数量' : '可见时后台读取本层数量');
    const unknownCount = errors.has(path) ? '!' : pending.has(path) ? '…' : '—';
    const description = node ? `本层 ${node.directories.length} 个文件夹，${node.fileCount} 个文件（素材 ${node.fileCount - node.sidecarCount}、附属文件 ${node.sidecarCount}）${node.incomplete ? '；文件读取不完整，已知数量为下限' : ''}` : status;
    return <div key={path} className="browser-tree-node" role="treeitem" data-tree-path={path} data-tree-name={name}
      aria-label={name} aria-level={depth + 1} aria-posinset={position} aria-setsize={siblings}
      aria-description={picker ? mark : description}
      aria-selected={selected} aria-expanded={mayExpand ? open : undefined}
      tabIndex={focusedPath === path ? 0 : -1} onFocus={event => { if (event.target === event.currentTarget) setFocusedPath(path); }}
      onKeyDown={event => onTreeKey(event, path)}>
      <div className={`folder-row ${selected ? 'is-active' : ''}`} style={{ '--tree-depth': depth } as CSSProperties}
        onClick={event => { if (event.detail < 2) enter(path); focusPath(path); }}
        onDoubleClick={() => { if (mayExpand) toggle(path); focusPath(path); }}>
        <div className="browser-tree-label">
          {mayExpand ? <button type="button" tabIndex={-1} className="browser-tree-toggle" aria-label={`${open ? '收起' : '展开'}文件夹 ${name}`} aria-expanded={open} onClick={event => { event.stopPropagation(); focusPath(path); toggle(path); }} onDoubleClick={event => event.stopPropagation()}>
            {pending.has(path) ? <RefreshCw size={13} className="browser-tree-loading" /> : open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button> : <div className="browser-tree-toggle" aria-hidden="true">{pending.has(path) ? <RefreshCw size={13} className="browser-tree-loading" /> : null}</div>}
          <button type="button" tabIndex={-1} className="browser-tree-open" title={`${path}\n单击查看素材；双击展开或收起`} aria-label={`打开文件夹 ${name}`} aria-current={selected ? 'location' : undefined}>
            {selected ? <FolderOpen size={15} /> : <Folder size={15} />}<span>{name}</span>
          </button>
        </div>
        {picker ? mark && <span className="folder-mark">{mark}</span> : <>
          <small data-tree-count="folders" title={node ? `本层 ${node.directories.length} 个子文件夹，不含更深层目录；刷新该目录可更新` : status}>{node ? node.directories.length : unknownCount}</small>
          <small data-tree-count="files" title={node ? `${description}；不含子文件夹内文件；刷新该目录可更新` : status}>{node ? `${node.fileCount}${node.incomplete ? '+' : ''}` : unknownCount}</small>
        </>}
      </div>
      {errors.has(path) ? <div className="browser-tree-error" role="alert"><span>{errors.get(path)}</span><button type="button" disabled={pending.has(path)} onClick={() => void read(path)}>重试读取文件夹 {name}</button></div> : null}
      {open && visibleChildren.length ? <div className="folder-rail__children" role="group">{visibleChildren.map((child, index) => renderNode(child.path, child.name, depth + 1, index + 1, visibleChildren.length))}</div> : null}
    </div>;
  }

  let countDigits = 3;
  for (const node of nodes.values()) countDigits = Math.max(countDigits, String(node.directories.length).length, String(node.fileCount).length + (node.incomplete ? 1 : 0));
  const rootName = folderName(root);
  const emptyFilterResult = Boolean(visibleByFilter && visibleByFilter.size === 0);

  return <aside id={picker ? 'entry-folder-tree' : 'browser-folder-rail'} className="folder-rail" style={{ '--browser-tree-count-width': `${Math.max(34, countDigits * 7)}px` } as CSSProperties}>
    <div className="folder-rail__toolbar">
      {picker ? <h2 title="单击预览 · 双击展开或收起">文件夹</h2>
        : <strong title="单击查看素材 · 双击展开/收起 · 仅统计本层（文件含附属文件）">文件夹</strong>}
      <div className="folder-rail__actions">
        {navigation}
        <button
          type="button"
          className={`icon-button ${filterOpen || needle ? 'is-active' : ''}`}
          aria-label={filterOpen ? '收起文件夹筛选' : '筛选文件夹'}
          title="筛选已加载文件夹"
          aria-expanded={filterOpen}
          onClick={() => {
            setFilterOpen(current => {
              const next = !current;
              if (next) requestAnimationFrame(() => filterInputRef.current?.focus());
              else setFilterQuery('');
              return next;
            });
          }}
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="定位当前文件夹"
          title="定位到当前浏览目录"
          disabled={!listing?.directory || !withinDirectory(listing.directory, root)}
          onClick={locateCurrent}
        >
          <Crosshair size={14} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="全部折叠"
          title="折叠所有已展开的子文件夹"
          disabled={!hasExpandedSubfolders}
          onClick={collapseAll}
        >
          <ChevronsDownUp size={14} />
        </button>
      </div>
    </div>
    {filterOpen ? (
      <div className="folder-rail__filter">
        <div className="search-field">
          <Search size={13} aria-hidden="true" />
          <input
            ref={filterInputRef}
            aria-label="筛选文件夹"
            placeholder="筛选已加载文件夹"
            value={filterQuery}
            onChange={event => setFilterQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                if (filterQuery) setFilterQuery('');
                else setFilterOpen(false);
              }
            }}
          />
          {filterQuery ? (
            <button type="button" className="search-field__clear" aria-label="清除文件夹筛选" onClick={() => { setFilterQuery(''); filterInputRef.current?.focus(); }}>
              <X size={13} />
            </button>
          ) : null}
        </div>
      </div>
    ) : null}
    <div ref={scrollRef} className="browser-tree-scroll">
      {picker ? <h3 className="entry-places-label">已打开的位置</h3> : <div className="folder-rail__heading">
        <strong>名称</strong>
        <span title="仅统计本层子文件夹数，不含更深层目录">文件夹</span>
        <span title="仅统计本层文件数，含附属文件；不完整显示 +">文件</span>
      </div>}
      {emptyFilterResult ? (
        <div className="browser-tree-empty" role="status">
          <span>没有匹配的文件夹</span>
          <button type="button" onClick={() => { setFilterQuery(''); filterInputRef.current?.focus(); }}>清除筛选</button>
        </div>
      ) : (
        <div ref={treeRef} role="tree" aria-label="素材文件夹"
          onFocusCapture={() => { focusInside.current = true; }}
          onBlurCapture={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) focusInside.current = false; }}
        >{root ? renderNode(root, rootName, 0) : null}</div>
      )}
      {!needle && picker?.places}
    </div>
    {!picker && <div className="folder-rail__scope">仅统计本层 · 文件含附属文件</div>}
  </aside>;
}
