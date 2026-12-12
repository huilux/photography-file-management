import { compareCaptureTimes, metadataCaptureTime, type CaptureTime } from '../../shared/capture-time';
import { requestDirectoryListing } from '../lib/directory-request';
import { requestMetadata } from '../lib/metadata-request';
import { shareRead, type SharedRead } from '../../shared/shared-read';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  ShieldCheck,
  Columns2,
  Film,
  Check,
  Copy,
  File,
  FolderOpen,
  FolderSearch,
  Home,
  Image as ImageIcon,
  Images,
  LayoutGrid,
  Maximize2,
  Paperclip,
  RefreshCw,
  Search,
  SquareArrowOutUpRight,
  X,
  Trash2,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  useCallback,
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
  BrowserTrashResult,
  FileDescriptor,
  BrowserSortField,
  DirectoryListing,
  MediaMetadata,
  SortDirection,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { BrowserDirectoryTree } from '../components/BrowserDirectoryTree';
import { VirtualMediaGrid } from '../components/VirtualMediaGrid';
import { VirtualFilmstrip } from '../components/VirtualFilmstrip';
import { SingleFilePreview } from '../components/SingleFilePreview';
import { useKeyboardMode, useNavigationKey, useTrashKey } from '../lib/keyboard-mode';
import { BrowserTrashDialog } from '../components/BrowserTrashDialog';
import { TaskReportAction } from '../components/TaskReportDialog';
import { modifiedShortcut, ownsPreviewKeys } from '../lib/preview-shortcuts';
import { TimelapseAuditDialog } from '../components/TimelapseAuditDialog';
import { PhotoComparison } from '../components/PhotoComparison';
import { MediaPreview } from '../components/MediaPreview';
import { MetadataReadWarning } from '../components/MetadataReadWarning';
import { MetadataRefreshButton } from '../components/MetadataRefreshButton';
import { MetadataFields } from '../components/MetadataFields';
import { ExposureSummary, exposureFields } from '../components/ExposureSummary';
import { metadataReadFailure, retainMetadataOnFailure } from '../lib/metadata-read-failure';
import { fileReadKey, fileWithMetadataInfo } from '../lib/metadata-file-info';
import { Button, EmptyState, IconButton, Notice, Spinner } from '../components/Ui';
import {
  errorMessage,
  formatBytes,
  formatDate,
  naturalCollator,
} from '../lib/format';

type KindFilter = 'all' | 'image' | 'raw' | 'video' | 'other';
const kindFilters: Array<{ value: KindFilter; label: string }> = [
  { value: 'all', label: '全部' }, { value: 'image', label: '图片' },
  { value: 'raw', label: 'RAW' }, { value: 'video', label: '视频' }, { value: 'other', label: '其他' },
];

function isWithinBrowserRoot(directory: string, root: string): boolean {
  if (!root) return true;
  return directory === root || directory.startsWith(root === '/' ? '/' : `${root}/`);
}

function sidecarSummary(file: BrowserFile): string {
  if (file.sidecarStatus === 'incomplete') return '附属文件归属未完整核对，请刷新目录';
  return [`${file.sidecars.length} 个唯一归属附属文件`, file.possibleSidecars?.length ? `${file.possibleSidecars.length} 个归属待确认` : ''].filter(Boolean).join('；');
}

function MetadataList({
  metadata,
  mode,
  onRetry,
  loading,
}: {
  metadata: MediaMetadata | null;
  mode: 'summary' | 'all';
  onRetry: () => void;
  loading: boolean;
}) {
  if (!metadata) {
    return <div className="inspector-loading"><Spinner label="读取元数据" /></div>;
  }
  const fields = mode === 'summary' ? metadata.summary : metadata.fields;
  const exposures = mode === 'summary' ? exposureFields(metadata) : [];
  return (
    <>
      {metadata.warning ? <MetadataReadWarning warning={metadata.warning} onRetry={onRetry} loading={loading} /> : null}
      <ExposureSummary metadata={metadata} />
      <MetadataFields key={metadata.path} fields={fields.filter(field => !exposures.includes(field))} mode={mode} />
    </>
  );
}

