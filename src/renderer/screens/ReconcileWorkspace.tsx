import {
  AlertTriangle,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  Check,
  CircleAlert,
  Columns2,
  Copy,
  FolderSearch,
  Link2,
  Maximize2,
  RefreshCw,
  Search,
  SquareArrowOutUpRight,
  Trash2,
  X,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  FileDescriptor,
  MediaMetadata,
  ReconcileDeleteRequest,
  ReconcileResult,
  ReconcileRow,
  ReconcileStatus,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { OpenWithDialog } from '../components/OpenWithDialog';
import { DirectoryExtensions } from '../components/DirectoryExtensions';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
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
  'only-a': { label: '仅 A 存在', short: 'B 缺少对应文件', icon: CircleAlert },
  'only-b': { label: '仅 B 存在', short: 'A 缺少对应文件', icon: CircleAlert },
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
  const isMissing =
    files.length === 0 && (status === 'only-a' || status === 'only-b');
  if (isMissing) {
    return (
      <div className="diff-file diff-file--missing">
        <div className="diff-file__missing-mark">
          <X size={22} />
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
          onClick={() => {
            if (status !== 'matched') onToggleFile(file.path);
          }}
          onDoubleClick={() => onOpen(file.path)}
          title={status === 'matched' ? '双击进入大图对比' : '单击勾选或取消，双击进入大图对比'}
        >
          <div className="diff-file__thumb">
            <Thumbnail path={file.path} kind={file.kind} size={420} alt={file.name} />
            <span className={`format-stamp format-stamp--${file.kind}`}>
              {file.extension || 'FILE'}
            </span>
          </div>
          <div className="diff-file__meta">
            <strong title={file.name}>{file.name}</strong>
            <span>
              {formatBytes(file.size)}
              <i aria-hidden="true">·</i>
              {formatDate(file.mtimeMs)}
            </span>
          </div>
        </button>
        </div>
      ))}
    </div>
  );
}

const DiffRow = memo(function DiffRow({
  row,
  selected,
  onSelect,
  onOpen,
  onDeleteSide,
  deleteDisabled,
  checkedPaths,
  onToggleFile,
}: {
  row: ReconcileRow;
  selected: boolean;
  onSelect: (key: string) => void;
  onOpen: (row: ReconcileRow, filePath?: string) => void;
  onDeleteSide: (row: ReconcileRow, side: 'A' | 'B') => void;
  deleteDisabled: boolean;
  checkedPaths: ReadonlySet<string>;
  onToggleFile: (filePath: string) => void;
}) {
  const copy = statusCopy[row.status];
  const StatusIcon = copy.icon;
  const deletableSides = (['A', 'B'] as const).filter(
    (side) => (side === 'A' ? row.filesA.length : row.filesB.length) > 0,
  );
  return (
    <article
      className={`diff-row diff-row--${row.status} ${selected ? 'is-selected' : ''}`}
      onClick={() => onSelect(row.key)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(row);
      }}
      tabIndex={0}
      aria-label={`${row.displayStem}：${copy.label}`}
    >
      <FileCell files={row.filesA} side="A" status={row.status} onOpen={(filePath) => onOpen(row, filePath)} checkedPaths={checkedPaths} onToggleFile={onToggleFile} deleteDisabled={deleteDisabled} />
      <div className="diff-track">
        <span className="diff-track__stem">{row.displayStem}</span>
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
                title={`选择删除目录 ${side} 文件的方式`}
                onClick={(event) => {
                  event.stopPropagation();
                  onDeleteSide(row, side);
                }}
              >
                <Trash2 size={12} />
                删除 {side} 侧
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <FileCell files={row.filesB} side="B" status={row.status} onOpen={(filePath) => onOpen(row, filePath)} checkedPaths={checkedPaths} onToggleFile={onToggleFile} deleteDisabled={deleteDisabled} />
    </article>
  );
}, (previous, next) => {
  if (
    previous.row !== next.row || previous.selected !== next.selected ||
    previous.deleteDisabled !== next.deleteDisabled || previous.onSelect !== next.onSelect ||
    previous.onOpen !== next.onOpen || previous.onDeleteSide !== next.onDeleteSide ||
    previous.onToggleFile !== next.onToggleFile
  ) return false;
  if (previous.checkedPaths === next.checkedPaths) return true;
  return [...next.row.filesA, ...next.row.filesB].every(
    (file) => previous.checkedPaths.has(file.path) === next.checkedPaths.has(file.path),
  );
});

