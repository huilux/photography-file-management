import { HardDriveDownload } from 'lucide-react';
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  ExtensionCount,
  ImportIssue,
  ImportScanEvent,
  ImportSourceFile,
  ImportSourceFolderNode,
} from '../../shared/contracts';
import { ImportPathStep } from '../components/import/ImportPathStep';
import { ImportSelectionStep } from '../components/import/ImportSelectionStep';
import { EmptyState, Notice } from '../components/Ui';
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
}

type ImportWorkspaceAction =
  | { type: 'scan-started'; scanId: string }
  | { type: 'scan-event'; event: ImportScanEvent }
  | { type: 'reset-scope' }
  | { type: 'error'; message: string };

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
  if (action.type === 'reset-scope') return { ...initialState };
  if (action.type === 'error') return { ...state, phase: 'paths', error: action.message };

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
  preferences,
  setPreferences,
  onOpenClassification: _onOpenClassification,
  onExecutionStateChange,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
  onOpenClassification: (destinationRoot: string) => void;
  onExecutionStateChange: (executing: boolean) => void;
}) {
  const [state, dispatch] = useReducer(workspaceReducer, initialState);
  const [sourceRoot, setSourceRoot] = useState('');
  const [destinationRoot, setDestinationRoot] = useState('');
  const [includeHidden, setIncludeHidden] = useState(preferences.importer.includeHidden);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const activeScanIdRef = useRef<string | null>(null);
  const scanningRef = useRef(false);
  const scannedBeforeRef = useRef(false);

  useEffect(() => {
    onExecutionStateChange(false);
  }, [onExecutionStateChange]);

  useEffect(() => {
    const unsubscribe = window.photography.onImportScanEvent((event) => {
      if (event.scanId !== activeScanIdRef.current) return;
      if (event.type === 'complete' || event.type === 'cancelled' || event.type === 'failed') {
        scanningRef.current = false;
      }
      dispatch({ type: 'scan-event', event });
    });
    return () => {
      unsubscribe();
      if (scanningRef.current && activeScanIdRef.current) {
        void window.photography.cancelImportScan(activeScanIdRef.current);
      }
    };
  }, []);

  async function persistImporter(patch: Partial<AppPreferences['importer']>) {
    try {
      const saved = await window.photography.updatePreferences({ importer: patch });
      setPreferences(saved);
    } catch (caught) {
      dispatch({ type: 'error', message: errorMessage(caught) });
    }
  }

  async function invalidateScope() {
    const oldScanId = activeScanIdRef.current;
    activeScanIdRef.current = null;
    scanningRef.current = false;
    setSelected(new Set());
    dispatch({ type: 'reset-scope' });
    if (oldScanId) {
      try {
        await window.photography.cancelImportScan(oldScanId);
      } catch (caught) {
        dispatch({ type: 'error', message: errorMessage(caught) });
      }
    }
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

  async function startScan() {
    if (!sourceRoot || !destinationRoot || scanningRef.current) return;
    if (activeScanIdRef.current) await invalidateScope();
    const scanId = crypto.randomUUID();
    activeScanIdRef.current = scanId;
    scanningRef.current = true;
    scannedBeforeRef.current = true;
    setSelected(new Set());
    dispatch({ type: 'scan-started', scanId });
    try {
      await window.photography.startImportScan({ scanId, sourceRoot, includeHidden });
    } catch (caught) {
      if (activeScanIdRef.current !== scanId) return;
      activeScanIdRef.current = null;
      scanningRef.current = false;
      dispatch({ type: 'error', message: errorMessage(caught) });
    }
  }

  async function cancelScan() {
    await invalidateScope();
  }

  const pathPhase = state.phase === 'scanning'
    ? 'scanning'
    : state.phase === 'selection'
      ? 'selection'
      : 'paths';
  const activeStep = state.phase === 'selection'
    ? 2
    : state.phase === 'planning' || state.phase === 'plan'
      ? 3
      : state.phase === 'executing' || state.phase === 'result'
        ? 4
        : 1;

  return (
    <div className={`import-workspace import-workspace--${state.phase}`}>
      <ol className="import-stepper" aria-label="素材导入步骤">
        {['选择路径', '挑选素材', '检查计划', '复制结果'].map((label, index) => {
          const step = index + 1;
          return (
            <li key={label} className={step === activeStep ? 'is-active' : step < activeStep ? 'is-complete' : ''}>
              <span>{String(step).padStart(2, '0')}</span>
              <strong>{label}</strong>
            </li>
          );
        })}
      </ol>
      <ImportPathStep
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

      {state.error ? <Notice tone="danger" title="无法扫描素材来源">{state.error}</Notice> : null}

      {state.phase === 'scanning' ? (
        <div className="import-scan-stage" aria-live="polite">
          <div className="import-scan-stage__meter"><span /></div>
          <strong>已发现 {state.scannedFiles} 个文件</strong>
          <span>{formatBytes(state.scannedBytes)}</span>
          <code>{state.currentPath || sourceRoot}</code>
        </div>
      ) : null}

      {state.phase === 'paths' ? (
        <EmptyState icon={<HardDriveDownload />} title="把这一组拍摄素材安全带回电脑">
          先选择已挂载介质中的来源目录与电脑上的拍摄批次目录。扫描不会写入来源，完整统计后所有文件仍保持未勾选。
        </EmptyState>
      ) : null}

      {state.phase === 'selection' ? (
        <ImportSelectionStep
          sourceRoot={sourceRoot}
          filesById={state.filesById}
          folders={state.folders}
          extensions={state.extensions}
          issues={state.issues}
          selected={selected}
          onSelectedChange={setSelected}
        />
      ) : null}
    </div>
  );
}
