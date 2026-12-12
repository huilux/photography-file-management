import { createPortal } from 'react-dom';
import type { MediaView } from './MediaTools';
import { SubjectBrowser } from './classification/SubjectBrowser';
import { ContinuousList } from './ContinuousList';
import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { compareCaptureTimes, metadataCaptureTime, type CaptureTime } from '../../shared/capture-time';
import { requestDirectoryListing } from '../lib/directory-request';
import { requestMetadata } from '../lib/metadata-request';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleCheck, Clock3, X } from 'lucide-react';
import type { BrowserFile, ClassificationExclusion, ClassificationAssignment, ClassificationFileSortField, ClassificationPurpose, ClassificationPurposeConfig, SortDirection, TimeLapseGroup } from '../../shared/contracts';
import { classificationExcludedExtensions, PURPOSE_LABELS, createClassificationPurposeResolver, type ClassificationPurposeResolver, validateTimeLapseGroups, withinFolder } from '../../shared/classification-purpose';
import { GroupPopover, TimeLapseEditor } from './classification/TimeLapseEditor';
import { Button, IconButton, Notice, Spinner } from './Ui';
import { errorMessage, naturalCollator } from '../lib/format';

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

export function ClassificationPurposeEditor({ root, directory, selectedFolders, sidecarExtensions, assignments, groups, config, onAssignments, onGroups, includeRootFiles = true, exclusions = [], initialSortField = 'name', initialSortDirection = 'desc', initialTimeLapseLayout = 'preserve', onSortFieldChange, onSortDirectionChange, onTimeLapseLayoutChange, captureTimeCache, session, purposeResolver: suppliedResolver, emptyFolders,
  mode = 'grid', density = 172, showInspector = true, divider, views, densityControl, actions, feedbackArea }: {
  feedbackArea?: HTMLDivElement | null;
  views?: React.ReactNode;
  densityControl?: React.ReactNode;
  actions?: React.ReactNode;
  emptyFolders?: React.ReactNode;
  mode?: MediaView;
  density?: number;
  showInspector?: boolean;
  divider?: React.ReactNode;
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
  useEffect(() => {
    if (!message) return;
    const hide = window.setTimeout(() => setMessage(''), 3600);
    return () => window.clearTimeout(hide);
  }, [message]);
  const [listing, setListing] = useState<BrowserFile[]>([]);
  const [fileError, setFileError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [showFiles, setShowFiles] = useState(true);
  const [showGroups, setShowGroups] = useState(false);
  const [loading, setLoading] = useState(false);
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
  const current = purposeResolver.resolve(directory);
  const inScope = directory === root ? includeRootFiles : selectedFolders.has(directory);
  const effectiveExclusions = useMemo(() => classificationExcludedExtensions(directory, exclusions), [directory, exclusions]);
  const choiceRef = useRef<HTMLSelectElement | null>(null);
  const manageRef = useRef<HTMLButtonElement | null>(null);
  const [minimized, setMinimized] = useState(false);
  const focusPurpose = useRef(false);
  useLayoutEffect(() => {
    if (!focusPurpose.current) return;
    focusPurpose.current = false;
    choiceRef.current?.focus({ preventScroll: true });
  }, [choice, editingGroup, minimized]);

  useEffect(() => {
    if (!showFiles) return;
    let active = true;
    setLoading(true); setLoaded(false); setFileError(''); setTimes({}); setCaptureErrors({}); captureRetryPaths.current = null; anchor.current = undefined;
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
  const eligiblePaths = useMemo(() => new Set(ordered.filter(file => !effectiveExclusions.has(file.extension))
    .map(file => file.path)), [ordered, effectiveExclusions]);
  const selected = useMemo(() => new Set([...chosen].filter(path => eligiblePaths.has(path))), [chosen, eligiblePaths]);
  const paths = useMemo(() => scope === 'folder' ? [directory] : scope === 'selected' ? [...selectedFolders] : [...selected],
    [scope, directory, selectedFolders, selected]);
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
    setMessage(`已更新 ${paths.length} 个${targetScope === 'file' ? '文件' : '目录'}的用途`);
    setError('');
  }
  function saveGroup() {
    if (!editingGroup && !canApply) return;
    const group: TimeLapseGroup = { id: editingGroup ?? crypto.randomUUID(), name: name.trim(), layout, splitFormats, sequenceNaming,
      sourceOrder: sequenceNaming ? sourceOrder : undefined };
    const next = editingGroup ? groups.map((item) => item.id === editingGroup ? group : item) : [...groups, group];
    const invalid = validateTimeLapseGroups(next);
    if (invalid) {
      setError(invalid);
      return;
    }
    focusPurpose.current = true;
    onGroups(next);
    setShowGroups(false);
    setMinimized(false);
    if (!editingGroup) apply('timelapse', group.id);
    setChoice(`group:${group.id}`); setEditingGroup(null); setName(''); setLayout(initialTimeLapseLayout); setSplitFormats(true); setSequenceNaming(false); setSourceOrder([]); setError('');
  }
  function editGroup(group: TimeLapseGroup) {
    setMinimized(false);
    setShowGroups(false);
    setError('');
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
  function toggleFile(filePath: string, shift: boolean, visible: BrowserFile[]) {
    if (loading || !loaded || !eligiblePaths.has(filePath)) return;
    const index = visible.findIndex(item => item.path === filePath);
    const first = shift ? visible.findIndex(item => item.path === anchor.current) : -1;
    if (index < 0) return;
    setChosen(before => {
      const next = new Set(before);
      if (shift) {
        const start = first < 0 ? index : first;
        for (const item of visible.slice(Math.min(start, index), Math.max(start, index) + 1)) {
          if (eligiblePaths.has(item.path)) next.add(item.path);
        }
      } else if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
    if (first < 0) anchor.current = filePath;
    setScope('files');
    setMessage('');
  }

  function roleFor(file: BrowserFile) {
    const role = purposeResolver.resolve(directory, file.path);
    if (effectiveExclusions.has(file.extension)) return { label: '已排除', tone: 'skip', reason: '后缀已排除，保持原位' };
    const label = role.purpose === 'timelapse'
      ? groupById.get(role.timeLapseGroupId!)?.name ?? '延时组'
      : PURPOSE_LABELS[role.purpose];
    return { label, tone: role.purpose, reason: role.reason };
  }
  function capture(file: BrowserFile) {
    if (sort !== 'capture') return '';
    if (!captureReady) return '读取拍摄时间中';
    const time = times[file.path];
    if (captureErrors[file.path]) return `拍摄时间读取失败${time == null ? '' : ' · ' + formatCaptureTime(time)}`;
    return time ? formatCaptureTime(time) : '无拍摄时间';
  }

  const editing = choice === 'new' || Boolean(editingGroup);
  const scopeName = scope === 'files' ? `本层已选 ${selected.size} 个文件`
    : scope === 'selected' ? `已勾选 ${selectedFolders.size} 个子目录`
    : directory === root ? '仅素材目录第一层' : directory.slice(root.length + 1);
  function choosePurpose(value: string) {
    setShowGroups(false);
    setMinimized(false);
    setMessage('');
    setError('');
    setChoice(value);
    setEditingGroup(null);
    if (value === 'new') {
      setName('');
      setLayout(initialTimeLapseLayout);
      setSplitFormats(true);
      setSequenceNaming(false);
      setSourceOrder([]);
    }
  }
  function cancelEdit() {
    focusPurpose.current = true;
    choosePurpose(current.purpose === 'timelapse' ? 'group:' + current.timeLapseGroupId : current.purpose);
  }
  function minimizeEdit(restoreFocus: boolean) {
    setMinimized(true);
    focusPurpose.current = restoreFocus;
  }
  function closeGroups(restoreFocus: boolean) {
    setShowGroups(false);
    if (restoreFocus) manageRef.current?.focus({ preventScroll: true });
  }
  const hint = scope === 'files' ? '只修改本层勾选的文件。未选文件保留原用途。'
    : scope === 'selected' ? '只修改勾选的子目录，不包含目录第一层。'
    : directory === root ? '只影响第一层文件，不影响子目录。' : '已有单独用途的文件和子目录仍保留原设置。';
  const currentRole = current.purpose === 'timelapse'
    ? `延时 · ${groupById.get(current.timeLapseGroupId!)?.name ?? '未指定'}` : PURPOSE_LABELS[current.purpose];

  const feedback = message && !editing && <div className="purpose-feedback" role="status">
    <CircleCheck size={16} /><span>{message}</span>
    <IconButton label="关闭用途提示" onClick={() => setMessage('')}><X size={14} /></IconButton>
  </div>;
  return <>
    <SubjectBrowser
    directory={directory} folderName={directory === root ? '素材目录根层' : directory.split('/').at(-1) || directory}
    files={ordered} loaded={loaded} expanded={showFiles} setExpanded={setShowFiles}
    mode={mode} density={density} divider={divider} showInspector={showInspector}
    selected={selected} eligible={eligiblePaths} onToggle={toggleFile}
    onSelectAll={visible => {
      setChosen(current => new Set([...current, ...visible.filter(file => eligiblePaths.has(file.path)).map(file => file.path)]));
      setScope('files'); anchor.current = undefined; setMessage('');
    }}
    onClear={() => { setChosen(new Set()); anchor.current = undefined; setMessage(''); }}
    sort={sort} direction={sortDirection}
    reorder={(order, direction) => {
      if (order !== sort) { setSort(order); onSortFieldChange?.(order); }
      if (direction !== sortDirection) { setSortDirection(direction); onSortDirectionChange?.(direction); }
      anchor.current = undefined;
    }}
    roleFor={roleFor} capture={capture} captureErrors={captureErrors}
    views={views} densityControl={densityControl} folderRole={currentRole} inScope={inScope}
    empty={emptyFolders ?? <p className="inline-empty">本层没有主体文件。点击左侧子文件夹名称查看其中的文件。</p>}
    status={<>
      {loading ? <Spinner label="读取当前目录文件" /> : null}
      {fileError ? <Notice tone="danger">{fileError}</Notice> : null}
        {readingTimes ? <Spinner label={`${captureRetryPaths.current ? '正在重试拍摄时间' : '正在读取拍摄时间'} ${captureProgress.completed} / ${captureProgress.total}${captureReady ? '；保留当前顺序，完成后统一排序' : `；期间按修改时间${sortDirection === 'desc' ? '倒序' : '正序'}显示，仍可选择文件`}`} /> : null}
        {sort === 'capture' && failedCapturePaths.length > 0 ? <div role="status" aria-live="polite"><Notice tone="warning">
          <div className="metadata-read-warning">
            <span>{failedCapturePaths.length} 个文件的拍摄时间读取失败；可重试后再按时间选择素材。</span>
            <span>{[...new Set(failedCapturePaths.map((filePath) => captureErrors[filePath]))].slice(0, 3).join('；')}</span>
            <Button tone="quiet" disabled={readingTimes} onClick={retryCaptureTimes}>重试未读取的拍摄时间</Button>
          </div>
        </Notice></div> : null}
        {sort === 'capture' ? <small>有时区的时间先按实际时刻排序；未知时区另组按相机时间排序，缺失时间排末尾。</small> : null}
    </>} />
    <footer className="stage-actions classification-source-actions">
      <div className="purpose-command" role="group" aria-label="设置素材用途">
        <span className="purpose-command-title">设置用途</span>
        <select className="purpose-target" aria-label="修改用途的对象" value={scope} title={scopeName + ' · ' + hint}
          onChange={event => {
            const value = event.target.value as typeof scope;
            setScope(value);
            if (value === 'files') setShowFiles(true);
            setMessage('');
          }}>
          <option value="folder">{directory === root ? '仅目录第一层文件' : '当前文件夹及子目录'}</option>
          <option value="selected">左侧已勾选的 {selectedFolders.size} 个子目录</option>
          <option value="files">本层已选 {selected.size} 个文件</option>
        </select>
        <ArrowRight className="purpose-arrow" size={16} aria-hidden="true" />
        <div className="purpose-apply-row">
          <select ref={choiceRef} aria-label="素材用途" value={choice} onChange={event => choosePurpose(event.target.value)}>
            <option value="ordinary">普通素材</option>
            <option value="proxy">代理视频</option>
            <option value="skip">暂不处理</option>
            <option value="auto">恢复自动识别</option>
            <optgroup label="延时摄影">
              {groups.map(group => <option key={group.id} value={`group:${group.id}`}>加入：{group.name}</option>)}
              <option value="new">新建延时组…</option>
            </optgroup>
          </select>
          {editing ? minimized && <Button className="group-pending" onClick={() => setMinimized(false)}>继续编辑</Button> : <Button className="apply-purpose" disabled={!canApply}
            title={canApply ? hint : scope === 'files' ? '请先勾选参与目录和本层文件' : '请先勾选子目录'}
            onClick={() => apply(choice)}>
            应用<span className="visually-hidden">{scope === 'files' ? `到所选 ${selected.size} 个文件`
              : scope === 'selected' ? `用途到 ${selectedFolders.size} 个目录` : '用途到当前目录'}</span>
          </Button>}
        </div>
        {groups.length > 0 && !editing && <button type="button" ref={manageRef} className="button button--quiet group-browser"
          aria-expanded={showGroups} aria-label="管理延时组" title="管理延时组" onClick={() => setShowGroups(value => !value)}>
          <Clock3 size={16} /><span>延时组</span>{groups.length}
        </button>}
      </div>
      {!inScope && scope !== 'selected' && <span role="status" className="purpose-scope-warning">
        此目录尚未勾选{scope === 'files' ? '，请先勾选来源目录' : '，勾选后才会参与归类'}
      </span>}
      {editing && minimized && <span className="purpose-scope-warning">延时设置未保存</span>}
      {effectiveExclusions.size > 0 && <span className="purpose-exclusions" title={`全局排除：${[...effectiveExclusions].join('、')}`}>
        全局排除：{[...effectiveExclusions].join('、')}
      </span>}
      {feedback && (feedbackArea ? createPortal(feedback, feedbackArea) : feedback)}
      {editing && !minimized && <TimeLapseEditor form={form} target={config.timeLapseTarget}
        scope={scope === 'folder' && directory !== root ? scopeName + ' 及其子目录' : scopeName} error={error} allowed={canApply} root={root}
        onChange={patch => { setForm(before => ({ ...before, ...patch })); setError(''); }}
        onLayout={value => { setLayout(value); onTimeLapseLayoutChange?.(value); }}
        onMoveSource={moveSource} onSave={saveGroup} onCancel={cancelEdit} onMinimize={minimizeEdit} />}
      {!editing && showGroups && groups.length > 0 && <GroupPopover title="本次延时组" closeLabel="收起延时组" onClose={closeGroups}>
        <div className="timelapse-group-list">
          {groups.map(group => {
            const sources = purposeResolver.assignmentsByGroup.get(group.id) ?? [];
            const fileCount = sources.filter(item => item.scope === 'file').length;
            return <section key={group.id}>
              <div>
                <strong>{group.name}</strong>
                <Button tone="quiet" onClick={() => editGroup(group)}>编辑</Button>
                <Button tone="quiet" onClick={() => {
                  onGroups(groups.filter(item => item.id !== group.id));
                  onAssignments(assignments.filter(item => item.timeLapseGroupId !== group.id));
                  setChoice('ordinary');
                  if (groups.length === 1) { setShowGroups(false); choiceRef.current?.focus(); }
                  setMessage('已移除分组，相关素材恢复继承或自动用途。');
                }}>移除</Button>
              </div>
              <small>{config.timeLapseTarget}/{group.name} · {group.layout === 'flat' ? '合并同层' : '保留结构'}
                {group.splitFormats ? ' · JPG / RAW 分目录' : ''}{group.sequenceNaming ? ' · 连续编号' : ''}
              </small>
              <details>
                <summary>查看组来源 · {sources.length - fileCount} 个目录，{fileCount} 个单独文件</summary>
                <small>仅勾选范围内的素材会归入本组。</small>
                {sources.length > 0 && <ContinuousList items={sources} label={group.name + '的延时来源'} estimate={38} className="group-origin-list">
                  {item => <code key={`${item.scope}:${item.path}`}>
                    {item.scope === 'folder' ? '目录及子目录' : item.scope === 'directory' ? '仅本层' : '文件'} · {item.path.slice(root.length + 1) || '素材目录根层'}
                  </code>}
                </ContinuousList>}
              </details>
            </section>;
          })}
        </div>
      </GroupPopover>}
      {actions && <div className="classification-next">{actions}</div>}
    </footer>
  </>;
}
