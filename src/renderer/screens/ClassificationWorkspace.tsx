import { isIncompleteScanWarning } from '../../shared/scan-warnings';
import { requestDirectoryListing } from '../lib/directory-request';
import { createClassificationDraft, revalidateClassificationDraft, type ClassificationDraft } from '../lib/classification-draft';
import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import type { CaptureTime } from '../../shared/capture-time';
import { usePreparationTask } from '../lib/usePreparationTask';
import { PreparationStatus } from '../components/PreparationStatus';
import { useBrowserPanels } from '../lib/use-browser-panels';
import { BrowserPanelDivider } from '../components/BrowserPanelDivider';
import type { SubjectView } from '../components/classification/SubjectBrowser';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';
import { modifiedShortcut, ownsPreviewKeys } from '../lib/preview-shortcuts';
import { ClassificationResult, ClassificationRunning } from '../components/classification/Execution';
import { ClassificationPlanReview } from '../components/ClassificationPlanReview';
import { ClassificationPurposeEditor, type PurposeEditorDraft } from '../components/ClassificationPurposeEditor';
import { ClassificationJourney, ClassificationStart, ScopeFolders } from '../components/classification/Journey';
import { classificationExcludedExtensions, DEFAULT_PURPOSE_CONFIG, PURPOSE_LABELS, createClassificationPurposeResolver } from '../../shared/classification-purpose';
import type { ClassificationExclusion, ClassificationPurpose, TimeLapseGroup } from '../../shared/contracts';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FolderInput,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Maximize,
  Minimize,
  PanelLeft,
  PanelRight,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type {
  AppPreferences,
  ClassificationFileSortField,
  ClassificationExecutionResult,
  ClassificationPlan,
  ClassificationProgress,
  ExtensionCount,
  ScanWarning,
  SourceFolderNode,
  SortDirection,
  UndoSummary,
  RecoverySummary,
} from '../../shared/contracts';
import { Button, IconButton, Notice, Spinner } from '../components/Ui';
import { ConfirmationHeading, ConfirmationHint, ConfirmationModal } from '../components/ConfirmationModal';
import { errorMessage, formatBytes, formatDate } from '../lib/format';
import { RulesStage } from '../components/classification/RulesStage';
import { DEFAULT_CLASSIFICATION_RULES } from '../../shared/classification-rules';
import { readClassificationViewOptions, rememberClassificationViewOption } from '../lib/classification-view-options';

const extensionCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function collectFolderPaths(nodes: SourceFolderNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    paths.push(node.path, ...collectFolderPaths(node.children));
  }
  return paths;
}

function SourceCheckbox({ checked, partial = false, onToggle, name, ariaLabel }: {
  checked: boolean; partial?: boolean; onToggle: () => void; name: string; ariaLabel: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = partial; }, [partial]);
  return <label className={`source-folder-row__check${partial ? ' is-partial' : ''}`} title={`勾选 ${name} 参与归类`}>
    <input ref={ref} type="checkbox" aria-label={ariaLabel}
      aria-checked={partial ? 'mixed' : checked} checked={checked} onChange={onToggle} />
  </label>;
}

function FolderCheckbox({ paths, selected, onToggle, name }: {
  paths: string[]; selected: Set<string>; onToggle: () => void; name: string;
}) {
  const count = paths.filter((item) => selected.has(item)).length;
  return <SourceCheckbox checked={count === paths.length} partial={count > 0 && count < paths.length}
    onToggle={onToggle} name={name} ariaLabel={`选择 ${name} 及子文件夹`} />;
}

