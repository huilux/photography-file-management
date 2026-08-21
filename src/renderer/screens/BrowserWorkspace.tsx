import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  File,
  Film,
  Folder,
  FolderOpen,
  FolderSearch,
  Images,
  Maximize2,
  Paperclip,
  Search,
  SlidersHorizontal,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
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

function MediaPreview({
  files,
  initialPath,
  onSelect,
  onClose,
}: {
  files: BrowserFile[];
  initialPath: string;
  onSelect: (file: BrowserFile) => void;
  onClose: () => void;
}) {
  const initialIndex = Math.max(0, files.findIndex((file) => file.path === initialPath));
  const [index, setIndex] = useState(initialIndex);
  const [showInspector, setShowInspector] = useState(true);
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
  const file = files[index];

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
      if (event.key === 'ArrowRight') {
        setIndex((value) => Math.min(files.length - 1, value + 1));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [files.length, onClose]);

  useEffect(() => {
    setMetadata(null);
    let active = true;
    if (file) {
      onSelect(file);
      void window.photography.getMetadata(file.path).then((value) => {
        if (active) setMetadata(value);
      });
    }
    return () => {
      active = false;
    };
  }, [file, onSelect]);

  if (!file) return null;

  return (
    <div className="preview-overlay media-lightbox" role="dialog" aria-modal="true">
      <header className="preview-overlay__bar">
        <div>
          <span className="eyebrow">{file.kind === 'raw' ? 'RAW 内嵌预览' : '全窗口预览'}</span>
          <strong>{file.name}</strong>
        </div>
        <div className="preview-overlay__tools">
          {file.kind === 'video' ? (
            <Button tone="primary" onClick={() => void window.photography.openPath(file.path)}>
              <Film size={16} />
              使用系统播放器打开
            </Button>
          ) : null}
          <Button tone="quiet" onClick={() => setShowInspector((value) => !value)}>
            <SlidersHorizontal size={16} />
            {showInspector ? '收起检查器' : '显示检查器'}
          </Button>
          <IconButton label="关闭预览" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </div>
      </header>
      <div className={`media-lightbox__body ${showInspector ? 'has-inspector' : ''}`}>
        <button
          className="lightbox-arrow lightbox-arrow--left"
          disabled={index === 0}
          onClick={() => setIndex((value) => Math.max(0, value - 1))}
          aria-label="上一张"
        >
          <ChevronLeft />
        </button>
        <div className="media-lightbox__canvas">
          <Thumbnail path={file.path} kind={file.kind} size={1800} alt={file.name} />
        </div>
        <button
          className="lightbox-arrow lightbox-arrow--right"
          disabled={index === files.length - 1}
          onClick={() => setIndex((value) => Math.min(files.length - 1, value + 1))}
          aria-label="下一张"
        >
          <ChevronRight />
        </button>
        {showInspector ? (
          <aside className="media-lightbox__inspector">
            <span className="eyebrow">概要元数据</span>
            <MetadataList metadata={metadata} mode="summary" />
          </aside>
        ) : null}
      </div>
      <div className="filmstrip" aria-label="当前筛选结果">
        {files.map((item, itemIndex) => (
          <button
            key={item.path}
            className={itemIndex === index ? 'is-active' : ''}
            onClick={() => setIndex(itemIndex)}
            title={item.name}
          >
            <Thumbnail path={item.path} kind={item.kind} size={160} alt="" />
            <span>{itemIndex + 1}</span>
          </button>
        ))}
      </div>
    </div>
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);

  async function loadDirectory(directory: string, saveRoot = false) {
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
      if (saveRoot) {
        setRoot(directory);
        const saved = await window.photography.updatePreferences({
          browser: { root: directory },
        });
        setPreferences(saved);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (root && !listing) void loadDirectory(root);
    // The initial root is intentionally loaded once; navigation owns later changes.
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
    if (sortField !== 'captureTime' || !listing) return;
    const missing = listing.files.filter((file) => !(file.path in captureTimes));
    if (missing.length === 0) return;
    let active = true;
    setCaptureLoading(true);
    void Promise.all(
      missing.map(async (file) => {
        const value = await window.photography.getMetadata(file.path);
        return [file.path, captureTimestamp(value)] as const;
      }),
    )
      .then((values) => {
        if (active) setCaptureTimes((current) => ({ ...current, ...Object.fromEntries(values) }));
      })
      .finally(() => {
        if (active) setCaptureLoading(false);
      });
    return () => {
      active = false;
    };
  }, [captureTimes, listing, sortField]);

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
    setPreferences(saved);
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
        <PathPicker label="浏览起点" path={root} onChoose={() => void chooseRoot()} compact />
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

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {captureLoading ? <div className="background-status"><Spinner label="读取当前目录的拍摄时间，完成后统一排序" /></div> : null}

      <div className="browser-layout">
        <aside className="folder-rail">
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
            <div
              className="media-grid"
              ref={gridRef}
              style={{ '--thumb-size': `${thumbSize}px` } as React.CSSProperties}
            >
              {visibleFiles.map((file) => (
                <button
                  key={file.path}
                  className={`media-card ${selectedPath === file.path ? 'is-selected' : ''}`}
                  onClick={() => setSelectedPath(file.path)}
                  onDoubleClick={() => setPreviewPath(file.path)}
                >
                  <div className="media-card__visual">
                    <Thumbnail path={file.path} kind={file.kind} size={520} alt={file.name} lazy root={gridRef} />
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
              ))}
            </div>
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
