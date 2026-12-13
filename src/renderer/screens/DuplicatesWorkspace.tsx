import { FolderWorkbench } from '../components/entry/FolderWorkbench';
import { WorkspaceHeading } from '../components/Ui';
import { useFileActions } from '../lib/use-file-actions';
import { FileLocator, type FileLocation } from '../components/FileLocator';
import { TaskReportAction } from '../components/TaskReportDialog';
import { usePreparationTask } from '../lib/usePreparationTask';
import { PreparationStatus } from '../components/PreparationStatus';
import {
  AlertTriangle,
  Check,
  Copy,
  ChevronDown,
  ChevronUp,
  Maximize2,
  FolderSearch,
  HardDrive,
  Paperclip,
  RefreshCw,
  ScanSearch,
  SquareArrowOutUpRight,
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
  DuplicateFile,
  DuplicateGroup,
  DuplicateScanProgress,
  DuplicateScanResult,
  FileDescriptor,
  ExtensionCount,
  ScanWarning,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { CleanupStatus } from '../components/CleanupStatus';
import { useCleanupTask } from '../lib/useCleanupTask';
import { PaginatedList } from '../components/PaginatedList';
import { ConfirmationHeading, ConfirmationHint, ConfirmationModal } from '../components/ConfirmationModal';
import { MediaPreview } from '../components/MediaPreview';
import { PathDetails } from '../components/PathDetails';
import { Button, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import { errorMessage, formatBytes, naturalCollator } from '../lib/format';

type DuplicateSort = 'waste' | 'count' | 'name';
type KeepRule = 'sidecars' | 'withoutSidecars' | 'oldest' | 'newest';

const modificationTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const keepRuleDescription: Record<KeepRule, string> = {
  sidecars: '同组有明确附属文件时，保留这些文件；已确认无附属的副本勾为待清理，状态不明的保持未选。',
  withoutSidecars: '同组有已确认无附属的文件时，保留这些文件；明确带附属的副本勾为待清理，状态不明的保持未选。',
  oldest: '保留每组修改时间唯一最早的文件；其余副本勾为待清理，最早时间并列时不自动勾选。',
  newest: '保留每组修改时间唯一最新的文件；其余副本勾为待清理，最新时间并列时不自动勾选。',
};

function hasConfirmedNoSidecars(file: DuplicateFile): boolean {
  return file.sidecars.length === 0 && file.possibleSidecars.length === 0 && !file.sidecarCheckIncomplete;
}

function hasConfirmedSidecars(file: DuplicateFile): boolean {
  return file.sidecars.length > 0 && file.possibleSidecars.length === 0 && !file.sidecarCheckIncomplete;
}

const progressStageLabel: Record<DuplicateScanProgress['stage'], string> = {
  listing: '列出目录中的文件',
  fingerprinting: '读取同尺寸文件的开头',
  hashing: '计算候选文件的完整哈希',
  comparing: '逐块比较两文件候选',
  finalizing: '整理重复组和附属文件',
};

function sidecarLabel(file: DuplicateFile): string {
  if (file.sidecars.length > 0) {
    const extensions = [...new Set(file.sidecars.map((sidecar) => sidecar.extension))];
    return `有附属 · ${extensions.join('、')}${file.possibleSidecars.length > 0 || file.sidecarCheckIncomplete ? ' · 待确认' : ''}`;
  }
  if (file.possibleSidecars.length > 0) return '疑似有附属';
  if (file.sidecarCheckIncomplete) return '附属状态未确认';
  return '未发现附属';
}

function sidecarTitle(file: DuplicateFile): string {
  const references = [...file.sidecars, ...file.possibleSidecars];
  const details = references.map((sidecar) => sidecar.path);
  if (file.sidecarCheckIncomplete) details.push('同目录存在未能扫描的项目，请手动检查附属文件');
  return details.length > 0 ? details.join('\n') : '当前扫描范围内未发现关联附属文件';
}

function progressCountLabel(progress: DuplicateScanProgress): string {
  if (progress.total !== null) return `${progress.completed} / ${progress.total}`;
  return progress.stage === 'listing' ? `${progress.completed} 个文件` : '正在整理';
}

function containingDirectory(root: string, file: DuplicateFile): string {
  const prefix = root.endsWith('/') ? root : `${root}/`;
  const parent = file.path.slice(0, -file.name.length);
  return parent.startsWith(prefix) ? `./${parent.slice(prefix.length)}` : parent;
}

interface DuplicateCopyProps {
  file: DuplicateFile;
  root: string;
  group: DuplicateGroup;
  index: number;
  selected: boolean;
  located: boolean;
  keeper: boolean;
  copied: boolean;
  trashing: boolean;
  setPreview: (preview: { files: FileDescriptor[]; path: string }) => void;
  togglePath: (path: string, group: DuplicateGroup) => void;
  copyFilePath: (path: string) => void;
  showFileInFolder: (path: string) => void;
  openFile: (path: string) => void;
}

/** Unrelated rows keep their path disclosure, keyboard focus and existing thumbnail state. */
const DuplicateCopy = memo(function DuplicateCopy({
  file, root, group, index, selected, keeper, copied, trashing, located,
  setPreview, togglePath, copyFilePath, showFileInFolder, openFile,
}: DuplicateCopyProps) {
  return (
  <div data-located={located || undefined} className={`duplicate-paths__row ${selected ? 'is-selected' : ''}`}>
    <label className="duplicate-paths__select" title={keeper ? '每组至少保留一份。先取消勾选其他副本，再调整保留项。' : selected ? `取消选择 ${file.name}` : `选择清理 ${file.name}`}>
      <input
        type="checkbox"
        aria-label={`选择清理 ${file.path}`}
        checked={selected}
        disabled={trashing || keeper}
        onChange={() => togglePath(file.path, group)}
      />
    </label>
    <button type="button" className="duplicate-paths__identity" aria-label={`预览 ${file.name}`} title={`预览 ${file.path}`} onClick={() => setPreview({ files: group.files, path: file.path })}>
      <Maximize2 size={14} aria-hidden="true" /><strong className="end-ellipsis"><bdi dir="ltr">{file.name}</bdi></strong>
    </button>
    <PathDetails label={`第 ${index + 1} 组 · ${file.name}`} path={file.path} display={containingDirectory(root, file)} />
    <div className="duplicate-paths__modified">
      <strong>{selected ? '待清理' : '保留'}</strong>
      <time title={`修改时间 · ${new Date(file.mtimeMs).toISOString()}`}>{modificationTime.format(file.mtimeMs)}</time>
    </div>
    <span className={`duplicate-paths__sidecars ${file.possibleSidecars.length > 0 || file.sidecarCheckIncomplete ? 'is-uncertain' : file.sidecars.length > 0 ? 'has-sidecars' : ''}`} title={sidecarTitle(file)}>
      <Paperclip size={13} />{sidecarLabel(file)}
    </span>
    <div className="duplicate-paths__actions">
      <IconButton label={copied ? `已复制 ${file.name} 路径` : `复制 ${file.name} 路径`} onClick={() => void copyFilePath(file.path)}>{copied ? <Check size={15} /> : <Copy size={15} />}</IconButton>
      <IconButton label={`在文件管理器中显示 ${file.name}`} onClick={() => void showFileInFolder(file.path)}><FolderSearch size={15} /></IconButton>
      <IconButton label={`用默认应用打开 ${file.name}`} onClick={() => void openFile(file.path)}><SquareArrowOutUpRight size={15} /></IconButton>
    </div>
  </div>
  );
});

export function DuplicatesWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [root, setRoot] = useState(preferences.duplicates.root ?? '');
  const [showScope, setShowScope] = useState(false);
  const [available, setAvailable] = useState<ExtensionCount[]>([]);
  const [detectionWarnings, setDetectionWarnings] = useState<ScanWarning[]>([]);
  const [selectedExtensions, setSelectedExtensions] = useState(
    preferences.duplicates.extensions,
  );
  const [includeHidden, setIncludeHidden] = useState(
    preferences.duplicates.includeHidden,
  );
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [resultScanId, setResultScanId] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<DuplicateScanProgress | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [selectionNote, setSelectionNote] = useState('');
  const [keepRule, setKeepRule] = useState<KeepRule>('sidecars');
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [trashFailures, setTrashFailures] = useState<Array<{ path: string; reason: string }>>([]);
  const [cleanupReport, setCleanupReport] = useState<{ reportId?: string; reportError?: string }>({});
  const [sort, setSort] = useState<DuplicateSort>('waste');
  const [page, setPage] = useState(0);
  const paginationRef = useRef<HTMLElement>(null);
  const groupsRef = useRef<HTMLDivElement>(null);
  const preparation = usePreparationTask();
  const [detecting, setDetecting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const {
    copiedPath, actionError, copyPath: copyFilePath, showInFolder: showFileInFolder, openPath: openFile,
  } = useFileActions(result, page);
  const [preview, setPreview] = useState<{ files: FileDescriptor[]; path: string } | null>(null);
  const activeScanId = useRef<string | null>(null);
  const cleanup = useCleanupTask();
  const stopRequested = useRef(false);
  const detectGeneration = useRef(0);
  const preferenceSaveGeneration = useRef(0);

  function clearResult() {
    setPage(0);
    setResult(null);
    setResultScanId(null);
    setSelectedPaths(new Set());
    setStatus('');
    setSelectionNote('');
    setConfirmTrash(false);
    setTrashFailures([]);
    setCleanupReport({});
  }

  async function detect(directory: string, hidden = includeHidden, preserveSelection = false) {
    const generation = ++detectGeneration.current;
    const taskId = preparation.start();
    const preferredExtensions = preserveSelection
      ? selectedExtensions
      : preferences.duplicates.extensions;
    setDetecting(true);
    setAvailable([]);
    setSelectedExtensions([]);
    setDetectionWarnings([]);
    setError('');
    try {
      const detection = await window.photography.detectExtensions({
        taskId,
        root: directory,
        recursive: true,
        includeHidden: hidden,
      });
      if (!preparation.isCurrent(taskId) || generation !== detectGeneration.current) return;
      setAvailable(detection.extensions.filter((item) => item.extension !== '（无后缀）'));
      setDetectionWarnings(detection.warnings);
      const availableSet = new Set(detection.extensions.map((item) => item.extension));
      const remembered = preferredExtensions.filter((extension) =>
        availableSet.has(extension),
      );
      setSelectedExtensions(
        remembered.length > 0
          ? remembered
          : detection.extensions
              .filter((item) => item.extension !== '（无后缀）')
              .map((item) => item.extension),
      );
    } catch (caught) {
      if (preparation.isCurrent(taskId) && generation === detectGeneration.current) setError(errorMessage(caught));
    } finally {
      if (generation === detectGeneration.current) setDetecting(false);
      preparation.finish(taskId);
    }
  }

  async function assignRoot(path: string) {
    preferenceSaveGeneration.current += 1;
    setRoot(path);
    clearResult();
    await detect(path);
  }

  async function chooseRoot() {
    try {
      const choice = await window.photography.chooseDirectory('选择重复文件扫描根目录', root || undefined);
      if (!choice) return;
      await assignRoot(choice.path);
    } catch (caught) {
      setError(`选择扫描目录失败：${errorMessage(caught)}`);
    }
  }

  function toggleExtension(extension: string) {
    setSelectedExtensions((current) =>
      current.includes(extension)
        ? current.filter((item) => item !== extension)
        : [...current, extension],
    );
    clearResult();
  }

  async function toggleHidden(next: boolean) {
    preferenceSaveGeneration.current += 1;
    setIncludeHidden(next);
    clearResult();
    if (root) await detect(root, next, true);
  }

  async function scan() {
    if (scanning || detecting || trashing) return;
    if (!root || selectedExtensions.length === 0) {
      setError('请选择扫描目录和至少一种文件后缀');
      return;
    }
    const scanId = crypto.randomUUID();
    const saveGeneration = ++preferenceSaveGeneration.current;
    activeScanId.current = scanId;
    stopRequested.current = false;
    setShowScope(false);
    setScanning(true);
    setStopping(false);
    setError('');
    clearResult();
    setScanProgress({ scanId, stage: 'listing', completed: 0, total: null });
    const duplicatesPatch = { root, extensions: selectedExtensions, includeHidden };
    void window.photography.updatePreferences({
      duplicates: duplicatesPatch,
    }).then((saved) => {
      if (saveGeneration !== preferenceSaveGeneration.current) return;
      setPreferences((current) => current
        ? { ...current, duplicates: { ...current.duplicates, ...duplicatesPatch } }
        : saved);
    }).catch((caught) => {
      if (saveGeneration === preferenceSaveGeneration.current) {
        setError((current) => current || `扫描范围未能保存：${errorMessage(caught)}`);
      }
    });
    try {
      const nextResult = await window.photography.scanDuplicates({
        scanId,
        root,
        extensions: selectedExtensions,
        includeHidden,
        sidecarExtensions: preferences.sidecarExtensions,
      });
      if (activeScanId.current === scanId && !stopRequested.current) {
        setResult(nextResult);
        setResultScanId(scanId);
      }
    } catch (caught) {
      if (activeScanId.current === scanId && !stopRequested.current) {
        setError(errorMessage(caught));
      }
    } finally {
      if (activeScanId.current === scanId) {
        if (stopRequested.current) setStatus('扫描已停止，未完成的结果已丢弃。');
        activeScanId.current = null;
        setScanning(false);
        setStopping(false);
        setScanProgress(null);
      }
    }
  }

  async function stopScan() {
    const scanId = activeScanId.current;
    if (!scanId || stopRequested.current) return;
    stopRequested.current = true;
    setStopping(true);
    try {
      await window.photography.cancelDuplicateScan(scanId);
    } catch (caught) {
      if (activeScanId.current === scanId) {
        stopRequested.current = false;
        setStopping(false);
        setError(errorMessage(caught));
      }
    }
  }

  const togglePath = useCallback((filePath: string, group: DuplicateGroup) => {
    setSelectionNote('已手动调整待清理勾选。');
    setSelectedPaths((current) => {
      const next = new Set(current);
      if (next.has(filePath)) next.delete(filePath);
      else if (group.files.some(other => !next.has(other.path) && other.path !== filePath)) next.add(filePath);
      return next;
    });
  }, []);

  function applyKeepRule() {
    if (!result) return;
    const next = new Set<string>();
    let eligibleGroups = 0;
    for (const group of result.groups) {
      let toSelect: DuplicateFile[] = [];
      if (keepRule === 'sidecars') {
        if (!group.files.some(hasConfirmedSidecars)) continue;
        toSelect = group.files.filter(hasConfirmedNoSidecars);
      } else if (keepRule === 'withoutSidecars') {
        if (!group.files.some(hasConfirmedNoSidecars)) continue;
        toSelect = group.files.filter(hasConfirmedSidecars);
      } else {
        const extreme = group.files.reduce((time, file) => keepRule === 'oldest'
          ? Math.min(time, file.mtimeMs)
          : Math.max(time, file.mtimeMs), keepRule === 'oldest' ? Infinity : -Infinity);
        const keepers = group.files.filter((file) => file.mtimeMs === extreme);
        if (keepers.length !== 1) continue;
        toSelect = group.files.filter((file) => file.path !== keepers[0].path);
      }
      if (toSelect.length === 0 || toSelect.length === group.files.length) continue;
      for (const file of toSelect) next.add(file.path);
      eligibleGroups += 1;
    }
    setSelectedPaths(next);
    setSelectionNote(next.size > 0
      ? `已在 ${eligibleGroups} 组勾选 ${next.size} 个待清理副本；其他组可手动检查。`
      : '此规则没有选出待清理副本；可切换规则或手动勾选。');
  }

  async function trashSelected() {
    if (!resultScanId || selectedPaths.size === 0 || trashing) return;
    const taskId = cleanup.start();
    if (!taskId) return;
    setTrashing(true);
    setError('');
    setStatus('');
    setTrashFailures([]);
    setCleanupReport({});
    try {
      const outcome = await window.photography.trashDuplicates({
        taskId,
        scanId: resultScanId,
        paths: [...selectedPaths],
      });
      setResult(outcome.result);
      const trashed = new Set(outcome.trashedPaths);
      setSelectedPaths(new Set([...selectedPaths].filter(filePath => !trashed.has(filePath))));
      setSelectionNote('');
      setTrashFailures(outcome.failures);
      setCleanupReport({ reportId: outcome.reportId, reportError: outcome.reportError });
      setStatus(outcome.stopped ? `清理已停止。已移动 ${outcome.trashedPaths.length} 个重复文件和 ${outcome.trashedSidecarPaths.length} 个附属文件；剩余 ${selectedPaths.size - trashed.size} 个素材保留勾选，可检查后继续。` : outcome.trashedPaths.length > 0
        ? `已将 ${outcome.trashedPaths.length} 个重复文件和 ${outcome.trashedSidecarPaths.length} 个附属文件移入系统回收站。`
        : '没有文件移入回收站。');
      setConfirmTrash(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setTrashing(false); cleanup.finish(taskId);
    }
  }

  useEffect(() => {
    const unsubscribeProgress = window.photography.onDuplicateScanProgress((progress) => {
      if (activeScanId.current === progress.scanId && !stopRequested.current) {
        setScanProgress(progress);
      }
    });
    if (root) {
      void detect(root);
    }
    return () => {
      detectGeneration.current += 1;
      unsubscribeProgress();
      const scanId = activeScanId.current;
      activeScanId.current = null;
      if (scanId) void window.photography.cancelDuplicateScan(scanId).catch(() => undefined);
    };
    // The remembered root is detected once; later changes are handled by the picker and toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = useMemo(() => {
    if (!result) return [];
    return [...result.groups].sort((left, right) => {
      if (sort === 'count') {
        return right.files.length - left.files.length || right.wastedBytes - left.wastedBytes;
      }
      if (sort === 'name') {
        return naturalCollator.compare(left.files[0].name, right.files[0].name);
      }
      return right.wastedBytes - left.wastedBytes || right.files.length - left.files.length;
    });
  }, [result, sort]);

  const wasted = result?.groups.reduce((total, group) => total + group.wastedBytes, 0) ?? 0;
  const byteProgress = scanProgress?.bytesRead !== undefined && (scanProgress.totalBytes ?? 0) > 0;
  const progressTotal = byteProgress ? scanProgress?.totalBytes ?? 0 : scanProgress?.total ?? null;
  const progressCompleted = byteProgress ? scanProgress?.bytesRead ?? 0 : scanProgress?.completed ?? 0;
  const involved = result?.groups.reduce((total, group) => total + group.files.length, 0) ?? 0;
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(involved / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const paths = useMemo(() => groups.flatMap(group => group.files.map(file => file.path)), [groups]);
  const [located, setLocated] = useState<FileLocation | null>(null);
  const locateCopy = useCallback((location: FileLocation | null) => {
    setLocated(location);
    if (location) setPage(Math.floor(location.index / pageSize));
  }, []);
  useLayoutEffect(() => {
    if (!located) return;
    const row = groupsRef.current?.querySelector<HTMLElement>('[data-located]');
    row?.scrollIntoView?.({ block: 'center' });
    if (located.focus) row?.querySelector<HTMLButtonElement>('.duplicate-paths__identity')?.focus({ preventScroll: true });
  }, [located]);
  const visibleGroups = useMemo(() => {
    let offset = 0;
    return groups.flatMap((group, index) => {
      const start = Math.max(0, currentPage * pageSize - offset);
      const end = Math.min(group.files.length, (currentPage + 1) * pageSize - offset);
      offset += group.files.length;
      return start < end ? [{ group, index, start, end }] : [];
    });
  }, [groups, currentPage]);
  function changePage(next: number) {
    setPage(next);
    if (groupsRef.current) groupsRef.current.scrollTop = 0;
    paginationRef.current?.focus({ preventScroll: true });
  }
  // Use the complete scan for keeper counts. Paging and cleanup progress only
  // need the hundred visible rows and must not rescan every file in a large group.
  const selection = useMemo(() => {
    const byGroup = new Map<DuplicateGroup, number>();
    let files = 0, sidecars = 0, bytes = 0, uncertain = 0;
    if (selectedPaths.size) {
      for (const group of result?.groups ?? []) {
        let count = 0;
        for (const file of group.files) {
          if (!selectedPaths.has(file.path)) continue;
          count++;
          bytes += file.size;
          sidecars += file.sidecars.length;
          for (const companion of file.sidecars) bytes += companion.size;
          if (file.possibleSidecars.length || file.sidecarCheckIncomplete) uncertain++;
        }
        if (count) byGroup.set(group, count);
        files += count;
      }
    }
    return { byGroup, files, sidecars, bytes, uncertain };
  }, [result, selectedPaths]);
  const selectedOnPage = visibleGroups.reduce((total, { group, start, end }) =>
    total + group.files.slice(start, end).filter(file => selectedPaths.has(file.path)).length, 0);
  const selectedElsewhere = selection.files - selectedOnPage;
  const confirmationRows = useMemo(() => !confirmTrash ? [] : groups.flatMap((group, index) => {
    if (!selection.byGroup.has(group)) return [];
    const number = index + 1;
    return group.files.flatMap(file => selectedPaths.has(file.path) ? [
      { group, number, path: file.path, kind: 'trashed', label: '移动', owner: '' },
      ...file.sidecars.map(sidecar => ({ group, number, path: sidecar.path, kind: 'sidecar', label: '附属', owner: file.name })),
      ...file.possibleSidecars.map(sidecar => ({ group, number, path: sidecar.path, kind: 'uncertain', label: '不移动', owner: file.name })),
    ] : [{ group, number, path: file.path, kind: 'kept', label: '保留', owner: '' }]);
  }), [confirmTrash, groups, selectedPaths, selection]);
  const scopeExpanded = !scanning && (!result || showScope);
  const allFormatsSelected = available.length === selectedExtensions.length;
  const selectedFormats = new Set(selectedExtensions);
  const fileCount = available.reduce((sum, item) => sum + (selectedFormats.has(item.extension) ? item.count : 0), 0);
  const scopeStatus = detecting ? '正在统计目录中的文件后缀'
    : !root ? '选择目录后，可勾选参与扫描的后缀。'
      : !selectedExtensions.length ? '请选择至少一种参与后缀。'
        : `已选 ${selectedExtensions.length} 种后缀 · ${fileCount} 个文件 · 包含子目录`;

  const picking = !result && !scanning;
  const method = <details className="duplicates-method entry-method">
    <summary>如何判断重复？</summary>
    <p>先按文件大小和开头 64 KiB 筛选。剩下两个候选时直接逐块比较；三个及以上候选计算完整 SHA-256。哈希在理论上可能碰撞。</p>
  </details>;

  const scopeControls = (
    <div className="duplicates-actions matching-controls">
      {scopeExpanded ? (
        <span className="matching-controls__hint" aria-live="polite">{scopeStatus}</span>
      ) : (
        <div className="duplicates-scope-summary">
          <PathDetails label="扫描目录" path={root} />
          <span title={selectedExtensions.join(' / ')}>{selectedExtensions.length} 种后缀 · {includeHidden ? '包含' : '排除'}隐藏项目</span>
        </div>
      )}
      {result ? (
        <Button tone="quiet" aria-controls="duplicate-scope" aria-expanded={scopeExpanded} onClick={() => setShowScope(value => !value)}>
          {scopeExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {scopeExpanded ? '收起扫描范围' : '展开扫描范围'}
        </Button>
      ) : null}
      {scanning ? (
        <Button disabled={stopping} onClick={() => void stopScan()}>
          {stopping ? '正在停止…' : '停止扫描'}
        </Button>
      ) : (
        <Button tone="primary" disabled={detecting || trashing || !root || !selectedExtensions.length} onClick={() => void scan()}>
          <ScanSearch size={17} />开始扫描
        </Button>
      )}
    </div>
  );

  return (
    <>
      {!picking && scopeControls}
      <FolderWorkbench active={picking} title="扫描范围" preferences={preferences} includeHidden={includeHidden} initialDirectory={root}
        description="浏览时只查看当前层，指定扫描目录后会在所有子目录中查找内容相同的文件。"
        targets={[{ label: '扫描目录', mark: '查重', path: root, assign: path => void assignRoot(path) }]}
        footer={scopeControls}>
        <section className="duplicates-setup matching-setup" id="duplicate-scope" hidden={!scopeExpanded} aria-label="扫描范围">
          {result && <WorkspaceHeading icon={<ScanSearch />} title="扫描范围"
            description="更改扫描范围或重新统计后缀会清空当前结果和勾选。">{method}</WorkspaceHeading>}
          <div className="duplicates-setup__primary">
            <PathPicker inTray={picking} label="扫描目录（包含子目录）" path={root} disabled={scanning || trashing} onChoose={() => void chooseRoot()} />
          </div>
          <div className="duplicates-options">
            <div className="duplicates-scope">
              <label className="switch-control" title="默认跳过以「.」开头的文件和目录">
                <input type="checkbox" checked={includeHidden} disabled={scanning || detecting || trashing} onChange={(event) => void toggleHidden(event.target.checked)} />
                <span />
                包含隐藏项目
              </label>
            </div>
            {root ? <div className="duplicates-extensions">
              <div className="duplicates-extensions__heading">
                <span className="field-label">参与后缀</span>
                {!detecting ? <Button tone="quiet" disabled={scanning || trashing} aria-label="重新统计后缀" title="重新统计后缀" onClick={() => {
                  clearResult();
                  void detect(root, includeHidden, available.length > 0);
                }}><RefreshCw size={14} /><span className="refresh-label">重新统计后缀</span></Button> : null}
                {available.length > 1 ? <Button tone="quiet" disabled={scanning || detecting || trashing} onClick={() => {
                  setSelectedExtensions(allFormatsSelected ? [] : available.map(item => item.extension));
                  clearResult();
                }}>{allFormatsSelected ? '清空后缀' : '全选后缀'}</Button> : null}
              </div>
              {detecting ? (
                <PreparationStatus label="后缀预扫描" progress={preparation.progress} onCancel={() => {
                  detectGeneration.current += 1; setDetecting(false);
                  setStatus('预扫描已取消，点击“重新统计后缀”重试。');
                  void preparation.cancel().catch(cause => setError(errorMessage(cause)));
                }} />
              ) : available.length > 0 ? (
                <div className="extension-checks">
                  {available.map((item) => (
                    <label key={item.extension} className={selectedFormats.has(item.extension) ? 'is-selected' : ''}>
                      <input
                        type="checkbox"
                        disabled={scanning || trashing}
                        checked={selectedFormats.has(item.extension)}
                        onChange={() => toggleExtension(item.extension)}
                      />
                      <strong>{item.extension}</strong>
                      <span>{item.count}</span>
                    </label>
                  ))}
                </div>
              ) : !status && !error ? (
                <span className="muted-copy">当前范围没有可选择的后缀，请检查目录或隐藏项目设置</span>
              ) : null}
            </div> : null}
          </div>
          {picking && method}
        </section>
      </FolderWorkbench>

      <div className="matching-feedback">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {actionError ? <Notice tone="danger">{actionError}</Notice> : null}
      {detectionWarnings.length > 0 ? (
        <Notice tone="warning" title={`后缀统计跳过 ${detectionWarnings.length} 项`}>
          <details>
            <summary>查看跳过的路径</summary>
            {detectionWarnings.slice(0, 20).map((warning) => (
              <div key={`${warning.path}:${warning.reason}`}><code>{warning.path}</code>：{warning.reason}</div>
            ))}
            {detectionWarnings.length > 20 ? <p>另有 {detectionWarnings.length - 20} 项未展开。</p> : null}
          </details>
        </Notice>
      ) : null}
      {status ? <Notice>{status}</Notice> : null}
      <TaskReportAction {...cleanupReport} />
      {trashFailures.length > 0 ? (
        <Notice tone="warning" title={`${trashFailures.length} 个文件未移动`}>
          <details className="duplicate-trash-failures">
            <summary>查看原因，核对下列文件后重新扫描</summary>
            <PaginatedList items={trashFailures} label="查重清理失败">{page => page.map(failure =>
              <div key={failure.path}><code>{failure.path}</code><span>{failure.reason}</span></div>
            )}</PaginatedList>
          </details>
        </Notice>
      ) : null}

      </div>
      {scanning ? (
        <section className="duplicates-pending" aria-label="重复文件扫描中">
          <div className="duplicates-pending__mark"><ScanSearch size={20} /><span>按字节内容扫描</span></div>
          <h2>{stopping ? '正在停止扫描' : (scanProgress ? progressStageLabel[scanProgress.stage] : '正在准备扫描')}</h2>
          <p>{stopping ? '当前读取结束后会退出，未完成的结果不会显示。' : '当前阶段的进度如下；扫描完成后一次显示结果。'}</p>
          {scanProgress ? (
            <div className="duplicates-pending__progress">
              <div><span>{progressStageLabel[scanProgress.stage]}</span><strong>{progressCountLabel(scanProgress)}</strong></div>
              <div
                className={`duplicates-pending__track ${progressTotal === null ? 'is-indeterminate' : ''}`}
                role="progressbar"
                aria-label="当前扫描阶段进度"
                aria-valuemin={progressTotal === null ? undefined : 0}
                aria-valuemax={progressTotal === null ? undefined : progressTotal || 1}
                aria-valuenow={progressTotal === null ? undefined : progressTotal === 0 ? 1 : Math.min(progressCompleted, progressTotal)}
                aria-valuetext={scanProgress.bytesRead !== undefined ? `${progressCountLabel(scanProgress)}，本阶段已读取 ${formatBytes(scanProgress.bytesRead)}，预计 ${formatBytes(scanProgress.totalBytes ?? 0)}` : undefined}
              ><span style={progressTotal === null ? undefined : { width: `${progressTotal === 0 ? 100 : Math.min(100, Math.round(progressCompleted / progressTotal * 100))}%` }} /></div>
              {scanProgress.bytesRead !== undefined ? <small className="duplicates-pending__bytes">本阶段已读取 {formatBytes(scanProgress.bytesRead)} / 预计 {formatBytes(scanProgress.totalBytes ?? 0)}</small> : null}
              {scanProgress.currentPath ? <code title={scanProgress.currentPath}>{scanProgress.currentPath}</code> : null}
            </div>
          ) : null}
        </section>
      ) : result ? (
        <div className="duplicates-results">
          <div className="duplicate-summary">
            <div className="duplicate-summary__highlight"><span>重复副本占用</span><strong>{formatBytes(wasted)}</strong></div>
            <div><span>重复组</span><strong>{result.groups.length}</strong></div>
            <div><span>涉及文件</span><strong>{involved}</strong></div>
            <div><span>本次扫描文件</span><strong>{result.scannedFiles}</strong></div>
            {groups.length > 0 && <FileLocator key={sort} label="定位重复文件或目录" names={paths} onLocate={locateCopy} />}
            <label>
              <span>排序</span>
              <select value={sort} onChange={(event) => {
                setSort(event.target.value as DuplicateSort);
                setPage(0);
                if (groupsRef.current) groupsRef.current.scrollTop = 0;
              }}>
                <option value="waste">重复占用空间</option>
                <option value="count">组内文件数</option>
                <option value="name">文件名</option>
              </select>
            </label>
          </div>

          {result.warnings.length > 0 ? (
            <Notice tone="warning" title="扫描不完整">
              {result.warnings.length} 个路径无法读取或被安全跳过，下面结果只覆盖成功读取的文件。检查下方跳过路径，确认后重新扫描。
            </Notice>
          ) : null}

          {groups.length > 0 ? (
            <section className="duplicate-selection" aria-label="重复文件批量勾选">
              <div className="duplicate-selection__rule">
                <label className="duplicate-selection__rule-choice">
                  <span className="field-label">保留规则</span>
                  <select value={keepRule} disabled={trashing} onChange={(event) => { setKeepRule(event.target.value as KeepRule); setSelectionNote('规则已切换；点击“勾选待清理副本”才会替换当前勾选。'); }}>
                    <option value="sidecars">有明确附属文件</option>
                    <option value="withoutSidecars">没有明确附属文件</option>
                    <option value="oldest">修改时间最早</option>
                    <option value="newest">修改时间最新</option>
                  </select>
                </label>
                <p>{keepRuleDescription[keepRule]} <strong>只替换勾选，不移动文件。</strong></p>
                <Button disabled={trashing} onClick={applyKeepRule}>
                  勾选待清理副本
                </Button>
              </div>
            </section>
          ) : null}

          {groups.length > 0 && <div className="duplicate-columns" aria-hidden="true">
            <span>组预览</span>
            <div>
              <span>文件名</span><span>所在目录 · 点击核对完整路径</span>
              <span>修改时间</span><span>附属文件</span><span>处理</span><span>文件操作</span>
            </div>
          </div>}
          {groups.length === 0 ? (
            <div className="duplicate-clean">
              <HardDrive size={27} />
              <strong>当前结果中没有重复文件</strong>
              <span>本次扫描了 {result.scannedFiles} 个参与文件。</span>
            </div>
          ) : (
            <div className="duplicate-groups" ref={groupsRef}>
              {pages > 1 ? <nav className="duplicate-pagination" aria-label="查重结果分页" ref={paginationRef} tabIndex={-1}>
                <span aria-live="polite">第 {currentPage + 1} / {pages} 页 · 文件 {currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, involved)} / {involved}</span>
                <div className="maintenance-actions">
                  <Button tone="quiet" disabled={trashing || currentPage === 0} onClick={() => changePage(currentPage - 1)}>上一页重复结果</Button>
                  <Button tone="quiet" disabled={trashing || currentPage + 1 >= pages} onClick={() => changePage(currentPage + 1)}>下一页重复结果</Button>
                </div>
                <small>每页最多 100 个文件，同一组可能跨页。规则和勾选作用于全部结果。</small>
              </nav> : null}
              {visibleGroups.map(({ group, index, start, end }) => {
                const exemplar = group.files[0];
                const selectedCount = selection.byGroup.get(group) ?? 0;
                const pageFiles = group.files.slice(start, end);
                const selectedOffPage = selectedCount - pageFiles.filter(file => selectedPaths.has(file.path)).length;
                return (
                  <article className="duplicate-group" key={group.id}>
                    <button type="button" className="duplicate-group__visual" aria-label={`预览第 ${index + 1} 组代表图 ${exemplar.name}`} onClick={() => setPreview({ files: group.files, path: exemplar.path })}>
                      <Thumbnail path={exemplar.path} kind={exemplar.kind} identity={exemplar.identity} ctimeMs={exemplar.ctimeMs} size={512} alt={exemplar.name} lazy />
                    </button>
                    <div className="duplicate-group__content">
                      <header>
                        <div>
                          <span className="eyebrow">第 {index + 1} 组 · 字节相同</span>
                          <strong>{group.files.length} 个文件{start > 0 || end < group.files.length ? ` · 当前显示 ${start + 1}–${end}` : ''}</strong>
                          <span>保留 {group.files.length - selectedCount} 份</span>
                          {selectedCount > 0 && <span className="duplicate-group__selected">待清理 {selectedCount} 份{selectedOffPage ? `（其他页 ${selectedOffPage} 份）` : ''}</span>}
                        </div>
                        <div>
                          <span>单文件 {formatBytes(group.size)}</span>
                          <strong>重复占用 {formatBytes(group.wastedBytes)}</strong>
                        </div>
                      </header>
                      <div className="duplicate-paths">
                        {pageFiles.map((file) => {
                          const selected = selectedPaths.has(file.path);
                          const keeper = !selected && selectedCount === group.files.length - 1;
                          return (
                            <DuplicateCopy key={file.path} file={file} root={result.root} group={group} index={index}
                              located={located !== null && paths[located.index] === file.path}
                              selected={selected} keeper={keeper} copied={copiedPath === file.path} trashing={trashing}
                              setPreview={setPreview} togglePath={togglePath} copyFilePath={copyFilePath}
                              showFileInFolder={showFileInFolder} openFile={openFile} />
                          );
                        })}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {result.warnings.length > 0 ? (
            <details className="warning-details">
              <summary><AlertTriangle size={16} />查看跳过的路径</summary>
              <PaginatedList items={result.warnings} label="跳过的路径">{page => page.map(warning => (
                <div key={`${warning.path}:${warning.reason}`}><code>{warning.path}</code><span>{warning.reason}</span></div>
              ))}</PaginatedList>
            </details>
          ) : null}
          {groups.length > 0 ? (
            <footer className="stage-actions duplicate-selection__footer">
              <div role="status">
                <strong>待清理 {selection.files} 个重复文件 · 预计随行 {selection.sidecars} 个附属文件</strong>
                <span>预计移入回收站 {formatBytes(selection.bytes)}。{selectedElsewhere > 0 ? `含其他页的 ${selectedElsewhere} 个重复文件。` : ''}{selectionNote || '每组至少保留一份，核对后再确认清理。'}</span>
              </div>
              <div className="duplicate-selection__actions">
                {selection.files > 0 ? <Button tone="quiet" disabled={trashing} onClick={() => { setSelectedPaths(new Set()); setSelectionNote('已清空勾选。'); }}>清空勾选</Button> : null}
                <Button tone="danger" title={selection.files === 0 ? '请先勾选要清理的副本，每组至少保留一份' : undefined} disabled={selection.files === 0 || trashing} onClick={() => setConfirmTrash(true)}>
                  <Trash2 size={16} />移入回收站
                </Button>
              </div>
            </footer>
          ) : null}
        </div>
      ) : null}
      {preview ? <MediaPreview files={preview.files} initialPath={preview.path} onClose={() => setPreview(null)} /> : null}
      {confirmTrash ? (
        <ConfirmationModal labelledBy="duplicates-trash-title" busy={trashing} onCancel={() => setConfirmTrash(false)}>
          <div className="confirmation-dialog duplicate-trash-dialog">
            <div className="confirmation-body" role="region" aria-label="重复清理范围" tabIndex={0}>
              <ConfirmationHeading id="duplicates-trash-title" icon={<Trash2 size={25} />} label="清理确认">
                将 {selection.files} 个重复文件及 {selection.sidecars} 个附属文件移入回收站？
              </ConfirmationHeading>
              <ConfirmationHint />
              {!trashing && selectedElsewhere > 0 ? <Notice tone="warning">包含其他页勾选的 {selectedElsewhere} 个重复文件，请核对完整路径。</Notice> : null}
              <p hidden={trashing}>预计移动 {formatBytes(selection.bytes)}。每组保留的文件会在操作前重新核对，所选文件也会再次逐块比较。清空系统回收站前，磁盘空间不会立即释放。</p>
              <p hidden={trashing}>能够唯一归属的附属文件会随主体移动。移动前重新核对其归属和文件身份；归属不明确的附属文件留在原处。</p>
              {selection.uncertain > 0 ? <p hidden={trashing} className="duplicate-trash-dialog__warning">所选文件中有 {selection.uncertain} 个附属状态待确认。归属不明的附属文件留在原处，明确归属的附属文件仍会随主体移动；若目录无法重新核对，主体也不会移动。</p> : null}
              <div hidden={trashing} className="duplicate-trash-dialog__list" role="region" aria-label="待清理与保留路径" tabIndex={0}>
                <PaginatedList items={confirmationRows} label="重复清理明细" disabled={trashing}>{rows => {
                  const groups = new Map<string, Array<(typeof rows)[number]>>();
                  for (const row of rows) {
                    const group = groups.get(row.group.id);
                    if (group) group.push(row); else groups.set(row.group.id, [row]);
                  }
                  return [...groups].map(([id, entries]) => <section key={id}>
                    <strong>第 {entries[0].number} 组 · 单文件 {formatBytes(entries[0].group.size)}</strong>
                    {entries.map(row => <div key={`${row.kind}:${row.path}:${row.owner}`} className={`is-${row.kind}`}>
                      <span>{row.label}</span><code>{row.path}</code>
                      {row.owner && <small>{row.kind === 'sidecar' ? '跟随' : '归属待确认，候选'} · {row.owner}</small>}
                    </div>)}
                  </section>);
                }}</PaginatedList>
              </div>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {trashing ? <>
                <CleanupStatus progress={cleanup.progress} stopping={cleanup.stopping} onStop={() => { setError(''); void cleanup.stop().catch(cause => setError(`停止清理失败：${errorMessage(cause)}`)); }} />
              </> : null}
            </div>
            <div className="modal-actions">
              <span className="modal-actions__scope">
                {selection.files} 个副本 · {selection.sidecars} 个附属 · {formatBytes(selection.bytes)}
                {selectedElsewhere > 0 ? `（其他页 ${selectedElsewhere} 个副本）` : ''}
              </span>
              <Button data-confirmation-cancel disabled={trashing} onClick={() => setConfirmTrash(false)}>返回检查</Button>
              <Button data-confirmation-confirm tone="danger" disabled={trashing} onClick={() => void trashSelected()}>
                {trashing ? <Spinner label={cleanup.stopping ? '正在停止' : '清理执行中'} /> : '确认移入回收站'}
              </Button>
            </div>
          </div>
        </ConfirmationModal>
      ) : null}
    </>
  );
}
