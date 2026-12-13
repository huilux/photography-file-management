import { FolderWorkbench } from '../components/entry/FolderWorkbench';
import { TaskReportAction } from '../components/TaskReportDialog';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  ArrowRight,
  Minus,
  Columns2,
  Link2,
  PanelRightOpen,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  FileDescriptor,
  ReconcileDeleteRequest,
  ReconcileDeleteResult,
  ReconcileResult,
  ReconcileRow,
  ReconcileStatus,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { ConfirmationHeading, ConfirmationHint, ConfirmationModal } from '../components/ConfirmationModal';
import { MetadataInspector } from '../components/MetadataInspector';
import { ViewerDialog } from '../components/ViewerDialog';
import { useFileMetadata } from '../lib/use-file-metadata';
import { fileReadKey } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys } from '../lib/preview-shortcuts';
import { PreviewPanel, initialCompareView, type CompareView } from '../components/PreviewPanel';
import { PathDetails } from '../components/PathDetails';
import { DirectoryExtensions } from '../components/DirectoryExtensions';
import { CleanupStatus } from '../components/CleanupStatus';
import { useCleanupTask } from '../lib/useCleanupTask';
import { useFindField } from '../components/FileLocator';
import { PaginatedList } from '../components/PaginatedList';
import { PreparationStatus } from '../components/PreparationStatus';
import { usePreparationTask } from '../lib/usePreparationTask';
import { Button, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import {
  errorMessage,
  formatBytes,
  formatDate,
  naturalCollator,
  parseExtensionInput,
} from '../lib/format';

const statusCopy: Record<
  ReconcileStatus,
  { label: string; short: string; icon: typeof Check }
> = {
  matched: { label: '已配对', short: '相同主体', icon: Check },
  'only-a': { label: '仅 A 存在', short: 'B 缺少对应文件', icon: ArrowLeft },
  'only-b': { label: '仅 B 存在', short: 'A 缺少对应文件', icon: ArrowRight },
  conflict: { label: '命名冲突', short: '同侧有多个同名主体', icon: AlertTriangle },
};

function FileCell({
  files,
  side,
  status,
  onOpen,
  checkedPaths,
  onToggleFile,
  deleteDisabled,
}: {
  files: FileDescriptor[];
  side: 'A' | 'B';
  status: ReconcileStatus;
  onOpen: (filePath: string) => void;
  checkedPaths: ReadonlySet<string>;
  onToggleFile: (filePath: string) => void;
  deleteDisabled: boolean;
}) {
  if (!files.length) {
    return (
      <div className="diff-file diff-file--missing">
        <div className="diff-file__missing-mark">
          <Minus size={16} />
        </div>
        <div>
          <strong>缺少对应文件</strong>
          <span>目录 {side} 中没有同名主体</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`diff-file-stack ${files.length > 1 ? 'is-conflict' : ''}`}>
      {files.map((file) => (
        <div className={`diff-file-choice ${checkedPaths.has(file.path) ? 'is-checked' : ''}`} key={file.path}>
          {status !== 'matched' ? (
            <input
              className="diff-file-choice__checkbox"
              type="checkbox"
              aria-label={`选择 ${side} 侧 ${file.name}`}
              checked={checkedPaths.has(file.path)}
              disabled={deleteDisabled}
              onClick={(event) => event.stopPropagation()}
              onChange={() => onToggleFile(file.path)}
            />
          ) : null}
        <button
          className="diff-file"
          disabled={deleteDisabled}
          aria-pressed={status !== 'matched' ? checkedPaths.has(file.path) : undefined}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            if (!event.repeat) onOpen(file.path);
          }}
          onClick={() => {
            if (status !== 'matched') onToggleFile(file.path);
          }}
          onDoubleClick={() => onOpen(file.path)}
          title={status === 'matched' ? '双击或按 Enter 进入大图对比' : '单击或按空格勾选，双击或按 Enter 进入大图对比'}
        >
          <div className="diff-file__thumb">
            <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={420} alt={file.name} lazy />
          </div>
          <div className="diff-file__meta">
            <strong className="end-ellipsis" title={file.name}><bdi dir="ltr">{file.name}</bdi></strong>
            <span>
              <span className={`format-stamp format-stamp--${file.kind}`}>{file.extension || 'FILE'}</span>
              {formatBytes(file.size)}
              <i aria-hidden="true">·</i>
              <time>{formatDate(file.mtimeMs)}</time>
            </span>
          </div>
        </button>
        </div>
      ))}
    </div>
  );
}

interface DiffRowProps {
  row: ReconcileRow;
  position: number;
  totalRows: number;
  selected: boolean;
  onSelect: (key: string) => void;
  onOpen: (row: ReconcileRow, filePath?: string) => void;
  onDeleteSide: (row: ReconcileRow, side: 'A' | 'B') => void;
  deleteDisabled: boolean;
  checkedPaths: ReadonlySet<string>;
  onToggleFile: (filePath: string) => void;
}

