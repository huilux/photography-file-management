import { useBrowserPanels } from '../lib/use-browser-panels';
import { useSelectionShortcuts, type MediaView } from '../components/MediaTools';
import { rememberImportSelection, restoreImportSelection, type ImportDraft } from '../lib/import-draft';
import { usePreparationTask } from '../lib/usePreparationTask';
import { PreparationStatus } from '../components/PreparationStatus';
import { ArrowRight, ChevronUp, PencilLine } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  ExtensionCount,
  ImportExecutionResult,
  ImportIssue,
  ImportPlan,
  ImportProgress,
  ImportRecoverySummary,
  ImportScanEvent,
  ImportSourceFile,
  ImportSourceFolderNode,
  ImportVerificationMode,
} from '../../shared/contracts';
import { ImportExecutionStep } from '../components/import/ImportExecutionStep';
import { CopyRoute } from '../components/import/CopyRoute';
import { ImportPathStep } from '../components/import/ImportPathStep';
import { ImportPlanStep } from '../components/import/ImportPlanStep';
import { ImportSelectionStep } from '../components/import/ImportSelectionStep';
import { Button, Notice } from '../components/Ui';
import { errorMessage, formatBytes } from '../lib/format';

export type ImportWorkspacePhase =
  | 'paths'
  | 'scanning'
  | 'selection'
  | 'planning'
  | 'plan'
  | 'executing'
  | 'result';

interface ImportWorkspaceState {
  phase: ImportWorkspacePhase;
  scanId: string | null;
  filesById: Map<string, ImportSourceFile>;
  scannedFiles: number;
  scannedBytes: number;
  currentPath?: string;
  folders: ImportSourceFolderNode[];
  extensions: ExtensionCount[];
  issues: ImportIssue[];
  error: string;
  errorTitle?: string;
}

type ImportWorkspaceAction =
  | { type: 'scan-started'; scanId: string }
  | { type: 'scan-event'; event: ImportScanEvent }
  | { type: 'phase'; phase: ImportWorkspacePhase }
  | { type: 'reset-scope' }
  | { type: 'error'; message: string; phase?: ImportWorkspacePhase }
  | { type: 'notice-error'; message: string; title: string };

const initialState: ImportWorkspaceState = {
  phase: 'paths',
  scanId: null,
  filesById: new Map(),
  scannedFiles: 0,
  scannedBytes: 0,
  folders: [],
  extensions: [],
  issues: [],
  error: '',
};

function workspaceReducer(
  state: ImportWorkspaceState,
  action: ImportWorkspaceAction,
): ImportWorkspaceState {
  if (action.type === 'scan-started') {
    return {
      ...initialState,
      phase: 'scanning',
      scanId: action.scanId,
    };
  }
  if (action.type === 'phase') return { ...state, phase: action.phase, error: '', errorTitle: undefined };
  if (action.type === 'reset-scope') return { ...initialState };
  if (action.type === 'error') return { ...state, phase: action.phase ?? 'paths', error: action.message, errorTitle: undefined };
  if (action.type === 'notice-error') return { ...state, error: action.message, errorTitle: action.title };

  const event = action.event;
  if (event.scanId !== state.scanId) return state;
  if (event.type === 'progress') {
    const filesById = new Map(state.filesById);
    for (const file of event.files) filesById.set(file.id, file);
    return {
      ...state,
      filesById,
      scannedFiles: event.scannedFiles,
      scannedBytes: event.scannedBytes,
      currentPath: event.currentPath,
    };
  }
  if (event.type === 'complete') {
    return {
      ...state,
      phase: 'selection',
      folders: event.folders,
      extensions: event.extensions,
      issues: event.issues,
      scannedFiles: event.summary.files,
      scannedBytes: event.summary.bytes,
      currentPath: undefined,
    };
  }
  if (event.type === 'failed') {
    return { ...state, phase: 'paths', error: event.issue.message };
  }
  return { ...initialState };
}