function SourceFolderTree({
  nodes,
  selected,
  expanded,
  onToggle,
  onToggleExpand,
  onOpenFolder,
  activeFolder,
  renderPurpose,
  leadingRow,
}: {
  nodes: SourceFolderNode[];
  selected: Set<string>;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onToggleExpand: (path: string) => void;
  onOpenFolder: (path: string) => void;
  activeFolder: string;
  renderPurpose: (path: string) => React.ReactNode;
  leadingRow?: React.ReactNode;
}) {
  return (
    <ul className="source-folder-tree">
      {leadingRow}
      {nodes.map((node) => (
        <li key={node.path} className="source-folder-row">
          <div className="source-folder-row__line">
            {node.children.length > 0 ? (
              <button
                type="button"
                className="source-folder-toggle"
                aria-label={expanded.has(node.path) ? '收起子文件夹' : '展开子文件夹'}
                aria-expanded={expanded.has(node.path)}
                onClick={() => onToggleExpand(node.path)}
              >
                {expanded.has(node.path) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
            ) : (
              <span className="source-folder-row__spacer" aria-hidden="true" />
            )}
            <div className="source-folder-row__select">
              <FolderCheckbox paths={collectFolderPaths([node])} selected={selected}
                onToggle={() => onToggle(node.path)} name={node.name} />
              <button type="button" className="source-folder-row__open" aria-label={`查看 ${node.name} 的文件`}
                aria-pressed={activeFolder === node.path} title={node.path} onClick={() => onOpenFolder(node.path)}>
                <FolderInput size={15} /><span>{node.name}</span>
              </button>
            </div>
            {renderPurpose(node.path)}
            <small className="source-folder-row__count" role="note" title={`本层 ${node.fileCount} 个文件，不含子目录文件`} aria-label={`本层 ${node.fileCount} 个文件`}><strong>{node.fileCount.toLocaleString()}</strong></small>
          </div>
          {expanded.has(node.path) && node.children.length > 0 ? (
            <SourceFolderTree
              nodes={node.children}
              selected={selected}
              expanded={expanded}
              onToggle={onToggle}
              onToggleExpand={onToggleExpand}
              onOpenFolder={onOpenFolder}
              activeFolder={activeFolder}
              renderPurpose={renderPurpose}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ConfirmationDialog({
  plan,
  onCancel,
  onConfirm,
}: {
  plan: ClassificationPlan;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const total = plan.summary.mediaMoves + plan.summary.sidecarMoves;
  const [previousUndo, setPreviousUndo] = useState<UndoSummary | null>(null);
  const [undoReadError, setUndoReadError] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setPreviousUndo(null); setUndoReadError('');
    void window.photography.getUndoSummary().then(value => { if (active) setPreviousUndo(value); })
      .catch(cause => { if (active) setUndoReadError(errorMessage(cause)); });
    return () => { active = false; };
  }, [plan.id, readAttempt]);
  return (
    <ConfirmationModal labelledBy="classification-confirm-title" onCancel={onCancel}>
      <div className="confirmation-dialog classification-confirmation-dialog">
        <div className="classification-confirmation-body" role="region" aria-label="归类确认详情" tabIndex={0}>
          <ConfirmationHeading id="classification-confirm-title" icon={<FolderInput size={25} />} label="最终确认">
            把素材移动到归类文件夹
          </ConfirmationHeading>
          <p>
            归类会改变原位置，不生成备份。开始前会重新检查每个来源、目标和文件身份。
          </p>
          <ConfirmationHint />
          <div className="move-facts" role="group" aria-label="本次实际移动">
            <div><small>共移动</small><strong>{total} 个文件</strong></div>
            <div><small>移动体积（含附属文件）</small><strong>{formatBytes(plan.moves.reduce((sum, move) => sum + move.identity.size, 0))}</strong></div>
            <div><small>创建文件夹</small><strong>{plan.summary.foldersToCreate} 个</strong></div>
          </div>
          <dl>
            <div><dt>素材目录</dt><dd>{plan.root}</dd></div>
            <div><dt>来源</dt><dd>{plan.sourceFolders.length + (plan.includeRootFiles === false ? 0 : 1)} 处（{plan.includeRootFiles === false ? '不含' : '含'}素材目录第一层）</dd></div>
            <div><dt>素材文件</dt><dd>{plan.summary.mediaMoves}</dd></div>
            <div><dt>跟随附属文件</dt><dd>{plan.summary.sidecarMoves}</dd></div>
            <div><dt>保持原位</dt><dd>{plan.summary.staying}</dd></div>
            <div><dt>空来源文件夹</dt><dd>{plan.keepEmptySourceFolders === false ? '清理本次勾选且为空的目录' : '保留'}</dd></div>
          </dl>
          <div className="classification-undo-replacement">
            {!previousUndo && !undoReadError ? <Spinner label="正在核对上一条撤销记录" /> : null}
            {previousUndo?.available ? <Notice tone="warning">
              <strong>本次归类成功提交后，将替换上一条撤销记录</strong>
              <p>替换后无法再通过应用撤销上一批归类。取消本次确认或完整回滚会保留旧记录。</p>
              <dl>
                <div><dt>上一批目录</dt><dd><code>{previousUndo.root ?? '未记录'}</code></dd></div>
                <div><dt>完成时间</dt><dd>{formatDate(previousUndo.completedAt)}</dd></div>
                <div><dt>文件数量</dt><dd>{previousUndo.moveCount === undefined ? '未记录' : `${previousUndo.moveCount} 个文件`}</dd></div>
              </dl>
            </Notice> : null}
            {undoReadError ? <Notice tone="warning">
              <p>无法读取旧撤销信息：{undoReadError}。本次成功提交会写入新的撤销记录；若已有旧记录，将被替换。</p>
              <Button tone="quiet" onClick={() => { setPreviousUndo(null); setUndoReadError(''); setReadAttempt(value => value + 1); }}>重新读取撤销信息</Button>
            </Notice> : null}
          </div>
        </div>
        <div className="modal-actions">
          <span className="modal-actions__scope">
            {previousUndo?.available ? '提交后替换上一条撤销记录' : undoReadError ? '旧撤销记录未确认，可能被替换' : '同盘移动 · 原位置将改变'}
          </span>
          <Button data-confirmation-cancel tone="quiet" onClick={onCancel}>返回检查</Button>
          <Button data-confirmation-confirm tone="primary" disabled={!previousUndo && !undoReadError} onClick={onConfirm}>
            <ShieldCheck size={17} />
            移动 {total} 个文件
          </Button>
        </div>
      </div>
    </ConfirmationModal>
  );
}

export function ClassificationWorkspace({
  preferences,
  setPreferences,
  captureTimeCache,
  session,
  initialRoot,
  onInitialRootConsumed,
  onRecoveryChange,
  onExecutionStateChange,
}: {
  preferences: AppPreferences;
  setPreferences?: Dispatch<SetStateAction<AppPreferences | null>>;
  captureTimeCache?: Map<string, CaptureTime | null>;
  session?: DraftSession<ClassificationDraft>;
  initialRoot?: string;
  onInitialRootConsumed?: () => void;
  onRecoveryChange?: (summary: RecoverySummary) => void;
  onExecutionStateChange?: (active: boolean) => void;
}) {
  const [draft, setDraft] = useWorkspaceDraft(() => createClassificationDraft(preferences), session);
  const draftAtMount = useRef(draft);
  const [sourceReady, setSourceReady] = useState(false);
  const [draftNotice, setDraftNotice] = useState('');
  const [restoringDraft, setRestoringDraft] = useState(false);
  const draftReads = useRef(new Set<ReturnType<typeof requestDirectoryListing>>());
  const cancelDraftReads = useCallback(() => { for (const request of draftReads.current) request.cancel(); draftReads.current.clear(); }, []);
  useEffect(() => () => { cancelDraftReads(); loadedInitialRootRef.current = undefined; }, [cancelDraftReads]);
  const [step, setStep] = useState(1);
  const { root } = draft;
  const [folderTree, setFolderTree] = useState<SourceFolderNode[]>([]);
  const [rootExtensions, setRootExtensions] = useState<ExtensionCount[]>([]);
  const [scanWarnings, setScanWarnings] = useState<ScanWarning[]>([]);
  const [includeRootFiles, setIncludeRootFiles] = useDraftField(draft, setDraft, 'includeRootFiles');
  const exclusions = useMemo<ClassificationExclusion[]>(() => preferences.classification?.excludedExtensions?.length
    ? [{ path: root, extensions: preferences.classification.excludedExtensions }] : [], [root, preferences.classification?.excludedExtensions]);
  const [selectedFolders, setSelectedFolders] = useDraftField(draft, setDraft, 'selectedFolders');
  const [expanded, setExpanded] = useDraftField(draft, setDraft, 'expanded');
  const [assignments, setAssignments] = useDraftField(draft, setDraft, 'assignments');
  const [timeLapseGroups, setTimeLapseGroups] = useDraftField(draft, setDraft, 'timeLapseGroups');
  const { activeFolder } = draft;
  const setActiveFolder = useCallback((directory: string) => setDraft(current => current.activeFolder === directory ? current
    : { ...current, activeFolder: directory, purposeEditor: undefined }), [setDraft]);
  const setPurposeEditor = useCallback<Dispatch<SetStateAction<PurposeEditorDraft | null>>>(next => setDraft(current => {
    const previous = current.purposeEditor?.directory === activeFolder ? current.purposeEditor.form : null;
    const form = typeof next === 'function' ? next(previous) : next;
    return { ...current, purposeEditor: form ? { directory: activeFolder, form } : undefined };
  }), [activeFolder, setDraft]);
  const rememberedViewOptions = useMemo(readClassificationViewOptions, []);
  const [fileSortField, setFileSortField] = useState<ClassificationFileSortField>(rememberedViewOptions.fileSortField ?? preferences.classification?.fileSortField ?? 'name');
  const [fileSortDirection, setFileSortDirection] = useState<SortDirection>(rememberedViewOptions.fileSortDirection ?? preferences.classification?.fileSortDirection ?? 'desc');
  const [timeLapseLayout, setTimeLapseLayout] = useState<TimeLapseGroup['layout']>(rememberedViewOptions.timeLapseLayout ?? preferences.classification?.timeLapseLayout ?? 'preserve');
  const localCaptureTimeCache = useRef(new Map<string, CaptureTime | null>());
  const purposeConfig = preferences.classification?.purposeConfig ?? DEFAULT_PURPOSE_CONFIG;
  const purposeResolver = useMemo(() => createClassificationPurposeResolver(root, assignments, purposeConfig), [root, assignments, purposeConfig]);
  const groupById = useMemo(() => new Map(timeLapseGroups.map(group => [group.id, group])), [timeLapseGroups]);
  const [rules, setRules] = useDraftField(draft, setDraft, 'rules');
  const [keepEmptySourceFolders, setKeepEmptySourceFolders] = useDraftField(draft, setDraft, 'keepEmptySourceFolders');
  const [plan, setPlan] = useState<ClassificationPlan | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string | null>>({});
  const [undo, setUndo] = useState<UndoSummary>({ available: false });
  const [progress, setProgress] = useState<ClassificationProgress | null>(null);
  const [execution, setExecution] = useState<ClassificationExecutionResult | null>(null);
  const sourcePreparation = usePreparationTask();
  const planPreparation = usePreparationTask();
  const [detecting, setDetecting] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [executionRoot, setExecutionRoot] = useState('');
  const [executionOperation, setExecutionOperation] = useState<'classify' | 'undo'>('classify');
  useEffect(() => { onExecutionStateChange?.(executing); }, [executing, onExecutionStateChange]);
  useEffect(() => () => onExecutionStateChange?.(false), [onExecutionStateChange]);
  const [stoppingClassification, setStoppingClassification] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [undoConfirming, setUndoConfirming] = useState(false);
  const [discardingUndo, setDiscardingUndo] = useState(false);
  const [error, setError] = useState('');
  const keyboard = useKeyboardMode();
  const treeKey = useNavigationKey();
  function navigateFolders(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.matches('.source-folder-row__open')) return;
    const key = treeKey(event);
    if (!key || !['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const current = target.closest('li')!;
    const folders = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.source-folder-row__open'));
    const index = folders.indexOf(target);
    const toggle = current.querySelector<HTMLButtonElement>(':scope > .source-folder-row__line > .source-folder-toggle');
    const expanded = toggle?.getAttribute('aria-expanded') === 'true';
    if (key === 'ArrowRight') {
      if (toggle && !expanded) toggle.click();
      else if (expanded) folders[index + 1]?.focus();
    } else if (key === 'ArrowLeft') {
      if (expanded) toggle?.click();
      else current.parentElement?.closest('li')?.querySelector<HTMLButtonElement>('.source-folder-row__open')?.focus();
    } else {
      folders[key === 'Home' ? 0 : key === 'End' ? folders.length - 1 : index + (key === 'ArrowUp' ? -1 : 1)]?.focus();
    }
  }
  const canBrowse = step === 1 && sourceReady && !detecting && !executing;
  const {
    layoutRef: workbenchRef, tree, inspector,
    showFolders, setShowFolders, showInspector: showPurpose, setShowInspector: setShowPurpose, togglePanels,
  } = useBrowserPanels(root, canBrowse);
  const [mode, setMode] = useState<SubjectView>('grid');
  const [density, setDensity] = useState(172);
  const groupDraft = draft.purposeEditor?.form;
  const editingGroup = groupDraft?.choice === 'new' || Boolean(groupDraft?.editingGroup);
  const overviewRef = useRef<HTMLElement | null>(null);
  const [overview, setOverview] = useState(false);
  const focusOverviewChange = useRef(false);
  function toggleOverview(visible: boolean) {
    focusOverviewChange.current = true;
    setOverview(visible);
  }
  useLayoutEffect(() => {
    if (!focusOverviewChange.current) return;
    focusOverviewChange.current = false;
    const panel = overview ? overviewRef.current : workbenchRef.current;
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView?.({ block: 'nearest' });
  }, [overview]);
  useEffect(() => { setOverview(false); }, [root, step]);
  useEffect(() => {
    if (!canBrowse || overview) return;
    function switchView(event: KeyboardEvent) {
      if (modifiedShortcut(event) || event.repeat || event.shiftKey || document.querySelector('[aria-modal=true]')) return;
      const marker = event.target instanceof HTMLInputElement && event.target.matches('.subject-check input');
      if (!marker && ownsPreviewKeys(event.target)) return;
      if (event.key === 'F9') {
        event.preventDefault();
        togglePanels();
        if (event.target instanceof Element && event.target.closest('.folder-rail, .media-inspector, [role="separator"]')) {
          const layout = workbenchRef.current;
          const focus = layout?.querySelector<HTMLElement>('.browser-single-view, .media-card.is-selected')
            ?? layout?.querySelector<HTMLElement>('.media-grid') ?? layout;
          focus?.focus({ preventScroll: true });
        }
        return;
      }
      if (keyboard !== 'standard') return;
      const key = event.key.toLowerCase();
      if (key !== 'e' && key !== 'g') return;
      event.preventDefault();
      setMode(key === 'e' ? 'single' : 'grid');
    }
    window.addEventListener('keydown', switchView);
    return () => window.removeEventListener('keydown', switchView);
  }, [keyboard, canBrowse, overview, togglePanels]);
  const supportsViewPreferencesRef = useRef(true);
  const loadedInitialRootRef = useRef<string | undefined>(undefined);
  const rootScanGeneration = useRef(0);
  const planGeneration = useRef(0);
  const undoSummaryGeneration = useRef(0);

  function rememberClassificationOption(patch: Pick<NonNullable<AppPreferences['classification']>, 'fileSortField' | 'fileSortDirection' | 'timeLapseLayout'>) {
    const savedLocally = rememberClassificationViewOption(patch);
    setError((current) => current.startsWith('保存归类视图选项失败：') ? '' : current);
    setPreferences?.((current) => current ? {
      ...current,
      classification: { ...current.classification, ...patch } as NonNullable<AppPreferences['classification']>,
    } : current);
    if (!supportsViewPreferencesRef.current) return;
    void window.photography.updatePreferences({ classification: patch }).catch((caught) => {
      const message = errorMessage(caught);
      if (savedLocally && message.includes('classification') && message.includes('Invalid input')) {
        supportsViewPreferencesRef.current = false;
        return;
      }
      setError(`保存归类视图选项失败：${message}`);
    });
  }

  const loadRoot = useCallback(async (directory: string, restored?: ClassificationDraft) => {
    cancelDraftReads();
    setSourceReady(false); setDraftNotice(''); setRestoringDraft(Boolean(restored));
    const generation = ++rootScanGeneration.current;
    const taskId = sourcePreparation.start();
    void planPreparation.cancel().catch(() => undefined);
    planGeneration.current += 1;
    setDetecting(true);
    setPlan(null);
    setExecution(null);
    setProgress(null);
    setStep(1);
    setError('');
    try {
      const scan = await window.photography.scanSourceFolders({
        taskId,
        root: directory,
        includeHidden: false,
      });
      if (!sourcePreparation.isCurrent(taskId) || generation !== rootScanGeneration.current) return;
      if (restored) {
        const incomplete = scan.warnings.filter(isIncompleteScanWarning);
        if (incomplete.length) throw new Error(`来源目录未完整读取，草稿仍保留；请重新核对：${incomplete.slice(0, 3).map(item => `${item.path}：${item.reason}`).join('；')}`);
        const result = await revalidateClassificationDraft(restored, scan.topLevelFolders, async path => {
          if (!sourcePreparation.isCurrent(taskId) || generation !== rootScanGeneration.current) throw new Error('草稿核对已取消');
          const request = requestDirectoryListing(path, preferences.sidecarExtensions); draftReads.current.add(request);
          try { return await request.promise; } finally { draftReads.current.delete(request); }
        });
        if (!sourcePreparation.isCurrent(taskId) || generation !== rootScanGeneration.current) return;
        setDraft(result.draft);
        setDraftNotice(`已恢复本次归类草稿并重新扫描目录；请重新检查移动计划。${result.removed ? `已移除 ${result.removed} 项失效的目录选择或用途标记。` : ''}`);
      } else {
        setDraft(current => ({ ...createClassificationDraft(preferences), root: directory, activeFolder: directory,
          keepEmptySourceFolders: current.keepEmptySourceFolders, expanded: new Set(scan.topLevelFolders.map(folder => folder.path)) }));
      }
      setSourceReady(true);
      setFolderTree(scan.topLevelFolders);
      setRootExtensions(scan.rootExtensions);
      setScanWarnings(scan.warnings);
      setResolutions({});
      setPlan(null);
      setStep(1);
    } catch (caught) {
      if (sourcePreparation.isCurrent(taskId) && generation === rootScanGeneration.current) {
        cancelDraftReads(); setError(`无法读取所选素材目录：${errorMessage(caught)}`);
      }
    } finally {
      if (generation === rootScanGeneration.current) setDetecting(false);
      sourcePreparation.finish(taskId);
    }
  }, [sourcePreparation.start, sourcePreparation.isCurrent, sourcePreparation.finish, planPreparation.cancel, cancelDraftReads, setDraft, preferences]);

  useEffect(() => {
    let active = true;
    const generation = ++undoSummaryGeneration.current;
    void window.photography.getUndoSummary().then((summary) => {
      if (active && generation === undoSummaryGeneration.current) setUndo(summary);
    }).catch((caught) => {
      if (active && generation === undoSummaryGeneration.current) setError(`读取撤销记录失败：${errorMessage(caught)}`);
    });
    const unsubscribe = window.photography.onClassificationProgress(setProgress);
    return () => { active = false; unsubscribe(); };
  }, []);

  async function discardUndoRecord() {
    undoSummaryGeneration.current += 1;
    setDiscardingUndo(true);
    setError('');
    try {
      await window.photography.discardUndo();
      setUndo({ available: false });
    } catch (caught) {
      setError(`放弃撤销记录失败：${errorMessage(caught)}`);
    } finally {
      setDiscardingUndo(false);
    }
  }

  useEffect(() => {
    if (initialRoot) {
      if (loadedInitialRootRef.current === initialRoot) return;
      loadedInitialRootRef.current = initialRoot;
      void loadRoot(initialRoot);
      onInitialRootConsumed?.();
    } else if (!loadedInitialRootRef.current && draftAtMount.current.root) {
      loadedInitialRootRef.current = draftAtMount.current.root;
      void loadRoot(draftAtMount.current.root, draftAtMount.current);
    }
  }, [initialRoot, loadRoot, onInitialRootConsumed]);

  async function chooseRoot() {
    try {
      const choice = await window.photography.chooseDirectory('选择素材目录', root || undefined);
      if (choice) await loadRoot(choice.path);
    } catch (caught) {
      setError(`选择素材目录失败：${errorMessage(caught)}`);
    }
  }

  async function buildPlan(nextResolutions = resolutions) {
    if (!sourceReady || detecting || executing) return;
    const generation = ++planGeneration.current;
    const taskId = planPreparation.start();
    setPlanning(true);
    setPlan(null);
    setStep(2);
    setError('');
    try {
      const next = await window.photography.createClassificationPlan({
        taskId,
        root,
        rules,
        sidecarExtensions: preferences.sidecarExtensions,
        sidecarResolutions: nextResolutions,
        sourceFolders: [...selectedFolders],
        keepEmptySourceFolders,
        assignments, timeLapseGroups, purposeConfig, includeRootFiles, exclusions,
      });
      if (!planPreparation.isCurrent(taskId) || generation !== planGeneration.current) return;
      setPlan(next);
      setStep(3);
    } catch (caught) {
      if (planPreparation.isCurrent(taskId) && generation === planGeneration.current) setError(errorMessage(caught));
    } finally {
      if (generation === planGeneration.current) setPlanning(false);
      planPreparation.finish(taskId);
    }
  }

  async function resolveSidecar(sidecarPath: string, owner: string | null) {
    const next = { ...resolutions, [sidecarPath]: owner };
    setResolutions(next);
    await buildPlan(next);
  }

  async function refreshUndo() {
    const generation = ++undoSummaryGeneration.current;
    setUndo({ available: false });
    try {
      const summary = await window.photography.getUndoSummary();
      if (generation === undoSummaryGeneration.current) setUndo(summary);
    } catch (caught) {
      if (generation === undoSummaryGeneration.current) setError(`读取撤销记录失败：${errorMessage(caught)}`);
    }
  }

  async function execute() {
    if (!plan || executing || plan.summary.blocking || plan.issues.some(issue => issue.severity === 'blocking')) return;
    setExecutionRoot(plan.root);
    setConfirming(false);
    setExecutionOperation('classify');
    setExecuting(true);
    setStoppingClassification(false);
    setExecution(null);
    setProgress(null);
    setError('');
    try {
      const result = await window.photography.executeClassification(plan.id);
      setExecution(result);
      setStep(4);
      if ((result.status === 'failed' || result.status === 'blocked') && onRecoveryChange) {
        const recovery = await window.photography.getRecoverySummary();
        onRecoveryChange(recovery);
        if (recovery.required) return;
      }
      await refreshUndo();
    } catch (caught) {
      setError(errorMessage(caught));
      if (onRecoveryChange) {
        try { onRecoveryChange(await window.photography.getRecoverySummary()); } catch { /* Keep the operation error visible. */ }
      }
    } finally {
      setExecuting(false);
      setStoppingClassification(false);
    }
  }

  async function stopAndRollback() {
    if (execution || stoppingClassification || progress?.phase === 'complete' ||
        progress?.phase === 'finalizing' || progress?.phase === 'rolling-back') return;
    setStoppingClassification(true);
    setError('');
    try {
      await window.photography.stopClassification();
    } catch (caught) {
      setStoppingClassification(false);
      setError(`停止归类失败：${errorMessage(caught)}`);
    }
  }

  async function executeUndo() {
    if (!undo.available || executing) return;
    setExecutionRoot(undo.root ?? '');
    setUndoConfirming(false);
    setExecutionOperation('undo');
    setStoppingClassification(false);
    setError('');
    setExecuting(true);
    setExecution(null);
    setProgress(null);
    try {
      const result = await window.photography.undoLastClassification();
      setExecution(result);
      if ((result.status === 'failed' || result.status === 'blocked') && onRecoveryChange) {
        const recovery = await window.photography.getRecoverySummary();
        onRecoveryChange(recovery);
        if (recovery.required) return;
      }
      setStep(4);
      await refreshUndo();
    } catch (caught) {
      setError(errorMessage(caught));
      if (onRecoveryChange) {
        try { onRecoveryChange(await window.photography.getRecoverySummary()); } catch { /* Keep the operation error visible. */ }
      }
    } finally {
      setExecuting(false);
    }
  }

  const nodeByPath = useMemo(() => {
    const map = new Map<string, SourceFolderNode>();
    const visit = (nodes: SourceFolderNode[]): void => {
      for (const node of nodes) {
        map.set(node.path, node);
        visit(node.children);
      }
    };
    visit(folderTree);
    return map;
  }, [folderTree]);

  const sourceSummary = useMemo(() => {
    const sidecars = new Set(preferences.sidecarExtensions);
    const counts: Record<ClassificationPurpose, Map<string, number>> = {
      ordinary: new Map(), timelapse: new Map(), proxy: new Map(), skip: new Map(),
    };
    const groups = new Map<string, number>();
    const add = (purpose: ClassificationPurpose, groupId: string | undefined, extension: string, amount: number) => {
      if (sidecars.has(extension)) return;
      counts[purpose].set(extension, (counts[purpose].get(extension) ?? 0) + amount);
      if (purpose === 'timelapse' && groupId) groups.set(groupId, (groups.get(groupId) ?? 0) + amount);
    };
    const addDirectory = (directory: string, extensions: ExtensionCount[]) => {
      const excluded = classificationExcludedExtensions(directory, exclusions);
      const record = (purpose: ClassificationPurpose, groupId: string | undefined, extension: string, amount: number) => add(excluded.has(extension) ? 'skip' : purpose, groupId, extension, amount);
      const base = purposeResolver.resolve(directory);
      for (const item of extensions) record(base.purpose, base.timeLapseGroupId, item.extension, item.count);
      for (const assignment of purposeResolver.fileAssignmentsByDirectory.get(directory) ?? []) {
        const name = assignment.path.split('/').at(-1)!;
        const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLocaleUpperCase('en-US') : '（无后缀）';
        record(base.purpose, base.timeLapseGroupId, extension, -1);
        record(assignment.purpose, assignment.timeLapseGroupId, extension, 1);
      }
    };
    if (includeRootFiles) addDirectory(root, rootExtensions);
    for (const folder of selectedFolders) {
      const node = nodeByPath.get(folder);
      if (node) addDirectory(folder, node.extensions);
    }
    return { groups, categories: (['ordinary', 'timelapse', 'proxy', 'skip'] as const).map((purpose) => {
      const extensions = [...counts[purpose]].filter(([, count]) => count > 0)
        .map(([extension, count]) => ({ extension, count }))
        .sort((a, b) => extensionCollator.compare(a.extension, b.extension));
      return { purpose, extensions, count: extensions.reduce((sum, item) => sum + item.count, 0) };
    }) };
  }, [rootExtensions, selectedFolders, nodeByPath, preferences.sidecarExtensions, root, purposeResolver, includeRootFiles, exclusions]);
  const incompleteScanWarnings = scanWarnings.filter(isIncompleteScanWarning);
  function toggleFolder(folderPath: string): void {
    const node = nodeByPath.get(folderPath);
    if (!node) return;
    const paths = collectFolderPaths([node]);
    setSelectedFolders((current) => {
      const next = new Set(current);
      const deselect = paths.every((item) => current.has(item));
      for (const item of paths) { if (deselect) next.delete(item); else next.add(item); }
      return next;
    });
  }

  function toggleExpanded(folderPath: string): void {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  }

  function selectAllFolders(): void {
    setSelectedFolders(new Set(collectFolderPaths(folderTree)));
  }

  function clearFolders(): void {
    setSelectedFolders(new Set());
  }

  function editPurpose(folderPath: string) {
    setActiveFolder(folderPath);
    setShowPurpose(true);
    requestAnimationFrame(() => {
      const tab = workbenchRef.current?.querySelector<HTMLButtonElement>('.purpose-editor-controls [data-purpose-tab]');
      if (!tab || tab.closest('[inert], [hidden]')) return;
      tab.click();
      tab.focus({ preventScroll: true });
    });
  }

  function renderPurpose(folderPath: string) {
    const role = purposeResolver.resolve(folderPath);
    const label = role.purpose === 'timelapse' ? `延时 · ${groupById.get(role.timeLapseGroupId!)?.name ?? '未指定'}` : PURPOSE_LABELS[role.purpose];
    const overrides = new Map<string, { purpose: ClassificationPurpose; label: string; count: number }>();
    for (const item of purposeResolver.fileAssignmentsByDirectory.get(folderPath) ?? []) {
      const key = `${item.purpose}:${item.timeLapseGroupId ?? ''}`;
      const entry = overrides.get(key);
      if (entry) entry.count += 1;
      else overrides.set(key, { purpose: item.purpose, count: 1, label: item.purpose === 'timelapse'
        ? `延时 · ${groupById.get(item.timeLapseGroupId!)?.name ?? '未指定'}` : PURPOSE_LABELS[item.purpose] });
    }
    const description = [`目录默认：${label}`, ...[...overrides.values()].map((item) => `单独设置：${item.label} · ${item.count} 个文件`)];
    return <button type="button" className="purpose-badge" tabIndex={role.purpose === 'ordinary' && !overrides.size ? -1 : 0} aria-label={`编辑 ${folderPath === root ? '素材目录' : folderPath.split('/').at(-1)} 的用途`} aria-pressed={activeFolder === folderPath} title={`${description.join('；')}；${role.reason}；点击编辑用途与文件`} onClick={() => editPurpose(folderPath)}>
      <span className={`purpose-badge__tag purpose-badge--${role.purpose}`}>{label}</span>
      {[...overrides.entries()].map(([key, item]) => <span key={key} className={`purpose-badge__tag purpose-badge--${item.purpose}`}>单独 {item.label} · {item.count}</span>)}
    </button>;
  }

  if (executing) {
    const total = progress?.total ?? (executionOperation === 'undo' ? undo.moveCount : plan?.moves.length) ?? 0;
    return <>
      <ClassificationJourney root={executionRoot} step={4} busy />
      <ClassificationRunning operation={executionOperation} total={total} progress={progress}
        finished={Boolean(execution) || progress?.phase === 'complete'} stopping={stoppingClassification}
        error={error} onStop={() => void stopAndRollback()} />
    </>;
  }

  return (
    <>
      <ClassificationJourney root={step === 4 ? executionRoot : root} step={step} busy={planning || detecting || confirming || undoConfirming}
        onChoose={step === 1 && (detecting || root) ? () => void chooseRoot() : undefined}
        goBack={next => { setStep(next); setPlan(null); setError(''); }}>
        {canBrowse && !overview && <div className="browser-panel-tools" role="group" aria-label="归类面板">
          <IconButton label={showFolders ? '收起目录' : '展开目录'} aria-expanded={showFolders} aria-controls="classification-source-folders"
            onClick={() => setShowFolders(value => !value)}><PanelLeft size={17} /><span className="visually-hidden">{showFolders ? '收起目录' : '展开目录'}</span></IconButton>
          <IconButton label={showPurpose ? '收起用途' : '展开用途'} aria-expanded={showPurpose} aria-controls="classification-purpose-controls"
            onClick={() => setShowPurpose(value => !value)}><PanelRight size={17} /><span className="visually-hidden">{showPurpose ? '收起用途' : '展开用途'}</span></IconButton>
          <IconButton label={showFolders || showPurpose ? '隐藏两侧面板' : '还原面板'} aria-keyshortcuts="F9" title="显示或隐藏两侧面板（F9）"
            onClick={togglePanels}>{showFolders || showPurpose ? <Maximize size={16} /> : <Minimize size={16} />}</IconButton>
        </div>}
      </ClassificationJourney>

      {undo.available && step !== 4 && !executing ? (
        <div className="undo-banner">
          <div>
            <Undo2 size={18} />
            <span>
              <strong>最近一次归类可以撤销</strong>
              {undo.root} · {formatDate(undo.completedAt)} · {undo.moveCount} 个文件
            </span>
          </div>
          <div>
            <Button tone="quiet" onClick={() => setUndoConfirming(true)}>查看并撤销</Button>
            <Button
              tone="quiet"
              disabled={discardingUndo}
              onClick={() => void discardUndoRecord()}
            >
              {discardingUndo ? '正在放弃撤销记录' : '放弃撤销记录'}
            </Button>
          </div>
        </div>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {draftNotice && step === 1 && <div className="class-draft"><Notice>{draftNotice}</Notice><Button tone="quiet" onClick={() => setDraftNotice('')}>知道了</Button></div>}

      {step === 1 ? (
        <div className="classification-stage classification-source">
          {detecting ? (
            <div className="classification-detecting"><PreparationStatus label={restoringDraft ? '核对归类草稿目录与文件' : '来源结构预扫描'} progress={sourcePreparation.progress} onCancel={() => {
              rootScanGeneration.current += 1; setDetecting(false); cancelDraftReads();
              void sourcePreparation.cancel().catch(cause => setError(errorMessage(cause)));
            }} /></div>
          ) : root && sourceReady ? (
            <>
              <div ref={workbenchRef} hidden={overview}
                className={`browser-layout classification-purpose-layout ${showFolders ? '' : 'browser-layout--no-folders'} ${showPurpose ? '' : 'browser-layout--no-inspector'}`}
                style={{ '--browser-tree-width': `${tree.width}px`, '--browser-inspector-width': `${inspector.width}px` } as React.CSSProperties}
                data-folders={showFolders} data-purpose={showPurpose} tabIndex={-1}>
              <div className="folder-rail source-selection" id="classification-source-folders">
                <div className="folder-rail__toolbar">
                  <strong>参与目录</strong>
                  {folderTree.length > 0 && <>
                    <Button tone="quiet" onClick={selectAllFolders} aria-label="全选子文件夹" title="全选子文件夹">全选<span className="visually-hidden">子文件夹</span></Button>
                    <Button tone="quiet" onClick={clearFolders} title="清空子目录勾选">清空</Button>
                  </>}
                </div>
                <div className="source-selection__tree" onKeyDown={navigateFolders}>
                  <div className="source-selection__columns">
                    <span>已选 {(includeRootFiles ? 1 : 0) + selectedFolders.size} 处</span>
                    <span title="目录计数包含附属文件，不含子目录">本层文件</span>
                  </div>
                  <SourceFolderTree
                    nodes={folderTree}
                    selected={selectedFolders}
                    expanded={expanded}
                    onToggle={toggleFolder}
                    onToggleExpand={toggleExpanded}
                    onOpenFolder={setActiveFolder}
                    activeFolder={activeFolder}
                    renderPurpose={renderPurpose}
                    leadingRow={<li className="source-folder-row source-folder-row--root">
                      <div className="source-folder-row__line">
                        <span className="source-folder-row__spacer" aria-hidden="true" />
                        <div className="source-folder-row__select">
                          <SourceCheckbox checked={includeRootFiles} onToggle={() => setIncludeRootFiles((current) => !current)}
                            name="目录第一层文件" ariaLabel="选择目录第一层文件" />
                          <button type="button" className="source-folder-row__open" aria-label="查看目录第一层的文件"
                            aria-pressed={activeFolder === root} title={root} onClick={() => setActiveFolder(root)}>
                            <FolderInput size={15} /><span>目录第一层</span>
                          </button>
                        </div>
                        {renderPurpose(root)}
                        <small className="source-folder-row__count" role="note" title="仅目录第一层的文件，不含子目录文件" aria-label={`本层 ${rootExtensions.reduce((total, item) => total + item.count, 0)} 个文件`}><strong>{rootExtensions.reduce((total, item) => total + item.count, 0).toLocaleString()}</strong></small>
                      </div>
                    </li>}
                  />
                </div>
              </div>
              <BrowserPanelDivider side="left" controls="classification-source-folders" label="调整归类目录宽度" {...tree} />
              <ClassificationPurposeEditor purposeResolver={purposeResolver}
                mode={mode} density={density} showInspector={showPurpose}
                divider={showPurpose && <BrowserPanelDivider side="right" controls="classification-purpose-controls" label="调整用途栏宽度" {...inspector} />}
                emptyFolders={(activeFolder === root ? folderTree : nodeByPath.get(activeFolder)?.children)?.length
                  ? <ScopeFolders folders={activeFolder === root ? folderTree : nodeByPath.get(activeFolder)?.children ?? []}
                      onInspect={setActiveFolder} />
                  : undefined}
                session={{ value: draft.purposeEditor?.directory === activeFolder ? draft.purposeEditor.form : null, set: setPurposeEditor }} key={activeFolder} root={root} directory={activeFolder || root} selectedFolders={selectedFolders}
                includeRootFiles={includeRootFiles} exclusions={exclusions}
                initialSortField={fileSortField} initialSortDirection={fileSortDirection} initialTimeLapseLayout={timeLapseLayout}
                captureTimeCache={captureTimeCache ?? localCaptureTimeCache.current}
                onSortFieldChange={(value) => { setFileSortField(value); rememberClassificationOption({ fileSortField: value }); }}
                onSortDirectionChange={(value) => { setFileSortDirection(value); rememberClassificationOption({ fileSortDirection: value }); }}
                onTimeLapseLayoutChange={(value) => { setTimeLapseLayout(value); rememberClassificationOption({ timeLapseLayout: value }); }}
                sidecarExtensions={preferences.sidecarExtensions} assignments={assignments} groups={timeLapseGroups} config={purposeConfig}
                onAssignments={setAssignments} onGroups={setTimeLapseGroups} />
              </div>
              <section ref={overviewRef} hidden={!overview} className="source-purpose-summary" aria-label="已选来源用途统计" tabIndex={-1}>
                <header>
                  <strong>已选素材概览</strong>
                  <small>数量不含附属文件，实际移动以计划为准</small>
                  <Button tone="quiet" onClick={() => toggleOverview(false)}><ArrowLeft size={16} />返回素材选择</Button>
                </header>
                <div className="source-purpose-summary__grid">
                  {sourceSummary.categories.map(({ purpose, count, extensions }) => <div key={purpose} className={`source-purpose-summary__card source-purpose-summary__card--${purpose}`} role="group" aria-label={`${PURPOSE_LABELS[purpose]}统计`}>
                    <span className="eyebrow">{PURPOSE_LABELS[purpose]}</span><strong>{count} 个文件</strong>
                    <div className="extension-checks extension-checks--static">{extensions.map((item) => <span key={item.extension}><strong>{item.extension}</strong><small>{item.count}</small></span>)}</div>
                    {purpose === 'timelapse' ? <div className="source-purpose-summary__groups">{timeLapseGroups.length ? timeLapseGroups.map((group) => <div key={group.id}><span>{group.name}</span><small>{Math.max(0, sourceSummary.groups.get(group.id) ?? 0)} 个文件 · {group.splitFormats ? 'JPG / RAW 分目录' : '同组存放'}</small></div>) : <small>尚未创建延时组</small>}</div> : null}
                    {purpose === 'proxy' ? <small className="source-purpose-summary__target">目标：{purposeConfig.proxyTarget}</small> : null}
                    {purpose === 'skip' ? <small>保持原位，不参与归类</small> : null}
                  </div>)}
                </div>
              </section>
              {scanWarnings.length > 0 ? (
                <Notice tone={incompleteScanWarnings.length ? 'warning' : 'info'}>
                  {incompleteScanWarnings.length ? `有 ${incompleteScanWarnings.length} 项未完整读取；另 ${scanWarnings.length - incompleteScanWarnings.length} 项按规则跳过` : `已按规则跳过 ${scanWarnings.length} 项符号链接或特殊文件`}：{scanWarnings.slice(0, 3).map((item) => item.path).join('、')}{scanWarnings.length > 3 ? ` 等 ${scanWarnings.length} 项` : ''}
                </Notice>
              ) : null}
              <div className="stage-actions classification-source-actions browser-statusbar">
                <div hidden={overview} className="browser-view-mode" role="group" aria-label="归类浏览视图">
                  {([['grid', '网格', LayoutGrid], ['single', '单图', ImageIcon], ['list', '列表', List]] as const).map(([value, title, Icon]) =>
                    <button key={value} type="button" aria-pressed={mode === value} aria-label={title + '视图'}
                      title={title + '视图' + (keyboard !== 'standard' ? '' : value === 'grid' ? ' (G)' : value === 'single' ? ' (E)' : '')}
                      onClick={() => setMode(value)}>
                      <Icon size={15} /><span>{title}</span>
                    </button>)}
                </div>
                {editingGroup && !overview
                  ? <button type="button" className="source-policy group-pending" onClick={() => editPurpose(activeFolder)}
                    title="当前延时设置尚未应用，下步将使用已保存的用途">延时设置未保存</button>
                  : <span className="source-policy" title="勾选父级会选中子目录，可逐项取消。排除后缀保持原位，隐藏项与链接跳过。">
                    {(includeRootFiles ? 1 : 0) + selectedFolders.size} 处目录参与
                  </span>}
                {mode === 'grid' && !overview && <label className="thumbnail-size">
                  <span>缩略图</span><input type="range" aria-label="缩略图大小" min="132" max="260" value={density}
                    onChange={event => setDensity(Number(event.target.value))} />
                </label>}
                <Button tone="quiet" hidden={overview} onClick={() => toggleOverview(true)}>查看概览 · {sourceSummary.categories.reduce((sum, item) => sum + item.count, 0)} 个文件</Button>
                <Button tone={editingGroup && !overview ? 'secondary' : 'primary'} disabled={(!includeRootFiles || rootExtensions.length === 0) && selectedFolders.size === 0} onClick={() => setStep(2)}>
                  配置归类规则<ArrowRight size={17} />
                </Button>
              </div>
            </>
          ) : (
            <ClassificationStart choose={() => void chooseRoot()} retry={root ? () => void loadRoot(root, draft) : undefined}
              timeLapseTarget={purposeConfig.timeLapseTarget} proxyTarget={purposeConfig.proxyTarget} />
          )}
        </div>
      ) : null}

      {step === 2 && planning ? (
        <div className="classification-stage classification-detecting"><PreparationStatus label="生成移动计划" progress={planPreparation.progress} onCancel={() => {
          planGeneration.current += 1; setPlanning(false);
          void planPreparation.cancel().catch(cause => setError(errorMessage(cause)));
        }} /></div>
      ) : step === 2 ? (
        <RulesStage root={root} summary={sourceSummary} config={purposeConfig} groups={timeLapseGroups}
          rules={rules} setRules={setRules} defaults={preferences.classification?.defaultRules ?? DEFAULT_CLASSIFICATION_RULES}
          keepEmpty={keepEmptySourceFolders} onKeepEmpty={setKeepEmptySourceFolders}
          onBack={() => setStep(1)} onCheck={() => void buildPlan()} />
      ) : null}

      {step === 3 && plan ? (
        <ClassificationPlanReview key={plan.id} plan={plan} timeLapseGroups={timeLapseGroups}
          onResolve={resolveSidecar} onBack={() => setStep(2)} onConfirm={() => setConfirming(true)} />
      ) : null}

      {step === 4 && <ClassificationResult result={execution} operation={executionOperation}
        plan={plan} root={executionRoot} undo={undo} onUndo={() => setUndoConfirming(true)}
        onChoose={() => void chooseRoot()}
        onRestart={() => {
          setStep(1);
          setPlan(null);
          setExecution(null);
          setProgress(null);
          if (root) void loadRoot(root, executionOperation === 'classify' && execution?.status !== 'completed' ? draft : undefined);
        }} />}

      {confirming && plan ? (
        <ConfirmationDialog plan={plan} onCancel={() => setConfirming(false)} onConfirm={() => void execute()} />
      ) : null}

      {undoConfirming ? (
        <ConfirmationModal labelledBy="classification-undo-title" onCancel={() => setUndoConfirming(false)}>
          <div className="confirmation-dialog">
            <div className="confirmation-body" role="region" aria-label="撤销归类详情" tabIndex={0}>
              <ConfirmationHeading id="classification-undo-title" icon={<Undo2 size={25} />} label="撤销计划">
                把最近一次归类的文件移回原位
              </ConfirmationHeading>
              <p>
                将重新检查 {undo.moveCount ?? 0} 个文件的当前位置、原位置和身份；遇到占用或变化时不会覆盖。
              </p>
              <dl><div><dt>素材目录</dt><dd>{undo.root}</dd></div><div><dt>归类完成时间</dt><dd>{formatDate(undo.completedAt)}</dd></div></dl>
              <ConfirmationHint />
            </div>
            <div className="modal-actions">
              <Button data-confirmation-cancel tone="quiet" onClick={() => setUndoConfirming(false)}>取消</Button>
              <Button data-confirmation-confirm tone="primary" onClick={() => void executeUndo()}><Undo2 size={17} />检查并撤销</Button>
            </div>
          </div>
        </ConfirmationModal>
      ) : null}
    </>
  );
}
