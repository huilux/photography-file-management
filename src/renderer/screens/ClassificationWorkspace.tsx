import { isIncompleteScanWarning } from '../../shared/scan-warnings';
import { requestDirectoryListing } from '../lib/directory-request';
import { createClassificationDraft, revalidateClassificationDraft, type ClassificationDraft } from '../lib/classification-draft';
import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import type { CaptureTime } from '../../shared/capture-time';
import { usePreparationTask } from '../lib/usePreparationTask';
import { PreparationStatus } from '../components/PreparationStatus';
import { useClassificationViewport } from '../lib/useClassificationViewport';
import { TaskReportAction } from '../components/TaskReportDialog';
import { ClassificationPurposeEditor, type PurposeEditorDraft } from '../components/ClassificationPurposeEditor';
import { WorkflowStepper, type WorkflowStep } from '../components/WorkflowStepper';
import { classificationExcludedExtensions, DEFAULT_PURPOSE_CONFIG, PURPOSE_LABELS, createClassificationPurposeResolver } from '../../shared/classification-purpose';
import type { ClassificationExclusion, ClassificationPurpose, TimeLapseGroup } from '../../shared/contracts';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileInput,
  FolderInput,
  FolderPlus,
  Link2,
  Minus,
  PackageCheck,
  PanelLeft,
  PanelRight,
  Paperclip,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type {
  AppPreferences,
  ClassificationFileSortField,
  ClassificationExecutionResult,
  ClassificationPlan,
  ClassificationProgress,
  ClassificationRule,
  ExtensionCount,
  ScanWarning,
  SourceFolderNode,
  SortDirection,
  UndoSummary,
  RecoverySummary,
} from '../../shared/contracts';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import { PaginatedList } from '../components/PaginatedList';
import { ConfirmationHint, ConfirmationModal } from '../components/ConfirmationModal';
import { errorMessage, formatDate } from '../lib/format';
import { DEFAULT_CLASSIFICATION_RULES, suggestClassificationRules } from '../../shared/classification-rules';
import { readClassificationViewOptions, rememberClassificationViewOption } from '../lib/classification-view-options';

function makeId(): string {
  return crypto.randomUUID();
}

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
    <span className="source-folder-row__check-mark" aria-hidden="true">{partial ? <Minus size={10} strokeWidth={2.6} /> : <Check size={10} strokeWidth={2.6} />}</span>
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
            <small className="source-folder-row__count" title={`本层 ${node.fileCount} 个文件，不含子目录文件`} aria-label={`本层 ${node.fileCount} 个文件`}><strong>{node.fileCount.toLocaleString()}</strong></small>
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

const classificationSteps: readonly WorkflowStep[] = [
  { label: '选择目录', description: '确定素材范围' },
  { label: '归类规则', description: '设置目标路径' },
  { label: '检查计划', description: '核对移动明细' },
  { label: '执行结果', description: '查看结果与撤销' },
];