export function BrowserWorkspace({
  preferences,
  setPreferences,
  onExecutionStateChange,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
  onExecutionStateChange?: (busy: boolean) => void;
}) {
  const [root, setRoot] = useState(preferences.browser.root ?? '');
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
  const [metadataError, setMetadataError] = useState('');
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataAttempt, setMetadataAttempt] = useState(0);
  const metadataSelection = useRef<{ listing: DirectoryListing | null; path: string }>({ listing: null, path: '' });
  const metadataReadGeneration = useRef(0);
  const [metadataMode, setMetadataMode] = useState<'summary' | 'all'>('summary');
  const [sortField, setSortField] = useState<BrowserSortField>(
    preferences.browser.sortField,
  );
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    preferences.browser.sortDirection,
  );
  const [captureTimes, setCaptureTimes] = useState<Record<string, CaptureTime | null>>({});
  const [captureLoading, setCaptureLoading] = useState(false);
  const [captureErrors, setCaptureErrors] = useState<Record<string, string>>({});
  const [captureAttempt, setCaptureAttempt] = useState(0);
  const [captureProgress, setCaptureProgress] = useState({ completed: 0, total: 0 });
  const captureRetry = useRef<{ listing: DirectoryListing; paths: Set<string> } | null>(null);
  const captureBusy = useRef(false);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [metadataQuery, setMetadataQuery] = useState('');
  const [metadataFilter, setMetadataFilter] = useState<{
    listing: DirectoryListing;
    query: string;
    paths: Set<string>;
    errors: number;
    failedPaths: Set<string>;
  } | null>(null);
  const [metadataFilterAttempt, setMetadataFilterAttempt] = useState(0);
  const filterReadUpdates = useRef<{ listing: DirectoryListing; values: Map<string, MediaMetadata> } | null>(null);
  const filterRetry = useRef<{ listing: DirectoryListing; query: string; failedPaths: Set<string>; matches: Set<string> } | null>(null);
  const [metadataFilterLoading, setMetadataFilterLoading] = useState(false);
  const [metadataFilterProgress, setMetadataFilterProgress] = useState<{
    listing: DirectoryListing;
    query: string;
    completed: number;
    total: number;
  } | null>(null);
  const [thumbSize, setThumbSize] = useState(184);
  const [viewMode, setViewMode] = useState<'grid' | 'single'>('grid');
  const [previewPath, setPreviewPath] = useState('');
  const [trashTarget, setTrashTarget] = useState<FileDescriptor[] | null>(null);
  const [multiMode, setMultiMode] = useState(false);
  const [batchFiles, setBatchFiles] = useState<Map<string, FileDescriptor>>(new Map());
  const [selectionNotice, setSelectionNotice] = useState('');
  const selectionAnchor = useRef('');
  const [trashExecuting, setTrashExecuting] = useState(false);
  const [trashResult, setTrashResult] = useState<BrowserTrashResult | null>(null);
  const [preserveAnchorRevision, setPreserveAnchorRevision] = useState(0);
  const trashKey = useTrashKey(!trashTarget && !previewPath);
  const [showTimelapseAudit, setShowTimelapseAudit] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [compareFiles, setCompareFiles] = useState<FileDescriptor[]>([]);
  const [comparing, setComparing] = useState(false);
  const [compareNotice, setCompareNotice] = useState('');
  useEffect(() => {
    if (!listing) return;
    // Keep selections across directories; a refreshed directory supersedes its old observations.
    const current = compareFiles;
    const next = current.flatMap(file => {
      if (file.path.slice(0, file.path.lastIndexOf('/')) !== listing.directory.replace(/\/$/u, '')) return [file];
      const fresh = listing.files.find(item => item.path === file.path && ['image', 'raw'].includes(item.kind));
      return fresh ? [fresh] : [];
    });
    if (next.length !== current.length || next.some((file, i) => fileReadKey(file) !== fileReadKey(current[i]))) {
      setComparing(false); setCompareNotice('目录已刷新，对比选择已按当前文件更新。'); setCompareFiles(next);
    }
  }, [listing]);
  const toggleCompareFile = (file: FileDescriptor) => {
    setSelectedPath(file.path);
    if (!['image', 'raw'].includes(file.kind)) { setCompareNotice('请选择普通照片或 RAW 进行对比。'); return; }
    setCompareNotice('');
    if (compareFiles.length === 4 && !compareFiles.some(item => item.path === file.path)) setCompareNotice('最多对比 4 张，请先移除一张。');
    setCompareFiles(current => current.some(item => item.path === file.path)
      ? current.filter(item => item.path !== file.path)
      : current.length < 4 ? [...current, file] : current);
  };
  const [metadataExpanded, setMetadataExpanded] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [showFolders, setShowFolders] = useState(true);
  const [headingHost, setHeadingHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHeadingHost(document.getElementById('browser-heading-tools')); }, []);
  const [treeWidth, setTreeWidth] = useState(() => window.innerWidth <= 1320 ? 232 : 252);
  const [layoutWidth, setLayoutWidth] = useState(1000);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [copiedPath, setCopiedPath] = useState('');
  const [history, setHistory] = useState<{ entries: string[]; index: number }>({ entries: [], index: 0 });
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const gridRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const metadataInputRef = useRef<HTMLInputElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const pathDetailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (keyboardMode !== 'vim') return;
    const key = (event: KeyboardEvent) => {
      if (modifiedShortcut(event) || event.shiftKey || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === '/' && !ownsPreviewKeys(event.target)) {
        event.preventDefault(); searchInputRef.current?.focus();
      } else if (event.key === 'Escape' && event.target === searchInputRef.current) {
        event.preventDefault();
        (gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? gridRef.current ?? layoutRef.current?.querySelector<HTMLElement>('.media-grid-wrap'))?.focus();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [keyboardMode]);
  useEffect(() => {
    const dismissPath = (event: PointerEvent) => {
      const details = pathDetailsRef.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
    };
    const closePath = (event: KeyboardEvent) => {
      const details = pathDetailsRef.current;
      if (event.key !== 'Escape' || !details?.open || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      details.open = false;
      details.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', dismissPath);
    document.addEventListener('keydown', closePath);
    return () => { document.removeEventListener('pointerdown', dismissPath); document.removeEventListener('keydown', closePath); };
  }, []);
  useEffect(() => { if (pathDetailsRef.current) pathDetailsRef.current.open = false; }, [listing?.directory]);
  const draggingTreeRef = useRef(false);
  const treeWidthCustomized = useRef(false);
  const captureCache = useRef<{ listing: DirectoryListing | null; values: Record<string, CaptureTime | null>; errors: Record<string, string>; complete: boolean }>({ listing: null, values: {}, errors: {}, complete: false });
  const metadataRequests = useRef<{
    listing: DirectoryListing | null;
    pending: Map<string, Promise<MediaMetadata>>;
    reads: Map<Promise<MediaMetadata>, SharedRead<MediaMetadata>>;
    refresh: Set<string>;
    recent: Map<string, MediaMetadata>;
    superseded: Map<string, { latest?: MediaMetadata; readers: Set<Promise<MediaMetadata>> }>;
  }>({
    listing: null, pending: new Map(), reads: new Map(), refresh: new Set(), recent: new Map(), superseded: new Map(),
  });
  const navigationGeneration = useRef(0);
  const directoryRequest = useRef<ReturnType<typeof requestDirectoryListing> | null>(null);
  const sortGeneration = useRef(0);
  const selectedByDirectory = useRef(new Map<string, string>());

  useEffect(() => {
    if (!copiedPath) return;
    const timer = window.setTimeout(() => setCopiedPath(''), 4000);
    return () => window.clearTimeout(timer);
  }, [copiedPath]);

  async function copySelectedPath(pathValue: string) {
    setCopiedPath('');
    setActionError('');
    try {
      await window.photography.copyPath(pathValue);
      setCopiedPath(pathValue);
    } catch (cause) {
      setActionError(`复制路径失败：${errorMessage(cause)}`);
    }
  }

  async function showSelectedInFolder(pathValue: string) {
    setActionError('');
    try {
      await window.photography.showInFolder(pathValue);
    } catch (cause) {
      setActionError(`无法定位文件：${errorMessage(cause)}`);
    }
  }

  async function openSelectedPath(pathValue: string) {
    setActionError('');
    try {
      const openError = await window.photography.openPath(pathValue);
      if (openError) setActionError(`无法打开文件：${openError}`);
    } catch (cause) {
      setActionError(`无法打开文件：${errorMessage(cause)}`);
    }
  }

  const getCachedMetadata = useCallback((filePath: string, currentListing: DirectoryListing, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (metadataRequests.current.listing !== currentListing) {
      metadataRequests.current = { listing: currentListing, pending: new Map(), reads: new Map(), refresh: new Set(), recent: new Map(), superseded: new Map() };
    }
    const cache = metadataRequests.current;
    const recent = cache.recent.get(filePath);
    if (recent) {
      cache.recent.delete(filePath);
      cache.recent.set(filePath, recent);
      return Promise.resolve(recent);
    }
    let request = cache.pending.get(filePath);
    if (!request) {
      const supersedingResult = () => {
        const superseded = cache.superseded.get(filePath);
        const result = cache.pending.get(filePath) ?? superseded?.latest ?? cache.recent.get(filePath)
          ?? metadataReadFailure(filePath, null, '读取结果已更新，请重新读取');
        if (request && superseded) {
          superseded.readers.delete(request);
          if (superseded.readers.size === 0) cache.superseded.delete(filePath);
        }
        return result;
      };
      const read = requestMetadata(filePath, cache.refresh.delete(filePath));
      request = read.promise.then((details) => {
        if (metadataRequests.current === cache) {
          if (cache.pending.get(filePath) !== request) return supersedingResult();
          const superseded = cache.superseded.get(filePath);
          if (superseded) superseded.latest = details;
          cache.pending.delete(filePath);
          if (!details.warning) cache.recent.set(filePath, details);
          if (cache.recent.size > 128) {
            const oldest = cache.recent.keys().next().value;
            if (oldest) cache.recent.delete(oldest);
          }
        }
        return details;
      }, (error: unknown) => {
        if (metadataRequests.current === cache) {
          if (cache.pending.get(filePath) !== request) return supersedingResult();
          const superseded = cache.superseded.get(filePath);
          if (superseded) superseded.latest = metadataReadFailure(filePath, null, error);
          cache.pending.delete(filePath);
        }
        throw error;
      });
      const current = request;
      const shared = shareRead(current, () => {
        if (cache.pending.get(filePath) === current) cache.pending.delete(filePath);
        read.cancel();
      });
      cache.reads.set(current, shared);
      void current.then(() => cache.reads.delete(current), () => cache.reads.delete(current));
      cache.pending.set(filePath, current);
    }
    return cache.reads.get(request)!.read(signal);
  }, []);

  function supersedeMetadataRequest(filePath: string, latest?: MediaMetadata) {
    const cache = metadataRequests.current;
    const request = cache.pending.get(filePath);
    let superseded = cache.superseded.get(filePath);
    if (request) {
      if (!superseded) { superseded = { readers: new Set() }; cache.superseded.set(filePath, superseded); }
      superseded.readers.add(request);
    }
    if (superseded && latest) superseded.latest = latest;
    cache.pending.delete(filePath);
  }

  const reservedBrowserWidth = () => 6 + 310 + (showInspector ? window.innerWidth <= 1320 ? 276 : 296 : 0);
  const maxTreeWidth = () => Math.max(180, layoutWidth - reservedBrowserWidth());
  const setClampedTreeWidth = (width: number) => { treeWidthCustomized.current = true; setTreeWidth(Math.round(Math.min(maxTreeWidth(), Math.max(180, width)))); };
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
      const reserved = reservedBrowserWidth();
      setTreeWidth((current) => Math.min(treeWidthCustomized.current ? current : window.innerWidth <= 1100 ? 216 : window.innerWidth <= 1320 ? 232 : 252, Math.max(180, width - reserved)));
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, [root, showInspector]);

  async function loadDirectory(directory: string, options: {
    saveRoot?: boolean;
    remember?: boolean;
    historyIndex?: number;
    refresh?: boolean;
  } = {}) {
    const generation = ++navigationGeneration.current;
    if (options.saveRoot || directory !== listing?.directory) {
      setMultiMode(false); setBatchFiles(new Map()); selectionAnchor.current = ''; setSelectionNotice('');
    }
    setTrashTarget(null);
    void window.photography.invalidateBrowserTrash?.().catch(() => undefined);
    directoryRequest.current?.cancel();
    const request = requestDirectoryListing(directory, preferences.sidecarExtensions);
    directoryRequest.current = request;
    setLoading(true);
    setError('');
    try {
      const next = await request.promise;
      if (generation !== navigationGeneration.current) return false;
      setListing(next);
      setSelectedPath((current) => {
        const preferred = options.refresh ? current : selectedByDirectory.current.get(next.directory);
        return next.files.find((file) => file.path === preferred)?.path ?? next.files[0]?.path ?? '';
      });
      setCaptureTimes({}); setCaptureErrors({}); captureRetry.current = null;
      if (options.saveRoot) {
        setRoot(next.directory);
        selectedByDirectory.current.clear();
        setHistory({ entries: [next.directory], index: 0 });
      } else if (options.refresh) {
        // A refresh keeps the current location and history position.
      } else if (options.historyIndex !== undefined) {
        setHistory((current) => ({ ...current, index: options.historyIndex! }));
      } else {
        setHistory((current) => {
          if (current.entries[current.index] === next.directory) return current;
          const entries = [...current.entries.slice(0, current.index + 1), next.directory];
          return { entries, index: entries.length - 1 };
        });
      }
      if (options.remember !== false) {
        const browserPatch = options.saveRoot
          ? { root: next.directory, currentDirectory: next.directory }
          : { currentDirectory: next.directory };
        try {
          const saved = await window.photography.updatePreferences({ browser: browserPatch });
          if (generation === navigationGeneration.current) {
            setPreferences((current) => current
              ? { ...current, browser: { ...current.browser, ...browserPatch } }
              : saved);
          }
        } catch (caught) {
          if (generation === navigationGeneration.current) {
            setError(`目录已打开，但浏览位置未能保存：${errorMessage(caught)}`);
          }
        }
      }
      return true;
    } catch (caught) {
      if (generation === navigationGeneration.current) {
        setError(`无法读取 ${directory}：${errorMessage(caught)}。当前仍显示上次读取的目录。`);
      }
      return false;
    } finally {
      if (directoryRequest.current === request) directoryRequest.current = null;
      if (generation === navigationGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    const handleHistoryShortcut = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || previewPath
        || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      const nextIndex = history.index + (event.key === 'ArrowLeft' ? -1 : 1);
      if (nextIndex >= 0 && nextIndex < history.entries.length) {
        void loadDirectory(history.entries[nextIndex], { historyIndex: nextIndex });
      }
    };
    window.addEventListener('keydown', handleHistoryShortcut);
    return () => window.removeEventListener('keydown', handleHistoryShortcut);
  }, [history, previewPath]);

  useEffect(() => {
    if (listing && selectedPath) selectedByDirectory.current.set(listing.directory, selectedPath);
  }, [listing, selectedPath]);

  useEffect(() => {
    const remembered = preferences.browser.currentDirectory;
    const initialDirectory = remembered && isWithinBrowserRoot(remembered, root) ? remembered : root;
    let active = true;
    if (initialDirectory) void (async () => {
      const initialGeneration = navigationGeneration.current + 1;
      const loaded = await loadDirectory(initialDirectory, { remember: false });
      if (active && navigationGeneration.current === initialGeneration && !loaded && root && initialDirectory !== root) await loadDirectory(root);
    })();
    return () => { active = false; navigationGeneration.current += 1; directoryRequest.current?.cancel(); };
    // The saved directory is loaded once; navigation owns later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedPath || !listing) {
      setMetadata(null);
      setMetadataError('');
      setMetadataLoading(false);
      metadataSelection.current = { listing: null, path: '' };
      return;
    }
    if (metadataSelection.current.listing !== listing || metadataSelection.current.path !== selectedPath) {
      setMetadata(null);
      setMetadataError('');
    }
    metadataSelection.current = { listing, path: selectedPath };
    setMetadataLoading(true);
    let active = true;
    const generation = ++metadataReadGeneration.current;
    const controller = new AbortController();
    void getCachedMetadata(selectedPath, listing, controller.signal)
      .then((value) => {
        if (active && generation === metadataReadGeneration.current) applyMetadataResult(value);
      })
      .catch((caught) => {
        if (active && generation === metadataReadGeneration.current) {
          setMetadataError(errorMessage(caught));
          setMetadataLoading(false);
        }
      });
    return () => {
      active = false; controller.abort();
    };
  }, [getCachedMetadata, listing, selectedPath, metadataAttempt]);

  function applyMetadataResult(value: MediaMetadata) {
    recordFilterRead(value);
    setMetadata((current) => retainMetadataOnFailure(value, current));
    setMetadataError('');
    setMetadataLoading(false);
    recordCaptureRead(value, true);
    setMetadataFilter((current) => {
      if (!current || current.listing !== listing) return current;
      const matches = value.summary.some((field) => `${field.label} ${field.value}`.toLocaleLowerCase('zh-CN').includes(current.query));
      const failed = Boolean(value.warning);
      if (current.paths.has(value.path) === matches && current.failedPaths.has(value.path) === failed) return current;
      const paths = new Set(current.paths);
      const failedPaths = new Set(current.failedPaths);
      paths.delete(value.path);
      if (matches) paths.add(value.path);
      if (failed) failedPaths.add(value.path);
      else failedPaths.delete(value.path);
      return { ...current, paths, failedPaths, errors: failedPaths.size };
    });
  }

  function recordCaptureRead(value: MediaMetadata, publish = false) {
    const cache = captureCache.current;
    if (cache.listing !== listing) return;
    const before = JSON.stringify(cache.values[value.path]);
    const previousError = cache.errors[value.path];
    const captured = metadataCaptureTime(value);
    cache.values[value.path] = value.warning ? captured ?? cache.values[value.path] ?? null : captured;
    if (value.warning) cache.errors[value.path] = value.warning;
    else delete cache.errors[value.path];
    if (publish && cache.complete && (before !== JSON.stringify(cache.values[value.path]) || previousError !== cache.errors[value.path])) {
      setCaptureTimes({ ...cache.values }); setCaptureErrors({ ...cache.errors });
    }
  }

  function recordFilterRead(value: MediaMetadata) {
    const updates = filterReadUpdates.current;
    if (updates?.listing === listing) updates.values.set(value.path, value);
  }

  function receivePreviewMetadata(value: MediaMetadata) {
    const cache = metadataRequests.current;
    if (!listing || cache.listing !== listing || !listing.files.some((file) => file.path === value.path)) return;
    recordFilterRead(value);
    recordCaptureRead(value, true);
    supersedeMetadataRequest(value.path, value);
    cache.recent.delete(value.path);
    if (!value.warning) cache.recent.set(value.path, value);
    if (cache.recent.size > 128) cache.recent.delete(cache.recent.keys().next().value!);
    if (value.path === selectedPath) {
      metadataReadGeneration.current += 1;
      applyMetadataResult(value);
    }
  }

  function refreshSelectedMetadata() {
    if (!listing || !selectedPath || metadataLoading) return;
    if (metadataRequests.current.listing === listing) metadataRequests.current.recent.delete(selectedPath);
    supersedeMetadataRequest(selectedPath);
    metadataRequests.current.refresh.add(selectedPath);
    setMetadataAttempt((current) => current + 1);
  }

  function closePreview() {
    setPreviewPath('');
    requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      (gridRef.current ?? searchInputRef.current)?.focus({ preventScroll: true });
    });
  }

  useEffect(() => {
    if (sortField !== 'captureTime' || !listing) {
      setCaptureLoading(false); captureBusy.current = false; captureRetry.current = null;
      return;
    }
    let active = true; const controller = new AbortController();
    let cursor = 0; let completed = 0; let lastReportAt = performance.now();
    if (captureCache.current.listing !== listing) {
      captureCache.current = { listing, values: {}, errors: {}, complete: false };
    }
    const cache = captureCache.current;
    const retry = captureRetry.current?.listing === listing ? captureRetry.current.paths : null;
    captureRetry.current = null;
    if (!retry && cache.complete && listing.files.every(file => file.path in cache.values)) return;
    const files = listing.files.filter(file => retry ? retry.has(file.path) : !(file.path in cache.values));
    cache.complete = false;
    captureBusy.current = files.length > 0;
    setCaptureLoading(files.length > 0);
    setCaptureProgress({ completed, total: files.length });
    const worker = async () => {
      while (active && cursor < files.length) {
        const file = files[cursor++];
        const previous = cache.values[file.path]; const previousError = cache.errors[file.path];
        let details: MediaMetadata;
        try { details = await getCachedMetadata(file.path, listing, controller.signal); }
        catch (caught) { details = metadataReadFailure(file.path, null, caught); }
        if (!active) return;
        // A preview or inspector refresh may have superseded this read while it was pending.
        if (cache.values[file.path] === previous && cache.errors[file.path] === previousError) {
          recordCaptureRead(details); recordFilterRead(details);
        }
        completed += 1;
        const now = performance.now();
        if (completed === files.length || now - lastReportAt >= 150) {
          setCaptureProgress({ completed, total: files.length }); lastReportAt = now;
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, worker)).then(() => {
      if (!active) return;
      cache.complete = true;
      setCaptureTimes({ ...cache.values }); setCaptureErrors({ ...cache.errors });
      captureBusy.current = false; setCaptureLoading(false);
    });
    return () => { active = false; controller.abort(); captureBusy.current = false; };
  }, [getCachedMetadata, listing, sortField, captureAttempt]);

  function retryCaptureTimes() {
    if (!listing || captureBusy.current || sortField !== 'captureTime') return;
    const paths = new Set(Object.keys(captureErrors));
    if (!paths.size) return;
    captureBusy.current = true;
    captureRetry.current = { listing, paths };
    for (const path of paths) {
      metadataRequests.current.recent.delete(path);
      supersedeMetadataRequest(path);
      metadataRequests.current.refresh.add(path);
    }
    if (paths.has(selectedPath)) setMetadataAttempt(current => current + 1);
    setCaptureAttempt(current => current + 1);
  }

  useEffect(() => {
    const query = metadataQuery.trim().toLocaleLowerCase('zh-CN');
    if (!listing || !query) {
      filterReadUpdates.current = null;
      setMetadataFilter(null);
      setMetadataFilterLoading(false);
      setMetadataFilterProgress(null);
      return;
    }
    let active = true; const controller = new AbortController();
    let cursor = 0;
    const retry = filterRetry.current?.listing === listing && filterRetry.current.query === query ? filterRetry.current : null;
    filterRetry.current = null;
    if (!retry && metadataFilter?.listing === listing && metadataFilter.query === query) return;
    const files = retry ? listing.files.filter((file) => retry.failedPaths.has(file.path)) : listing.files;
    const failedPaths = new Set<string>();
    let completed = 0;
    let lastReported = 0;
    let lastReportAt = 0;
    const paths = new Set(retry?.matches);
    const updates = { listing, values: new Map<string, MediaMetadata>() };
    filterReadUpdates.current = updates;
    const accept = (details: MediaMetadata) => {
      paths.delete(details.path);
      failedPaths.delete(details.path);
      if (details.warning) failedPaths.add(details.path);
      recordCaptureRead(details);
      if (details.summary.some((field) => `${field.label} ${field.value}`.toLocaleLowerCase('zh-CN').includes(query))) paths.add(details.path);
    };
    setMetadataFilterLoading(true);
    setMetadataFilterProgress({ listing, query, completed: 0, total: files.length });
    const worker = async () => {
      while (active && cursor < files.length) {
        const file = files[cursor++];
        try {
          const details = await getCachedMetadata(file.path, listing, controller.signal);
          if (!active) return;
          accept(updates.values.get(file.path) ?? details);
        } catch (error) {
          if (active) accept(updates.values.get(file.path) ?? metadataReadFailure(file.path, null, error));
        } finally {
          if (active) {
            completed += 1;
            const now = Date.now();
            if (completed === files.length || completed - lastReported >= 16 || now - lastReportAt >= 150) {
              setMetadataFilterProgress({ listing, query, completed, total: files.length });
              lastReported = completed;
              lastReportAt = now;
            }
          }
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, worker)).then(() => {
      if (!active) return;
      for (const details of updates.values.values()) accept(details);
      if (filterReadUpdates.current === updates) filterReadUpdates.current = null;
      setMetadataFilter({ listing, query, paths, errors: failedPaths.size, failedPaths });
      setMetadataFilterLoading(false);
      if (captureCache.current.listing === listing && captureCache.current.complete) {
        setCaptureTimes({ ...captureCache.current.values });
        setCaptureErrors({ ...captureCache.current.errors });
      }
    });
    return () => { active = false; controller.abort(); if (filterReadUpdates.current === updates) filterReadUpdates.current = null; };
  }, [getCachedMetadata, listing, metadataQuery, metadataFilterAttempt]);

  function retryIncompleteFilter() {
    const query = metadataQuery.trim().toLocaleLowerCase('zh-CN');
    if (!listing || metadataFilterLoading || metadataFilter?.listing !== listing || metadataFilter.query !== query) return;
    filterRetry.current = { listing, query, failedPaths: new Set(metadataFilter.failedPaths), matches: new Set(metadataFilter.paths) };
    if (metadataFilter.failedPaths.has(selectedPath)) setMetadataAttempt((current) => current + 1);
    setMetadataFilterAttempt((current) => current + 1);
  }

  async function chooseRoot() {
    try {
      const choice = await window.photography.chooseDirectory('选择素材浏览起点', root || undefined);
      if (choice) await loadDirectory(choice.path, { saveRoot: true });
    } catch (caught) {
      setError(`选择浏览起点失败：${errorMessage(caught)}`);
    }
  }

  async function changeSort(field: BrowserSortField, direction: SortDirection) {
    const generation = ++sortGeneration.current;
    setSortField(field);
    setSortDirection(direction);
    try {
      const saved = await window.photography.updatePreferences({
        browser: { sortField: field, sortDirection: direction },
      });
      if (generation === sortGeneration.current) {
        setPreferences((current) => current
          ? { ...current, browser: { ...current.browser, sortField: field, sortDirection: direction } }
          : saved);
      }
    } catch (caught) {
      if (generation === sortGeneration.current) {
        setError(`排序设置未能保存：${errorMessage(caught)}`);
      }
    }
  }

  const matchingFiles = useMemo(() => {
    if (!listing) return [];
    const query = search.trim().toLocaleLowerCase('zh-CN');
    const metadataFilterQuery = metadataQuery.trim().toLocaleLowerCase('zh-CN');
    const matchingPaths = metadataFilter?.listing === listing && metadataFilter.query === metadataFilterQuery
      ? metadataFilter.paths : null;
    return listing.files.filter(
      (file) =>
        (!query || file.name.toLocaleLowerCase('zh-CN').includes(query)) &&
        (!matchingPaths || matchingPaths.has(file.path)),
    );
  }, [listing, metadataFilter, metadataQuery, search]);
  const kindCounts = useMemo(() => {
    const counts = { all: matchingFiles.length, image: 0, raw: 0, video: 0, other: 0 };
    for (const file of matchingFiles) if (file.kind !== 'sidecar') counts[file.kind] += 1;
    return counts;
  }, [matchingFiles]);
  const visibleFiles = useMemo(() => {
    const filtered = kindFilter === 'all' ? matchingFiles : matchingFiles.filter(file => file.kind === kindFilter);
    const direction = sortDirection === 'asc' ? 1 : -1;
    return [...filtered].sort((left, right) => {
      if (sortField === 'modifiedTime') {
        return (left.mtimeMs - right.mtimeMs) * direction;
      }
      if (sortField === 'captureTime') {
        return compareCaptureTimes(captureTimes[left.path], captureTimes[right.path], sortDirection)
          || naturalCollator.compare(left.name, right.name) * direction;
      }
      return naturalCollator.compare(left.name, right.name) * direction;
    });
  }, [captureTimes, kindFilter, matchingFiles, sortDirection, sortField]);

  const metadataFilterQuery = metadataQuery.trim().toLocaleLowerCase('zh-CN');
  const metadataFilterPending = Boolean(metadataFilterQuery) && (
    metadataFilterLoading || metadataFilter?.listing !== listing || metadataFilter.query !== metadataFilterQuery
  );
  const filterProgress = metadataFilterProgress?.listing === listing && metadataFilterProgress.query === metadataFilterQuery
    ? metadataFilterProgress
    : { completed: 0, total: listing?.files.length ?? 0 };

  useEffect(() => {
    if (visibleFiles.some((file) => file.path === selectedPath)) return;
    setSelectedPath(visibleFiles[0]?.path ?? '');
  }, [selectedPath, visibleFiles]);

  const sourceSelected = listing?.files.find((file) => file.path === selectedPath);
  const metadataCurrent = metadataSelection.current.listing === listing && metadataSelection.current.path === selectedPath;
  const selectedMetadata = metadataCurrent ? metadata : null;
  const selectedMetadataError = metadataCurrent ? metadataError : '';
  const selected = sourceSelected ? fileWithMetadataInfo(sourceSelected, selectedMetadata) : undefined;

  const visiblePaths = useMemo(() => new Set(visibleFiles.map(file => file.path)), [visibleFiles]);
  const hiddenSelected = [...batchFiles.keys()].filter(path => !visiblePaths.has(path)).length;
  useEffect(() => {
    if (!listing || !batchFiles.size) return;
    const current = new Map(listing.files.map(file => [file.path, file]));
    const kept = new Map([...batchFiles].filter(([path, observed]) => fileReadKey(observed) === fileReadKey(current.get(path))));
    if (kept.size !== batchFiles.size) { setBatchFiles(kept); setSelectionNotice('目录已变化，已移除消失或身份变化的选择，请核对剩余项。'); }
  }, [listing]);

  const canTrash = !loading && !metadataFilterPending && !captureLoading && !listing?.warnings.length && !trashTarget;
  function requestTrash(files: FileDescriptor[]) {
    if (!canTrash || !listing || !files.length) return;
    const observed = new Map(listing.files.map(file => [file.path, file]));
    const targets = files.map(file => observed.get(file.path)).filter((file): file is BrowserFile => Boolean(file));
    if (targets.length !== files.length || targets.some((file, index) => fileReadKey(file) !== fileReadKey(files[index]))) { setSelectionNotice('所选文件已变化，请刷新目录并重新选择。'); return; }
    setTrashResult(null); setTrashTarget(files);
  }
  function requestBatchTrash() {
    const ordered = [...visibleFiles.filter(file => batchFiles.has(file.path)), ...(listing?.files.filter(file => batchFiles.has(file.path) && !visiblePaths.has(file.path)) ?? [])];
    requestTrash(ordered.map(file => batchFiles.get(file.path)!));
  }
  function selectBatch(path: string, range = false, additive = false) {
    if (!listing || loading || metadataFilterPending) return;
    const anchor = visiblePaths.has(selectionAnchor.current) ? selectionAnchor.current : selectedPath;
    setMultiMode(true); setCompareMode(false); setSelectionNotice('');
    setBatchFiles(current => {
      if (range) {
        const start = visibleFiles.findIndex(file => file.path === anchor), end = visibleFiles.findIndex(file => file.path === path);
        const next = additive ? new Map(current) : new Map<string, FileDescriptor>();
        for (const file of visibleFiles.slice(Math.min(start < 0 ? end : start, end), Math.max(start, end) + 1)) next.set(file.path, file);
        return next;
      }
      const next = new Map(current);
      if (!multiMode && additive) { const previous = listing.files.find(file => file.path === selectedPath); if (previous) next.set(previous.path, previous); }
      const file = listing.files.find(file => file.path === path);
      if (next.has(path)) next.delete(path); else if (file) next.set(path, file);
      return next;
    });
    if (!range) selectionAnchor.current = path;
    else if (!visiblePaths.has(selectionAnchor.current)) selectionAnchor.current = anchor;
    setSelectedPath(path);
  }
  function selectAllVisible() {
    if (loading || metadataFilterPending) return;
    setMultiMode(true); setCompareMode(false); setSelectionNotice('');
    setBatchFiles(new Map(visibleFiles.map(file => [file.path, file])));
    selectionAnchor.current = selectedPath;
  }
  function exitMultiMode() { setMultiMode(false); setBatchFiles(new Map()); selectionAnchor.current = ''; setSelectionNotice(''); restoreGridFocus(); }
  function closeTrash() { setTrashTarget(null); restoreGridFocus(); }
  function restoreGridFocus() {
    requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]') || document.activeElement !== document.body && !document.activeElement?.matches(':disabled')) return;
      (gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? gridRef.current ?? searchInputRef.current)?.focus();
    });
  }
  function receiveTrashResult(result: BrowserTrashResult) {
    setTrashResult(result);
    if (!listing || !result.removedPaths.length) return;
    const removed = new Set(result.removedPaths);
    const survivors = listing.files.filter(file => !removed.has(file.path));
    const subjects = new Set(listing.files.map(file => file.path));
    const next = result.listing ?? {
      ...listing, files: survivors.map(file => ({ ...file, sidecars: [], sidecarStatus: 'incomplete' as const })),
      sidecarCount: Math.max(0, listing.sidecarCount - result.removedPaths.filter(path => !subjects.has(path)).length),
      warnings: [...listing.warnings, { path: listing.directory, reason: result.refreshError ?? '清理后未能刷新目录，请刷新后继续清理' }],
    };
    const unchanged = !next.warnings.length && survivors.length === next.files.length && survivors.every((file, index) => fileReadKey(file) === fileReadKey(next.files[index]));
    if (unchanged) {
      if (captureCache.current.listing === listing) {
        const cache = captureCache.current;
        cache.listing = next;
        for (const path of removed) { delete cache.values[path]; delete cache.errors[path]; }
        setCaptureTimes({ ...cache.values }); setCaptureErrors({ ...cache.errors });
      }
      const cache = metadataRequests.current;
      if (cache.listing === listing) metadataRequests.current = { listing: next, pending: new Map(), reads: new Map(), refresh: new Set(), recent: new Map([...cache.recent].filter(([path]) => !removed.has(path))), superseded: new Map() };
      if (metadataFilter?.listing === listing) {
        const failedPaths = new Set([...metadataFilter.failedPaths].filter(path => !removed.has(path)));
        setMetadataFilter({ ...metadataFilter, listing: next, paths: new Set([...metadataFilter.paths].filter(path => !removed.has(path))), failedPaths, errors: failedPaths.size });
      }
    }
    const index = visibleFiles.findIndex(file => file.path === selectedPath);
    const nextPaths = new Set(next.files.map(file => file.path));
    const remains = (file: FileDescriptor) => !removed.has(file.path) && nextPaths.has(file.path);
    const nextPath = visibleFiles.find(file => file.path === selectedPath && remains(file))?.path
      ?? visibleFiles.slice(index + 1).find(remains)?.path ?? visibleFiles.slice(0, index).reverse().find(remains)?.path ?? '';
    setBatchFiles(current => new Map([...current].filter(([path]) => !removed.has(path))));
    setSelectedPath(nextPath);
    if (previewPath) setPreviewPath(nextPath);
    setCompareFiles(current => current.filter(file => !removed.has(file.path)));
    setPreserveAnchorRevision(current => current + 1);
    setListing(next);
  }
  const trashFeedback = trashResult ? <div className="browser-trash-result" role="status"><span>{trashResult.removedPaths.length ? `已移入回收站 ${trashResult.removedPaths.length} 个文件。` : '未移入任何文件。'}{trashResult.stopped ? '任务已停止。' : ''}{trashResult.failures.length ? `${trashResult.failures.length} 个文件未成功，请查看任务报告。` : ''}{trashResult.refreshError}</span><TaskReportAction reportId={trashResult.reportId} reportError={trashResult.reportError} /></div> : null;

  if (!root && !listing) {
    return (
      <EmptyState
        icon={<Images />}
        title="选择一处素材目录"
        action={<Button tone="primary" onClick={() => void chooseRoot()}><FolderOpen size={17} />选择浏览起点</Button>}
      >
        浏览当前文件夹中的图片、RAW、视频与元数据；清理素材前会单独核对并确认回收范围。
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </EmptyState>
    );
  }

  const currentDirectory = listing?.directory ?? root;
  const directoryName = currentDirectory.split('/').filter(Boolean).at(-1) || '/';
  const singleViewActive = viewMode === 'single' && !multiMode && !compareMode;
  const selectedIndex = visibleFiles.findIndex(file => file.path === selectedPath);
  const currentSingleFile = selectedIndex >= 0 ? visibleFiles[selectedIndex] : visibleFiles[0];
  const currentSingleIndex = currentSingleFile ? visibleFiles.findIndex(file => file.path === currentSingleFile.path) : -1;
  const moveSingle = (delta: number) => {
    if (!visibleFiles.length || currentSingleIndex < 0) return;
    const next = visibleFiles[Math.max(0, Math.min(visibleFiles.length - 1, currentSingleIndex + delta))];
    if (next) setSelectedPath(next.path);
  };
  const viewTools = <div className="browser-view-tools"><Button tone="quiet" aria-pressed={multiMode} onClick={() => { if (multiMode) exitMultiMode(); else { setViewMode('grid'); setMultiMode(true); setCompareMode(false); } }}>{multiMode ? '结束多选' : '多选素材'}</Button><Button tone="quiet" aria-pressed={compareMode} onClick={() => { setViewMode('grid'); exitMultiMode(); setCompareMode(value => !value); }}><Columns2 size={15} />{compareMode ? '结束挑选照片' : '挑选照片对比'}</Button><IconButton label="延时素材体检" disabled={!listing || loading} onClick={() => setShowTimelapseAudit(true)}><Film size={17} /></IconButton></div>;
  const clearFilters = () => { setSearch(''); setKindFilter('all'); setMetadataQuery(''); searchInputRef.current?.focus(); };
  const hasFilters = Boolean(search.trim() || kindFilter !== 'all' || metadataQuery.trim());

  return (
    <>
      <div className="browser-toolbar">
        <div className="browser-location-bar">
          <div className="browser-location-bar__actions">
            <IconButton label="后退" title="后退 (Alt+←)" aria-keyshortcuts="Alt+ArrowLeft" disabled={history.index <= 0} onClick={() => void loadDirectory(history.entries[history.index - 1], { historyIndex: history.index - 1 })}>
              <ChevronLeft size={17} />
            </IconButton>
            <IconButton label="前进" title="前进 (Alt+→)" aria-keyshortcuts="Alt+ArrowRight" disabled={history.index >= history.entries.length - 1} onClick={() => void loadDirectory(history.entries[history.index + 1], { historyIndex: history.index + 1 })}>
              <ChevronRight size={17} />
            </IconButton>
            <IconButton label="刷新当前目录" disabled={!listing} onClick={() => { if (listing) void loadDirectory(listing.directory, { refresh: true, remember: false }); }}>
              <RefreshCw size={17} />
            </IconButton>
            <IconButton label="返回浏览起点" title="返回浏览起点" disabled={!listing || listing.directory === root} onClick={() => void loadDirectory(root)}>
              <Home size={17} />
            </IconButton>
          </div>
          <details className="browser-current-path" ref={pathDetailsRef} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
            <summary title={currentDirectory} aria-label={`当前目录 ${currentDirectory}`}><FolderOpen size={15} /><span className="browser-location-bar__path">{currentDirectory.slice(0, -directoryName.length)}</span><strong>{directoryName}</strong><ChevronDown size={13} /></summary>
            <div className="browser-path-popover"><strong>当前目录完整路径</strong><textarea aria-label="当前目录完整路径" readOnly value={currentDirectory} onFocus={event => event.target.select()} /><Button tone="quiet" onClick={() => { if (pathDetailsRef.current) { pathDetailsRef.current.open = false; pathDetailsRef.current.querySelector('summary')?.focus(); } }}>收起完整路径</Button></div>
          </details>
          <Button tone="quiet" className="browser-path-toggle" onClick={() => void chooseRoot()}>更换浏览起点</Button>
        </div>
        <div className="browser-toolbar__controls">
          <div className="search-field">
            <Search size={16} />
            <input ref={searchInputRef} aria-label="搜索当前目录" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索当前目录" />
            {search ? <button type="button" className="search-field__clear" aria-label="清除文件名搜索" onClick={() => { setSearch(''); searchInputRef.current?.focus(); }}><X size={14} /></button> : null}
          </div>
          <Button tone="quiet" className="browser-filter-toggle" aria-expanded={metadataExpanded} aria-controls="browser-metadata-filter" onClick={() => { setMetadataExpanded(value => !value); if (!metadataExpanded) requestAnimationFrame(() => metadataInputRef.current?.focus()); }}><SlidersHorizontal size={15} />元数据筛选{metadataQuery.trim() ? <span className="browser-filter-active" title={metadataQuery}>1</span> : null}</Button>
          <span className="browser-toolbar-spacer" />
          <label className="browser-sort"><span>排序</span><select
            value={sortField}
            onChange={(event) => void changeSort(event.target.value as BrowserSortField, sortDirection)}
            aria-label="排序字段"
          >
            <option value="name">文件名</option>
            <option value="captureTime">拍摄时间</option>
            <option value="modifiedTime">修改时间</option>
          </select></label>
          <IconButton
            label={sortDirection === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序'}
            onClick={() => void changeSort(sortField, sortDirection === 'asc' ? 'desc' : 'asc')}
          >
            {sortDirection === 'asc' ? <ArrowUp size={17} /> : <ArrowDown size={17} />}
          </IconButton>
          {!singleViewActive ? (
            <label className="thumbnail-size">
              <span>缩略图</span>
              <input type="range" aria-label="缩略图大小" min="132" max="260" value={thumbSize} onChange={(event) => setThumbSize(Number(event.target.value))} />
            </label>
          ) : null}
          <div className="browser-view-mode" role="group" aria-label="浏览视图">
            <button type="button" aria-label="网格视图" aria-pressed={!singleViewActive} onClick={() => setViewMode('grid')}>
              <LayoutGrid size={14} aria-hidden="true" /><span>网格</span>
            </button>
            <button type="button" aria-label="单图视图" aria-pressed={singleViewActive} disabled={multiMode || compareMode} onClick={() => setViewMode('single')}>
              <ImageIcon size={14} aria-hidden="true" /><span>单图</span>
            </button>
          </div>
          <div className="browser-panel-tools" role="group" aria-label="浏览面板">
          <IconButton label={showFolders ? '收起文件夹栏' : '展开文件夹栏'} aria-expanded={showFolders} aria-controls="browser-folder-rail" onClick={() => setShowFolders(value => !value)}>{showFolders ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}</IconButton>
          <IconButton label={showInspector ? '收起检查器' : '展开检查器'} aria-pressed={showInspector} onClick={() => setShowInspector(value => !value)}>{showInspector ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</IconButton>
          </div>
          {headingHost ? createPortal(viewTools, headingHost) : viewTools}
        </div>
        <div id="browser-metadata-filter" className="browser-metadata-filter search-field" hidden={!metadataExpanded}>
          <Search size={16} />
          <input ref={metadataInputRef} aria-label="元数据筛选" value={metadataQuery} onChange={(event) => setMetadataQuery(event.target.value)} placeholder="按相机、镜头、ISO 等元数据筛选当前目录" />
          {metadataQuery ? <button type="button" className="search-field__clear" aria-label="清除元数据筛选" onClick={() => { setMetadataQuery(''); metadataInputRef.current?.focus(); }}><X size={14} /></button> : null}
          <small>读取完成后一次性更新</small>
        </div>
        {hasFilters ? <div className="browser-active-filters" role="group" aria-label="当前筛选条件">
          <span>当前筛选</span>
          {search.trim() ? <button type="button" title={search} aria-label={`移除文件名筛选 ${search.trim()}`} onClick={() => { setSearch(''); searchInputRef.current?.focus(); }}><span>文件名：{search.trim()}</span><X size={13} aria-hidden="true" /></button> : null}
          {kindFilter !== 'all' ? <button type="button" aria-label="移除文件类型筛选" onClick={() => { setKindFilter('all'); searchInputRef.current?.focus(); }}><span>类型：{kindFilters.find(item => item.value === kindFilter)?.label}</span><X size={13} aria-hidden="true" /></button> : null}
          {metadataQuery.trim() ? <button type="button" title={metadataQuery} aria-label={`移除元数据筛选 ${metadataQuery.trim()}`} onClick={() => { setMetadataQuery(''); searchInputRef.current?.focus(); }}><span>元数据：{metadataQuery.trim()}</span><X size={13} aria-hidden="true" /></button> : null}
          <Button tone="quiet" onClick={clearFilters}>清除全部筛选</Button>
        </div> : null}
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {actionError ? <Notice tone="danger">{actionError}</Notice> : null}
      {listing?.warnings.length ? (
        <Notice tone="warning" title={`${listing.warnings.length} 个项目读取失败`}>
          <details>
            <summary>查看未读取的路径</summary>
            <ul>
              {listing.warnings.slice(0, 20).map((warning) => (
                <li key={warning.path}><code>{warning.path}</code>：{warning.reason}</li>
              ))}
            </ul>
            {listing.warnings.length > 20 ? <p>另有 {listing.warnings.length - 20} 项未展开。</p> : null}
          </details>
        </Notice>
      ) : null}
      {sortField === 'captureTime' && listing ? <small>有时区的时间先按实际时刻排序；未知时区另组按相机时间排序，缺失时间排末尾。</small> : null}
      {captureLoading ? <div className="background-status"><Spinner label={`读取当前目录的拍摄时间 ${captureProgress.completed} / ${captureProgress.total}，完成后统一排序`} /></div> : null}
      {sortField === 'captureTime' && Object.keys(captureErrors).length > 0 ? <div role="status" aria-live="polite"><Notice tone="warning"><div className="metadata-read-warning">
        <span>{Object.keys(captureErrors).length} 个文件的拍摄时间读取失败，排序结果可能不完整。</span>
        <details><summary>查看拍摄时间读取失败原因</summary><p>{[...new Set(Object.values(captureErrors))].slice(0, 3).join('；')}</p></details>
        <Button tone="quiet" disabled={captureLoading} onClick={retryCaptureTimes}>重试未读取的拍摄时间</Button>
      </div></Notice></div> : null}
      {metadataFilterQuery && metadataFilter && !metadataFilterPending && metadataFilter.errors > 0 ? (
        <Notice tone="warning"><div className="metadata-read-warning">
          <span>{metadataFilter.errors} 个文件的元数据未能完整读取，筛选结果可能不完整。</span>
          <Button tone="quiet" onClick={retryIncompleteFilter}>重试未完整读取的元数据</Button>
        </div></Notice>
      ) : null}

      {!multiMode && (compareMode || compareFiles.length) ? <div className="browser-comparison-tools">
        <strong>已选 {compareFiles.length} / 4</strong><span>可跨目录挑选</span>
        <div className="browser-comparison-queue">{compareFiles.map((file, index) => <button className="comparison-chip" key={file.path} title={file.path} aria-label={`移除对比照片 ${file.name}`} onClick={() => setCompareFiles(current => current.filter(item => item.path !== file.path))}><Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={128} alt="" className="comparison-chip__thumbnail" /><span>{index + 1} · {file.name}</span><X size={13} aria-hidden="true" /></button>)}</div>
        <Button tone="quiet" disabled={!compareFiles.length} onClick={() => { setCompareFiles([]); setCompareNotice(''); }}>清空对比选择</Button>
        <Button tone="primary" disabled={compareFiles.length < 2} onClick={() => setComparing(true)}>开始对比</Button>
      </div> : null}
      {compareNotice ? <div className="browser-compare-notice" role="status">{compareNotice}</div> : null}
      {multiMode ? <div className="browser-batch-tools" role="group" aria-label="素材多选操作" onKeyDown={event => {
        if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) { event.preventDefault(); exitMultiMode(); }
      }}>
        <strong role="status">已选 {batchFiles.size} 个素材{hiddenSelected ? `（${hiddenSelected} 项不在当前筛选）` : ''}</strong>
        <span>Shift 连选 · 空格勾选</span>
        <Button tone="quiet" disabled={loading || metadataFilterPending || !visibleFiles.length} onClick={selectAllVisible}>全选当前结果</Button>
        <Button tone="quiet" disabled={!batchFiles.size} onClick={() => { setBatchFiles(new Map()); selectionAnchor.current = ''; restoreGridFocus(); }}>清空选择</Button>
        <Button tone="danger" disabled={!canTrash || !batchFiles.size} onClick={requestBatchTrash}>将所选素材移入回收站</Button>
      </div> : null}
      {selectionNotice ? <div className="browser-compare-notice" role="status">{selectionNotice}</div> : null}
      <div ref={layoutRef} className={`browser-layout ${showInspector ? '' : 'browser-layout--no-inspector'} ${showFolders ? '' : 'browser-layout--no-folders'}`} style={{ '--browser-tree-width': `${treeWidth}px` } as CSSProperties}
        onKeyDown={event => {
          if (document.querySelector('[role="dialog"][aria-modal="true"]') || !(event.target instanceof Element) || !event.target.closest('.media-grid, .media-inspector, .browser-single-view')) return;
          if (!ownsPreviewKeys(event.target) && !event.nativeEvent.isComposing) {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') { event.preventDefault(); selectAllVisible(); return; }
            if (multiMode && event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); exitMultiMode(); return; }
            if (singleViewActive && event.target.closest('.browser-single-view') && !modifiedShortcut(event.nativeEvent)) {
              const key = navigationKey(event);
              if (key === 'ArrowLeft' || (keyboardMode === 'vim' && key === 'ArrowUp')) { event.preventDefault(); moveSingle(-1); return; }
              if (key === 'ArrowRight' || (keyboardMode === 'vim' && key === 'ArrowDown')) { event.preventDefault(); moveSingle(1); return; }
              if (keyboardMode === 'vim' && key === 'Home') { event.preventDefault(); moveSingle(-currentSingleIndex); return; }
              if (keyboardMode === 'vim' && key === 'End') { event.preventDefault(); moveSingle(visibleFiles.length - 1 - currentSingleIndex); return; }
            }
          }
          if (trashKey(event)) { if (multiMode) requestBatchTrash(); else if (sourceSelected) requestTrash([sourceSelected]); }
        }}>
        <BrowserDirectoryTree root={root} listing={listing} sidecarExtensions={preferences.sidecarExtensions} onNavigate={directory => { if (directory !== listing?.directory) void loadDirectory(directory); }} />

        <div
          className="browser-tree-resizer"
          role="separator"
          aria-label="调整文件树宽度"
          title="拖动调整文件树宽度"
          aria-orientation="vertical"
          aria-controls="browser-folder-rail"
          aria-valuemin={180}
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
            else if (event.key === 'Home') setClampedTreeWidth(180);
            else if (event.key === 'End') setClampedTreeWidth(maxTreeWidth());
            else return;
            event.preventDefault();
          }}
        />

        <section className="media-grid-wrap" tabIndex={-1} aria-label="素材浏览结果">
          <div className="media-grid-heading">
            <div className="browser-kind-filters" role="group" aria-label="文件类型">
              {kindFilters.map(({ value, label }) => <button key={value} type="button" data-kind={value} aria-pressed={kindFilter === value} onClick={() => setKindFilter(value)}><span>{label}</span><small>{metadataFilterPending ? '…' : kindCounts[value]}</small></button>)}
            </div>
          </div>
          <div className="browser-result-summary"><span role="status">{metadataFilterPending ? `正在按元数据筛选 · ${filterProgress.completed} / ${filterProgress.total}` : `${visibleFiles.length} 个素材`}</span><small>{compareMode ? '照片与 RAW · 最多 4 张' : '仅当前目录 · 不含子文件夹'}</small></div>
          {loading ? (
            <div className="browser-grid-loading"><Spinner label="正在读取目录" /><div className="browser-grid-skeleton" aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <div key={index} />)}</div></div>
          ) : metadataFilterPending ? (
            <div className="inline-empty"><Spinner label="正在按元数据筛选当前目录" /></div>
          ) : visibleFiles.length === 0 ? (
            <div className="inline-empty"><File size={21} />{
              listing?.files.length === 0
                ? listing.directories.length > 0
                  ? '当前目录没有直接素材，请从左侧选择子文件夹'
                  : '当前目录没有素材'
                : '当前筛选下没有素材'
            }{listing?.files.length && (search || kindFilter !== 'all' || metadataQuery) ? <Button onClick={clearFilters}>清除筛选</Button> : null}</div>
          ) : singleViewActive && currentSingleFile ? (
            <div className="browser-single-view" aria-label="单图浏览">
              {['image', 'raw', 'video'].includes(currentSingleFile.kind) ? (
                <SingleFilePreview
                  key={currentSingleFile.path}
                  file={currentSingleFile}
                  compact
                  externalInspector
                  externalMetadata={selected?.path === currentSingleFile.path
                    ? (selectedMetadataError ? metadataReadFailure(selected.path, selectedMetadata, selectedMetadataError) : selectedMetadata)
                    : null}
                  externalMetadataLoading={selected?.path === currentSingleFile.path ? metadataLoading : false}
                  onRetryExternalMetadata={refreshSelectedMetadata}
                  headerLeft={<>
                    <div className="file-preview__navigation" role="group" aria-label="切换浏览文件">
                      <IconButton label="上一项" title="上一项（←）" disabled={currentSingleIndex <= 0} onClick={() => moveSingle(-1)}><ChevronLeft size={17} /></IconButton>
                      <span className="file-preview__position" aria-live="polite">{currentSingleIndex + 1} / {visibleFiles.length}</span>
                      <IconButton label="下一项" title="下一项（→）" disabled={currentSingleIndex >= visibleFiles.length - 1} onClick={() => moveSingle(1)}><ChevronRight size={17} /></IconButton>
                    </div>
                    <div className="file-preview__identity" title={currentSingleFile.path}>
                      <code><strong>{currentSingleFile.name}</strong></code>
                      <span className="file-preview__stat">{formatBytes(currentSingleFile.size)}</span>
                    </div>
                  </>}
                  headerActions={<IconButton label="全窗口预览" title="全窗口预览" onClick={() => setPreviewPath(currentSingleFile.path)}><Maximize2 size={16} /></IconButton>}
                />
              ) : (
                <div className="file-preview__generic-layout">
                  <header className="single-file-preview__bar">
                    <div className="single-file-preview__bar-left">
                      <div className="file-preview__navigation" role="group" aria-label="切换浏览文件">
                        <IconButton label="上一项" title="上一项（←）" disabled={currentSingleIndex <= 0} onClick={() => moveSingle(-1)}><ChevronLeft size={17} /></IconButton>
                        <span className="file-preview__position" aria-live="polite">{currentSingleIndex + 1} / {visibleFiles.length}</span>
                        <IconButton label="下一项" title="下一项（→）" disabled={currentSingleIndex >= visibleFiles.length - 1} onClick={() => moveSingle(1)}><ChevronRight size={17} /></IconButton>
                      </div>
                      <div className="file-preview__identity" title={currentSingleFile.path}>
                        <code><strong>{currentSingleFile.name}</strong></code>
                        <span className="file-preview__stat">{formatBytes(currentSingleFile.size)}</span>
                      </div>
                    </div>
                    <div className="single-file-preview__controls">
                      <IconButton label="全窗口预览" title="全窗口预览" onClick={() => setPreviewPath(currentSingleFile.path)}><Maximize2 size={16} /></IconButton>
                    </div>
                  </header>
                  <div className="file-preview__paper is-generic"><div className="file-preview__generic">
                    <File size={56} strokeWidth={1.2} /><strong>{currentSingleFile.extension || '无后缀'}</strong><span>此格式使用通用文件预览</span>
                  </div></div>
                </div>
              )}
              <VirtualFilmstrip files={visibleFiles} index={currentSingleIndex} onSelect={(nextIndex) => {
                const next = visibleFiles[nextIndex];
                if (next) setSelectedPath(next.path);
              }} />
            </div>
          ) : (
            <VirtualMediaGrid files={visibleFiles} preserveAnchorRevision={preserveAnchorRevision} thumbSize={thumbSize} gridRef={gridRef} selectedPath={selectedPath} onSelect={setSelectedPath} onRangeSelect={compareMode ? undefined : path => selectBatch(path, true)}
              renderFile={(file, index) => (
                <button
                  key={file.path}
                  data-grid-index={index}
                  tabIndex={selectedPath === file.path ? 0 : -1}
                  className={`media-card ${selectedPath === file.path ? 'is-selected' : ''} ${compareFiles.some(item => item.path === file.path) ? 'is-compare-selected' : ''} ${multiMode && batchFiles.has(file.path) ? 'is-batch-selected' : ''}`}
                  aria-pressed={compareMode ? compareFiles.some(item => item.path === file.path) : multiMode ? batchFiles.has(file.path) : selectedPath === file.path}
                  onClick={event => {
                    if (compareMode) toggleCompareFile(file);
                    else if (multiMode || event.ctrlKey || event.metaKey || event.shiftKey) { if (event.detail < 2) selectBatch(file.path, event.shiftKey, event.ctrlKey || event.metaKey); }
                    else setSelectedPath(file.path);
                  }}
                  onDoubleClick={() => { if (!compareMode) { if (multiMode) setBatchFiles(current => new Map(current).set(file.path, file)); setPreviewPath(file.path); } }}
                  onKeyDown={(event) => {
                    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'Enter' && (event.key !== ' ' || compareMode))) return;
                    event.preventDefault();
                    if (multiMode && event.key === ' ') selectBatch(file.path);
                    else if (compareMode) toggleCompareFile(file);
                    else { setSelectedPath(file.path); setPreviewPath(file.path); }
                  }}
                >
                  <div className="media-card__visual">
                    {multiMode ? <span className={`browser-batch-check ${batchFiles.has(file.path) ? 'is-checked' : ''}`} aria-hidden="true">{batchFiles.has(file.path) ? <Check size={15} /> : null}</span> : null}
                    {compareFiles.some(item => item.path === file.path) ? <span className="comparison-check" aria-hidden="true"><Check size={18} /></span> : null}
                    <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={Math.min(512, Math.ceil(thumbSize * 2))} alt={file.name} lazy root={gridRef} />
                    <span className={`format-stamp format-stamp--${file.kind}`}>{file.extension || 'FILE'}</span>
                    {!compareMode && selectedPath === file.path ? <span className="browser-current-file"><Check size={11} />当前</span> : null}
                    {file.sidecars.length > 0 || file.possibleSidecars?.length || file.sidecarStatus === 'incomplete' ? (
                      <span className="sidecar-badge" title={sidecarSummary(file)}>
                        <Paperclip size={12} />{file.sidecarStatus === 'incomplete' ? '归属未确认'
                          : `${file.sidecars.length}${file.possibleSidecars?.length ? ` · 待确认 ${file.possibleSidecars.length}` : ''}`}
                      </span>
                    ) : null}
                  </div>
                  <strong title={file.name}>{file.name}</strong>
                  <span>
                    {formatBytes(file.size)}
                    {sortField === 'captureTime' ? captureErrors[file.path] ? ' · 拍摄时间读取失败' : !(file.path in captureTimes) ? ' · 拍摄时间未读取' : captureTimes[file.path] == null ? ' · 无拍摄时间' : '' : ''}
                  </span>
                </button>
              )}
            />
          )}
        </section>

        {showInspector ? <aside className="media-inspector">
          <div className="browser-inspector-heading"><h2>检查器</h2><IconButton label="收起检查器" onClick={() => { setShowInspector(false); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.browser-toolbar [aria-label="展开检查器"]')?.focus()); }}><PanelRightClose size={15} /></IconButton></div>
          {selected ? (
            <>
              <div className="media-inspector__preview" onDoubleClick={() => setPreviewPath(selected.path)}>
                {trashExecuting ? <Spinner label="正在移入回收站" /> : <Thumbnail path={selected.path} kind={selected.kind} identity={selected.identity} ctimeMs={selected.ctimeMs} size={760} alt={selected.name} retryable />}
                <IconButton label="全窗口预览" onClick={() => setPreviewPath(selected.path)}>
                  <Maximize2 size={17} />
                </IconButton>
              </div>
              {selected.kind === 'raw' ? <div className="browser-raw-note">RAW · 内嵌预览</div> : null}
              <div className="media-inspector__title">
                <span className={`format-stamp format-stamp--${selected.kind}`}>{selected.extension || 'FILE'}</span>
                <strong title={selected.name}>{selected.name}</strong>
                <small>{formatBytes(selected.size)} · {formatDate(selected.mtimeMs)}</small>
              </div>
              <div className="media-inspector__actions">
                <Button tone="quiet" aria-label={copiedPath === selected.path ? '已复制路径' : '复制路径'} onClick={() => void copySelectedPath(selected.path)}>{copiedPath === selected.path ? <Check size={15} /> : <Copy size={15} />}{copiedPath === selected.path ? '已复制' : '复制路径'}</Button>
                <Button tone="quiet" aria-label="在文件管理器中显示" onClick={() => void showSelectedInFolder(selected.path)}><FolderSearch size={15} />定位</Button>
                <IconButton label="用默认应用打开" onClick={() => void openSelectedPath(selected.path)}><SquareArrowOutUpRight size={17} /></IconButton>
                {!multiMode ? <IconButton label="移入回收站" title={keyboardMode === 'vim' ? '移入回收站（Delete / dd）' : '移入回收站（Delete）'} disabled={!canTrash} onClick={() => requestTrash([selected])}><Trash2 size={17} /></IconButton> : null}
              </div>
              {selected.sidecars.length > 0 || selected.possibleSidecars?.length || selected.sidecarStatus === 'incomplete' ? (
                <div className="sidecar-list" aria-label="附属文件归属">
                  <span><Paperclip size={14} />附属文件</span>
                  {selected.sidecarStatus === 'incomplete' ? <small>当前目录读取不完整，归属尚未确认；请刷新目录后核对。</small> : null}
                  {selected.sidecars.length ? <><strong>唯一归属 · {selected.sidecars.length} 个</strong>
                    {selected.sidecars.map(pathValue => <small key={pathValue} title={pathValue}>{pathValue.split('/').at(-1)}</small>)}</> : null}
                  {selected.possibleSidecars?.length ? <><strong>{selected.sidecarStatus === 'incomplete' ? '待核对候选' : '归属待确认'} · {selected.possibleSidecars.length} 个</strong>
                    <small>{selected.sidecarStatus === 'incomplete' ? '以下仅为已读路径中的候选，不能据此确认归属。' : '同目录存在多个可能主体，这些附属文件尚未唯一归属。'}</small>
                    {selected.possibleSidecars.map(pathValue => <small key={pathValue} title={pathValue}>{pathValue.split('/').at(-1)}</small>)}</> : null}
                </div>
              ) : null}
              <div className="media-inspector__metadata-toolbar"><div className="tab-switch">
                <button className={metadataMode === 'summary' ? 'is-active' : ''} onClick={() => setMetadataMode('summary')}>概要</button>
                <button className={metadataMode === 'all' ? 'is-active' : ''} onClick={() => setMetadataMode('all')}>全部元数据</button>
              </div><MetadataRefreshButton onRefresh={refreshSelectedMetadata} loading={metadataLoading} /></div>
              <div className="media-inspector__metadata">
                <MetadataList metadata={selectedMetadataError ? metadataReadFailure(selected.path, selectedMetadata, selectedMetadataError) : selectedMetadata}
                  mode={metadataMode} onRetry={refreshSelectedMetadata} loading={metadataLoading} />
              </div>
            </>
          ) : (
            <div className="inline-empty"><Images size={22} />选择一项查看元数据</div>
          )}
        </aside> : null}
      </div>
      <footer className="browser-statusbar" aria-label="浏览状态">
        <span><ShieldCheck size={13} />浏览与清理</span><span>{visibleFiles.length} / {listing?.files.length ?? 0} 个素材</span><span>{compareMode ? `对比已选 ${compareFiles.length} 张` : selected ? `当前第 ${visibleFiles.findIndex(file => file.path === selectedPath) + 1} / ${visibleFiles.length} 项` : '未选择素材'}</span>
        <span className="browser-statusbar__task" role="status">{loading ? '正在读取目录' : metadataFilterPending ? `元数据筛选 · ${filterProgress.completed} / ${filterProgress.total}` : captureLoading ? '正在读取拍摄时间' : listing?.warnings.length ? '目录读取不完整' : error ? '目录状态需检查' : '目录已读取'}</span>
        <span className="browser-statusbar__keys"><kbd>{keyboardMode === 'vim' ? 'hjkl' : '↑↓←→'}</kbd> 选片 {keyboardMode === 'vim' ? <><kbd>/</kbd> 搜索 </> : null}<kbd>空格</kbd> 大图</span>
      </footer>
      {copiedPath ? <span className="browser-copy-feedback" role="status">已复制完整路径</span> : null}
      {!previewPath ? trashFeedback : null}

      {showTimelapseAudit ? <TimelapseAuditDialog initialDirectory={listing?.directory ?? ''} onClose={() => setShowTimelapseAudit(false)} /> : null}
      {comparing ? <PhotoComparison files={compareFiles} onClose={() => setComparing(false)} /> : null}
      {previewPath ? (
        <MediaPreview
          files={visibleFiles}
          initialPath={previewPath}
          onSelect={(file) => setSelectedPath(file.path)}
          onClose={closePreview}
          onMetadataRead={receivePreviewMetadata}
          onRequestTrash={canTrash ? file => requestTrash([file]) : undefined}
          suspended={trashExecuting}
          feedback={trashFeedback}
        />
      ) : null}
      {trashTarget ? <BrowserTrashDialog root={root} files={trashTarget} onClose={closeTrash} onResult={receiveTrashResult} onExecuting={busy => { setTrashExecuting(busy); onExecutionStateChange?.(busy); }} /> : null}
    </>
  );
}