function PreviewPanel({
  label,
  file,
  metadata,
  view,
  onViewChange,
}: {
  label: 'A' | 'B';
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  view: CompareView;
  onViewChange: (updater: (current: CompareView) => CompareView) => void;
}) {
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const [chooseApplication, setChooseApplication] = useState(false);
  const [openError, setOpenError] = useState('');

  if (!file) {
    return (
      <div className="compare-preview__panel compare-preview__panel--missing">
        <X size={34} />
        <strong>{label} 缺少对应文件</strong>
        <span>当前磁盘上没有同名主体</span>
      </div>
    );
  }

  return (
    <div className="compare-preview__panel">
      <div
        className={`compare-preview__canvas ${
          dragOrigin.current ? 'is-dragging' : ''
        }`}
        onWheel={(event) => {
          event.preventDefault();
          const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
          onViewChange((current) => ({
            ...current,
            scale: Math.min(8, Math.max(0.25, current.scale * factor)),
          }));
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.classList.add('is-dragging');
        }}
        onPointerMove={(event) => {
          if (!dragOrigin.current) return;
          const deltaX = event.clientX - dragOrigin.current.x;
          const deltaY = event.clientY - dragOrigin.current.y;
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          onViewChange((current) => ({
            ...current,
            offsetX: current.offsetX + deltaX,
            offsetY: current.offsetY + deltaY,
          }));
        }}
        onPointerUp={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
        }}
        onDoubleClick={() =>
          onViewChange((current) => ({
            ...current,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
          }))
        }
      >
        <div
          className={`compare-preview__media compare-preview__media--${view.mode}`}
          style={{
            transform: `translate3d(${view.offsetX}px, ${view.offsetY}px, 0) scale(${view.scale})`,
          }}
        >
          <Thumbnail path={file.path} kind={file.kind} size={2048} alt={file.name} />
        </div>
        <span className="compare-preview__zoom-readout">
          {view.mode === 'fit' ? '适应' : '100% 预览'} · {Math.round(view.scale * 100)}%
        </span>
      </div>
      <div className="compare-preview__caption">
        <div>
          <span className="eyebrow">目录 {label}</span>
          <strong>{file.name}</strong>
          <small>{file.path}</small>
        </div>
        <div className="compare-preview__actions">
          <IconButton label="复制路径" onClick={() => void window.photography.copyPath(file.path)}>
            <Copy size={17} />
          </IconButton>
          <IconButton label="在文件管理器中显示" onClick={() => void window.photography.showInFolder(file.path)}>
            <FolderSearch size={17} />
          </IconButton>
          <IconButton label="用默认应用打开" onClick={() => {
            setOpenError('');
            void window.photography.openPath(file.path).then((error) => { if (error) setOpenError(error); }).catch((error) => setOpenError(errorMessage(error)));
          }}>
            <SquareArrowOutUpRight size={17} />
          </IconButton>
          <IconButton label="选择打开应用" onClick={() => setChooseApplication(true)}><Columns2 size={17} /></IconButton>
        </div>
      </div>
      <div className="compare-preview__information">
      {openError ? <Notice tone="danger">{openError}</Notice> : null}
      {metadata?.warning ? <Notice tone="danger">{metadata.warning}</Notice> : null}
      <div className="compare-preview__metadata">
        {(metadata?.summary ?? []).map((field) => (
          <div key={`${field.group}:${field.label}`}>
            <span>{field.label}</span>
            <strong title={field.value}>{field.value}</strong>
          </div>
        ))}
      </div>
      {metadata?.fields.length ? <details>
        <summary>全部元数据（{metadata.fields.length} 项）</summary>
        <div className="compare-preview__metadata">
          {metadata.fields.map((field, index) => <div key={`${field.group}:${field.label}:${index}`}><span>{field.label}</span><strong>{field.value}</strong></div>)}
        </div>
      </details> : null}
      </div>
      {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
    </div>
  );
}

