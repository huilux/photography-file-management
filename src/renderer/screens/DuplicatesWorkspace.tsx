import {
  AlertTriangle,
  Copy,
  Files,
  Maximize2,
  FolderSearch,
  HardDrive,
  Paperclip,
  ScanSearch,
  SquareArrowOutUpRight,
  Trash2,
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
  DuplicateFile,
  DuplicateScanProgress,
  DuplicateScanResult,
  FileDescriptor,
  ExtensionCount,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { MediaPreview } from '../components/MediaPreview';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import { errorMessage, formatBytes, naturalCollator } from '../lib/format';

type DuplicateSort = 'waste' | 'count' | 'name';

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
    return `有附属 · ${extensions.join('、')}`;
  }
  if (file.possibleSidecars.length > 0) return '疑似有附属';
  if (file.sidecarCheckIncomplete) return '附属状态未确认';
  return '未发现附属';
}

function sidecarTitle(file: DuplicateFile): string {
  const references = [...file.sidecars, ...file.possibleSidecars];
  return references.length > 0
    ? references.map((sidecar) => sidecar.path).join('\n')
    : file.sidecarCheckIncomplete
      ? '同目录存在未能扫描的项目，请手动检查附属文件'
      : '当前扫描范围内未发现关联附属文件';
}

function progressCountLabel(progress: DuplicateScanProgress): string {
  if (progress.total !== null) return `${progress.completed} / ${progress.total}`;
  return progress.stage === 'listing' ? `${progress.completed} 个文件` : '正在整理';
}