const DiffRow = memo(function DiffRow({
  row,
  position,
  totalRows,
  selected,
  onSelect,
  onOpen,
  onDeleteSide,
  deleteDisabled,
  checkedPaths,
  onToggleFile,
}: DiffRowProps) {
  const copy = statusCopy[row.status];
  const StatusIcon = copy.icon;
  const deletableSides = (['A', 'B'] as const).filter(
    (side) => (side === 'A' ? row.filesA.length : row.filesB.length) > 0,
  );
  return (
    <div
      className={`diff-row diff-row--${row.status} ${selected ? 'is-selected' : ''}`}
      role="listitem"
      aria-posinset={position}
      aria-setsize={totalRows}
      onClick={() => onSelect(row.key)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat && event.target === event.currentTarget) onOpen(row);
      }}
      tabIndex={0}
      aria-label={`${row.displayStem}：${copy.label}`}
    >
      <FileCell files={row.filesA} side="A" status={row.status} onOpen={(filePath) => onOpen(row, filePath)} checkedPaths={checkedPaths} onToggleFile={onToggleFile} deleteDisabled={deleteDisabled} />
      <div className="diff-track">
        <span className="diff-track__stem end-ellipsis" title={row.displayStem}><bdi dir="ltr">{row.displayStem}</bdi></span>
        <span className="diff-track__badge">
          <StatusIcon size={14} />
          {copy.label}
        </span>
        {row.status !== 'matched' ? (
          <div className="diff-track__delete-group">
            {deletableSides.map((side) => (
              <button
                key={side}
                className="diff-track__delete"
                disabled={deleteDisabled}
                aria-description={`仅本行，涉及 ${(side === 'A' ? row.filesA : row.filesB).length} 个文件，需确认方式`}
                title={`仅本行 · 选择删除目录 ${side} 文件的方式`}
                onClick={(event) => {
                  event.stopPropagation();
                  onDeleteSide(row, side);
                }}
              >
                <Trash2 size={16} />
                删除 {side} 侧
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <FileCell files={row.filesB} side="B" status={row.status} onOpen={(filePath) => onOpen(row, filePath)} checkedPaths={checkedPaths} onToggleFile={onToggleFile} deleteDisabled={deleteDisabled} />
    </div>
  );
}, (previous, next) => {
  if (
    previous.row !== next.row || previous.position !== next.position || previous.totalRows !== next.totalRows || previous.selected !== next.selected ||
    previous.deleteDisabled !== next.deleteDisabled || previous.onSelect !== next.onSelect ||
    previous.onOpen !== next.onOpen || previous.onDeleteSide !== next.onDeleteSide ||
    previous.onToggleFile !== next.onToggleFile
  ) return false;
  if (previous.checkedPaths === next.checkedPaths) return true;
  return [...next.row.filesA, ...next.row.filesB].every(
    (file) => previous.checkedPaths.has(file.path) === next.checkedPaths.has(file.path),
  );
});

const VIRTUAL_LIST_FALLBACK_HEIGHT = 640;

// One 76px file line per candidate plus the outer separator and vertical padding.
// ResizeObserver replaces the estimate when a name, conflict or font changes the line.
function estimatedDiffRowHeight(row: ReconcileRow): number {
  return 12 + Math.max(1, row.filesA.length, row.filesB.length) * 76;
}

function rowAtOffset(offsets: number[], target: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function MeasuredDiffRow({ top, rowProps, onHeight }: {
  top: number;
  rowProps: DiffRowProps;
  onHeight: (key: string, height: number) => void;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const measure = () => onHeight(rowProps.row.key, element.getBoundingClientRect().height || element.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onHeight, rowProps.row]);
  return <div className="diff-virtual-row" ref={elementRef} style={{ top }}>
    <DiffRow {...rowProps} />
  </div>;
}

function VirtualReconcileRows({
  rows,
  resetKey,
  selectedKey,
  onSelect,
  onOpen,
  onDeleteSide,
  deleteDisabled,
  checkedPaths,
  onToggleFile,
  emptyContent,
}: {
  rows: ReconcileRow[];
  resetKey: string;
  selectedKey: string;
  onSelect: (key: string) => void;
  onOpen: (row: ReconcileRow, filePath?: string) => void;
  onDeleteSide: (row: ReconcileRow, side: 'A' | 'B') => void;
  deleteDisabled: boolean;
  checkedPaths: ReadonlySet<string>;
  onToggleFile: (filePath: string) => void;
  emptyContent: React.ReactNode;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const measuredHeights = useRef(new Map<string, number>());
  const lastWidth = useRef(0);
  const [heightVersion, setHeightVersion] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(VIRTUAL_LIST_FALLBACK_HEIGHT);
  const [scrollTop, setScrollTop] = useState(0);
  const recordHeight = useCallback((key: string, height: number) => {
    const rounded = Math.ceil(height);
    if (rounded <= 0 || measuredHeights.current.get(key) === rounded) return;
    measuredHeights.current.set(key, rounded);
    setHeightVersion((version) => version + 1);
  }, []);

  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      if (width > 0 && lastWidth.current > 0 && width !== lastWidth.current) {
        measuredHeights.current.clear();
        setHeightVersion((version) => version + 1);
      }
      if (width > 0) lastWidth.current = width;
      setViewportHeight(element.clientHeight || VIRTUAL_LIST_FALLBACK_HEIGHT);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [resetKey]);

  const offsets = useMemo(() => {
    const next = new Array<number>(rows.length + 1);
    next[0] = 0;
    for (let index = 0; index < rows.length; index += 1) {
      next[index + 1] = next[index] + (measuredHeights.current.get(rows[index].key) ?? estimatedDiffRowHeight(rows[index]));
    }
    return next;
  }, [rows, heightVersion]);
  const totalHeight = offsets[rows.length];
  const clampedTop = Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight));
  const overscan = Math.max(400, viewportHeight);
  const first = rowAtOffset(offsets, Math.max(0, clampedTop - overscan));
  const last = Math.min(rows.length, rowAtOffset(offsets, clampedTop + viewportHeight + overscan) + 1);

  useLayoutEffect(() => {
    const element = listRef.current;
    if (element && element.scrollTop > Math.max(0, totalHeight - viewportHeight)) {
      element.scrollTop = Math.max(0, totalHeight - viewportHeight);
      setScrollTop(element.scrollTop);
    }
  }, [totalHeight, viewportHeight]);

  return <div className="diff-list" ref={listRef} role={rows.length ? 'list' : 'region'} aria-label="目录对账结果"
    onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
    {rows.length === 0 ? <div className="inline-empty">{emptyContent}</div> :
      <div className="diff-list__spacer" style={{ height: totalHeight }}>
        {rows.slice(first, last).map((row, offset) => {
          const index = first + offset;
          return <MeasuredDiffRow key={row.key} top={offsets[index]} onHeight={recordHeight} rowProps={{
            row, position: index + 1, totalRows: rows.length, selected: selectedKey === row.key,
            onSelect, onOpen, onDeleteSide, deleteDisabled, checkedPaths, onToggleFile,
          }} />;
        })}
      </div>}
  </div>;
}

function ComparePreview({
  row,
  initialPath,
  onClose,
}: {
  row: ReconcileRow;
  initialPath?: string;
  onClose: () => void;
}) {
  const fileA = row.filesA.find((file) => file.path === initialPath) ?? row.filesA[0];
  const fileB = row.filesB.find((file) => file.path === initialPath) ?? row.filesB[0];
  const metadataA = useFileMetadata(fileA?.path, undefined, fileReadKey(fileA));
  const metadataB = useFileMetadata(fileB?.path, undefined, fileReadKey(fileB));
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorSide, setInspectorSide] = useState<'A' | 'B'>(fileB?.path === initialPath || !fileA ? 'B' : 'A');
  const [synchronized, setSynchronized] = useState(true);
  const [views, setViews] = useState<{ A: CompareView; B: CompareView }>({
    A: initialCompareView(),
    B: initialCompareView(),
  });
  const overlayRef = useRef<HTMLDivElement>(null);
  const inspectorMetadata = inspectorSide === 'A' ? metadataA : metadataB;

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('.open-with-overlay') || modifiedShortcut(event)) return;
      if (ownsPreviewKeys(event.target)) return;
      if (event.key === '0') {
        setViews({
          A: initialCompareView('fit'),
          B: initialCompareView('fit'),
        });
      }
      if (event.key === '1') {
        setViews({
          A: initialCompareView('actual'),
          B: initialCompareView('actual'),
        });
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  function updateView(
    side: 'A' | 'B',
    updater: (current: CompareView) => CompareView,
  ) {
    setViews((current) => {
      const next = updater(current[side]);
      if (synchronized) {
        return { A: { ...next }, B: { ...next } };
      }
      return { ...current, [side]: next };
    });
  }

  function resetViews(mode: CompareView['mode']) {
    setViews({
      A: initialCompareView(mode),
      B: initialCompareView(mode),
    });
  }

  return (
    <ViewerDialog className="preview-overlay" title={`左右大图对比 · ${row.displayStem}`} closeLabel="关闭大图对比" onClose={onClose} toolbar={
        <div ref={overlayRef} className="preview-overlay__tools">
          <Button
            tone={synchronized ? 'primary' : 'quiet'}
            aria-pressed={synchronized}
            onClick={() =>
              setSynchronized((value) => {
                if (!value) {
                  setViews((current) => ({
                    A: { ...current.A },
                    B: { ...current.A },
                  }));
                }
                return !value;
              })
            }
          >
            <Link2 size={16} />
            {synchronized ? '缩放已同步' : '独立查看'}
          </Button>
          <Button
            tone="quiet"
            aria-pressed={views.A.mode === 'actual' && views.B.mode === 'actual'}
            onClick={() => resetViews(views.A.mode === 'actual' || views.B.mode === 'actual' || Math.abs(views.A.scale - 1) > 0.001 || Math.abs(views.B.scale - 1) > 0.001 ? 'fit' : 'actual')}
            title={views.A.mode === 'actual' || views.B.mode === 'actual' ? '适应窗口（快捷键 0 / 双击）' : '100% 原图（快捷键 1 / 双击）'}
          >
            {views.A.mode === 'actual' || views.B.mode === 'actual' || Math.abs(views.A.scale - 1) > 0.001 || Math.abs(views.B.scale - 1) > 0.001 ? '适应窗口' : '100%'}
          </Button>
          <IconButton className="reconcile-preview__metadata-toggle" label={showInspector ? '收起元数据' : '显示元数据'} aria-expanded={showInspector} onClick={() => setShowInspector((value) => !value)}><PanelRightOpen size={18} /></IconButton>
        </div>
      }>
      <div className={`compare-preview ${showInspector ? 'has-inspector' : ''}`}>
        <PreviewPanel
          label="A"
          file={fileA}
          metadata={metadataA.metadata}
          view={views.A}
          onViewChange={(updater) => updateView('A', updater)}
        />
        <PreviewPanel
          label="B"
          file={fileB}
          metadata={metadataB.metadata}
          view={views.B}
          onViewChange={(updater) => updateView('B', updater)}
        />
        {showInspector ? <MetadataInspector file={inspectorSide === 'A' ? fileA : fileB}
          metadata={inspectorMetadata.metadata}
          loading={inspectorMetadata.loading}
          onRetry={inspectorMetadata.retry}>
          <div className="preview-inspector__sides" role="group" aria-label="查看哪侧元数据">
            {(['A', 'B'] as const).map((side) => <button key={side} aria-pressed={inspectorSide === side} disabled={side === 'A' ? !fileA : !fileB} onClick={() => setInspectorSide(side)}>目录 {side}</button>)}
          </div>
        </MetadataInspector> : null}
      </div>
    </ViewerDialog>
  );
}

interface PendingDeletion {
  headline: string;
  targetLabel: string;
  files: FileDescriptor[];
  hiddenCount?: number;
}

function sideOnlyFiles(result: ReconcileResult, side: 'A' | 'B'): FileDescriptor[] {
  return result.rows
    .filter((row) => row.status === (side === 'A' ? 'only-a' : 'only-b'))
    .flatMap((row) => (side === 'A' ? row.filesA : row.filesB));
}

function statusForCounts(filesA: FileDescriptor[], filesB: FileDescriptor[]): ReconcileStatus {
  if (filesA.length > 1 || filesB.length > 1) return 'conflict';
  if (filesA.length === 1 && filesB.length === 1) return 'matched';
  return filesA.length === 1 ? 'only-a' : 'only-b';
}

function applyDeletedPaths(
  result: ReconcileResult,
  deletedPaths: readonly string[],
): ReconcileResult {
  const deleted = new Set(deletedPaths);
  const rows = result.rows
    .map((row) => ({
      ...row,
      filesA: row.filesA.filter((file) => !deleted.has(file.path)),
      filesB: row.filesB.filter((file) => !deleted.has(file.path)),
    }))
    .filter((row) => row.filesA.length > 0 || row.filesB.length > 0)
    .map((row) => ({ ...row, status: statusForCounts(row.filesA, row.filesB) }));
  return {
    ...result,
    rows,
    summary: {
      matched: rows.filter((row) => row.status === 'matched').length,
      onlyA: rows.filter((row) => row.status === 'only-a').length,
      onlyB: rows.filter((row) => row.status === 'only-b').length,
      conflicts: rows.filter((row) => row.status === 'conflict').length,
    },
  };
}

export function ReconcileWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [directoryA, setDirectoryA] = useState(preferences.reconcile.directoryA ?? '');
  const [directoryB, setDirectoryB] = useState(preferences.reconcile.directoryB ?? '');
  const [extensionsA, setExtensionsA] = useState(preferences.reconcile.extensionsA.join(', '));
  const [extensionsB, setExtensionsB] = useState(preferences.reconcile.extensionsB.join(', '));
  const [result, setResult] = useState<ReconcileResult | null>(null);
  const [statusFilter, setStatusFilter] = useState<ReconcileStatus | 'differences' | 'all'>('differences');
  const [setupExpanded, setSetupExpanded] = useState(true);
  const [extensionBusy, setExtensionBusy] = useState({ A: false, B: false });
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useFindField(searchRef);
  const [reviewChecks, setReviewChecks] = useState(false);
  const checkedToggle = useRef<HTMLButtonElement>(null);
  const [sort, setSort] = useState<'name' | 'modified'>('name');
  const [selectedKey, setSelectedKey] = useState('');
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [previewRow, setPreviewRow] = useState<ReconcileRow | null>(null);
  const [previewPath, setPreviewPath] = useState<string>();
  const openPreview = useCallback((row: ReconcileRow, filePath?: string) => {
    setPreviewRow(row);
    setPreviewPath(filePath);
  }, []);
  const [pendingDeletion, setPendingDeletion] = useState<PendingDeletion | null>(null);
  const [deletionMode, setDeletionMode] = useState<'trash' | 'permanent'>('trash');
  const lastConfirmedDeletionMode = useRef<'trash' | 'permanent'>('trash');
  const [deleting, setDeleting] = useState(false);
  const [deletionNotice, setDeletionNotice] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reconcileGeneration = useRef(0);
  const preparation = usePreparationTask();
  const cleanup = useCleanupTask();
  const [cleanupFailures, setCleanupFailures] = useState<ReconcileDeleteResult['failures']>([]);
  const [cleanupReport, setCleanupReport] = useState<{ reportId?: string; reportError?: string }>({});

  function invalidateReconcile() {
    reconcileGeneration.current += 1;
    void preparation.cancel().catch(() => undefined);
    void window.photography.invalidateReconcile?.().catch(() => undefined);
    setResult(null);
    setCheckedPaths(new Set());
    setReviewChecks(false);
    setPreviewRow(null);
    setPendingDeletion(null);
    setDeletionNotice(null);
    setCleanupFailures([]);
    setCleanupReport({});
    setLoading(false);
    setError('');
  }

  useEffect(() => {
    invalidateReconcile();
    return () => {
      reconcileGeneration.current += 1;
      void window.photography.invalidateReconcile?.().catch(() => undefined);
    };
  }, [JSON.stringify(preferences.sidecarExtensions)]);

  function assign(side: 'A' | 'B', path: string) {
    if (deleting) return;
    if (side === 'A') setDirectoryA(path);
    else setDirectoryB(path);
    invalidateReconcile();
  }

  function swapDirectories() {
    setDirectoryA(directoryB);
    setDirectoryB(directoryA);
    setExtensionsA(extensionsB);
    setExtensionsB(extensionsA);
    invalidateReconcile();
  }

  async function choose(side: 'A' | 'B') {
    if (deleting) return;
    const current = side === 'A' ? directoryA : directoryB;
    try {
      const choice = await window.photography.chooseDirectory(`选择目录 ${side}`, current || undefined);
      if (!choice) return;
      assign(side, choice.path);
    } catch (caught) {
      setError(`选择目录 ${side} 失败：${errorMessage(caught)}`);
    }
  }

  const requestRowDeletion = useCallback((row: ReconcileRow, side: 'A' | 'B') => {
    const files = side === 'A' ? row.filesA : row.filesB;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `删除 ${row.displayStem} 在目录 ${side} 的文件`,
      targetLabel: `目录 ${side} · ${side === 'A' ? directoryA : directoryB}`,
      files,
    });
  }, [directoryA, directoryB]);

  function toggleFiles(files: FileDescriptor[], checked: boolean) {
    if (deleting || loading) return;
    setCheckedPaths((current) => {
      const next = new Set(current);
      for (const file of files) {
        if (checked) next.add(file.path);
        else next.delete(file.path);
      }
      return next;
    });
  }

  const toggleFile = useCallback((filePath: string) => {
    if (deleting || loading) return;
    setCheckedPaths((current) => {
      const next = new Set(current);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }, [deleting, loading]);

  function requestSelectedDeletion(side: 'A' | 'B', files: FileDescriptor[], hiddenCount: number) {
    if (files.length === 0 || deleting || loading) return;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `删除目录 ${side} 已选的 ${files.length} 个文件`,
      targetLabel: `目录 ${side} · ${side === 'A' ? directoryA : directoryB}`,
      files, hiddenCount,
    });
  }

  function requestSideCleanup(side: 'A' | 'B') {
    if (!result) return;
    const files = sideOnlyFiles(result, side);
    if (files.length === 0) return;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `清理目录 ${side} 全部单侧素材`,
      targetLabel: `目录 ${side} · ${side === 'A' ? directoryA : directoryB}`,
      files, hiddenCount: files.length - visibleRows.filter(row => row.status === (side === 'A' ? 'only-a' : 'only-b')).length,
    });
  }

  async function executeDeletion() {
    if (!pendingDeletion || !result || deleting) return;
    lastConfirmedDeletionMode.current = deletionMode;
    const taskId = cleanup.start();
    if (!taskId) return;
    setDeleting(true);
    setError('');
    setCleanupFailures([]);
    setCleanupReport({});
    try {
      const request: ReconcileDeleteRequest = {
        taskId,
        planId: result.planId,
        paths: pendingDeletion.files.map((file) => file.path),
        mode: deletionMode,
      };
      const response = await window.photography.reconcileDelete(request);
      setResult((current) =>
        current ? applyDeletedPaths(current, response.deletedPaths) : current,
      );
      setCheckedPaths((current) => {
        const next = new Set(current);
        for (const filePath of response.deletedPaths) next.delete(filePath);
        return next;
      });
      setSelectedKey('');
      setPreviewRow(null);
      setPendingDeletion(null);
      setCleanupFailures(response.failures);
      setCleanupReport({ reportId: response.reportId, reportError: response.reportError });
      const deleted = new Set(response.deletedPaths);
      const remaining = pendingDeletion.files.filter(file => !deleted.has(file.path)).length;
      setDeletionNotice(
        response.stopped ? { tone: response.failures.length ? 'danger' : 'success', text: `清理已停止。已处理 ${response.deletedPaths.length} 个文件，${response.failures.length} 个失败；剩余 ${remaining} 个素材未完成清理，可重新检查后继续。` } : response.failures.length > 0
          ? {
              tone: 'danger',
              text: `${response.deletedPaths.length} 个文件已${deletionMode === 'permanent' ? '永久删除' : '移入回收站'}，${response.failures.length} 个失败，详情如下。`,
            }
          : {
              tone: 'success',
              text: deletionMode === 'permanent'
                ? `已永久删除 ${response.deletedPaths.length} 个文件，无法从回收站恢复。`
                : `已把 ${response.deletedPaths.length} 个文件移入回收站，清空回收站前都可以找回。`,
            },
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeleting(false); cleanup.finish(taskId);
    }
  }

  async function runReconcile() {
    if (deleting || loading) return;
    const nextA = parseExtensionInput(extensionsA);
    const nextB = parseExtensionInput(extensionsB);
    if (!directoryA || !directoryB || nextA.length === 0 || nextB.length === 0) {
      setError('请选择两个目录，并为两侧各填写至少一个参与后缀');
      return;
    }
    const generation = ++reconcileGeneration.current;
    const taskId = preparation.start();
    setLoading(true);
    setResult(null);
    setCheckedPaths(new Set());
    setReviewChecks(false);
    setPreviewRow(null);
    setError('');
    setCleanupFailures([]);
    setDeletionNotice(null);
    setCleanupReport({});
    try {
      const nextResult = await window.photography.reconcile({
        taskId,
        directoryA,
        directoryB,
        extensionsA: nextA,
        extensionsB: nextB,
        sidecarExtensions: preferences.sidecarExtensions,
      });
      if (generation !== reconcileGeneration.current || !preparation.isCurrent(taskId)) return;
      setResult(nextResult);
      setSetupExpanded(false);
      const firstDifference = nextResult.rows.find((row) => row.status !== 'matched');
      setSelectedKey(firstDifference?.key ?? nextResult.rows[0]?.key ?? '');
      setLoading(false);
      try {
        const saved = await window.photography.updatePreferences({
          reconcile: { directoryA, directoryB, extensionsA: nextA, extensionsB: nextB },
        });
        if (generation === reconcileGeneration.current) {
          setPreferences((current) => current
            ? { ...current, reconcile: { ...current.reconcile, directoryA, directoryB, extensionsA: nextA, extensionsB: nextB } }
            : saved);
        }
      } catch (caught) {
        if (generation === reconcileGeneration.current) {
          setError(`对账完成，但目录设置保存失败：${errorMessage(caught)}`);
        }
      }
    } catch (caught) {
      if (generation === reconcileGeneration.current) setError(errorMessage(caught));
    } finally {
      if (generation === reconcileGeneration.current) setLoading(false);
      preparation.finish(taskId);
    }
  }

  // A review row can disappear when the last check in it is cleared.
  useLayoutEffect(() => {
    if (reviewChecks && document.activeElement === document.body && !document.querySelector('[aria-modal="true"]')) {
      checkedToggle.current?.focus({ preventScroll: true });
    }
  }, [reviewChecks, checkedPaths]);
  const reviewedPaths = reviewChecks ? checkedPaths : null;
  const visibleRows = useMemo(() => {
    if (!result) return [];
    const normalizedSearch = search.trim().toLocaleLowerCase('zh-CN');
    const rows = result.rows.filter(
      (row) => reviewedPaths
        ? row.filesA.some(file => reviewedPaths.has(file.path)) || row.filesB.some(file => reviewedPaths.has(file.path))
        : (statusFilter === 'all' || (statusFilter === 'differences' ? row.status !== 'matched' : row.status === statusFilter)) &&
        (!normalizedSearch ||
          row.displayStem.toLocaleLowerCase('zh-CN').includes(normalizedSearch) ||
          [...row.filesA, ...row.filesB].some((file) =>
            file.name.toLocaleLowerCase('zh-CN').includes(normalizedSearch),
          )),
    );
    return [...rows].sort((left, right) => {
      if (sort === 'modified') {
        const leftTime = Math.max(
          ...[...left.filesA, ...left.filesB].map((file) => file.mtimeMs),
          0,
        );
        const rightTime = Math.max(
          ...[...right.filesA, ...right.filesB].map((file) => file.mtimeMs),
          0,
        );
        return rightTime - leftTime || naturalCollator.compare(left.displayStem, right.displayStem);
      }
      return naturalCollator.compare(left.displayStem, right.displayStem);
    });
  }, [result, search, statusFilter, sort, reviewedPaths]);

  const totals = useMemo(() => result?.rows.reduce((counts, row) => {
    counts.A += row.filesA.length;
    counts.B += row.filesB.length;
    return counts;
  }, { A: 0, B: 0 }), [result]);

  const sideSelections = useMemo(() => (['A', 'B'] as const).map((side) => {
    const filesOnSide = (rows: ReconcileRow[]) => rows
      .filter((row) => row.status !== 'matched')
      .flatMap((row) => side === 'A' ? row.filesA : row.filesB);
    const visibleFiles = filesOnSide(visibleRows);
    const selectedFiles = filesOnSide(result?.rows ?? []).filter((file) => checkedPaths.has(file.path));
    const visibleSelectedCount = visibleFiles.filter((file) => checkedPaths.has(file.path)).length;
    return {
      side, visibleFiles, selectedFiles, visibleSelectedCount,
      allChecked: visibleFiles.length > 0 && visibleSelectedCount === visibleFiles.length,
      hiddenSelectedCount: selectedFiles.length - visibleSelectedCount,
    };
  }), [visibleRows, result, checkedPaths]);

  let setupHint = '';
  if (!directoryA && !directoryB) setupHint = '选择两个目录后，可分别勾选参与后缀。';
  else if (!directoryA || !directoryB) setupHint = `请选择目录 ${directoryA ? 'B' : 'A'}。`;
  else if (extensionBusy.A || extensionBusy.B) setupHint = '正在统计两侧的文件后缀…';
  else if (!parseExtensionInput(extensionsA).length || !parseExtensionInput(extensionsB).length) {
    setupHint = '两侧各需选择至少一种参与后缀。';
  }
  // Include only companions already observed by main. The request still contains only subject paths.
  const deletionDetails = useMemo(() => {
    const attached: Array<{ path: string; size: number; owner: string }> = [];
    const retained = new Set<string>();
    let bytes = 0;
    for (const file of pendingDeletion?.files ?? []) {
      bytes += file.size;
      const group = result?.cleanupCompanions?.[file.path];
      if (!group) continue;
      for (const sidecar of group.attached) {
        attached.push({ ...sidecar, owner: file.name });
        bytes += sidecar.size;
      }
      for (const path of group.ambiguous) retained.add(path);
    }
    return { attached, retained: [...retained], bytes };
  }, [result, pendingDeletion]);
  const allMatched = result && result.rows.length > 0 && result.summary.matched === result.rows.length;
  const canReset = result && result.rows.length > 0 && (reviewChecks || statusFilter !== 'all' || search.trim());

  const picking = !result && !loading && setupExpanded;
  const scopeControls = (
    <div className="reconcile-setup-summary matching-controls">
      {setupExpanded ? (
        <span className="matching-controls__hint" aria-live="polite">
          {setupHint || (result ? '更改目录或参与后缀会清空当前结果和勾选。' : '对账只读，不保存历史。清理文件需另行确认。')}
        </span>
      ) : (
        <div className="reconcile-setup-summary__paths" role="group" aria-label="对账目录">
          <div className="reconcile-setup-summary__path"><strong>A</strong><PathDetails label="对账目录 A" path={directoryA} /></div>
          <div className="reconcile-setup-summary__path"><strong>B</strong><PathDetails label="对账目录 B" path={directoryB} /></div>
        </div>
      )}
      {result || loading || !setupExpanded ? (
        <Button tone="quiet" aria-controls="reconcile-scope" aria-expanded={setupExpanded} onClick={() => setSetupExpanded((value) => !value)}>
          {setupExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {setupExpanded ? '收起目录设置' : '展开目录设置'}
        </Button>
      ) : null}
      <Button tone="primary" disabled={Boolean(setupHint) || loading || deleting} onClick={() => void runReconcile()}>
        {loading ? <Spinner label="正在读取目录" /> : <>{result ? <RefreshCw size={16} /> : <Columns2 size={16} />}开始对账</>}
      </Button>
    </div>
  );

  return (
    <>
      {!picking && scopeControls}
      <FolderWorkbench active={picking} preferences={preferences} title="对账范围" footer={scopeControls}
        initialDirectory={directoryA || directoryB}
        description="先预览，再指定两侧目录。也可以直接在右侧选择。"
        tools={<IconButton label="交换两侧目录和后缀" disabled={!directoryA || !directoryB || extensionBusy.A || extensionBusy.B}
          onClick={swapDirectories}><ArrowLeftRight size={16}/></IconButton>}
        targets={[
          { label: '目录 A', mark: 'A', path: directoryA, assign: path => assign('A', path) },
          { label: '目录 B', mark: 'B', path: directoryB, assign: path => assign('B', path) },
        ]}>
        <section className="reconcile-setup matching-setup" id="reconcile-scope" hidden={!setupExpanded} aria-label="目录设置">
          <div className="reconcile-side reconcile-side--a">
            <PathPicker inTray={picking} label="目录 A" path={directoryA} disabled={deleting} onChoose={() => void choose('A')} />
            <DirectoryExtensions directory={directoryA} side="A" value={extensionsA} sidecarExtensions={preferences.sidecarExtensions}
              onChange={(value) => { setExtensionsA(value); invalidateReconcile(); }}
              onBusy={(busy) => setExtensionBusy((current) => ({ ...current, A: busy }))} />
          </div>
          <div className="reconcile-side reconcile-side--b">
            <PathPicker inTray={picking} label="目录 B" path={directoryB} disabled={deleting} onChoose={() => void choose('B')} />
            <DirectoryExtensions directory={directoryB} side="B" value={extensionsB} sidecarExtensions={preferences.sidecarExtensions}
              onChange={(value) => { setExtensionsB(value); invalidateReconcile(); }}
              onBusy={(busy) => setExtensionBusy((current) => ({ ...current, B: busy }))} />
          </div>
          {picking && <details className="entry-method">
            <summary>如何配对文件？</summary>
            <p>只比较当前层同名文件，忽略后缀和大小写。单侧有多个同名文件时标为冲突。</p>
            <div className="matching-example" role="group" aria-label="配对示例">
              <code>DSC_0012<span>.JPG</span></code><Link2 size={16} /><code>DSC_0012<span>.RW2</span></code>
            </div>
          </details>}
        </section>
      </FolderWorkbench>

      {loading ? <PreparationStatus label="正在对账" progress={preparation.progress} cancelLabel="取消对账" onCancel={invalidateReconcile} /> : null}

      <div className="matching-feedback">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {deletionNotice && !error ? (
        <Notice tone={deletionNotice.tone}>{deletionNotice.text}</Notice>
      ) : null}

      <TaskReportAction {...cleanupReport} />
      {cleanupFailures.length ? <PaginatedList items={cleanupFailures} label="对账清理失败">{failures => failures.map(failure => <Notice key={failure.path} tone="warning">{failure.path}（{failure.reason}）</Notice>)}</PaginatedList> : null}

      </div>
      {result ? (
        <div className="reconcile-results">
          <div className="results-toolbar">
            <div className="reconcile-status-filter" role="group" aria-label="对账状态筛选">
              {([
                ['differences', '全部差异', result.rows.length - result.summary.matched],
                ['only-a', '仅 A', result.summary.onlyA],
                ['only-b', '仅 B', result.summary.onlyB],
                ['conflict', '冲突', result.summary.conflicts],
                ['matched', '已配对', result.summary.matched],
                ['all', '全部', result.rows.length],
              ] as const).map(([value, label, count]) => (
                <button className="segmented-action" key={value} aria-label={label} data-count={count}
                  aria-description={`${count} 项`} aria-pressed={!reviewChecks && statusFilter === value}
                  onClick={() => { setReviewChecks(false); setStatusFilter(value); }}
                  title={value === 'conflict' ? '同一文件名主体在任意一侧有多个文件，无法唯一配对' : undefined}
                >{label}</button>
              ))}
            </div>
            <label className="search-field">
              <Search size={16} />
              <input
                ref={searchRef}
                type="search"
                value={reviewChecks ? '' : search}
                title="Ctrl+F 搜索文件名 · Esc 清空"
                aria-keyshortcuts="Control+f"
                onKeyDown={event => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                  if (reviewChecks) setReviewChecks(false);
                  else setSearch('');
                }}
                onChange={(event) => { setReviewChecks(false); setSearch(event.target.value); }}
                placeholder="搜索文件名"
                aria-label="搜索对账文件名"
              />
            </label>
            <button className="segmented-action" title={sort === 'name' ? '按修改时间排序，较新优先' : '按文件名排序'} onClick={() => setSort((value) => value === 'name' ? 'modified' : 'name')}>
              {sort === 'name' ? <ArrowDownAZ size={16} /> : <ArrowDownWideNarrow size={16} />}
              {sort === 'name' ? '文件名' : '修改时间'}
            </button>
            <details className="reconcile-cleanup-menu" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }} onKeyDown={(event) => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}>
              <summary>整侧清理<ChevronDown size={16} /></summary>
              <div className="cleanup-actions">
                <span>包含筛选外的单侧文件，不含冲突和已配对项。</span>
                {(['A', 'B'] as const).map(side => {
                  const count = side === 'A' ? result.summary.onlyA : result.summary.onlyB;
                  return (
                    <button key={side}
                      className="segmented-action segmented-action--danger"
                      disabled={deleting || loading || count === 0}
                      title={`选择删除目录 ${side} 中 ${count} 个单侧文件的方式`}
                      onClick={event => {
                        const menu = event.currentTarget.closest('details');
                        if (menu?.open) {
                          menu.open = false;
                          menu.querySelector('summary')?.focus();
                        }
                        requestSideCleanup(side);
                      }}
                    >
                      <Trash2 size={15} />
                      清理 {side} 侧 {count}
                    </button>
                  );
                })}
              </div>
            </details>
          </div>

          <div className="diff-column-headings">
            <div>
              <span className="directory-letter">A</span>
              <strong>{directoryA.split('/').filter(Boolean).at(-1)}</strong>
              <small title={extensionsA}>{parseExtensionInput(extensionsA).join(' / ')}</small>
              <span>{totals?.A} 个文件</span>
            </div>
            <div className="diff-result-count">
              <span aria-live="polite">{visibleRows.length} / {result.rows.length} 项</span>
              {checkedPaths.size || reviewChecks ? <button ref={checkedToggle} type="button" aria-pressed={reviewChecks}
                title={reviewChecks ? '恢复之前的搜索与筛选' : '核对全部已选行，包括筛选外的选择'}
                onClick={() => setReviewChecks(value => !value)}>
                {reviewChecks ? '返回筛选' : '只看已选行'}
              </button> : null}
            </div>
            <div>
              <span className="directory-letter">B</span>
              <strong>{directoryB.split('/').filter(Boolean).at(-1)}</strong>
              <small title={extensionsB}>{parseExtensionInput(extensionsB).join(' / ')}</small>
              <span>{totals?.B} 个文件</span>
            </div>
          </div>

          <VirtualReconcileRows key={result.planId} rows={visibleRows}
            emptyContent={<>
              {!result.rows.length ? '当前范围内没有参与对账的文件' :
                reviewChecks ? '已清空勾选，可返回原筛选' :
                allMatched && !search.trim() ? <><Check size={18} />{result.summary.matched} 项均已配对</> :
                <><Search size={18} />当前筛选下没有素材项</>}
              {canReset ? <Button onClick={() => {
                setReviewChecks(false);
                setSearch('');
                setStatusFilter('all');
                searchRef.current?.focus();
              }}>查看全部结果</Button> : null}
            </>}
            resetKey={`${reviewChecks}\0${result.planId}\0${statusFilter}\0${sort}\0${search}`}
            selectedKey={selectedKey} onSelect={setSelectedKey} onOpen={openPreview}
            onDeleteSide={requestRowDeletion} deleteDisabled={deleting || loading}
            checkedPaths={checkedPaths} onToggleFile={toggleFile} />
          <div className="stage-actions reconcile-selection" role="group" aria-label="批量选择文件">
            {sideSelections.map(({ side, visibleFiles, selectedFiles, visibleSelectedCount, allChecked, hiddenSelectedCount }) => {
              return (
                <div className="reconcile-selection__side" key={side}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`全选 ${side} 侧当前筛选文件`}
                      checked={allChecked}
                      ref={(element) => { if (element) element.indeterminate = visibleSelectedCount > 0 && !allChecked; }}
                      disabled={deleting || loading || visibleFiles.length === 0}
                      onChange={(event) => toggleFiles(visibleFiles, event.target.checked)}
                    />
                    全选 {side} 侧当前筛选（{visibleFiles.length}）
                  </label>
                  <button
                    className="segmented-action segmented-action--danger"
                    hidden={selectedFiles.length === 0}
                    disabled={deleting || loading || selectedFiles.length === 0}
                    onClick={() => requestSelectedDeletion(side, selectedFiles, hiddenSelectedCount)}
                  >
                    <Trash2 size={15} />
                    删除 {side} 侧已选 {selectedFiles.length}
                  </button>
                  <button
                    className="button button--quiet"
                    hidden={selectedFiles.length === 0}
                    disabled={deleting || loading || selectedFiles.length === 0}
                    onClick={() => toggleFiles(selectedFiles, false)}
                  >
                    清空 {side} 侧选择
                  </button>
                  {hiddenSelectedCount > 0 ? <small>含当前筛选外 {hiddenSelectedCount} 个</small> : null}
                </div>
              );
            })}
          </div>

          <footer className="reconcile-help">
            <span>单击或空格勾选文件，双击或 Enter 查看大图</span>
            <span>单侧存在仅代表当前差异，无法判断历史删除。命名冲突不代表内容重复。</span>
          </footer>
        </div>
      ) : null}

      {previewRow ? (
        <ComparePreview row={previewRow} initialPath={previewPath} onClose={() => setPreviewRow(null)} />
      ) : null}

      {pendingDeletion ? (
        <ConfirmationModal labelledBy="reconcile-delete-title" busy={deleting} onCancel={() => setPendingDeletion(null)}>
          <div className="confirmation-dialog">
            <div className="confirmation-body reconcile-confirmation">
              <ConfirmationHeading id="reconcile-delete-title" icon={<Trash2 size={25} />} label="删除确认">
                {pendingDeletion.headline}
              </ConfirmationHeading>
              <ConfirmationHint />
              <fieldset hidden={deleting} className="deletion-modes" disabled={deleting}>
                <legend>删除方式</legend>
                <label>
                  <input type="radio" name="deletion-mode" value="trash" checked={deletionMode === 'trash'} disabled={deleting} onChange={() => setDeletionMode('trash')} />
                  移入回收站
                </label>
                <label>
                  <input type="radio" name="deletion-mode" value="permanent" checked={deletionMode === 'permanent'} disabled={deleting} onChange={() => setDeletionMode('permanent')} />
                  永久删除
                </label>
              </fieldset>
              <p hidden={deleting} aria-live="polite">
                {deletionMode === 'permanent'
                  ? '直接删除文件，无法从回收站恢复。'
                  : '文件将移入系统回收站，清空回收站前可以找回。'}
              </p>
              <p hidden={deleting}>本次进入目录对账期间，将沿用上次确认的删除方式。</p>
              <p hidden={deleting}>
                能够唯一归属的附属文件（例如 XMP）会按所选方式一并处理；归属不明确的附属文件保持原位。
              </p>
              {pendingDeletion.hiddenCount && !deleting ? (
                <Notice tone="warning">本次删除包含当前筛选外的 {pendingDeletion.hiddenCount} 个素材文件，请核对下方路径。</Notice>
              ) : null}
              <dl hidden={deleting}>
                <div>
                  <dt>位置</dt>
                  <dd>{pendingDeletion.targetLabel}</dd>
                </div>
                <div>
                  <dt>素材文件</dt>
                  <dd>{pendingDeletion.files.length} 个</dd>
                </div>
                <div>
                  <dt>合计大小</dt>
                  <dd>{formatBytes(deletionDetails.bytes)} · 含 {deletionDetails.attached.length} 个随行附属文件</dd>
                </div>
              </dl>
              {!deleting && deletionDetails.attached.length > 0 && <details className="deletion-companions" open>
                <summary>随主体一起处理的附属文件（{deletionDetails.attached.length} 个）</summary>
                <PaginatedList items={deletionDetails.attached} label="对账随行附属">{page => <ul>
                  {page.map(file => <li key={file.path}><code>{file.path}</code><small>所属素材 {file.owner} · {formatBytes(file.size)}</small></li>)}
                </ul>}</PaginatedList>
              </details>}
              {!deleting && deletionDetails.retained.length > 0 && <details className="deletion-companions is-retained" open>
                <summary>归属待确认，保留原位（{deletionDetails.retained.length} 个）</summary>
                <PaginatedList items={deletionDetails.retained} label="对账保留附属">{page => <ul>
                  {page.map(path => <li key={path}><code>{path}</code></li>)}
                </ul>}</PaginatedList>
              </details>}
              <details hidden={deleting} className="deletion-file-list" open>
                <summary>本次删除的素材文件（{pendingDeletion.files.length} 个）</summary>
                <PaginatedList items={pendingDeletion.files} label="对账清理明细" disabled={deleting}>{files => <ul tabIndex={0} aria-label="本页对账清理路径">
                  {files.map((file) => <li key={file.path}>{file.path}</li>)}
                </ul>}</PaginatedList>
              </details>
              {error && !deleting ? <Notice tone="danger">{error}</Notice> : null}
              {deleting ? <>
                {error ? <Notice tone="danger">{error}</Notice> : null}
                <CleanupStatus progress={cleanup.progress} stopping={cleanup.stopping} permanent={deletionMode === 'permanent'} onStop={() => { setError(''); void cleanup.stop().catch(cause => setError(`停止清理失败：${errorMessage(cause)}`)); }} />
              </> : null}
            </div>
            <div className="modal-actions">
              <span className={`modal-actions__scope ${deletionMode === 'permanent' ? 'is-risk' : ''}`}>
                {pendingDeletion.files.length} 个素材 · {deletionDetails.attached.length} 个附属 · {formatBytes(deletionDetails.bytes)}
                {pendingDeletion.hiddenCount ? ` · 筛选外 ${pendingDeletion.hiddenCount} 个` : ''}
                {deletionMode === 'permanent' ? ' · 永久删除，无法恢复' : ' · 系统回收站'}
              </span>
              <Button data-confirmation-cancel tone="quiet" disabled={deleting} onClick={() => setPendingDeletion(null)}>
                取消
              </Button>
              <Button data-confirmation-confirm tone="danger" disabled={deleting} onClick={() => void executeDeletion()}>
                {deleting ? (
                  <Spinner label={cleanup.stopping ? '正在停止' : '清理执行中'} />
                ) : (
                  <>
                    <Trash2 size={16} />
                    {deletionMode === 'permanent' ? '永久删除' : '移入回收站'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </ConfirmationModal>
      ) : null}
    </>
  );
}