function RuleEditor({
  rule,
  available,
  claimedByOthers,
  onChange,
  onRemove,
}: {
  rule: ClassificationRule;
  available: ExtensionCount[];
  claimedByOthers: Set<string>;
  onChange: (rule: ClassificationRule) => void;
  onRemove: () => void;
}) {
  return (
    <article className="rule-card">
      <div className="rule-card__folder">
        <FolderInput size={18} />
        <label className="field">
          <span>目标目录路径</span>
          <input
            value={rule.folderName}
            onChange={(event) => onChange({ ...rule, folderName: event.target.value })}
            placeholder="例如：JPG 或 Photo/JPG"
          />
        </label>
      </div>
      <div className="rule-card__extensions">
        <div className="rule-card__extensions-heading"><span className="field-label">文件后缀</span><small>已选 {rule.extensions.length} 种 · {available.filter((item) => rule.extensions.includes(item.extension)).reduce((total, item) => total + item.count, 0).toLocaleString()} 个文件</small></div>
        <div className="extension-checks">
          {available.map((item) => {
            const selected = rule.extensions.includes(item.extension);
            const disabled = !selected && claimedByOthers.has(item.extension);
            return (
              <label
                key={item.extension}
                className={`${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                title={disabled ? '该后缀已经由其他规则使用' : undefined}
              >
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={disabled}
                  onChange={() =>
                    onChange({
                      ...rule,
                      extensions: selected
                        ? rule.extensions.filter((extension) => extension !== item.extension)
                        : [...rule.extensions, item.extension],
                    })
                  }
                />
                <strong>{item.extension}</strong>
                <span>{item.count}</span>
              </label>
            );
          })}
        </div>
      </div>
      <div className="rule-card__actions"><IconButton label="删除这条规则" onClick={onRemove}><Trash2 size={17} /></IconButton></div>
    </article>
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
          <div className="confirmation-dialog__mark"><FolderInput size={25} /></div>
          <span className="eyebrow">最终确认</span>
          <h2 id="classification-confirm-title">把素材移动到归类文件夹</h2>
          <p>
            这一步执行的是移动，不是复制或备份。开始前会重新检查每个来源、目标和文件身份。
          </p>
          <ConfirmationHint />
          <dl>
            <div><dt>素材目录</dt><dd>{plan.root}</dd></div>
            <div><dt>来源</dt><dd>{plan.sourceFolders.length + (plan.includeRootFiles === false ? 0 : 1)} 处（{plan.includeRootFiles === false ? '不含' : '含'}素材目录第一层）</dd></div>
            <div><dt>创建文件夹</dt><dd>{plan.summary.foldersToCreate}</dd></div>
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
  const [suggestionMessage, setSuggestionMessage] = useState('');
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
  const [executionOperation, setExecutionOperation] = useState<'classify' | 'undo'>('classify');
  useEffect(() => { onExecutionStateChange?.(executing); }, [executing, onExecutionStateChange]);
  useEffect(() => () => onExecutionStateChange?.(false), [onExecutionStateChange]);
  const [stoppingClassification, setStoppingClassification] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [undoConfirming, setUndoConfirming] = useState(false);
  const [discardingUndo, setDiscardingUndo] = useState(false);
  const [error, setError] = useState('');
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const overviewRef = useRef<HTMLElement | null>(null);
  const [showFolders, setShowFolders] = useState(true);
  const [showPurpose, setShowPurpose] = useState(true);
  const supportsViewPreferencesRef = useRef(true);
  useClassificationViewport(workbenchRef, step === 1 && !!root && !detecting && !executing);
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
      setSuggestionMessage('');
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

  function addRule() {
    setRules((current) => [
      ...current,
      { id: makeId(), folderName: '', extensions: [] },
    ]);
  }

  function addSuggestedRules() {
    if (!suggestions.length) {
      setSuggestionMessage('当前素材没有匹配的默认规则，请添加规则或在设置中配置对应后缀。');
      return;
    }
    const additions = suggestions.map((rule) => ({ ...rule, id: makeId() }));
    setRules((existing) => [...existing, ...additions]);
    setSuggestionMessage('已按设置中的默认规则补充未分配的后缀，可继续修改本次规则。');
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

  async function execute() {
    if (!plan) return;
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
      if (result.status === 'completed' || result.status === 'rolled-back') {
        setStep(4);
      } else {
        setError([result.message, ...result.issues.map((item) => item.message)].join('；'));
        if (onRecoveryChange) {
          const recovery = await window.photography.getRecoverySummary();
          onRecoveryChange(recovery);
          if (recovery.required) return;
        }
      }
      const generation = ++undoSummaryGeneration.current;
      const summary = await window.photography.getUndoSummary();
      if (generation === undoSummaryGeneration.current) setUndo(summary);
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
      const generation = ++undoSummaryGeneration.current;
      const summary = await window.photography.getUndoSummary();
      if (generation === undoSummaryGeneration.current) setUndo(summary);
      setStep(4);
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
  const available = sourceSummary.categories[0].extensions.filter((item) => item.extension !== '（无后缀）');
  const assignedExtensions = new Set(rules.flatMap((rule) => rule.extensions));
  const unassigned = available.filter((item) => !assignedExtensions.has(item.extension));
  const suggestions = step === 2 ? suggestClassificationRules(unassigned, preferences.classification?.defaultRules ?? DEFAULT_CLASSIFICATION_RULES) : [];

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

  const claimedByRule = useMemo(
    () => new Map(rules.map((rule) => [rule.id, new Set(rules.filter((item) => item.id !== rule.id).flatMap((item) => item.extensions))])),
    [rules],
  );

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
    return <button type="button" className="purpose-badge" aria-label={`编辑 ${folderPath === root ? '素材目录' : folderPath.split('/').at(-1)} 的用途`} aria-pressed={activeFolder === folderPath} title={`${description.join('；')}；${role.reason}；点击编辑用途与文件`} onClick={() => setActiveFolder(folderPath)}>
      <span className={`purpose-badge__tag purpose-badge--${role.purpose}`}>{label}</span>
      {[...overrides.entries()].map(([key, item]) => <span key={key} className={`purpose-badge__tag purpose-badge--${item.purpose}`}>单独 {item.label} · {item.count}</span>)}
    </button>;
  }

  const orderedIssues = useMemo(() => [...(plan?.issues ?? [])].sort((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking')), [plan?.issues]);
  const orderedMoves = useMemo(() => {
    const groups = new Map<string, ClassificationPlan['moves']>();
    for (const move of plan?.moves ?? []) {
      const key = `${move.purposeLabel ?? '普通素材'} · ${move.targetFolder}`;
      const existing = groups.get(key);
      if (existing) existing.push(move); else groups.set(key, [move]);
    }
    const numberedGroups = new Set(timeLapseGroups.filter(group => group.sequenceNaming).map(group => group.id));
    for (const moves of groups.values()) {
      if (moves.some((move) => move.timeLapseGroupId && numberedGroups.has(move.timeLapseGroupId))) {
        moves.sort((a, b) => extensionCollator.compare(a.target, b.target));
      }
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, moves]) => moves);
  }, [plan, timeLapseGroups]);

  if (executing) {
    const total = progress?.total ?? (executionOperation === 'undo' ? undo.moveCount : plan?.moves.length) ?? 0;
    const phase = progress?.phase;
    const label = phase === 'rolling-back' ? '正在回滚' : phase === 'finalizing' ? '正在保存安全记录'
      : phase === 'validating' ? '正在重新校验文件' : executionOperation === 'undo' ? '正在撤销归类' : '正在移动文件';
    return <>
      <WorkflowStepper steps={classificationSteps} currentStep={4} label="导入归类步骤" />
      <section className="classification-stage" aria-label="归类执行状态">
        <h2>{executionOperation === 'undo' ? '撤销归类' : '执行归类'}</h2>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <div className="execution-progress">
          <div><Spinner label={label} /><strong>{progress?.completed ?? 0} / {total}</strong></div>
          <progress aria-label={executionOperation === 'undo' ? '撤销归类进度' : '素材归类进度'} value={progress?.completed ?? 0} max={total || 1} />
          {progress?.source ? <code>来源：{progress.source}</code> : null}
          {progress?.target ? <code>目标：{progress.target}</code> : null}
          <Button tone="danger" disabled={stoppingClassification || phase === 'finalizing' || phase === 'rolling-back'} onClick={() => void stopAndRollback()}>
            {phase === 'finalizing' ? '正在完成安全收尾' : phase === 'rolling-back' ? '正在回滚' : stoppingClassification ? '正在停止并回滚' : '停止并回滚'}
          </Button>
        </div>
      </section>
    </>;
  }

  return (
    <>
      <WorkflowStepper steps={classificationSteps} currentStep={step} label="导入归类步骤" />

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
      {draftNotice ? <Notice>{draftNotice}</Notice> : null}

      {step === 1 ? (
        <div className="classification-stage classification-source">
          {root || detecting ? (
            <PathPicker label="素材目录" path={root} onChoose={() => void chooseRoot()} />
          ) : null}
          {detecting ? (
            <div className="classification-detecting"><PreparationStatus label={restoringDraft ? '核对归类草稿目录与文件' : '来源结构预扫描'} progress={sourcePreparation.progress} onCancel={() => {
              rootScanGeneration.current += 1; setDetecting(false); cancelDraftReads();
              void sourcePreparation.cancel().catch(cause => setError(errorMessage(cause)));
            }} /></div>
          ) : root && sourceReady ? (
            <>
              <div ref={workbenchRef} className="classification-purpose-layout"
                data-folders={showFolders} data-purpose={showPurpose} tabIndex={-1}>
              <div className="source-selection" id="classification-source-folders">
                <div className="source-selection__root">
                  <FolderInput size={18} />
                  <div><strong>参与归类的目录</strong><small>勾选纳入 · 点击名称查看</small></div>
                </div>
                <div className="source-selection__tree">
                  <div className="source-selection__tree-head">
                    <span className="source-selection__scope-count">{includeRootFiles ? '已选目录第一层 · ' : ''}已选 {selectedFolders.size} 个子目录</span>
                    {folderTree.length > 0 ? <div>
                      <Button tone="quiet" onClick={selectAllFolders}>全选子文件夹</Button>
                      <Button tone="quiet" onClick={clearFolders}>清空</Button>
                    </div> : null}
                  </div>
                  <div className="source-selection__columns" aria-hidden="true"><span>目录</span><span>本层文件（含附属）</span></div>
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
                        <small className="source-folder-row__count" title="仅目录第一层的文件，不含子目录文件" aria-label={`本层 ${rootExtensions.reduce((total, item) => total + item.count, 0)} 个文件`}><strong>{rootExtensions.reduce((total, item) => total + item.count, 0).toLocaleString()}</strong></small>
                      </div>
                    </li>}
                  />
                </div>
              </div>
              <ClassificationPurposeEditor purposeResolver={purposeResolver} session={{ value: draft.purposeEditor?.directory === activeFolder ? draft.purposeEditor.form : null, set: setPurposeEditor }} key={activeFolder} root={root} directory={activeFolder || root} selectedFolders={selectedFolders}
                includeRootFiles={includeRootFiles} exclusions={exclusions}
                initialSortField={fileSortField} initialSortDirection={fileSortDirection} initialTimeLapseLayout={timeLapseLayout}
                captureTimeCache={captureTimeCache ?? localCaptureTimeCache.current}
                onSortFieldChange={(value) => { setFileSortField(value); rememberClassificationOption({ fileSortField: value }); }}
                onSortDirectionChange={(value) => { setFileSortDirection(value); rememberClassificationOption({ fileSortDirection: value }); }}
                onTimeLapseLayoutChange={(value) => { setTimeLapseLayout(value); rememberClassificationOption({ timeLapseLayout: value }); }}
                sidecarExtensions={preferences.sidecarExtensions} assignments={assignments} groups={timeLapseGroups} config={purposeConfig}
                onAssignments={setAssignments} onGroups={setTimeLapseGroups} />
              </div>
              <section ref={overviewRef} className="source-purpose-summary" aria-label="已选来源用途统计" tabIndex={-1}>
                <header>
                  <strong>已选素材概览</strong>
                  <small>数量不含附属文件，实际移动以计划为准</small>
                  <Button tone="quiet" onClick={() => {
                    workbenchRef.current?.focus({ preventScroll: true });
                    workbenchRef.current?.scrollIntoView?.({ block: 'start' });
                  }}>返回素材选择</Button>
                </header>
                <div className="source-purpose-summary__grid">
                  {sourceSummary.categories.map(({ purpose, count, extensions }) => <div key={purpose} className={`source-purpose-summary__card source-purpose-summary__card--${purpose}`} aria-label={`${PURPOSE_LABELS[purpose]}统计`}>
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
              <Notice>
                勾选父文件夹会包含全部子目录，可再取消个别子目录。目录第一层可单独取消；排除后缀的文件保持原位，隐藏文件与符号链接会跳过。
              </Notice>
              <div className="stage-actions classification-source-actions">
                <Button tone="quiet" aria-expanded={showFolders} aria-controls="classification-source-folders"
                  onClick={() => setShowFolders(!showFolders)}>
                  <PanelLeft size={16} />{showFolders ? '收起目录' : '展开目录'}
                </Button>
                <Button tone="quiet" aria-expanded={showPurpose} aria-controls="classification-purpose-controls"
                  onClick={() => setShowPurpose(!showPurpose)}>
                  <PanelRight size={16} />{showPurpose ? '收起用途' : '展开用途'}
                </Button>
                <Button tone="quiet" onClick={() => {
                  overviewRef.current?.focus({ preventScroll: true });
                  overviewRef.current?.scrollIntoView?.({ block: 'start' });
                }}>查看概览 · {sourceSummary.categories.reduce((sum, item) => sum + item.count, 0)} 个文件</Button>
                <Button tone="primary" disabled={(!includeRootFiles || rootExtensions.length === 0) && selectedFolders.size === 0} onClick={() => setStep(2)}>
                  配置归类规则<ArrowRight size={17} />
                </Button>
              </div>
            </>
          ) : (
            <EmptyState
              icon={<FileInput />}
              title={root ? '归类草稿尚未完成目录核对' : '选择需要归类的素材目录'}
              action={root ? <Button tone="primary" onClick={() => void loadRoot(root, draft)}>重新核对草稿目录</Button>
                : <Button tone="primary" onClick={() => void chooseRoot()}><FolderInput size={17} />选择素材目录</Button>}
            >
              先检查本地素材和用途。确认后在同一文件系统内移动文件，不会生成备份。
            </EmptyState>
          )}
        </div>
      ) : null}

      {step === 2 && planning ? (
        <div className="classification-stage classification-detecting"><PreparationStatus label="生成移动计划" progress={planPreparation.progress} onCancel={() => {
          planGeneration.current += 1; setPlanning(false);
          void planPreparation.cancel().catch(cause => setError(errorMessage(cause)));
        }} /></div>
      ) : step === 2 ? (
        <div className="classification-stage classification-rules-stage">
          <div className="stage-heading">
            <div>
              <span className="eyebrow">归类规则</span>
              <h2>设置素材归入的目录</h2>
              <p>目标路径相对于素材目录，用 / 分隔层级，例如 Photo/JPG。每个后缀只归入一个目录，默认规则可在设置中配置。</p>
            </div>
            <div>
              {rules.length === 0 || suggestions.length > 0 ? (
                <Button onClick={addSuggestedRules}>{rules.length ? '补充未分配的默认规则' : '生成可编辑的建议'}</Button>
              ) : null}
              <Button tone="secondary" onClick={addRule}><Plus size={16} />添加规则</Button>
            </div>
          </div>
          <div className="classification-rule-scope">
            <p>规则只处理普通素材。延时组归入 <code>{purposeConfig.timeLapseTarget}</code>，代理归入 <code>{purposeConfig.proxyTarget}</code>。</p>
            <p aria-live="polite">{unassigned.length ? <>未分配的后缀将保持原位：<strong>{unassigned.map(item => `${item.extension} × ${item.count}`).join('、')}</strong></>
              : available.length ? '本次可选的普通素材后缀已全部分配。' : '没有可分配的普通素材后缀，可直接检查移动计划。'}</p>
          </div>
          {suggestionMessage ? <Notice>{suggestionMessage}</Notice> : null}
          {rules.length === 0 ? (
            <EmptyState icon={<FolderPlus />} title="还没有归类规则">
              添加规则后，输入文件夹名称并勾选要归入其中的后缀。未选中的文件会保持原位。
            </EmptyState>
          ) : (
            <div className="rule-list" aria-label="普通素材归类规则">
              {rules.map((rule) => (
                <RuleEditor
                  key={rule.id}
                  rule={rule}
                  available={available}
                  claimedByOthers={claimedByRule.get(rule.id) ?? new Set()}
                  onChange={(next) => setRules((current) => current.map((item) => item.id === rule.id ? next : item))}
                  onRemove={() => setRules((current) => current.filter((item) => item.id !== rule.id))}
                />
              ))}
            </div>
          )}
          <label className="classification-cleanup-option">
            <input type="checkbox" checked={keepEmptySourceFolders} onChange={(event) => setKeepEmptySourceFolders(event.target.checked)} />
            <span><strong>归类后保留空的来源文件夹</strong><small>取消后，仅清理本次勾选且已为空的来源目录；撤销会恢复目录结构。</small></span>
          </label>
          <div className="stage-actions stage-actions--split">
            <Button tone="quiet" onClick={() => setStep(1)}><ArrowLeft size={17} />返回选择目录</Button>
            <Button
              tone="primary"
              disabled={planning}
              onClick={() => void buildPlan()}
            >
              {planning ? <Spinner label="生成移动计划" /> : <>检查移动计划<ArrowRight size={17} /></>}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 && plan ? (
        <div className="classification-stage plan-stage">
          <header className={`plan-verdict ${plan.summary.blocking ? 'plan-verdict--blocking' : plan.issues.length ? 'plan-verdict--warning' : 'plan-verdict--ready'}`}>
            {plan.summary.blocking ? <CircleAlert size={24} /> : plan.issues.length ? <AlertTriangle size={24} /> : <ShieldCheck size={24} />}
            <div><h2>{plan.summary.blocking ? `有 ${plan.summary.blocking} 项问题需要处理` : plan.issues.length ? '请先核对提醒与移动明细' : '计划检查完成，请核对移动明细'}</h2><p>{plan.summary.blocking ? '解决下方阻止项后，才能开始归类。当前文件尚未移动。' : '当前文件尚未移动，确认来源与目标后再开始归类。'}</p></div>
          </header>
          <nav className="plan-navigation" aria-label="计划内容定位">
            {plan.issues.length ? <Button tone="quiet" onClick={() => document.getElementById('classification-plan-issues')?.scrollIntoView({ block: 'start' })}>查看问题 · {plan.issues.length}</Button> : null}
            <Button tone="quiet" onClick={() => document.getElementById('classification-plan-moves')?.scrollIntoView({ block: 'start' })}>移动明细 · {plan.moves.length}</Button>
            {plan.staying.length ? <Button tone="quiet" onClick={() => { const section = document.getElementById('classification-plan-staying') as HTMLDetailsElement | null; if (section) { section.open = true; section.scrollIntoView({ block: 'start' }); } }}>保持原位 · {plan.staying.length}</Button> : null}
          </nav>
          <p className="classification-plan-policy">目录第一层：{plan.includeRootFiles === false ? '未勾选，不参与' : '参与归类'}；后缀排除：{plan.exclusions?.length ? plan.exclusions.map((item) => `${item.path.slice(root.length + 1) || '整个素材目录'} → ${item.extensions.join('、')}`).join('；') : '无'}</p>
          {plan.moves.some((move) => move.timeLapseGroupId && timeLapseGroups.some((group) => group.id === move.timeLapseGroupId && group.sequenceNaming))
            ? <Notice>延时连续编号已开启。请逐项核对相机目录的先后顺序和原名 → 新名；归类会移动并重命名本地文件，完成后可撤销。</Notice> : null}
          <p className="classification-plan-policy">空来源文件夹：{plan.keepEmptySourceFolders === false ? '归类成功后清理，撤销时恢复' : '保留'}</p>
          <div className="plan-summary">
            <div><span>创建文件夹</span><strong>{plan.summary.foldersToCreate}</strong></div>
            <div className="plan-summary__moving"><span>素材移动</span><strong>{plan.summary.mediaMoves}</strong></div>
            <div><span>附属跟随</span><strong>{plan.summary.sidecarMoves}</strong></div>
            <div className="plan-summary__staying"><span>保持原位</span><strong>{plan.summary.staying}</strong></div>
            <div className={plan.summary.blocking ? 'has-blocking' : ''}><span>阻止项</span><strong>{plan.summary.blocking}</strong></div>
          </div>

          {plan.issues.length ? <section id="classification-plan-issues" className="plan-issues" aria-label="计划问题"><h3>需要处理与核对</h3>
          <PaginatedList items={orderedIssues} label="归类计划问题">{issues => issues.map((item) => (
            <div key={item.id} className={`plan-issue plan-issue--${item.severity}`}>
              {item.severity === 'blocking' ? <CircleAlert size={18} /> : <AlertTriangle size={18} />}
              <div>
                <span className="plan-issue__severity">{item.severity === 'blocking' ? '阻止执行' : '需要留意'}</span><strong>{item.message}</strong>
                {item.path ? <code>{item.path}</code> : null}
                {item.code === 'ambiguous-sidecar' && item.path && item.candidates ? (
                  <div className="sidecar-resolution">
                    <span>选择主体素材：</span>
                    {item.candidates.map((candidate) => (
                      <Button key={candidate} tone="quiet" onClick={() => void resolveSidecar(item.path!, candidate)}>
                        <Link2 size={14} />{candidate.split('/').at(-1)}
                      </Button>
                    ))}
                    <Button tone="quiet" onClick={() => void resolveSidecar(item.path!, null)}>
                      不是附属文件，保持原位
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          ))}</PaginatedList>
          </section> : null}
          <div className="plan-purpose-summary" aria-label="按用途汇总（含附属文件）">
            {(['ordinary', 'timelapse', 'proxy'] as const).map((purpose) => <div key={purpose} className={`plan-purpose--${purpose}`}><span>{PURPOSE_LABELS[purpose]}</span><strong>{plan.moves.filter((move) => (move.purpose ?? 'ordinary') === purpose).length} 个文件</strong></div>)}
            <div className="plan-purpose--skip"><span>保持原位</span><strong>{plan.staying.length} 个文件</strong></div>
          </div>
          {plan.sourceFolders.length > 0 ? (
            <details className="plan-sources">
              <summary>
                <ChevronDown size={16} />
                <FolderInput size={17} />
                <strong>来源文件夹</strong>
                <span>{plan.sourceFolders.length} 处</span>
              </summary>
              <div>
                <PaginatedList items={plan.sourceFolders} label="归类来源目录">{folders => folders.map((folder) => (
                  <div className="plan-file" key={folder}><FolderInput size={14} /><span>{folder}</span></div>
                ))}</PaginatedList>
              </div>
            </details>
          ) : null}



          <div className="plan-tree" id="classification-plan-moves"><h3 className="plan-section-title">移动明细 <small>按用途与目标目录分组 · 路径相对于素材目录</small></h3>
            <PaginatedList items={orderedMoves} label="归类移动明细">{visible => {
              const groups = new Map<string, ClassificationPlan['moves']>();
              for (const move of visible) {
                const key = `${move.purposeLabel ?? '普通素材'} · ${move.targetFolder}`;
                const group = groups.get(key);
                if (group) group.push(move); else groups.set(key, [move]);
              }
              return [...groups].map(([folder, moves]) => (
              <details key={folder} open className={`plan-move-group plan-purpose--${moves[0]?.purpose ?? 'ordinary'}`}>
                <summary>
                  <ChevronDown size={16} />
                  <FolderPlus size={17} />
                  <strong><span className="plan-group-purpose">{moves[0]?.purposeLabel ?? '普通素材'}</span><span className="plan-group-target">{moves[0]?.targetFolder.slice(root.length + 1)}</span></strong>
                  <span>{orderedMoves.length > 100 ? '本页 ' : ''}{moves.length} 个文件</span>
                </summary>
                <div>
                  {moves.map((move) => (
                    <div className={`plan-transfer plan-transfer--${move.kind}`} key={move.id}>
                      <div className="plan-transfer__source"><span className="plan-transfer__label">{move.kind === 'sidecar' ? <Paperclip size={14} /> : <FileInput size={14} />}来源{move.kind === 'sidecar' ? ' · 附属文件' : ''}</span><code title={move.source}>{move.source.slice(root.length + 1)}</code><small>{move.kind === 'sidecar' ? `跟随 ${move.follows?.split('/').at(-1)}` : move.purposeReason ?? '普通后缀规则'}</small></div>
                      <ArrowRight size={16} className="plan-transfer__arrow" aria-hidden="true" />
                      <div className="plan-transfer__target"><span className="plan-transfer__label">目标</span><code title={move.target}>{move.target.slice(root.length + 1)}</code></div>
                    </div>
                  ))}
                </div>
              </details>
            )); }}</PaginatedList>
            {plan.staying.length > 0 ? (
              <details id="classification-plan-staying" className="plan-staying">
                <summary>
                  <ChevronDown size={16} />
                  <RotateCcw size={17} />
                  <strong>保持原位</strong>
                  <span>{plan.staying.length} 个文件</span>
                </summary>
                <div>
                  <PaginatedList items={plan.staying} label="归类保持原位">{files => files.map((file) => (
                    <div className="plan-file" key={file}><RotateCcw size={14} /><span>{file.split('/').at(-1)}</span><code>{file}</code></div>
                  ))}</PaginatedList>
                </div>
              </details>
            ) : null}
          </div>

          <div className="stage-actions stage-actions--split">
              <Button tone="quiet" onClick={() => setStep(2)}><ArrowLeft size={17} />返回修改规则</Button>
              <Button tone="primary" disabled={plan.summary.blocking > 0} onClick={() => setConfirming(true)}>
                <ShieldCheck size={17} />
                确认并开始归类
              </Button>
          </div>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="classification-stage execution-result">
          <div className={`execution-result__mark ${execution?.status === 'completed' ? 'is-success' : ''}`}>
            {execution?.status === 'completed' ? <PackageCheck size={34} /> : <RotateCcw size={34} />}
          </div>
          <span className="eyebrow">执行结果</span>
          <h2>{execution?.message ?? '操作完成'}</h2>
          <TaskReportAction reportId={execution?.reportId} reportError={execution?.reportError} />
          {execution?.issues.map((item) => <Notice key={item.id} tone="warning">{item.message}{item.path ? `：${item.path}` : ''}</Notice>)}
          <p>
            {execution?.status === 'completed'
              ? `已移动 ${execution.moved} 个文件，恢复日志已安全关闭。`
              : '所有已经开始的移动均按相反顺序处理；请根据上方结果确认磁盘状态。'}
          </p>
          {undo.available ? (
            <Button tone="secondary" onClick={() => setUndoConfirming(true)}>
              <Undo2 size={17} />撤销本次归类
            </Button>
          ) : null}
          <Button
            tone="primary"
            onClick={() => {
              setStep(1);
              setPlan(null);
              setExecution(null);
              setProgress(null);
              if (root) void loadRoot(root);
            }}
          >
            归类另一批素材
          </Button>
        </div>
      ) : null}

      {confirming && plan ? (
        <ConfirmationDialog plan={plan} onCancel={() => setConfirming(false)} onConfirm={() => void execute()} />
      ) : null}

      {undoConfirming ? (
        <ConfirmationModal labelledBy="classification-undo-title" onCancel={() => setUndoConfirming(false)}>
          <div className="confirmation-dialog">
            <div className="confirmation-dialog__mark"><Undo2 size={25} /></div>
            <span className="eyebrow">撤销计划</span>
            <h2 id="classification-undo-title">把最近一次归类的文件移回原位</h2>
            <p>
              将重新检查 {undo.moveCount ?? 0} 个文件的当前位置、原位置和身份；遇到占用或变化时不会覆盖。
            </p>
            <dl><div><dt>素材目录</dt><dd>{undo.root}</dd></div><div><dt>归类完成时间</dt><dd>{formatDate(undo.completedAt)}</dd></div></dl>
            <ConfirmationHint />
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