interface CompareView {
  mode: 'fit' | 'actual';
  scale: number;
  offsetX: number;
  offsetY: number;
}

function initialCompareView(mode: CompareView['mode'] = 'fit'): CompareView {
  return {
    mode,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  };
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
  const [metadataA, setMetadataA] = useState<MediaMetadata | null>(null);
  const [metadataB, setMetadataB] = useState<MediaMetadata | null>(null);
  const [synchronized, setSynchronized] = useState(true);
  const [views, setViews] = useState<{ A: CompareView; B: CompareView }>({
    A: initialCompareView(),
    B: initialCompareView(),
  });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('.open-with-overlay')) return;
      if (event.key === 'Escape') onClose();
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

  useEffect(() => {
    let active = true;
    if (fileA) {
      void window.photography.getMetadata(fileA.path).then((value) => {
        if (active) setMetadataA(value);
      }).catch((error) => { if (active) setMetadataA({ path: fileA.path, summary: [], fields: [], source: 'filesystem', warning: errorMessage(error) }); });
    }
    if (fileB) {
      void window.photography.getMetadata(fileB.path).then((value) => {
        if (active) setMetadataB(value);
      }).catch((error) => { if (active) setMetadataB({ path: fileB.path, summary: [], fields: [], source: 'filesystem', warning: errorMessage(error) }); });
    }
    return () => {
      active = false;
    };
  }, [fileA, fileB]);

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
    <div className="preview-overlay" role="dialog" aria-modal="true">
      <header className="preview-overlay__bar">
        <div>
          <span className="eyebrow">左右大图对比</span>
          <strong>{row.displayStem}</strong>
        </div>
        <div className="preview-overlay__tools">
          <Button
            tone={synchronized ? 'primary' : 'quiet'}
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
          <Button tone="quiet" onClick={() => resetViews('fit')} title="快捷键 0">
            <Maximize2 size={16} />
            适应窗口
          </Button>
          <Button tone="quiet" onClick={() => resetViews('actual')} title="快捷键 1">
            100%
          </Button>
          <IconButton label="关闭大图对比" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </div>
      </header>
      <div className="compare-preview">
        <PreviewPanel
          label="A"
          file={fileA}
          metadata={metadataA}
          view={views.A}
          onViewChange={(updater) => updateView('A', updater)}
        />
        <PreviewPanel
          label="B"
          file={fileB}
          metadata={metadataB}
          view={views.B}
          onViewChange={(updater) => updateView('B', updater)}
        />
      </div>
    </div>
  );
}

interface PendingDeletion {
  headline: string;
  targetLabel: string;
  files: FileDescriptor[];
}

