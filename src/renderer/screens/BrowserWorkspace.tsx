import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  File,
  Folder,
  FolderOpen,
  FolderSearch,
  Images,
  Maximize2,
  Paperclip,
  Search,
  SquareArrowOutUpRight,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  BrowserFile,
  BrowserSortField,
  DirectoryListing,
  MediaMetadata,
  SortDirection,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { VirtualMediaGrid } from '../components/VirtualMediaGrid';
import { MediaPreview } from '../components/MediaPreview';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import {
  errorMessage,
  formatBytes,
  formatDate,
  naturalCollator,
} from '../lib/format';

type KindFilter = 'all' | 'image' | 'raw' | 'video' | 'other';

function captureTimestamp(metadata: MediaMetadata): number | null {
  const capture = metadata.summary.find((field) => field.label === '拍摄时间');
  if (!capture) return null;
  const normalized = capture.value.replace(
    /^(\d{4}):(\d{2}):(\d{2})/u,
    '$1-$2-$3',
  );
  const value = new Date(normalized).getTime();
  return Number.isNaN(value) ? null : value;
}

function MetadataList({
  metadata,
  mode,
}: {
  metadata: MediaMetadata | null;
  mode: 'summary' | 'all';
}) {
  if (!metadata) {
    return <div className="inspector-loading"><Spinner label="读取元数据" /></div>;
  }
  const fields = mode === 'summary' ? metadata.summary : metadata.fields;
  return (
    <>
      {metadata.warning ? <Notice tone="warning">{metadata.warning}</Notice> : null}
      <dl className="metadata-list">
        {fields.map((field, index) => (
          <div key={`${field.group}:${field.label}:${index}`}>
            <dt>
              <span>{field.group}</span>
              {field.label}
            </dt>
            <dd title={field.value}>{field.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function BrowserWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [root, setRoot] = useState(preferences.browser.root ?? '');
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
  const [metadataMode, setMetadataMode] = useState<'summary' | 'all'>('summary');
  const [sortField, setSortField] = useState<BrowserSortField>(
    preferences.browser.sortField,
  );
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    preferences.browser.sortDirection,
  );
  const [captureTimes, setCaptureTimes] = useState<Record<string, number | null>>({});
  const [captureLoading, setCaptureLoading] = useState(false);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [thumbSize, setThumbSize] = useState(184);
  const [previewPath, setPreviewPath] = useState('');
  const [pathsExpanded, setPathsExpanded] = useState(false);
  const [treeWidth, setTreeWidth] = useState(178);
  const [layoutWidth, setLayoutWidth] = useState(1000);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const draggingTreeRef = useRef(false);
  const captureCache = useRef<{ listing: DirectoryListing | null; values: Record<string, number | null> }>({ listing: null, values: {} });

  const maxTreeWidth = () => Math.max(150, layoutWidth - (window.innerWidth <= 920 ? 317 : window.innerWidth <= 1260 ? 577 : 611));
  const setClampedTreeWidth = (width: number) => setTreeWidth(Math.round(Math.min(maxTreeWidth(), Math.max(150, width))));
  const handleTreePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingTreeRef.current || !layoutRef.current) return;
    setClampedTreeWidth(event.clientX - layoutRef.current.getBoundingClientRect().left);
  };

  useEffect(() => {
    const layout = layoutRef.current;
    if (!layout || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? layout.clientWidth;
      if (width <= 0) return;
      setLayoutWidth(width);
      const reserved = window.innerWidth <= 920 ? 317 : window.innerWidth <= 1260 ? 577 : 611;
      setTreeWidth((current) => Math.min(current, Math.max(150, width - reserved)));
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, [root]);

  async function loadDirectory(directory: string, saveRoot = false, remember = true) {
    setLoading(true);
    setError('');
    try {
      const next = await window.photography.listDirectory(
        directory,
        preferences.sidecarExtensions,
      );
      setListing(next);
      setSelectedPath(next.files[0]?.path ?? '');
      setCaptureTimes({});
      if (saveRoot) setRoot(directory);
      if (remember) {
        const saved = await window.photography.updatePreferences({
          browser: saveRoot ? { root: directory, currentDirectory: directory } : { currentDirectory: directory },
        });
        setPreferences((current) => current ? { ...current, browser: saved.browser } : saved);
      }
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const initialDirectory = preferences.browser.currentDirectory || root;
    if (initialDirectory) void (async () => {
      const loaded = await loadDirectory(initialDirectory, false, false);
      if (!loaded && root && initialDirectory !== root) await loadDirectory(root);
    })();
    // The saved directory is loaded once; navigation owns later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedPath) {
      setMetadata(null);
      return;
    }
    setMetadata(null);
    let active = true;
    void window.photography
      .getMetadata(selectedPath)
      .then((value) => {
        if (active) setMetadata(value);
      })
      .catch((caught) => {
        if (active) setError(errorMessage(caught));
      });
    return () => {
      active = false;
    };
  }, [selectedPath]);

  useEffect(() => {
    if (sortField !== 'captureTime' || !listing) {
      setCaptureLoading(false);
      return;
    }
    let active = true;
    let cursor = 0;
    if (captureCache.current.listing !== listing) {
      captureCache.current = { listing, values: {} };
    }
    const values = captureCache.current.values;
    setCaptureLoading(true);
    const worker = async () => {
      while (active && cursor < listing.files.length) {
        const file = listing.files[cursor++];
        if (file.path in values) continue;
        try {
          values[file.path] = captureTimestamp(await window.photography.getMetadata(file.path));
        } catch {
          values[file.path] = null;
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, worker)).then(() => {
      if (active) {
        setCaptureTimes({ ...values });
        setCaptureLoading(false);
      }
    });
    return () => { active = false; };
  }, [listing, sortField]);

  async function chooseRoot() {
    const choice = await window.photography.chooseDirectory('选择素材浏览起点', root || undefined);
    if (choice) await loadDirectory(choice.path, true);
  }

  async function changeSort(field: BrowserSortField, direction: SortDirection) {
    setSortField(field);
    setSortDirection(direction);
    const saved = await window.photography.updatePreferences({
      browser: { sortField: field, sortDirection: direction },
    });
    setPreferences((current) => current ? { ...current, browser: saved.browser } : saved);
  }

  const visibleFiles = useMemo(() => {
    if (!listing) return [];
    const query = search.trim().toLocaleLowerCase('zh-CN');
    const filtered = listing.files.filter(
      (file) =>
        (kindFilter === 'all' || file.kind === kindFilter) &&
        (!query || file.name.toLocaleLowerCase('zh-CN').includes(query)),
    );
    const direction = sortDirection === 'asc' ? 1 : -1;
    return [...filtered].sort((left, right) => {
      if (sortField === 'modifiedTime') {
        return (left.mtimeMs - right.mtimeMs) * direction;
      }
      if (sortField === 'captureTime') {
        const leftTime = captureTimes[left.path];
        const rightTime = captureTimes[right.path];
        if (leftTime === null || leftTime === undefined) {
          return rightTime === null || rightTime === undefined ? naturalCollator.compare(left.name, right.name) : 1;
        }
        if (rightTime === null || rightTime === undefined) return -1;
        return (leftTime - rightTime) * direction;
      }
      return naturalCollator.compare(left.name, right.name) * direction;
    });
  }, [captureTimes, kindFilter, listing, search, sortDirection, sortField]);

  useEffect(() => {
    if (visibleFiles.some((file) => file.path === selectedPath)) return;
    setSelectedPath(visibleFiles[0]?.path ?? '');
  }, [selectedPath, visibleFiles]);

  const selected = listing?.files.find((file) => file.path === selectedPath);

  if (!root && !listing) {
    return (
      <EmptyState
        icon={<Images />}
        title="选择一处素材目录"
        action={<Button tone="primary" onClick={() => void chooseRoot()}><FolderOpen size={17} />选择浏览起点</Button>}
      >
        浏览当前文件夹中的图片、RAW、视频与元数据。所有打开和检查操作都不会修改素材。
      </EmptyState>
    );
  }

  return (
    <>
      <div className="browser-toolbar">
        <div className="browser-toolbar__controls">
          <button
            type="button"
            className="browser-path-toggle"
            aria-expanded={pathsExpanded}
            onClick={() => setPathsExpanded((current) => !current)}
          >
            {pathsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            {pathsExpanded ? '隐藏路径选择' : '显示路径选择'}
          </button>
          <label className="search-field">
            <Search size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索当前目录" />
          </label>
          <select value={kindFilter} onChange={(event) => setKindFilter(event.target.value as KindFilter)} aria-label="文件类型">
            <option value="all">全部类型</option>
            <option value="image">普通图片</option>
            <option value="raw">RAW</option>
            <option value="video">视频</option>
            <option value="other">其他文件</option>
          </select>
          <select
            value={sortField}
            onChange={(event) => void changeSort(event.target.value as BrowserSortField, sortDirection)}
            aria-label="排序字段"
          >
            <option value="name">文件名</option>
            <option value="captureTime">拍摄时间</option>
            <option value="modifiedTime">修改时间</option>
          </select>
          <IconButton
            label={sortDirection === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序'}
            onClick={() => void changeSort(sortField, sortDirection === 'asc' ? 'desc' : 'asc')}
          >
            {sortDirection === 'asc' ? <ArrowUp size={17} /> : <ArrowDown size={17} />}
          </IconButton>
          <label className="thumbnail-size">
            <span>缩略图</span>
            <input type="range" min="132" max="260" value={thumbSize} onChange={(event) => setThumbSize(Number(event.target.value))} />
          </label>
        </div>
        {pathsExpanded ? <PathPicker label="浏览起点" path={root} onChoose={() => void chooseRoot()} compact /> : null}
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {captureLoading ? <div className="background-status"><Spinner label="读取当前目录的拍摄时间，完成后统一排序" /></div> : null}

      <div ref={layoutRef} className="browser-layout" style={{ '--browser-tree-width': `${treeWidth}px` } as CSSProperties}>
        <aside id="browser-folder-rail" className="folder-rail">
          <div className="folder-rail__heading">
            <span className="eyebrow">文件夹</span>
            <strong title={listing?.directory}>{listing?.directory.split('/').filter(Boolean).at(-1) || '/'}</strong>
          </div>
          {listing?.parent ? (
            <button className="folder-row folder-row--parent" onClick={() => void loadDirectory(listing.parent!)}>
              <ChevronLeft size={16} />
              上一级
            </button>
          ) : null}
          <button className="folder-row is-active">
            <FolderOpen size={16} />
            <span>当前目录</span>
            <small>{listing?.files.length ?? 0}</small>
          </button>
          <div className="folder-rail__children">
            {listing?.directories.map((directory) => (
              <button key={directory.path} className="folder-row" onClick={() => void loadDirectory(directory.path)}>
                <Folder size={16} />
                <span title={directory.name}>{directory.name}</span>
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        </aside>

        <div
          className="browser-tree-resizer"
          role="separator"
          aria-label="调整文件树宽度"
          title="拖动调整文件树宽度"
          aria-orientation="vertical"
          aria-controls="browser-folder-rail"
          aria-valuemin={150}
          aria-valuemax={maxTreeWidth()}
          aria-valuenow={treeWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            draggingTreeRef.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={handleTreePointerMove}
          onPointerUp={(event) => {
            draggingTreeRef.current = false;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => { draggingTreeRef.current = false; }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setClampedTreeWidth(treeWidth - 20);
            else if (event.key === 'ArrowRight') setClampedTreeWidth(treeWidth + 20);
            else if (event.key === 'Home') setClampedTreeWidth(150);
            else if (event.key === 'End') setClampedTreeWidth(maxTreeWidth());
            else return;
            event.preventDefault();
          }}
        />

        <section className="media-grid-wrap">
          <div className="media-grid-heading">
            <span>{visibleFiles.length} 个素材</span>
            <small>{listing?.directory}</small>
          </div>
          {loading ? (
            <div className="inline-empty"><Spinner label="正在读取目录" /></div>
          ) : visibleFiles.length === 0 ? (
            <div className="inline-empty"><File size={21} />当前筛选下没有素材</div>
          ) : (
            <VirtualMediaGrid files={visibleFiles} thumbSize={thumbSize} gridRef={gridRef}
              renderFile={(file) => (
                <button
                  key={file.path}
                  className={`media-card ${selectedPath === file.path ? 'is-selected' : ''}`}
                  onClick={() => setSelectedPath(file.path)}
                  onDoubleClick={() => setPreviewPath(file.path)}
                >
                  <div className="media-card__visual">
                    <Thumbnail path={file.path} kind={file.kind} size={Math.min(512, Math.ceil(thumbSize * 2))} alt={file.name} lazy root={gridRef} />
                    <span className={`format-stamp format-stamp--${file.kind}`}>{file.extension || 'FILE'}</span>
                    {file.sidecars.length > 0 ? (
                      <span className="sidecar-badge" title={`${file.sidecars.length} 个附属文件`}>
                        <Paperclip size={12} />{file.sidecars.length}
                      </span>
                    ) : null}
                  </div>
                  <strong title={file.name}>{file.name}</strong>
                  <span>
                    {formatBytes(file.size)}
                    {sortField === 'captureTime' && captureTimes[file.path] == null ? ' · 无拍摄时间' : ''}
                  </span>
                </button>
              )}
            />
          )}
        </section>

        <aside className="media-inspector">
          {selected ? (
            <>
              <div className="media-inspector__preview" onDoubleClick={() => setPreviewPath(selected.path)}>
                <Thumbnail path={selected.path} kind={selected.kind} size={760} alt={selected.name} />
                <IconButton label="全窗口预览" onClick={() => setPreviewPath(selected.path)}>
                  <Maximize2 size={17} />
                </IconButton>
              </div>
              <div className="media-inspector__title">
                <span className={`format-stamp format-stamp--${selected.kind}`}>{selected.extension || 'FILE'}</span>
                <strong title={selected.name}>{selected.name}</strong>
                <small>{formatBytes(selected.size)} · {formatDate(selected.mtimeMs)}</small>
              </div>
              <div className="media-inspector__actions">
                <IconButton label="复制路径" onClick={() => void window.photography.copyPath(selected.path)}><Copy size={17} /></IconButton>
                <IconButton label="在文件管理器中显示" onClick={() => void window.photography.showInFolder(selected.path)}><FolderSearch size={17} /></IconButton>
                <IconButton label="用默认应用打开" onClick={() => void window.photography.openPath(selected.path)}><SquareArrowOutUpRight size={17} /></IconButton>
              </div>
              {selected.sidecars.length > 0 ? (
                <div className="sidecar-list">
                  <span><Paperclip size={14} />附属文件</span>
                  {selected.sidecars.map((pathValue) => <small key={pathValue}>{pathValue.split('/').at(-1)}</small>)}
                </div>
              ) : null}
              <div className="tab-switch">
                <button className={metadataMode === 'summary' ? 'is-active' : ''} onClick={() => setMetadataMode('summary')}>概要</button>
                <button className={metadataMode === 'all' ? 'is-active' : ''} onClick={() => setMetadataMode('all')}>全部元数据</button>
              </div>
              <div className="media-inspector__metadata">
                <MetadataList metadata={metadata} mode={metadataMode} />
              </div>
            </>
          ) : (
            <div className="inline-empty"><Images size={22} />选择一项查看元数据</div>
          )}
        </aside>
      </div>

      {previewPath ? (
        <MediaPreview
          files={visibleFiles}
          initialPath={previewPath}
          onSelect={(file) => setSelectedPath(file.path)}
          onClose={() => setPreviewPath('')}
        />
      ) : null}
    </>
  );
}
