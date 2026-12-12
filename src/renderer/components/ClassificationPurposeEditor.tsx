import { FileLocator, type FileLocation } from './FileLocator';
import { ContinuousList } from './ContinuousList';
import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { compareCaptureTimes, metadataCaptureTime, type CaptureTime } from '../../shared/capture-time';
import { requestDirectoryListing } from '../lib/directory-request';
import { requestMetadata } from '../lib/metadata-request';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { BrowserFile, ClassificationExclusion, ClassificationAssignment, ClassificationFileSortField, ClassificationPurpose, ClassificationPurposeConfig, SortDirection, TimeLapseGroup } from '../../shared/contracts';
import { classificationExcludedExtensions, PURPOSE_LABELS, createClassificationPurposeResolver, type ClassificationPurposeResolver, validateTimeLapseGroups, withinFolder } from '../../shared/classification-purpose';
import { PathDetails } from './PathDetails';
import { Button, IconButton, Notice, Spinner } from './Ui';
import { Thumbnail } from './Thumbnail';
import { FilePreviewDialog } from './FilePreviewDialog';
import { errorMessage, formatBytes, naturalCollator } from '../lib/format';

const captureTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const localCaptureTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC',
});
const formatCaptureTime = (time: CaptureTime) => time.basis === 'local'
  ? `${localCaptureTimeFormatter.format(time.ms)} · 时区未知` : captureTimeFormatter.format(time.ms);

function captureCacheKey(file: BrowserFile): string {
  const { dev, ino, size, mtimeMs } = file.identity;
  return `${file.path}\0${dev}:${ino}:${size}:${mtimeMs}:${file.ctimeMs ?? ''}`;
}

export interface PurposeEditorDraft {
  scope: 'folder' | 'selected' | 'files'; choice: string; name: string; splitFormats: boolean;
  sequenceNaming: boolean; sourceOrder: string[]; layout: TimeLapseGroup['layout']; editingGroup: string | null;
}