export function ImportWorkspace({
  session,
  preferences,
  setPreferences,
  onOpenClassification,
  onExecutionStateChange,
  onImportRecoveryChange,
}: {
  session?: RefObject<ImportDraft | null>;
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
  onOpenClassification: (destinationRoot: string) => void;
  onExecutionStateChange: (executing: boolean) => void;
  onImportRecoveryChange: (summary: ImportRecoverySummary) => void;
}) {
  const preparation = usePreparationTask();
  const [state, dispatch] = useReducer(workspaceReducer, initialState);
  const [initialDraft] = useState(() => session?.current);
  const pendingReview = useRef(initialDraft?.review);
  const [removedCount, setRemovedCount] = useState(0);
  const [sourceRoot, setSourceRoot] = useState(initialDraft?.sourceRoot ?? '');
  const [destinationRoot, setDestinationRoot] = useState(initialDraft?.destinationRoot ?? '');
  const [includeHidden, setIncludeHidden] = useState(initialDraft?.includeHidden ?? preferences.importer.includeHidden);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [verification, setVerification] = useState<ImportVerificationMode>(initialDraft?.verification ?? 'size');
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<ImportExecutionResult | null>(null);
  const [recoverySummary, setRecoverySummary] = useState<ImportRecoverySummary | null>(null);
  const [stopping, setStopping] = useState(false);
  const [pathsExpanded, setPathsExpanded] = useState(false);
  const pathToggleRef = useRef<HTMLButtonElement>(null);
  const restorePathFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restorePathFocus.current) return;
    restorePathFocus.current = false;
    pathToggleRef.current?.focus({ preventScroll: true });
  }, [pathsExpanded]);
  const panels = useBrowserPanels(sourceRoot, state.phase === 'selection', initialDraft ?? undefined);
  const [mode, setMode] = useState<MediaView>('grid');
  const [density, setDensity] = useState(initialDraft?.density ?? 172);
  useSelectionShortcuts(state.phase === 'selection', panels, setMode);
  const activeScanIdRef = useRef<string | null>(null);
  const scanStartGeneration = useRef(0);
  const planRequestRef = useRef(0);
  const scanningRef = useRef(false);
  const scannedBeforeRef = useRef(Boolean(initialDraft?.review));

  // Reconcile a returned selection only after the final event, including
  // files that arrived in the same batch of React updates as completion.
  useLayoutEffect(() => {
    if (!session) return;
    const reviewing = state.phase === 'selection' || state.phase === 'planning' || state.phase === 'plan';
    const pending = pendingReview.current;
    if (pending && state.phase === 'selection') {
      pendingReview.current = undefined;
      const kept = restoreImportSelection(pending, state.filesById);
      setSelected(kept);
      setRemovedCount(pending.size - kept.size);
      return;
    }
    session.current = {
      sourceRoot, destinationRoot, includeHidden, verification, density,
      folderTreeWidth: panels.treeSize, inspectorWidth: panels.inspectorSize,
      review: reviewing ? rememberImportSelection(state.filesById, selected) : pending,
    };
  }, [session, sourceRoot, destinationRoot, includeHidden, verification, density, panels.treeSize, panels.inspectorSize, state.phase, state.filesById, selected]);

  useEffect(() => {
    onExecutionStateChange(false);
    return () => onExecutionStateChange(false);
  }, [onExecutionStateChange]);

  useEffect(() => window.photography.onImportProgress(setProgress), []);

  useEffect(() => {
    const unsubscribe = window.photography.onImportScanEvent((event) => {
      if (event.scanId !== activeScanIdRef.current) return;
      if (event.type === 'complete' || event.type === 'cancelled' || event.type === 'failed') {
        scanningRef.current = false;
      }
      if (event.type === 'cancelled' || event.type === 'failed') pendingReview.current = undefined;
      dispatch({ type: 'scan-event', event });
    });
    return () => {
      scanStartGeneration.current += 1;
      unsubscribe();
      void window.photography.invalidateImportPlan().catch(() => undefined);
      const scanId = activeScanIdRef.current;
      activeScanIdRef.current = null;
      scanningRef.current = false;
      if (scanId) {
        void window.photography.cancelImportScan(scanId).catch(() => undefined);
      }
    };
  }, []);

  // Wait for the active subscription. React development remounts and a
  // rapid switch away must not submit a second scan or revive a stale one.
  useEffect(() => {
    if (!pendingReview.current) return;
    let active = true;
    queueMicrotask(() => { if (active && pendingReview.current) void startScan(true); });
    return () => { active = false; };
  }, []);

  async function persistImporter(patch: Partial<AppPreferences['importer']>) {
    try {
      const saved = await window.photography.updatePreferences({ importer: patch });
      setPreferences((current) => current
        ? { ...current, importer: { ...current.importer, ...patch } }
        : saved);
    } catch (caught) {
      dispatch({ type: 'notice-error', title: '导入设置未保存', message: errorMessage(caught) });
    }
  }

  async function invalidateScope() {
    pendingReview.current = undefined;
    setRemovedCount(0);
    scanStartGeneration.current += 1;
    void preparation.cancel().catch(() => undefined);
    planRequestRef.current += 1;
    const oldScanId = activeScanIdRef.current;
    activeScanIdRef.current = null;
    scanningRef.current = false;
    setSelected(new Set());
    setPlan(null);
    setProgress(null);
    setResult(null);
    setRecoverySummary(null);
    setStopping(false);
    dispatch({ type: 'reset-scope' });
    try {
      await window.photography.invalidateImportPlan();
    } catch (caught) {
      dispatch({ type: 'notice-error', title: '旧导入计划未能清除', message: errorMessage(caught) });
    }
    if (oldScanId) {
      try {
        await window.photography.cancelImportScan(oldScanId);
      } catch (caught) {
        dispatch({ type: 'notice-error', title: '旧扫描未能取消', message: errorMessage(caught) });
      }
    }
  }

  function invalidatePlanOnly() {
    const requestId = ++planRequestRef.current;
    setPlan(null);
    void window.photography.invalidateImportPlan().catch((caught) => {
      if (requestId === planRequestRef.current) {
        dispatch({ type: 'error', phase: 'selection', message: errorMessage(caught) });
      }
    });
  }

  function changeSource(path: string) {
    if (path !== sourceRoot) void invalidateScope();
    setSourceRoot(path);
    void persistImporter({ sourceRoot: path });
  }

  function changeDestination(path: string) {
    if (path !== destinationRoot) void invalidateScope();
    setDestinationRoot(path);
    void persistImporter({ destinationParent: path });
  }

  function changeHidden(next: boolean) {
    setIncludeHidden(next);
    void persistImporter({ includeHidden: next });
    void invalidateScope();
  }

  async function startScan(rechecking = false) {
    if (!sourceRoot || !destinationRoot || scanningRef.current) return;
    if (!rechecking) pendingReview.current = undefined;
    setRemovedCount(0);
    const clearing = activeScanIdRef.current ? invalidateScope() : null;
    const generation = scanStartGeneration.current;
    scanningRef.current = true;
    if (clearing) {
      dispatch({ type: 'phase', phase: 'scanning' });
      await clearing;
      if (generation !== scanStartGeneration.current) return;
    }
    const scanId = crypto.randomUUID();
    activeScanIdRef.current = scanId;
    scannedBeforeRef.current = true;
    setPathsExpanded(false);
    setSelected(new Set());
    dispatch({ type: 'scan-started', scanId });
    try {
      await window.photography.startImportScan({
        scanId,
        sourceRoot,
        destinationRoot,
        includeHidden,
      });
    } catch (caught) {
      if (activeScanIdRef.current !== scanId) return;
      pendingReview.current = undefined;
      activeScanIdRef.current = null;
      scanningRef.current = false;
      dispatch({ type: 'error', message: errorMessage(caught) });
    }
  }

  async function cancelScan() {
    await invalidateScope();
  }

  async function buildPlan() {
    if (!activeScanIdRef.current || selected.size === 0) return;
    const requestId = ++planRequestRef.current;
    const requestedScanId = activeScanIdRef.current;
    const taskId = preparation.start();
    dispatch({ type: 'phase', phase: 'planning' });
    try {
      const next = await window.photography.createImportPlan({
        taskId,
        scanId: requestedScanId,
        destinationRoot,
        selectedFileIds: [...selected],
        verification,
      });
      if (!preparation.isCurrent(taskId) || requestId !== planRequestRef.current || requestedScanId !== activeScanIdRef.current) return;
      setPlan(next);
      dispatch({ type: 'phase', phase: 'plan' });
    } catch (caught) {
      if (!preparation.isCurrent(taskId) || requestId !== planRequestRef.current) return;
      dispatch({ type: 'error', phase: 'selection', message: errorMessage(caught) });
    } finally { preparation.finish(taskId); }
  }

  async function executePlan() {
    if (!plan) return;
    setProgress(null);
    setResult(null);
    setRecoverySummary(null);
    setStopping(false);
    dispatch({ type: 'phase', phase: 'executing' });
    onExecutionStateChange(true);
    let next: ImportExecutionResult;
    try {
      next = await window.photography.executeImport(plan.id);
    } catch (caught) {
      next = {
        status: 'failed',
        copied: 0,
        skipped: plan.summary.skipped,
        failed: 1,
        issues: [],
        message: errorMessage(caught),
        destinationRoot: plan.destinationRoot,
      };
    }
    let nextRecoverySummary: ImportRecoverySummary = { required: false };
    if (next.status === 'stopped' || next.status === 'failed') {
      try {
        nextRecoverySummary = await window.photography.getImportRecoverySummary();
      } catch {
        nextRecoverySummary = {
          required: true,
          sourceRoot: plan.sourceRoot,
          destinationRoot: next.destinationRoot,
          needsAttention: true,
          paths: [],
        };
      }
    }
    setRecoverySummary(nextRecoverySummary);
    onImportRecoveryChange(nextRecoverySummary);
    setResult(next);
    dispatch({ type: 'phase', phase: 'result' });
    onExecutionStateChange(false);
    setStopping(false);
  }

  async function stopImport() {
    if (stopping) return;
    setStopping(true);
    try {
      await window.photography.stopImport();
    } catch (caught) {
      dispatch({ type: 'notice-error', title: '停止导入失败', message: errorMessage(caught) });
      setStopping(false);
    }
  }

  const pathPhase = state.phase === 'scanning'
    ? 'scanning'
    : state.phase === 'selection' || state.phase === 'planning' || state.phase === 'plan'
      ? 'selection'
      : 'paths';
  const canTogglePaths = state.phase === 'selection' || state.phase === 'planning' || state.phase === 'plan';
  const showPaths = state.phase === 'paths' || state.phase === 'scanning' || (canTogglePaths && pathsExpanded);
  const pathToggle = (
    <button ref={pathToggleRef} type="button" className="import-path-toggle" aria-expanded={pathsExpanded}
      onClick={() => {
        restorePathFocus.current = true;
        setPathsExpanded(current => !current);
      }}>
      {pathsExpanded ? <ChevronUp size={15} /> : <PencilLine size={15} />}
      {pathsExpanded ? '收起路径' : '更改路径'}
    </button>
  );
  // The editor and the compact route describe the same two endpoints.
  // During plan review the frozen route always wins over editable preferences.
  const route = showPaths ? null : (
    <CopyRoute source={state.phase === 'plan' && plan ? plan.sourceRoot : sourceRoot}
      destination={state.phase === 'plan' && plan ? plan.destinationRoot : destinationRoot}>
      {pathToggle}
    </CopyRoute>
  );

  return (
    <div className={`import-workspace import-workspace--${state.phase} ${showPaths ? 'has-paths' : ''}`}>
      {showPaths && state.phase !== 'executing' && state.phase !== 'result' ? (
        <ImportPathStep
          tools={canTogglePaths ? pathToggle : null}
          preferences={preferences}
          sourceRoot={sourceRoot}
          destinationRoot={destinationRoot}
          includeHidden={includeHidden}
          phase={pathPhase}
          scannedBefore={scannedBeforeRef.current}
          onSourceChange={changeSource}
          onDestinationChange={changeDestination}
          onHiddenChange={changeHidden}
          onScan={() => void startScan()}
          onCancel={() => void cancelScan()}
        />
      ) : null}

      {state.error ? (
        <Notice tone="danger" title={state.errorTitle ?? (state.phase === 'paths' ? '无法扫描素材来源' : '无法继续素材导入')}>
          {state.error}
        </Notice>
      ) : null}

      {state.phase === 'scanning' ? (
        <div className="import-scan-stage" aria-live="polite">
          <progress aria-label="扫描素材来源" />
          {pendingReview.current && <span>正在重新核对上次挑选的文件</span>}
          <strong>已发现 {state.scannedFiles} 个文件</strong>
          <span>{formatBytes(state.scannedBytes)}</span>
          <code>{state.currentPath || sourceRoot}</code>
        </div>
      ) : null}

      {state.phase === 'selection' && removedCount > 0 && (
        <div className="import-restored" role="status">
          <span>重新核对后，{removedCount} 个文件已变化或不可用，已取消勾选。请核对本次范围。</span>
          <Button tone="quiet" onClick={() => setRemovedCount(0)}>知道了</Button>
        </div>
      )}

      {state.phase === 'selection' ? (
        <ImportSelectionStep
          route={route}
          sourceRoot={sourceRoot}
          destinationRoot={destinationRoot}
          filesById={state.filesById}
          folders={state.folders}
          extensions={state.extensions}
          issues={state.issues}
          selected={selected}
          panels={panels} mode={mode} setMode={setMode} density={density} setDensity={setDensity}
          onSelectedChange={(nextSelected) => {
            setSelected(nextSelected);
            invalidatePlanOnly();
          }}
        >
          <div className="import-plan-launch">
            <div className="import-verification-option">
              <label><input type="checkbox" aria-label="完整内容校验（SHA-256）" checked={verification === 'sha256'} onChange={event => {
                setVerification(event.target.checked ? 'sha256' : 'size'); invalidatePlanOnly();
              }} />完整内容校验（SHA-256）</label>
              <small>{verification === 'sha256' ? '发布前重读并比较来源与副本，耗时更长，可停止。' : '默认核对写入与大小。开启后会重读来源和副本。'}</small>
            </div>
            <Button tone="primary" title={selected.size ? undefined : '请先勾选要复制的文件'} disabled={selected.size === 0} onClick={() => void buildPlan()}>
              检查复制计划<ArrowRight size={17} />
            </Button>
          </div>
        </ImportSelectionStep>
      ) : null}

      {state.phase === 'planning' ? (
        <div className="import-planning">
          {route}
          <PreparationStatus label="复制计划检查" progress={preparation.progress} onCancel={() => {
            planRequestRef.current += 1;
            dispatch({ type: 'phase', phase: 'selection' });
            void preparation.cancel().catch(cause => dispatch({ type: 'error', phase: 'selection', message: errorMessage(cause) }));
            void window.photography.invalidateImportPlan().catch(() => undefined);
          }} />
          <p>核对目标冲突、可写性和磁盘空间。</p>
        </div>
      ) : null}

      {state.phase === 'plan' && plan ? (
        <ImportPlanStep
          filesById={state.filesById}
          route={route}
          plan={plan}
          onBack={() => {
            invalidatePlanOnly();
            dispatch({ type: 'phase', phase: 'selection' });
          }}
          onExecute={() => void executePlan()}
        />
      ) : null}

      {(state.phase === 'executing' || state.phase === 'result') && plan ? (
        <ImportExecutionStep
          plan={plan}
          progress={progress}
          result={result}
          recoverySummary={recoverySummary}
          stopping={stopping}
          onStop={() => void stopImport()}
          onOpenDestination={(root) => window.photography.openPath(root)}
          onOpenClassification={onOpenClassification}
          onNewBatch={() => { setPathsExpanded(false); void invalidateScope(); }}
          onReplan={() => {
            invalidatePlanOnly();
            setProgress(null);
            setResult(null);
            setRecoverySummary(null);
            dispatch({ type: 'phase', phase: 'selection' });
          }}
        />
      ) : null}
    </div>
  );
}