function directoryLabel(directory: string): string {
  return directory.split(/[\\/]/u).filter(Boolean).at(-1) ?? directory;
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

  async function choose(side: 'A' | 'B') {
    const current = side === 'A' ? directoryA : directoryB;
    const choice = await window.photography.chooseDirectory(`选择目录 ${side}`, current || undefined);
    if (!choice) return;
    if (side === 'A') setDirectoryA(choice.path);
    else setDirectoryB(choice.path);
    setResult(null);
    setCheckedPaths(new Set());
    setDeletionNotice(null);
  }

  const requestRowDeletion = useCallback((row: ReconcileRow, side: 'A' | 'B') => {
    const files = side === 'A' ? row.filesA : row.filesB;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `删除 ${row.displayStem} 在目录 ${side} 的文件`,
      targetLabel: `${directoryLabel(side === 'A' ? directoryA : directoryB)} · 目录 ${side}`,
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

  function requestSelectedDeletion(side: 'A' | 'B', files: FileDescriptor[]) {
    if (files.length === 0 || deleting || loading) return;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `删除目录 ${side} 已选的 ${files.length} 个文件`,
      targetLabel: `${directoryLabel(side === 'A' ? directoryA : directoryB)} · 目录 ${side}`,
      files,
    });
  }

  function requestSideCleanup(side: 'A' | 'B') {
    if (!result) return;
    const files = sideOnlyFiles(result, side);
    if (files.length === 0) return;
    setDeletionMode(lastConfirmedDeletionMode.current);
    setPendingDeletion({
      headline: `清理目录 ${side} 全部单侧素材`,
      targetLabel: `${directoryLabel(side === 'A' ? directoryA : directoryB)} · 目录 ${side}`,
      files,
    });
  }

  async function executeDeletion() {
    if (!pendingDeletion || !result || deleting) return;
    lastConfirmedDeletionMode.current = deletionMode;
    setDeleting(true);
    setError('');
    try {
      const request: ReconcileDeleteRequest = {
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
      setDeletionNotice(
        response.failures.length > 0
          ? {
              tone: 'danger',
              text: `${response.deletedPaths.length} 个文件已${deletionMode === 'permanent' ? '永久删除' : '移入回收站'}，${response.failures.length} 个失败：${response.failures
                .map((failure) => `${failure.path}（${failure.reason}）`)
                .join('；')}`,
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
      setDeleting(false);
    }
  }

  async function runReconcile() {
    const nextA = parseExtensionInput(extensionsA);
    const nextB = parseExtensionInput(extensionsB);
    if (!directoryA || !directoryB || nextA.length === 0 || nextB.length === 0) {
      setError('请选择两个目录，并为两侧各填写至少一个参与后缀');
      return;
    }
    setLoading(true);
    setCheckedPaths(new Set());
    setError('');
    setDeletionNotice(null);
    try {
      const [nextResult, saved] = await Promise.all([
        window.photography.reconcile({
          directoryA,
          directoryB,
          extensionsA: nextA,
          extensionsB: nextB,
          sidecarExtensions: preferences.sidecarExtensions,
        }),
        window.photography.updatePreferences({
          reconcile: {
            directoryA,
            directoryB,
            extensionsA: nextA,
            extensionsB: nextB,
          },
        }),
      ]);
      setPreferences(saved);
      setResult(nextResult);
      setSetupExpanded(false);
      const firstDifference = nextResult.rows.find((row) => row.status !== 'matched');
      setSelectedKey(firstDifference?.key ?? nextResult.rows[0]?.key ?? '');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  const visibleRows = useMemo(() => {
    if (!result) return [];
    const normalizedSearch = search.trim().toLocaleLowerCase('zh-CN');
    const rows = result.rows.filter(
      (row) =>
        (statusFilter === 'all' || (statusFilter === 'differences' ? row.status !== 'matched' : row.status === statusFilter)) &&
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
  }, [result, search, statusFilter, sort]);

  const fileRows = useMemo(() => visibleRows.map((row) => (
    <DiffRow
      key={row.key}
      row={row}
      selected={selectedKey === row.key}
      onSelect={setSelectedKey}
      onOpen={openPreview}
      onDeleteSide={requestRowDeletion}
      deleteDisabled={deleting || loading}
      checkedPaths={checkedPaths}
      onToggleFile={toggleFile}
    />
  )), [visibleRows, selectedKey, requestRowDeletion, deleting, loading, checkedPaths, toggleFile, openPreview]);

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

  return (
    <>
      <div className="reconcile-setup-summary">
        <div title={`${directoryA}\n${directoryB}`}>A · {directoryLabel(directoryA) || '未选择'} <span>↔</span> B · {directoryLabel(directoryB) || '未选择'}</div>
        <Button tone="quiet" aria-expanded={setupExpanded} onClick={() => setSetupExpanded((value) => !value)}>{setupExpanded ? '收起目录设置' : '展开目录设置'}</Button>
        <Button tone="primary" disabled={loading || deleting || extensionBusy.A || extensionBusy.B} onClick={() => void runReconcile()}>
          {loading ? <Spinner label="正在读取目录" /> : <><RefreshCw size={17} />开始对账</>}
        </Button>
      </div>
      <div className="reconcile-setup" hidden={!setupExpanded}>
        <div className="reconcile-side">
          <PathPicker label="目录 A" path={directoryA} onChoose={() => void choose('A')} />
          <DirectoryExtensions directory={directoryA} side="A" value={extensionsA} sidecarExtensions={preferences.sidecarExtensions}
            onChange={(value) => { setExtensionsA(value); setResult(null); setCheckedPaths(new Set()); }}
            onBusy={(busy) => setExtensionBusy((current) => ({ ...current, A: busy }))} />
        </div>
        <div className="reconcile-join" aria-hidden="true">
          <Columns2 size={19} />
          <span>按主体配对</span>
        </div>
        <div className="reconcile-side">
          <PathPicker label="目录 B" path={directoryB} onChoose={() => void choose('B')} />
          <DirectoryExtensions directory={directoryB} side="B" value={extensionsB} sidecarExtensions={preferences.sidecarExtensions}
            onChange={(value) => { setExtensionsB(value); setResult(null); setCheckedPaths(new Set()); }}
            onBusy={(busy) => setExtensionBusy((current) => ({ ...current, B: busy }))} />
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {deletionNotice && !error ? (
        <Notice tone={deletionNotice.tone}>{deletionNotice.text}</Notice>
      ) : null}

      {!result ? (
        <EmptyState
          icon={<Columns2 />}
          title="把两份素材放上对账台"
        >
          在上方选择两个地位相同的目录并设置参与后缀，然后开始对账。应用只比较当前文件名主体，不保存历史；在二次确认前不会改动任何文件。
        </EmptyState>
      ) : (
        <div className="reconcile-results">
          <div className="results-toolbar">
            <details className="reconcile-cleanup-menu">
            <summary>整侧清理</summary>
            <div className="cleanup-actions">
              <button
                className="segmented-action segmented-action--danger"
                disabled={deleting || loading || result.summary.onlyA === 0}
                title={`选择删除目录 A 中 ${result.summary.onlyA} 个单侧文件的方式`}
                onClick={() => requestSideCleanup('A')}
              >
                <Trash2 size={15} />
                清理 A 侧 {result.summary.onlyA}
              </button>
              <button
                className="segmented-action segmented-action--danger"
                disabled={deleting || loading || result.summary.onlyB === 0}
                title={`选择删除目录 B 中 ${result.summary.onlyB} 个单侧文件的方式`}
                onClick={() => requestSideCleanup('B')}
              >
                <Trash2 size={15} />
                清理 B 侧 {result.summary.onlyB}
              </button>
            </div>
            </details>
            <label className="search-field">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索文件名"
              />
            </label>
            <button className="segmented-action" onClick={() => setSort((value) => value === 'name' ? 'modified' : 'name')}>
              {sort === 'name' ? <ArrowDownAZ size={16} /> : <ArrowDownWideNarrow size={16} />}
              {sort === 'name' ? '文件名' : '修改时间'}
            </button>
            <div className="reconcile-status-filter" role="group" aria-label="对账状态筛选">
              {([
                ['differences', '全部差异'], ['only-a', '仅 A'], ['only-b', '仅 B'],
                ['conflict', '冲突'], ['matched', '已配对'], ['all', '全部'],
              ] as const).map(([value, label]) => (
                <button className="segmented-action" key={value} aria-label={label}
                  data-count={value === 'only-a' ? result.summary.onlyA : value === 'only-b' ? result.summary.onlyB : value === 'matched' ? result.summary.matched : value === 'conflict' ? result.summary.conflicts : value === 'all' ? result.rows.length : result.rows.length - result.summary.matched}
                  aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)} title={value === 'conflict' ? '同一文件名主体在任意一侧有多个文件，无法唯一配对' : undefined}>{label}</button>
              ))}
            </div>
          </div>

          <div className="diff-column-headings">
            <div>
              <span className="directory-letter">A</span>
              <strong>{directoryA.split('/').filter(Boolean).at(-1)}</strong>
              <small>{parseExtensionInput(extensionsA).join(' / ')}</small>
            </div>
            <span>配对轨道</span>
            <div>
              <span className="directory-letter">B</span>
              <strong>{directoryB.split('/').filter(Boolean).at(-1)}</strong>
              <small>{parseExtensionInput(extensionsB).join(' / ')}</small>
            </div>
          </div>

          <div className="reconcile-selection" aria-label="批量选择文件">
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
                    全选 {side} 侧当前筛选
                  </label>
                  <button
                    className="segmented-action segmented-action--danger"
                    disabled={deleting || loading || selectedFiles.length === 0}
                    onClick={() => requestSelectedDeletion(side, selectedFiles)}
                  >
                    <Trash2 size={15} />
                    删除 {side} 侧已选 {selectedFiles.length}
                  </button>
                  <button
                    className="segmented-action"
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

          <div className="diff-list">
            {visibleRows.length === 0 ? (
              <div className="inline-empty">
                <Search size={20} />
                当前筛选下没有素材项
              </div>
            ) : (
              fileRows
            )}
          </div>
        </div>
      )}

      {previewRow ? (
        <ComparePreview row={previewRow} initialPath={previewPath} onClose={() => setPreviewRow(null)} />
      ) : null}

      {pendingDeletion ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reconcile-delete-title">
          <div className="confirmation-dialog">
            <div className="confirmation-dialog__mark">
              <Trash2 size={25} />
            </div>
            <span className="eyebrow">删除确认</span>
            <h2 id="reconcile-delete-title">{pendingDeletion.headline}</h2>
            <fieldset className="deletion-modes" disabled={deleting}>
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
            <p aria-live="polite">
              {deletionMode === 'permanent'
                ? '直接删除文件，无法从回收站恢复。'
                : '文件将移入系统回收站，清空回收站前可以找回。'}
            </p>
            <p>本次进入目录对账期间，将沿用上次确认的删除方式。</p>
            <p>
              能够唯一归属的附属文件（例如 XMP）会按所选方式一并处理；归属不明确的附属文件保持原位。
            </p>
            <dl>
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
                <dd>
                  {formatBytes(
                    pendingDeletion.files.reduce((total, file) => total + file.size, 0),
                  )}
                </dd>
              </div>
            </dl>
            <details className="deletion-file-list" open>
              <summary>本次删除的素材文件（{pendingDeletion.files.length} 个）</summary>
              <ul>
                {pendingDeletion.files.map((file) => <li key={file.path}>{file.path}</li>)}
              </ul>
            </details>
            <div className="modal-actions">
              <Button tone="quiet" disabled={deleting} onClick={() => setPendingDeletion(null)}>
                取消
              </Button>
              <Button tone="danger" disabled={deleting} onClick={() => void executeDeletion()}>
                {deleting ? (
                  <Spinner label={deletionMode === 'permanent' ? '正在永久删除' : '正在移入回收站'} />
                ) : (
                  <>
                    <Trash2 size={16} />
                    {deletionMode === 'permanent' ? '永久删除' : '移入回收站'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