export function ClassificationPurposeEditor({ root, directory, selectedFolders, sidecarExtensions, assignments, groups, config, onAssignments, onGroups, includeRootFiles = true, exclusions = [], initialSortField = 'name', initialSortDirection = 'desc', initialTimeLapseLayout = 'preserve', onSortFieldChange, onSortDirectionChange, onTimeLapseLayoutChange, captureTimeCache, session, purposeResolver: suppliedResolver }: {
  includeRootFiles?: boolean; exclusions?: ClassificationExclusion[];
  initialSortField?: ClassificationFileSortField; initialSortDirection?: SortDirection; initialTimeLapseLayout?: TimeLapseGroup['layout'];
  onSortFieldChange?: (value: ClassificationFileSortField) => void;
  onSortDirectionChange?: (value: SortDirection) => void;
  onTimeLapseLayoutChange?: (value: TimeLapseGroup['layout']) => void;
  captureTimeCache?: Map<string, CaptureTime | null>;
  purposeResolver?: ClassificationPurposeResolver;
  session?: DraftSession<PurposeEditorDraft>;
  root: string; directory: string; selectedFolders: Set<string>; sidecarExtensions: string[];
  assignments: ClassificationAssignment[]; groups: TimeLapseGroup[]; config: ClassificationPurposeConfig;
  onAssignments: (next: ClassificationAssignment[]) => void; onGroups: (next: TimeLapseGroup[]) => void;
}) {
  const purposeResolver = useMemo(() => suppliedResolver ?? createClassificationPurposeResolver(root, assignments, config), [suppliedResolver, root, assignments, config]);
  const groupById = useMemo(() => new Map(groups.map(group => [group.id, group])), [groups]);
  const [form, setForm] = useWorkspaceDraft<PurposeEditorDraft>(() => {
    const role = purposeResolver.resolve(directory);
    return { scope: 'folder', choice: role.purpose === 'timelapse' ? `group:${role.timeLapseGroupId}` : role.purpose,
      name: '', splitFormats: true, sequenceNaming: false, sourceOrder: [], layout: initialTimeLapseLayout, editingGroup: null };
  }, session);
  const [scope, setScope] = useDraftField(form, setForm, 'scope');
  const [choice, setChoice] = useDraftField(form, setForm, 'choice');
  const [name, setName] = useDraftField(form, setForm, 'name');
  const [splitFormats, setSplitFormats] = useDraftField(form, setForm, 'splitFormats');
  const [sequenceNaming, setSequenceNaming] = useDraftField(form, setForm, 'sequenceNaming');
  const [sourceOrder, setSourceOrder] = useDraftField(form, setForm, 'sourceOrder');
  const [layout, setLayout] = useDraftField(form, setForm, 'layout');
  const [editingGroup, setEditingGroup] = useDraftField(form, setForm, 'editingGroup');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [listing, setListing] = useState<BrowserFile[]>([]);
  const [fileError, setFileError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [showFiles, setShowFiles] = useState(true);
  const [loading, setLoading] = useState(false);
  const [location, setLocation] = useState<FileLocation | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const anchor = useRef<string | undefined>(undefined);
  const [sort, setSort] = useState<ClassificationFileSortField>(initialSortField);
  const [sortDirection, setSortDirection] = useState<SortDirection>(initialSortDirection);
  const localCaptureTimeCache = useRef(new Map<string, CaptureTime | null>());
  const cache = captureTimeCache ?? localCaptureTimeCache.current;
  const [times, setTimes] = useState<Record<string, CaptureTime | null>>({});
  const [readingTimes, setReadingTimes] = useState(false);
  const [captureErrors, setCaptureErrors] = useState<Record<string, string>>({});
  const [captureAttempt, setCaptureAttempt] = useState(0);
  const [captureProgress, setCaptureProgress] = useState({ completed: 0, total: 0 });
  const captureRetryPaths = useRef<Set<string> | null>(null);
  const captureBusy = useRef(false);
  const [preview, setPreview] = useState<string | null>(null);
  const current = purposeResolver.resolve(directory);
  const inScope = directory === root ? includeRootFiles : selectedFolders.has(directory);
  const effectiveExclusions = useMemo(() => classificationExcludedExtensions(directory, exclusions), [directory, exclusions]);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const groupFormRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if ((choice === 'new' || editingGroup) && editorRef.current && groupFormRef.current) {
      const editor = editorRef.current; const form = groupFormRef.current;
      if (form.getBoundingClientRect().top < editor.getBoundingClientRect().top || form.getBoundingClientRect().bottom > editor.getBoundingClientRect().bottom) {
        editor.scrollTop += form.getBoundingClientRect().top - editor.getBoundingClientRect().top - 16;
      }
    }
  }, [choice, editingGroup]);

  useEffect(() => {
    if (!showFiles) return;
    let active = true;
    setLoading(true); setLoaded(false); setFileError(''); setTimes({}); setCaptureErrors({}); captureRetryPaths.current = null; anchor.current = undefined; setPreview(null);
    const request = requestDirectoryListing(directory, sidecarExtensions);
    void request.promise.then((result) => {
      if (!active) return;
      const files = result.files.filter((file) => !file.name.startsWith('.'));
      const previous = new Map(listing.map((file) => [file.path, file.identity]));
      const valid = new Set(files.filter((file) => {
        const identity = previous.get(file.path);
        return identity && identity.dev === file.identity.dev && identity.ino === file.identity.ino && identity.size === file.identity.size && identity.mtimeMs === file.identity.mtimeMs;
      }).map((file) => file.path));
      setChosen((current) => new Set([...current].filter((path) => valid.has(path))));
      setListing(files); setLoaded(true);
      if (result.warnings.length) setFileError(`部分文件无法读取：${result.warnings.map((item) => item.reason).join('；')}`);
    }).catch((caught) => { if (active) { setListing([]); setChosen(new Set()); setFileError(errorMessage(caught)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; request.cancel(); };
  }, [directory, sidecarExtensions, showFiles]);

  useEffect(() => {
    if (sort !== 'capture' || !loaded || !showFiles) { setReadingTimes(false); captureBusy.current = false; captureRetryPaths.current = null; return; }
    let active = true; let index = 0;
    const requests = new Set<ReturnType<typeof requestMetadata>>();
    const values: Record<string, CaptureTime | null> = { ...times };
    const errors = { ...captureErrors };
    const retryPaths = captureRetryPaths.current;
    const pending = listing.filter((file) => {
      if (retryPaths) return retryPaths.has(file.path);
      if (file.path in values) return false;
      const key = captureCacheKey(file);
      if (cache.has(key)) { values[file.path] = cache.get(key)!; return false; }
      return true;
    });
    if (pending.length === 0) {
      if (Object.keys(values).length !== Object.keys(times).length) setTimes(values);
      setReadingTimes(false); return;
    }
    setReadingTimes(true);
    captureBusy.current = true;
    let completed = 0;
    let lastProgressAt = performance.now();
    setCaptureProgress({ completed, total: pending.length });
    const worker = async () => {
      while (active && index < pending.length) {
        const file = pending[index++];
        try {
          const request = requestMetadata(file.path, Boolean(retryPaths)); requests.add(request);
          let metadata;
          try { metadata = await request.promise; } finally { requests.delete(request); }
          if (!active) return;
          const captured = metadataCaptureTime(metadata);
          values[file.path] = metadata.warning ? captured ?? values[file.path] ?? null : captured;
          const key = captureCacheKey(file);
          cache.delete(key);
          if (metadata.warning) errors[file.path] = metadata.warning;
          else {
            delete errors[file.path];
            cache.set(key, values[file.path]);
            if (cache.size > 8_000) cache.delete(cache.keys().next().value!);
          }
        } catch (caught) {
          if (!active) return;
          values[file.path] = values[file.path] ?? null;
          errors[file.path] = errorMessage(caught);
          cache.delete(captureCacheKey(file));
        }
        completed += 1;
        if (active && (completed === pending.length || performance.now() - lastProgressAt >= 100)) {
          lastProgressAt = performance.now();
          setCaptureProgress({ completed, total: pending.length });
        }
      }
    };
    void Promise.all([worker(), worker(), worker(), worker()]).then(() => {
      if (active) {
        captureRetryPaths.current = null; captureBusy.current = false;
        setTimes(values); setCaptureErrors(errors); setReadingTimes(false);
        if (!retryPaths) { anchor.current = undefined; }
      }
    });
    return () => { active = false; captureBusy.current = false; for (const request of requests) request.cancel(); };
  }, [sort, listing, loaded, showFiles, times, cache, captureAttempt]);

  const failedCapturePaths = listing.filter((file) => file.path in captureErrors).map((file) => file.path);
  function retryCaptureTimes() {
    if (captureBusy.current || failedCapturePaths.length === 0) return;
    captureBusy.current = true;
    captureRetryPaths.current = new Set(failedCapturePaths);
    setReadingTimes(true); setCaptureAttempt((attempt) => attempt + 1);
  }

  const captureReady = listing.every((file) => file.path in times);
  const ordered = useMemo(() => [...listing].sort((a, b) => {
    const direction = sortDirection === 'asc' ? 1 : -1;
    const byName = naturalCollator.compare(a.name, b.name) * direction;
    if (sort === 'modified') return (a.mtimeMs - b.mtimeMs) * direction || byName;
    if (sort === 'capture') {
      if (captureReady) {
        return compareCaptureTimes(times[a.path], times[b.path], sortDirection) || byName;
      }
      return (a.mtimeMs - b.mtimeMs) * direction || byName;
    }
    return byName;
  }), [captureReady, listing, sort, sortDirection, times]);
  const eligiblePaths = new Set(ordered.filter((file) => !effectiveExclusions.has(file.extension)).map((file) => file.path));
  const selectedFiles = [...chosen].filter((path) => eligiblePaths.has(path));
  const paths = scope === 'folder' ? [directory] : scope === 'selected' ? [...selectedFolders] : selectedFiles;
  const canApply = paths.length > 0 && (scope !== 'files' || (inScope && loaded && !loading && showFiles));

  function apply(value: string, groupId?: string) {
    if (!canApply || value === 'new') return;
    const targetScope: ClassificationAssignment['scope'] = scope === 'files' ? 'file' : scope === 'folder' && directory === root ? 'directory' : 'folder';
    const targetPaths = new Set(paths);
    const next = assignments.filter((item) => !(item.scope === targetScope && targetPaths.has(item.path)));
    if (value !== 'auto') {
      const purpose = groupId || value.startsWith('group:') ? 'timelapse' : value as ClassificationPurpose;
      // Batch folder marking keeps one structural root per selected subtree.
      // Otherwise a proxy override on every child would flatten the proxy's internal paths.
      const roots = scope === 'selected' ? paths.filter((path) => !paths.some((parent) => parent !== path && withinFolder(parent, path))) : paths;
      next.push(...roots.map((path) => ({ path, scope: targetScope, purpose,
        timeLapseGroupId: purpose === 'timelapse' ? groupId ?? value.slice(6) : undefined })));
    }
    onAssignments(next);
    setMessage(`已更新 ${paths.length} 个${targetScope === 'file' ? '文件' : '目录'}的用途${scope === 'folder' && !inScope ? '；勾选来源后才会参与归类' : ''}。`);
    setError('');
  }
  function saveGroup() {
    if (!editingGroup && !canApply) return;
    const group: TimeLapseGroup = { id: editingGroup ?? crypto.randomUUID(), name: name.trim(), layout, splitFormats, sequenceNaming,
      sourceOrder: sequenceNaming ? sourceOrder : undefined };
    const next = editingGroup ? groups.map((item) => item.id === editingGroup ? group : item) : [...groups, group];
    const invalid = validateTimeLapseGroups(next);
    if (invalid) { setError(invalid); return; }
    onGroups(next);
    if (!editingGroup) apply('timelapse', group.id);
    setChoice(`group:${group.id}`); setEditingGroup(null); setName(''); setLayout(initialTimeLapseLayout); setSplitFormats(true); setSequenceNaming(false); setSourceOrder([]); setError('');
  }
  function editGroup(group: TimeLapseGroup) {
    const candidates = [...new Set((purposeResolver.assignmentsByGroup.get(group.id) ?? [])
      .map((item) => item.scope === 'file' ? item.path.slice(0, item.path.lastIndexOf('/')) : item.path))];
    const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    setSourceOrder([
      ...(group.sourceOrder ?? []).filter((item) => candidates.includes(item)),
      ...candidates.filter((item) => !(group.sourceOrder ?? []).includes(item)).sort((a, b) => collator.compare(a, b)),
    ]);
    setEditingGroup(group.id); setName(group.name); setLayout(group.layout);
    setSplitFormats(group.splitFormats ?? false); setSequenceNaming(group.sequenceNaming ?? false);
  }
  function moveSource(index: number, amount: number) {
    const next = [...sourceOrder];
    const destination = index + amount;
    if (destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    setSourceOrder(next);
  }
  function toggleFile(filePath: string, shift: boolean) {
    if (loading || !loaded || !eligiblePaths.has(filePath)) return;
    const index = ordered.findIndex((item) => item.path === filePath);
    const anchorPath = anchor.current;
    setChosen((before) => {
      const next = new Set(before);
      const from = anchorPath ? ordered.findIndex((item) => item.path === anchorPath) : -1;
      if (shift && from >= 0) for (const file of ordered.slice(Math.min(from, index), Math.max(from, index) + 1)) { if (eligiblePaths.has(file.path)) next.add(file.path); }
      else if (next.has(filePath)) next.delete(filePath); else next.add(filePath);
      return next;
    });
    if (!shift || !anchor.current) anchor.current = filePath;
    setScope('files'); setMessage('');
  }

  const names = useMemo(() => ordered.map(file => file.name), [ordered]);
  const previewIndex = ordered.findIndex((file) => file.path === preview);
  return <aside className="classification-purpose-editor" aria-label="素材用途编辑">
    <header><span>正在查看</span><h2>{directory === root ? '素材目录根层' : directory.split('/').at(-1)}</h2>
      <PathDetails label="正在查看的目录" path={directory} /><p><strong>{current.purpose === 'timelapse' ? `延时 · ${groupById.get(current.timeLapseGroupId!)?.name}` : PURPOSE_LABELS[current.purpose]}</strong> · {current.reason}</p>
      {!inScope ? <Notice>{scope === 'files' ? '此目录尚未勾选，请先勾选来源目录，才能应用单个文件的用途。' : '此目录尚未勾选，用途可以预先设置，勾选后才会参与归类。'}</Notice> : null}
    </header>
    <details open={showFiles} onToggle={(event) => setShowFiles(event.currentTarget.open)} className="purpose-files">
      <summary>本层文件 · {loading ? '读取中' : loaded ? `${listing.length} 个主体` : fileError ? '读取失败' : '点击查看'}</summary>
      {loading ? <Spinner label="读取当前目录文件" /> : null}
      {fileError ? <Notice tone="danger">{fileError}</Notice> : null}
      {loaded ? <>
        {listing.length > 0 ? <><div className="purpose-file-tools">
          <FileLocator names={names} label="定位本层文件" onLocate={setLocation} />
          <select aria-label="文件排序" value={sort} onChange={(event) => { const value = event.target.value as ClassificationFileSortField; setSort(value); onSortFieldChange?.(value); anchor.current = undefined; }}><option value="name">文件名</option><option value="capture">拍摄时间</option><option value="modified">修改时间</option></select>
          <IconButton label={sortDirection === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序'} onClick={() => { const value = sortDirection === 'asc' ? 'desc' : 'asc'; setSortDirection(value); onSortDirectionChange?.(value); anchor.current = undefined; }}>
            {sortDirection === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
          </IconButton>
          <Button tone="quiet" disabled={loading || !loaded} onClick={() => { setChosen(new Set(eligiblePaths)); setScope('files'); }}>全选本层文件</Button><Button tone="quiet" disabled={!chosen.size} onClick={() => { setChosen(new Set()); anchor.current = undefined; }}>清空选择</Button>
        </div><p>已选 {selectedFiles.length} / {listing.length} · 点图预览，Shift 连选。附属文件跟随主体。</p>
        {scope === 'files' ? <p>未选文件仍按原用途处理；需要留在原位时，将它们设为“暂不处理”。切换目录会清空尚未应用的选择，已应用的用途会保留。</p> : null}
        {readingTimes ? <Spinner label={`${captureRetryPaths.current ? '正在重试拍摄时间' : '正在读取拍摄时间'} ${captureProgress.completed} / ${captureProgress.total}${captureReady ? '；保留当前顺序，完成后统一排序' : `；期间按修改时间${sortDirection === 'desc' ? '倒序' : '正序'}显示，仍可选择文件`}`} /> : null}
        {sort === 'capture' && failedCapturePaths.length > 0 ? <div role="status" aria-live="polite"><Notice tone="warning">
          <div className="metadata-read-warning">
            <span>{failedCapturePaths.length} 个文件的拍摄时间读取失败；可重试后再按时间选择素材。</span>
            <span>{[...new Set(failedCapturePaths.map((filePath) => captureErrors[filePath]))].slice(0, 3).join('；')}</span>
            <Button tone="quiet" disabled={readingTimes} onClick={retryCaptureTimes}>重试未读取的拍摄时间</Button>
          </div>
        </Notice></div> : null}
        {sort === 'capture' ? <small>有时区的时间先按实际时刻排序；未知时区另组按相机时间排序，缺失时间排末尾。</small> : null}
        <ContinuousList className="purpose-file-grid" items={ordered} location={location} label="本层主体文件" estimate={64}
          itemKey={file => file.path} resetKey={JSON.stringify([directory, sort, sortDirection])}
          onExtend={file => toggleFile(file.path, true)}>
          {file => {
          const role = purposeResolver.resolve(directory, file.path);
          return <div className={`purpose-file-card ${chosen.has(file.path) ? 'is-selected' : ''}`} key={file.path}>
            <button type="button" aria-label={`预览 ${file.name}`} onClick={() => setPreview(file.path)}><Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={160} lazy /><span className={`format-stamp format-stamp--${file.kind}`}>{file.extension || 'FILE'}</span></button>
            <label><input type="checkbox" aria-label={`选择文件 ${file.name}`} checked={chosen.has(file.path) && eligiblePaths.has(file.path)} disabled={effectiveExclusions.has(file.extension)} onClick={(event) => { toggleFile(file.path, event.shiftKey); }} onChange={() => {}} /><span title={file.path} className="end-ellipsis"><bdi dir="ltr">{file.name}</bdi></span></label>
            <small className={`purpose-file-role purpose-badge--${effectiveExclusions.has(file.extension) ? 'skip' : role.purpose}`} title={effectiveExclusions.has(file.extension) ? '后缀已排除，保持原位' : role.reason}>{effectiveExclusions.has(file.extension) ? '已排除' : role.purpose === 'timelapse' ? groupById.get(role.timeLapseGroupId!)?.name : PURPOSE_LABELS[role.purpose]}</small>
            <small className="purpose-file-size">{formatBytes(file.size)}</small>
            {sort === 'capture' ? <small className="purpose-file-time" title={captureErrors[file.path]}>{!captureReady ? '读取拍摄时间中' : captureErrors[file.path] ? `拍摄时间读取失败${times[file.path] == null ? '' : ` · ${formatCaptureTime(times[file.path]!)}`}` : times[file.path] == null ? '无拍摄时间' : formatCaptureTime(times[file.path]!)}</small> : null}
          </div>;
          }}
        </ContinuousList></> : <p className="purpose-files__empty">本层没有主体文件。点击左侧子文件夹名称查看其中的文件。</p>}
      </> : null}
    </details>
    <div className="purpose-editor-controls" id="classification-purpose-controls" ref={editorRef}>
    <h3>设置素材用途</h3>
    <div className="purpose-target" aria-live="polite">
      {scope === 'files' ? `本层已选 ${selectedFiles.length} 个文件` : scope === 'selected'
        ? `已勾选 ${selectedFolders.size} 个子目录` : directory === root ? '仅素材目录第一层' : directory.slice(root.length + 1)}
    </div>
    <label className="field"><span>修改范围</span><select aria-label="修改用途的对象" value={scope} onChange={(event) => { const value = event.target.value as typeof scope; setScope(value); if (value === 'files') setShowFiles(true); setMessage(''); }}>
      <option value="folder">{directory === root ? '仅目录第一层文件' : '当前文件夹及子目录'}</option><option value="selected">左侧已勾选的 {selectedFolders.size} 个子目录</option><option value="files">挑选部分文件（仅当前目录）</option>
    </select></label>
    <p className="purpose-scope-help">{scope === 'files' ? '只修改本层勾选的文件。未选文件保留原用途。' : scope === 'selected' ? '修改已勾选的全部子目录，不包含目录第一层。' : directory === root ? '只修改目录第一层的文件，不影响子目录。' : '修改当前文件夹及其后代，已有的单独文件或子目录用途继续优先。'}</p>
    <div className={`purpose-apply-row${scope === 'files' ? ' purpose-apply-row--files' : ''}`}><label className="field"><span>素材用途</span><select aria-label="素材用途" value={choice} onChange={(event) => { const value = event.target.value; setChoice(value); setEditingGroup(null); setMessage('');
      if (value === 'new') { setName(''); setLayout(initialTimeLapseLayout); setSplitFormats(true); setSequenceNaming(false); setSourceOrder([]); }
    }}>
      <option value="ordinary">普通素材</option><option value="proxy">代理视频</option><option value="skip">暂不处理</option><option value="auto">恢复继承 / 自动识别</option>
      <optgroup label="延时拍摄">{groups.map((group) => <option key={group.id} value={`group:${group.id}`}>加入：{group.name}</option>)}<option value="new">新建一次延时</option></optgroup>
    </select></label>
    {choice !== 'new' && !editingGroup ? <Button tone="primary" disabled={!canApply} title={!canApply ? (scope === 'files' ? '请检查参与范围并选择本层文件' : '请先勾选子目录') : undefined} onClick={() => apply(choice)}>{scope === 'files' ? `应用到所选 ${selectedFiles.length} 个文件` : scope === 'selected' ? `应用用途到 ${selectedFolders.size} 个目录` : '应用用途到当前目录'}</Button> : null}</div>
    {scope === 'files' ? <p className="purpose-file-help">选中的文件可单独设为普通素材、延时、代理或暂不处理，未选文件保留原用途。例如，目录已设为延时组时，可只选普通照片并设为“普通素材”。需要归入延时的 JPG 和 RAW 请一并勾选。</p> : <small>文件用途优先于文件夹；子目录的手动指定优先于父级。这里仅修改用途，未勾选的目录不会移动。</small>}
    {choice === 'new' || editingGroup ? <div ref={groupFormRef} className="timelapse-group-form">
      <label className="field"><span>延时拍摄名称</span><input aria-label="延时拍摄名称" value={name} placeholder="例如：积雨云" onChange={(event) => setName(event.target.value)} /></label>
      <label className="field"><span>组内结构</span><select aria-label="延时组内结构" value={layout} onChange={(event) => { const value = event.target.value as TimeLapseGroup['layout']; setLayout(value); onTimeLapseLayoutChange?.(value); }}>
        <option value="preserve" disabled={sequenceNaming}>保留来源目录结构</option><option value="flat">合并到组目录</option>
      </select></label>
      <small>{layout === 'flat' ? sequenceNaming ? '连续编号会在计划中显示新文件名；如目标已存在，整份计划会阻止执行。' : '重名文件会阻止执行，不会覆盖或自动改名。' : '保留相对于素材目录的路径，同一次拍摄跨多个目录也能归为一组。'}</small>
      <label className="classification-cleanup-option"><input type="checkbox" checked={splitFormats} onChange={(event) => setSplitFormats(event.target.checked)} /><span><strong>按 JPG / RAW 分目录</strong><small>分别放入本延时组的 JPG、RAW 子目录，附属文件跟随主体；其他格式保留原有归组方式。</small></span></label>
      <label className="classification-cleanup-option"><input type="checkbox" aria-label="连续编号用于视频" checked={sequenceNaming} onChange={(event) => { const enabled = event.target.checked; setSequenceNaming(enabled); if (enabled) setLayout('flat'); }} /><span><strong>连续编号用于视频</strong><small>按来源目录顺序及各目录内文件名自然顺序，将 JPG 和每种 RAW 分别编号为 frame_000001 起。归类计划会显示原名和新名；执行时同盘移动并改名，不重写照片内容、EXIF、修改时间或权限。文件系统更改时间会随改名更新。</small></span></label>
      {sequenceNaming && editingGroup && sourceOrder.length > 0 ? <div className="timelapse-source-order"><strong>来源目录顺序</strong><small>相机编号从 9999 回到 0001 时，确认上一目录排在新目录之前。</small>
        {sourceOrder.map((folder, index) => <div key={folder}><code>{folder.slice(root.length + 1) || '素材目录根层'}</code>
          <Button tone="quiet" disabled={index === 0} onClick={() => moveSource(index, -1)}>上移</Button>
          <Button tone="quiet" disabled={index === sourceOrder.length - 1} onClick={() => moveSource(index, 1)}>下移</Button></div>)}
      </div> : null}
      {sequenceNaming && !editingGroup ? <small>创建后将其他相机目录加入本组，再点“编辑”检查来源顺序。</small> : null}
      <small>{splitFormats ? `${config.timeLapseTarget}/${name.trim() || '拍摄组'}/JPG${layout === 'preserve' ? '/来源目录' : ''} 与 RAW${layout === 'preserve' ? '/来源目录' : ''}` : '两种格式保留在同一组内，不按格式拆分。'} 选择部分文件时，请一并选中需要的两种格式。</small>
      <Button tone="primary" disabled={!editingGroup && !canApply} onClick={saveGroup}>{editingGroup ? '保存组设置' : '创建并加入延时组'}</Button>
    </div> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {message ? <Notice tone="success">{message}</Notice> : null}
    {effectiveExclusions.size ? <Notice>全局排除：{[...effectiveExclusions].join('、')}。这些文件保持原位，排除后缀可在设置中修改。</Notice> : null}
    {groups.length > 0 ? <div className="timelapse-group-list"><h3>本次延时组</h3>{groups.map((group) => {
      const sources = purposeResolver.assignmentsByGroup.get(group.id) ?? [];
      const fileCount = sources.filter(item => item.scope === 'file').length;
      return <div key={group.id}>
      <div><strong>{group.name}</strong><small>{config.timeLapseTarget}/{group.name} · {group.layout === 'flat' ? '合并同层' : '保留结构'}{group.splitFormats ? ' · JPG / RAW 分目录' : ''}{group.sequenceNaming ? ' · 连续编号' : ''}</small>
        <details><summary>查看组来源 · {sources.length - fileCount} 个目录，{fileCount} 个单独文件</summary>
          <small>仅勾选范围内的素材会归入本组；子目录或文件可以另设用途。</small>
          {sources.length > 0 && <ContinuousList items={sources} label={group.name + '的延时来源'} estimate={38} className="group-origin-list">
            {item => <code key={`${item.scope}:${item.path}`}>{item.scope === 'folder' ? '目录及子目录' : item.scope === 'directory' ? '仅本层' : '文件'} · {item.path.slice(root.length + 1) || '素材目录根层'}</code>}
          </ContinuousList>}
        </details></div>
      <Button tone="quiet" onClick={() => editGroup(group)}>编辑</Button>
      <Button tone="quiet" onClick={() => { onGroups(groups.filter((item) => item.id !== group.id)); onAssignments(assignments.filter((item) => item.timeLapseGroupId !== group.id)); setChoice('ordinary'); setEditingGroup(null); setMessage('已移除分组，相关素材恢复继承或自动用途。'); }}>移除</Button>
    </div>; })}</div> : null}
    </div>
    {previewIndex >= 0 ? <FilePreviewDialog file={ordered[previewIndex]} index={previewIndex} total={ordered.length} onClose={() => setPreview(null)} onMove={(amount) => setPreview(ordered[Math.max(0, Math.min(ordered.length - 1, previewIndex + amount))].path)} /> : null}
  </aside>;
}
