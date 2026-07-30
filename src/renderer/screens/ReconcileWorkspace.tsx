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
  FileDescriptor,
  MediaMetadata,
  ReconcileResult,
  ReconcileRow,
  ReconcileStatus,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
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
}: {
  files: FileDescriptor[];
  side: 'A' | 'B';
  status: ReconcileStatus;
  onOpen: () => void;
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
        <button
          className="diff-file"
          key={file.path}
          onDoubleClick={onOpen}
          title="双击进入大图对比"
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
      ))}
    </div>
  );
}

function DiffRow({
  row,
  selected,
  onSelect,
  onOpen,
}: {
  row: ReconcileRow;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const copy = statusCopy[row.status];
  const StatusIcon = copy.icon;
  return (
    <article
      className={`diff-row diff-row--${row.status} ${selected ? 'is-selected' : ''}`}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onOpen();
      }}
      tabIndex={0}
      aria-label={`${row.displayStem}：${copy.label}`}
    >
      <FileCell files={row.filesA} side="A" status={row.status} onOpen={onOpen} />
      <div className="diff-track">
        <span className="diff-track__stem">{row.displayStem}</span>
        <span className="diff-track__badge">
          <StatusIcon size={14} />
          {copy.label}
        </span>
      </div>
      <FileCell files={row.filesB} side="B" status={row.status} onOpen={onOpen} />
    </article>
  );
}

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
          <IconButton label="用默认应用打开" onClick={() => void window.photography.openPath(file.path)}>
            <SquareArrowOutUpRight size={17} />
          </IconButton>
        </div>
      </div>
      <div className="compare-preview__metadata">
        {(metadata?.summary ?? []).slice(0, 9).map((field) => (
          <div key={`${field.group}:${field.label}`}>
            <span>{field.label}</span>
            <strong>{field.value}</strong>
          </div>
        ))}
      </div>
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
  onClose,
}: {
  row: ReconcileRow;
  onClose: () => void;
}) {
  const fileA = row.filesA[0];
  const fileB = row.filesB[0];
  const [metadataA, setMetadataA] = useState<MediaMetadata | null>(null);
  const [metadataB, setMetadataB] = useState<MediaMetadata | null>(null);
  const [synchronized, setSynchronized] = useState(true);
  const [views, setViews] = useState<{ A: CompareView; B: CompareView }>({
    A: initialCompareView(),
    B: initialCompareView(),
  });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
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
      });
    }
    if (fileB) {
      void window.photography.getMetadata(fileB.path).then((value) => {
        if (active) setMetadataB(value);
      });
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
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'name' | 'modified'>('name');
  const [selectedKey, setSelectedKey] = useState('');
  const [previewRow, setPreviewRow] = useState<ReconcileRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function choose(side: 'A' | 'B') {
    const current = side === 'A' ? directoryA : directoryB;
    const choice = await window.photography.chooseDirectory(`选择目录 ${side}`, current || undefined);
    if (!choice) return;
    if (side === 'A') setDirectoryA(choice.path);
    else setDirectoryB(choice.path);
    setResult(null);
  }

  async function runReconcile() {
    const nextA = parseExtensionInput(extensionsA);
    const nextB = parseExtensionInput(extensionsB);
    if (!directoryA || !directoryB || nextA.length === 0 || nextB.length === 0) {
      setError('请选择两个目录，并为两侧各填写至少一个参与后缀');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [nextResult, saved] = await Promise.all([
        window.photography.reconcile({
          directoryA,
          directoryB,
          extensionsA: nextA,
          extensionsB: nextB,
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
        (showAll || row.status !== 'matched') &&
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
  }, [result, search, showAll, sort]);

  return (
    <>
      <div className="reconcile-setup">
        <div className="reconcile-side">
          <PathPicker label="目录 A" path={directoryA} onChoose={() => void choose('A')} />
          <label className="field">
            <span>参与后缀</span>
            <input
              value={extensionsA}
              onChange={(event) => {
                setExtensionsA(event.target.value);
                setResult(null);
              }}
              placeholder="JPG, JPEG"
            />
          </label>
        </div>
        <div className="reconcile-join" aria-hidden="true">
          <Columns2 size={19} />
          <span>按主体配对</span>
        </div>
        <div className="reconcile-side">
          <PathPicker label="目录 B" path={directoryB} onChoose={() => void choose('B')} />
          <label className="field">
            <span>参与后缀</span>
            <input
              value={extensionsB}
              onChange={(event) => {
                setExtensionsB(event.target.value);
                setResult(null);
              }}
              placeholder="RW2"
            />
          </label>
        </div>
        <Button
          tone="primary"
          className="reconcile-run"
          disabled={loading}
          onClick={() => void runReconcile()}
        >
          {loading ? <Spinner label="正在读取目录" /> : <><RefreshCw size={17} />开始对账</>}
        </Button>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {!result ? (
        <EmptyState
          icon={<Columns2 />}
          title="把两份素材放上对账台"
          action={
            <Button tone="primary" disabled={!directoryA || !directoryB} onClick={() => void runReconcile()}>
              开始对账
            </Button>
          }
        >
          选择两个地位相同的目录。应用只比较当前文件名主体，不保存历史，也不会删除或移动任何文件。
        </EmptyState>
      ) : (
        <div className="reconcile-results">
          <div className="results-toolbar">
            <div className="result-counts" aria-label="对账统计">
              <span className="result-count result-count--difference">
                <strong>{result.summary.onlyA + result.summary.onlyB}</strong> 单侧
              </span>
              <span className="result-count result-count--conflict">
                <strong>{result.summary.conflicts}</strong> 冲突
              </span>
              <span className="result-count result-count--matched">
                <strong>{result.summary.matched}</strong> 已配对
              </span>
            </div>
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
            <label className="switch-control">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(event) => setShowAll(event.target.checked)}
              />
              <span />
              显示全部
            </label>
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

          <div className="diff-list">
            {visibleRows.length === 0 ? (
              <div className="inline-empty">
                <Search size={20} />
                当前筛选下没有素材项
              </div>
            ) : (
              visibleRows.map((row) => (
                <DiffRow
                  key={row.key}
                  row={row}
                  selected={selectedKey === row.key}
                  onSelect={() => setSelectedKey(row.key)}
                  onOpen={() => setPreviewRow(row)}
                />
              ))
            )}
          </div>
        </div>
      )}

      {previewRow ? (
        <ComparePreview row={previewRow} onClose={() => setPreviewRow(null)} />
      ) : null}
    </>
  );
}