export function DuplicatesWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [root, setRoot] = useState(preferences.duplicates.root ?? '');
  const [available, setAvailable] = useState<ExtensionCount[]>([]);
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
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [trashFailures, setTrashFailures] = useState<Array<{ path: string; reason: string }>>([]);
  const [sort, setSort] = useState<DuplicateSort>('waste');
  const [detecting, setDetecting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ files: FileDescriptor[]; path: string } | null>(null);
  const activeScanId = useRef<string | null>(null);
  const stopRequested = useRef(false);
  const detectGeneration = useRef(0);

  function clearResult() {
    setResult(null);
    setResultScanId(null);
    setSelectedPaths(new Set());
    setSelectionNote('');
    setConfirmTrash(false);
    setTrashFailures([]);
  }

  async function detect(directory: string, hidden = includeHidden) {
    const generation = ++detectGeneration.current;
    setDetecting(true);
    setError('');
    try {
      const detection = await window.photography.detectExtensions({
        root: directory,
        recursive: true,
        includeHidden: hidden,
      });
      if (generation !== detectGeneration.current) return;
      setAvailable(detection.extensions.filter((item) => item.extension !== '（无后缀）'));
      const availableSet = new Set(detection.extensions.map((item) => item.extension));
      const remembered = preferences.duplicates.extensions.filter((extension) =>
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
      if (generation === detectGeneration.current) setError(errorMessage(caught));
    } finally {
      if (generation === detectGeneration.current) setDetecting(false);
    }
  }

  async function chooseRoot() {
    const choice = await window.photography.chooseDirectory('选择重复文件扫描根目录', root || undefined);
    if (!choice) return;
    setRoot(choice.path);
    clearResult();
    await detect(choice.path);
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
    setIncludeHidden(next);
    clearResult();
    if (root) await detect(root, next);
  }

  async function scan() {
    if (scanning || detecting || trashing) return;
    if (!root || selectedExtensions.length === 0) {
      setError('请选择扫描目录和至少一种文件后缀');
      return;
    }
    const scanId = crypto.randomUUID();
    activeScanId.current = scanId;
    stopRequested.current = false;
    setScanning(true);
    setStopping(false);
    setStatus('');
    setError('');
    clearResult();
    setScanProgress({ scanId, stage: 'listing', completed: 0, total: null });
    void window.photography.updatePreferences({
      duplicates: { root, extensions: selectedExtensions, includeHidden },
    }).then(setPreferences).catch((caught) => {
      if (activeScanId.current === scanId) setError(errorMessage(caught));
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

  function togglePath(filePath: string, groupPaths: string[]) {
    setSelectionNote('已手动调整勾选。');
    setSelectedPaths((current) => {
      const next = new Set(current);
      if (next.has(filePath)) next.delete(filePath);
      else if (groupPaths.some((path) => !next.has(path) && path !== filePath)) next.add(filePath);
      return next;
    });
  }

  function selectFilesWithoutSidecars() {
    if (!result) return;
    const next = new Set<string>();
    let eligibleGroups = 0;
    for (const group of result.groups) {
      if (!group.files.some((file) => file.sidecars.length > 0)) continue;
      const unprotected = group.files.filter((file) =>
        file.sidecars.length === 0 && file.possibleSidecars.length === 0 && !file.sidecarCheckIncomplete);
      if (unprotected.length === 0) continue;
      for (const file of unprotected) next.add(file.path);
      eligibleGroups += 1;
    }
    setSelectedPaths(next);
    setSelectionNote(next.size > 0
      ? `已在 ${eligibleGroups} 组标记 ${next.size} 个未发现附属文件的副本；其他组请手动选择。`
      : '没有可按这条规则标记的副本；可逐个手动选择。');
  }

  async function trashSelected() {
    if (!resultScanId || selectedPaths.size === 0 || trashing) return;
    setTrashing(true);
    setError('');
    setStatus('');
    setTrashFailures([]);
    try {
      const outcome = await window.photography.trashDuplicates({
        scanId: resultScanId,
        paths: [...selectedPaths],
      });
      setResult(outcome.result);
      setSelectedPaths(new Set(outcome.failures.map((failure) => failure.path)));
      setSelectionNote('');
      setTrashFailures(outcome.failures);
      setStatus(outcome.trashedPaths.length > 0
        ? `已将 ${outcome.trashedPaths.length} 个文件移入系统回收站。`
        : '没有文件移入回收站。');
      setConfirmTrash(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setTrashing(false);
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
  const involved = result?.groups.reduce((total, group) => total + group.files.length, 0) ?? 0;
  const selectedFiles = result?.groups.flatMap((group) => group.files.filter((file) => selectedPaths.has(file.path))) ?? [];
  const selectedBytes = selectedFiles.reduce((total, file) => total + file.size, 0);
  const selectedWithSidecars = selectedFiles.filter((file) => file.sidecars.length > 0 || file.possibleSidecars.length > 0);
  const affectedGroups = result?.groups.filter((group) => group.files.some((file) => selectedPaths.has(file.path))) ?? [];
  const scopeStatus = scanning
    ? stopping ? '正在停止扫描，未完成的结果不会显示' : '正在读取文件内容；可随时停止扫描'
    : detecting ? '正在统计目录中的文件后缀'
      : !root ? '先选择要检查的目录'
        : selectedExtensions.length === 0 ? '选择至少一种参与后缀'
          : `已选择 ${selectedExtensions.length} 种后缀，扫描包含子目录`;

  return (
    <>
      <div className="duplicates-setup">
        <div className="duplicates-setup__heading">
          <div>
            <span className="eyebrow">扫描范围</span>
            <h2>选择要检查的文件</h2>
            <p>扫描只读取文件；清理操作需手动选择并确认。</p>
          </div>
          <details className="duplicates-method">
            <summary>如何判断重复？</summary>
            <p>先按文件大小和开头 64 KiB 筛选。剩下两个候选时直接逐块比较；三个及以上候选计算完整 SHA-256。哈希在理论上可能碰撞。</p>
          </details>
        </div>
        <PathPicker label="扫描目录（包含子目录）" path={root} disabled={scanning || trashing} onChoose={() => void chooseRoot()} />
        <div className="duplicates-options">
          <div className="duplicates-extensions">
            <div className="duplicates-extensions__heading">
              <span className="field-label">参与后缀</span>
              {!detecting && available.length > 0 ? <small>已选 {selectedExtensions.length} / {available.length} 种</small> : null}
            </div>
            {detecting ? (
              <Spinner label="统计后缀" />
            ) : available.length > 0 ? (
              <div className="extension-checks">
                {available.map((item) => (
                  <label key={item.extension} className={selectedExtensions.includes(item.extension) ? 'is-selected' : ''}>
                    <input
                      type="checkbox"
                      disabled={scanning || trashing}
                      checked={selectedExtensions.includes(item.extension)}
                      onChange={() => toggleExtension(item.extension)}
                    />
                    <strong>{item.extension}</strong>
                    <span>{item.count}</span>
                  </label>
                ))}
              </div>
            ) : (
              <span className="muted-copy">选择目录后显示检测到的后缀</span>
            )}
          </div>
          <div className="duplicates-scope">
            <span className="field-label">扫描选项</span>
            <label className="switch-control">
              <input type="checkbox" checked={includeHidden} disabled={scanning || detecting || trashing} onChange={(event) => void toggleHidden(event.target.checked)} />
              <span />
              包含隐藏项目
            </label>
            <small>默认跳过以「.」开头的文件和目录。</small>
          </div>
        </div>
        <div className="duplicates-actions">
          <span className="duplicates-actions__state" aria-live="polite">{scopeStatus}</span>
          <div>
            <Button tone="primary" disabled={scanning || detecting || trashing || !root || selectedExtensions.length === 0} onClick={() => void scan()}>
              {scanning ? <Spinner label="正在扫描" /> : <><ScanSearch size={17} />开始扫描</>}
            </Button>
            {scanning ? (
              <Button disabled={stopping} onClick={() => void stopScan()}>
                {stopping ? '正在停止…' : '停止扫描'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {status ? <Notice>{status}</Notice> : null}
      {trashFailures.length > 0 ? (
        <Notice tone="warning" title={`${trashFailures.length} 个文件未移动`}>
          <details className="duplicate-trash-failures">
            <summary>查看原因</summary>
            {trashFailures.map((failure) => <div key={failure.path}><code>{failure.path}</code><span>{failure.reason}</span></div>)}
          </details>
        </Notice>
      ) : null}

      {scanning ? (
        <section className="duplicates-pending" aria-label="重复文件扫描中">
          <div className="duplicates-pending__mark"><ScanSearch size={25} /></div>
          <h2>{stopping ? '正在停止扫描' : (scanProgress ? progressStageLabel[scanProgress.stage] : '正在准备扫描')}</h2>
          <p>{stopping ? '当前读取结束后会退出，未完成的结果不会显示。' : '当前阶段的进度如下；扫描完成后一次显示结果。'}</p>
          {scanProgress ? (
            <div className="duplicates-pending__progress">
              <div><span>{progressStageLabel[scanProgress.stage]}</span><strong>{progressCountLabel(scanProgress)}</strong></div>
              <div
                className={`duplicates-pending__track ${scanProgress.total === null ? 'is-indeterminate' : ''}`}
                role="progressbar"
                aria-label="当前扫描阶段进度"
                aria-valuemin={scanProgress.total === null ? undefined : 0}
                aria-valuemax={scanProgress.total === null ? undefined : scanProgress.total || 1}
                aria-valuenow={scanProgress.total === null ? undefined : scanProgress.total === 0 ? 1 : scanProgress.completed}
              ><span style={scanProgress.total === null ? undefined : { width: `${scanProgress.total === 0 ? 100 : Math.min(100, Math.round(scanProgress.completed / scanProgress.total * 100))}%` }} /></div>
            </div>
          ) : null}
        </section>
      ) : !result ? (
        <EmptyState
          icon={<Files />}
          title="查找内容重复的照片"
        >
          选择目录和参与后缀，然后开始扫描。结果只列出内容匹配的文件，不会自动清理副本。
        </EmptyState>
      ) : (
        <div className="duplicates-results">
          <div className="duplicate-summary">
            <div className="duplicate-summary__highlight"><span>重复副本占用</span><strong>{formatBytes(wasted)}</strong></div>
            <div><span>重复组</span><strong>{result.groups.length}</strong></div>
            <div><span>涉及文件</span><strong>{involved}</strong></div>
            <div><span>本次扫描文件</span><strong>{result.scannedFiles}</strong></div>
            <label>
              <span>排序</span>
              <select value={sort} onChange={(event) => setSort(event.target.value as DuplicateSort)}>
                <option value="waste">重复占用空间</option>
                <option value="count">组内文件数</option>
                <option value="name">文件名</option>
              </select>
            </label>
          </div>

          {result.warnings.length > 0 ? (
            <Notice tone="warning" title="扫描不完整">
              {result.warnings.length} 个路径无法读取或被安全跳过，下面结果只覆盖成功读取的文件。
            </Notice>
          ) : null}

          {groups.length > 0 ? (
            <div className="duplicate-selection">
              <div>
                <strong>选择要清理的副本</strong>
                <span>每组至少保留一份。已选 {selectedFiles.length} 个，合计 {formatBytes(selectedBytes)}。</span>
                <small>{selectionNote || `按设置中的 ${preferences.sidecarExtensions.join('、') || '附属'} 后缀识别同目录附属文件；仅在同组有明确关联时辅助勾选，并替换当前选择。`}</small>
              </div>
              <div className="duplicate-selection__actions">
                <Button tone="quiet" disabled={trashing} onClick={selectFilesWithoutSidecars}><Paperclip size={15} />优先保留有附属文件</Button>
                {selectedFiles.length > 0 ? <Button tone="quiet" disabled={trashing} onClick={() => { setSelectedPaths(new Set()); setSelectionNote('已清空勾选。'); }}>清空勾选</Button> : null}
                <Button tone="danger" disabled={selectedFiles.length === 0 || trashing} onClick={() => setConfirmTrash(true)}>
                  <Trash2 size={16} />移入回收站
                </Button>
              </div>
            </div>
          ) : null}

          {groups.length === 0 ? (
            <div className="duplicate-clean">
              <HardDrive size={27} />
              <strong>当前结果中没有重复文件</strong>
              <span>本次扫描了 {result.scannedFiles} 个参与文件。</span>
            </div>
          ) : (
            <div className="duplicate-groups">
              {groups.map((group, index) => {
                const exemplar = group.files[0];
                return (
                  <article className="duplicate-group" key={group.id}>
                    <button type="button" className="duplicate-group__visual" aria-label={`预览 ${exemplar.name}`} onClick={() => setPreview({ files: group.files, path: exemplar.path })}>
                      <Thumbnail path={exemplar.path} kind={exemplar.kind} size={512} alt={exemplar.name} lazy />
                      <span className="duplicate-group__number">{String(index + 1).padStart(2, '0')}</span>
                    </button>
                    <div className="duplicate-group__content">
                      <header>
                        <div>
                          <span className="eyebrow">内容匹配 · 第 {index + 1} 组</span>
                          <strong>{group.files.length} 个文件</strong>
                        </div>
                        <div>
                          <span>单文件 {formatBytes(group.size)}</span>
                          <strong>重复占用 {formatBytes(group.wastedBytes)}</strong>
                        </div>
                      </header>
                      <div className="duplicate-paths">
                        {group.files.map((file) => (
                          <div className={`duplicate-paths__row ${selectedPaths.has(file.path) ? 'is-selected' : ''}`} key={file.path}>
                            <label className="duplicate-paths__select" title={selectedPaths.has(file.path) ? `取消选择 ${file.name}` : `选择清理 ${file.name}`}>
                              <input
                                type="checkbox"
                                aria-label={`选择清理 ${file.path}`}
                                checked={selectedPaths.has(file.path)}
                                disabled={trashing || (!selectedPaths.has(file.path) && group.files.filter((candidate) => selectedPaths.has(candidate.path)).length >= group.files.length - 1)}
                                onChange={() => togglePath(file.path, group.files.map((candidate) => candidate.path))}
                              />
                            </label>
                            <button type="button" className="duplicate-paths__identity" title={`预览 ${file.path}`} onClick={() => setPreview({ files: group.files, path: file.path })}>
                              <strong>{file.name}</strong>
                              <span>{file.path.slice(0, -file.name.length)}</span>
                            </button>
                            <span className={`duplicate-paths__sidecars ${file.sidecars.length > 0 ? 'has-sidecars' : file.possibleSidecars.length > 0 || file.sidecarCheckIncomplete ? 'is-uncertain' : ''}`} title={sidecarTitle(file)}>
                              <Paperclip size={13} />{sidecarLabel(file)}
                            </span>
                            <div className="duplicate-paths__actions">
                              <small>{file.extension || 'FILE'}</small>
                              <IconButton label={`预览 ${file.name}`} onClick={() => setPreview({ files: group.files, path: file.path })}><Maximize2 size={15} /></IconButton>
                              <IconButton label={`复制 ${file.name} 路径`} onClick={() => void window.photography.copyPath(file.path)}><Copy size={15} /></IconButton>
                              <IconButton label={`在文件管理器中显示 ${file.name}`} onClick={() => void window.photography.showInFolder(file.path)}><FolderSearch size={15} /></IconButton>
                              <IconButton label={`用默认应用打开 ${file.name}`} onClick={() => void window.photography.openPath(file.path)}><SquareArrowOutUpRight size={15} /></IconButton>
                            </div>
                          </div>
                        ))}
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
              {result.warnings.map((warning) => (
                <div key={`${warning.path}:${warning.reason}`}>
                  <code>{warning.path}</code>
                  <span>{warning.reason}</span>
                </div>
              ))}
            </details>
          ) : null}
        </div>
      )}
      {preview ? <MediaPreview files={preview.files} initialPath={preview.path} onClose={() => setPreview(null)} /> : null}
      {confirmTrash ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="duplicates-trash-title">
          <div className="confirmation-dialog duplicate-trash-dialog">
            <div className="confirmation-dialog__mark"><Trash2 size={25} /></div>
            <span className="eyebrow">清理确认</span>
            <h2 id="duplicates-trash-title">将 {selectedFiles.length} 个文件移入回收站？</h2>
            <p>预计移动 {formatBytes(selectedBytes)}。每组保留的文件会在操作前重新核对，所选文件也会再次逐块比较。清空系统回收站前，磁盘空间不会立即释放。</p>
            <p>这里只处理勾选的文件；同名 XMP 等附属文件不会自动移动。</p>
            {selectedWithSidecars.length > 0 ? <p className="duplicate-trash-dialog__warning">所选文件中有 {selectedWithSidecars.length} 个带有或可能带有附属文件；这些附属文件将留在原处。</p> : null}
            <div className="duplicate-trash-dialog__list">
              {affectedGroups.map((group) => (
                <section key={group.id}>
                  <strong>重复组 · 单文件 {formatBytes(group.size)}</strong>
                  {group.files.filter((file) => !selectedPaths.has(file.path)).map((file) => <div className="is-kept" key={file.path}><span>保留</span><code>{file.path}</code></div>)}
                  {group.files.filter((file) => selectedPaths.has(file.path)).map((file) => <div className="is-trashed" key={file.path}><span>移动</span><code>{file.path}</code></div>)}
                </section>
              ))}
            </div>
            <div className="modal-actions">
              <Button disabled={trashing} onClick={() => setConfirmTrash(false)}>返回检查</Button>
              <Button tone="danger" disabled={trashing} onClick={() => void trashSelected()}>
                {trashing ? <Spinner label="正在移动" /> : '确认移入回收站'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
