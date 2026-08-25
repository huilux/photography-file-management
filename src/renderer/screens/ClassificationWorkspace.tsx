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
  PackageCheck,
  Paperclip,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppPreferences,
  ClassificationExecutionResult,
  ClassificationPlan,
  ClassificationProgress,
  ClassificationRule,
  ExtensionCount,
  ScanWarning,
  SourceFolderNode,
  UndoSummary,
} from '../../shared/contracts';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import { errorMessage, formatDate } from '../lib/format';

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

function SourceFolderTree({
  nodes,
  selected,
  expanded,
  onToggle,
  onToggleExpand,
}: {
  nodes: SourceFolderNode[];
  selected: Set<string>;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onToggleExpand: (path: string) => void;
}) {
  return (
    <ul className="source-folder-tree">
      {nodes.map((node) => (
        <li key={node.path} className="source-folder-row">
          <div className="source-folder-row__line">
            {node.children.length > 0 ? (
              <IconButton
                label={expanded.has(node.path) ? '收起子文件夹' : '展开子文件夹'}
                onClick={() => onToggleExpand(node.path)}
              >
                {expanded.has(node.path) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </IconButton>
            ) : (
              <span className="source-folder-row__spacer" />
            )}
            <label className="source-folder-row__select">
              <input
                type="checkbox"
                checked={selected.has(node.path)}
                onChange={() => onToggle(node.path)}
              />
              <FolderInput size={15} />
              <span>{node.name}</span>
            </label>
            {node.fileCount > 0 ? (
              <small className="source-folder-row__count">{node.fileCount} 个文件</small>
            ) : null}
          </div>
          {expanded.has(node.path) && node.children.length > 0 ? (
            <SourceFolderTree
              nodes={node.children}
              selected={selected}
              expanded={expanded}
              onToggle={onToggle}
              onToggleExpand={onToggleExpand}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Stepper({ step }: { step: number }) {
  const steps = ['选择目录', '归类规则', '检查计划', '执行结果'];
  return (
    <ol className="classification-stepper">
      {steps.map((label, index) => {
        const number = index + 1;
        return (
          <li
            key={label}
            className={`${step === number ? 'is-current' : ''} ${
              step > number ? 'is-complete' : ''
            }`}
          >
            <span>{step > number ? <Check size={14} /> : number}</span>
            <strong>{label}</strong>
          </li>
        );
      })}
    </ol>
  );
}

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
          <span>目标文件夹名称</span>
          <input
            value={rule.folderName}
            onChange={(event) => onChange({ ...rule, folderName: event.target.value })}
            placeholder="例如：成片 JPG"
          />
        </label>
        <IconButton label="删除这条规则" onClick={onRemove}>
          <Trash2 size={17} />
        </IconButton>
      </div>
      <div className="rule-card__extensions">
        <span className="field-label">归入该文件夹的后缀</span>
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
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="confirmation-dialog">
        <div className="confirmation-dialog__mark"><FolderInput size={25} /></div>
        <span className="eyebrow">最终确认</span>
        <h2>把素材移动到归类文件夹</h2>
        <p>
          这一步执行的是移动，不是复制或备份。开始前会重新检查每个来源、目标和文件身份。
        </p>
        <dl>
          <div><dt>导入目录</dt><dd>{plan.root}</dd></div>
          <div><dt>来源</dt><dd>{plan.sourceFolders.length + 1} 处（含导入目录第一层）</dd></div>
          <div><dt>创建文件夹</dt><dd>{plan.summary.foldersToCreate}</dd></div>
          <div><dt>素材文件</dt><dd>{plan.summary.mediaMoves}</dd></div>
          <div><dt>跟随附属文件</dt><dd>{plan.summary.sidecarMoves}</dd></div>
          <div><dt>保持原位</dt><dd>{plan.summary.staying}</dd></div>
        </dl>
        <div className="modal-actions">
          <Button tone="quiet" onClick={onCancel}>返回检查</Button>
          <Button tone="primary" onClick={onConfirm}>
            <ShieldCheck size={17} />
            移动 {total} 个文件
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ClassificationWorkspace({
  preferences,
  initialRoot,
  onInitialRootConsumed,
}: {
  preferences: AppPreferences;
  initialRoot?: string;
  onInitialRootConsumed?: () => void;
}) {
  const [step, setStep] = useState(1);
  const [root, setRoot] = useState('');
  const [folderTree, setFolderTree] = useState<SourceFolderNode[]>([]);
  const [rootExtensions, setRootExtensions] = useState<ExtensionCount[]>([]);
  const [scanWarnings, setScanWarnings] = useState<ScanWarning[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [rules, setRules] = useState<ClassificationRule[]>([]);
  const [plan, setPlan] = useState<ClassificationPlan | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string | null>>({});
  const [undo, setUndo] = useState<UndoSummary>({ available: false });
  const [progress, setProgress] = useState<ClassificationProgress | null>(null);
  const [execution, setExecution] = useState<ClassificationExecutionResult | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [undoConfirming, setUndoConfirming] = useState(false);
  const [error, setError] = useState('');
  const loadedInitialRootRef = useRef<string | undefined>(undefined);

  const loadRoot = useCallback(async (directory: string) => {
    setDetecting(true);
    setError('');
    try {
      const scan = await window.photography.scanSourceFolders({
        root: directory,
        includeHidden: false,
      });
      setRoot(directory);
      setFolderTree(scan.topLevelFolders);
      setRootExtensions(scan.rootExtensions);
      setScanWarnings(scan.warnings);
      setSelectedFolders(new Set());
      setExpanded(new Set());
      setRules([]);
      setPlan(null);
      setStep(1);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => {
    void window.photography.getUndoSummary().then(setUndo);
    return window.photography.onClassificationProgress(setProgress);
  }, []);

  useEffect(() => {
    if (!initialRoot || loadedInitialRootRef.current === initialRoot) return;
    loadedInitialRootRef.current = initialRoot;
    void loadRoot(initialRoot);
    onInitialRootConsumed?.();
  }, [initialRoot, loadRoot, onInitialRootConsumed]);

  async function chooseRoot() {
    const choice = await window.photography.chooseDirectory('选择相机导入目录', root || undefined);
    if (!choice) return;
    await loadRoot(choice.path);
  }

  function addRule() {
    setRules((current) => [
      ...current,
      { id: makeId(), folderName: '', extensions: [] },
    ]);
  }

  function addSuggestedRules() {
    const imageExtensions = available
      .filter((item) => ['JPG', 'JPEG', 'JPE', 'PNG', 'TIF', 'TIFF', 'HEIC', 'HEIF'].includes(item.extension))
      .map((item) => item.extension);
    const videoExtensions = available
      .filter((item) => ['MP4', 'MOV', 'MTS', 'M2TS', 'MKV', 'AVI', 'MXF'].includes(item.extension))
      .map((item) => item.extension);
    const used = new Set([...imageExtensions, ...videoExtensions]);
    const rawExtensions = available
      .filter((item) => !used.has(item.extension))
      .map((item) => item.extension);
    const suggestions: ClassificationRule[] = [];
    if (imageExtensions.length) suggestions.push({ id: makeId(), folderName: 'JPG', extensions: imageExtensions });
    if (rawExtensions.length) suggestions.push({ id: makeId(), folderName: 'RAW', extensions: rawExtensions });
    if (videoExtensions.length) suggestions.push({ id: makeId(), folderName: '视频', extensions: videoExtensions });
    setRules(suggestions);
  }

  async function buildPlan(nextResolutions = resolutions) {
    setPlanning(true);
    setError('');
    try {
      const next = await window.photography.createClassificationPlan({
        root,
        rules,
        sidecarExtensions: preferences.sidecarExtensions,
        sidecarResolutions: nextResolutions,
        sourceFolders: [...selectedFolders],
      });
      setPlan(next);
      setStep(3);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPlanning(false);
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
    setExecuting(true);
    setExecution(null);
    setError('');
    try {
      const result = await window.photography.executeClassification(plan.id);
      setExecution(result);
      if (result.status === 'completed' || result.status === 'rolled-back') {
        setStep(4);
      }
      setUndo(await window.photography.getUndoSummary());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setExecuting(false);
    }
  }

  async function executeUndo() {
    setUndoConfirming(false);
    setExecuting(true);
    setExecution(null);
    try {
      const result = await window.photography.undoLastClassification();
      setExecution(result);
      setUndo(await window.photography.getUndoSummary());
      setStep(4);
    } catch (caught) {
      setError(errorMessage(caught));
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

  const available = useMemo(() => {
    const sidecarSet = new Set(preferences.sidecarExtensions);
    const counts = new Map<string, number>();
    const add = (extensions: ExtensionCount[]): void => {
      for (const item of extensions) {
        counts.set(item.extension, (counts.get(item.extension) ?? 0) + item.count);
      }
    };
    add(rootExtensions);
    for (const folderPath of selectedFolders) {
      const node = nodeByPath.get(folderPath);
      if (node) {
        add(node.extensions);
      }
    }
    return [...counts.entries()]
      .filter(([extension]) => extension !== '（无后缀）' && !sidecarSet.has(extension))
      .map(([extension, count]) => ({ extension, count }))
      .sort((a, b) => extensionCollator.compare(a.extension, b.extension));
  }, [rootExtensions, selectedFolders, nodeByPath, preferences.sidecarExtensions]);

  function toggleFolder(folderPath: string): void {
    setSelectedFolders((current) => {
      const next = new Set(current);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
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

  const groupedMoves = useMemo(() => {
    const groups = new Map<string, ClassificationPlan['moves']>();
    for (const move of plan?.moves ?? []) {
      groups.set(move.targetFolder, [...(groups.get(move.targetFolder) ?? []), move]);
    }
    return [...groups.entries()];
  }, [plan]);

  return (
    <>
      <Stepper step={step} />

      {undo.available && step !== 4 ? (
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
              onClick={() => void window.photography.discardUndo().then(() => setUndo({ available: false }))}
            >
              放弃撤销记录
            </Button>
          </div>
        </div>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {step === 1 ? (
        <div className="classification-stage classification-source">
          {root || detecting ? (
            <PathPicker label="相机导入目录" path={root} onChoose={() => void chooseRoot()} />
          ) : null}
          {detecting ? (
            <div className="classification-detecting"><Spinner label="正在扫描来源结构" /></div>
          ) : root ? (
            <>
              <div className="source-selection">
                <div className="source-selection__root">
                  <FolderInput size={18} />
                  <div>
                    <strong>导入目录第一层（始终参与）</strong>
                    <small>{rootExtensions.reduce((total, item) => total + item.count, 0)} 个散文件</small>
                  </div>
                </div>
                {folderTree.length > 0 ? (
                  <div className="source-selection__tree">
                    <div className="source-selection__tree-head">
                      <span className="eyebrow">勾选子文件夹作为额外来源</span>
                      <div>
                        <Button tone="quiet" onClick={selectAllFolders}>全选子文件夹</Button>
                        <Button tone="quiet" onClick={clearFolders}>清空</Button>
                      </div>
                    </div>
                    <SourceFolderTree
                      nodes={folderTree}
                      selected={selectedFolders}
                      expanded={expanded}
                      onToggle={toggleFolder}
                      onToggleExpand={toggleExpanded}
                    />
                  </div>
                ) : null}
              </div>
              <div className="source-scan-summary">
                <div>
                  <span className="eyebrow">检测到的后缀</span>
                  <strong>{available.reduce((total, item) => total + item.count, 0)} 个可归类文件</strong>
                </div>
                <div className="extension-checks extension-checks--static">
                  {available.map((item) => (
                    <span key={item.extension}><strong>{item.extension}</strong><small>{item.count}</small></span>
                  ))}
                </div>
              </div>
              {scanWarnings.length > 0 ? (
                <Notice tone="warning">
                  有 {scanWarnings.length} 项被跳过：{scanWarnings.slice(0, 3).map((item) => item.path).join('、')}{scanWarnings.length > 3 ? ` 等 ${scanWarnings.length} 项` : ''}
                </Notice>
              ) : null}
              <Notice>
                处理范围：导入目录第一层散文件 + 你勾选的来源文件夹的直接文件；未勾选文件夹、隐藏文件和符号链接不进入计划。归类后保留空的来源子文件夹。
              </Notice>
              <div className="stage-actions">
                <Button tone="primary" disabled={available.length === 0} onClick={() => setStep(2)}>
                  配置归类规则<ArrowRight size={17} />
                </Button>
              </div>
            </>
          ) : (
            <EmptyState
              icon={<FileInput />}
              title="选择刚从相机导入的目录"
              action={<Button tone="primary" onClick={() => void chooseRoot()}><FolderInput size={17} />选择导入目录</Button>}
            >
              应用会先统计当前层的文件后缀。此时不会创建文件夹，也不会移动任何素材。
            </EmptyState>
          )}
        </div>
      ) : null}

      {step === 2 ? (
        <div className="classification-stage">
          <div className="stage-heading">
            <div>
              <span className="eyebrow">归类规则</span>
              <h2>给每组后缀指定文件夹名称</h2>
              <p>文件夹名称完全由你输入；一个后缀只能属于一条规则。</p>
            </div>
            <div>
              {rules.length === 0 ? <Button tone="quiet" onClick={addSuggestedRules}>生成可编辑的建议</Button> : null}
              <Button tone="secondary" onClick={addRule}><Plus size={16} />添加规则</Button>
            </div>
          </div>
          {rules.length === 0 ? (
            <EmptyState icon={<FolderPlus />} title="还没有归类规则">
              添加规则后，输入文件夹名称并勾选要归入其中的后缀。未选中的文件会保持原位。
            </EmptyState>
          ) : (
            <div className="rule-list">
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
          <div className="stage-actions stage-actions--split">
            <Button tone="quiet" onClick={() => setStep(1)}><ArrowLeft size={17} />返回选择目录</Button>
            <Button
              tone="primary"
              disabled={planning || rules.length === 0}
              onClick={() => void buildPlan()}
            >
              {planning ? <Spinner label="生成移动计划" /> : <>检查移动计划<ArrowRight size={17} /></>}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 && plan ? (
        <div className="classification-stage plan-stage">
          <div className="plan-summary">
            <div><span>创建文件夹</span><strong>{plan.summary.foldersToCreate}</strong></div>
            <div><span>素材移动</span><strong>{plan.summary.mediaMoves}</strong></div>
            <div><span>附属跟随</span><strong>{plan.summary.sidecarMoves}</strong></div>
            <div><span>保持原位</span><strong>{plan.summary.staying}</strong></div>
            <div className={plan.summary.blocking ? 'has-blocking' : ''}><span>阻止项</span><strong>{plan.summary.blocking}</strong></div>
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
                {plan.sourceFolders.map((folder) => (
                  <div className="plan-file" key={folder}><FolderInput size={14} /><span>{folder}</span></div>
                ))}
              </div>
            </details>
          ) : null}

          {plan.issues.map((item) => (
            <div key={item.id} className={`plan-issue plan-issue--${item.severity}`}>
              {item.severity === 'blocking' ? <CircleAlert size={18} /> : <AlertTriangle size={18} />}
              <div>
                <strong>{item.message}</strong>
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
          ))}

          <div className="plan-tree">
            {groupedMoves.map(([folder, moves]) => (
              <details key={folder} open>
                <summary>
                  <ChevronDown size={16} />
                  <FolderPlus size={17} />
                  <strong>{folder.split('/').at(-1)}</strong>
                  <span>{moves.length} 个文件</span>
                </summary>
                <div>
                  {moves.map((move) => (
                    <div className={`plan-file plan-file--${move.kind}`} key={move.id}>
                      {move.kind === 'sidecar' ? <Paperclip size={15} /> : <FileInput size={15} />}
                      <span>{move.source.split('/').at(-1)}</span>
                      {move.kind === 'sidecar' ? <small>附属 · 跟随 {move.follows?.split('/').at(-1)}</small> : <small>主体素材</small>}
                      <ArrowRight size={14} />
                      <code>{move.target}</code>
                    </div>
                  ))}
                </div>
              </details>
            ))}
            {plan.staying.length > 0 ? (
              <details>
                <summary>
                  <ChevronDown size={16} />
                  <RotateCcw size={17} />
                  <strong>保持原位</strong>
                  <span>{plan.staying.length} 个文件</span>
                </summary>
                <div>
                  {plan.staying.map((file) => (
                    <div className="plan-file" key={file}><RotateCcw size={14} /><span>{file.split('/').at(-1)}</span><code>{file}</code></div>
                  ))}
                </div>
              </details>
            ) : null}
          </div>

          {executing ? (
            <div className="execution-progress">
              <div>
                <Spinner label={progress?.phase === 'rolling-back' ? '正在回滚' : '正在移动'} />
                <strong>{progress?.completed ?? 0} / {progress?.total ?? plan.moves.length}</strong>
              </div>
              <progress value={progress?.completed ?? 0} max={progress?.total || plan.moves.length || 1} />
              <code>{progress?.source}</code>
              <Button tone="danger" onClick={() => void window.photography.stopClassification()}>
                停止并回滚
              </Button>
            </div>
          ) : (
            <div className="stage-actions stage-actions--split">
              <Button tone="quiet" onClick={() => setStep(2)}><ArrowLeft size={17} />返回修改规则</Button>
              <Button tone="primary" disabled={plan.summary.blocking > 0} onClick={() => setConfirming(true)}>
                <ShieldCheck size={17} />
                确认并开始归类
              </Button>
            </div>
          )}
        </div>
      ) : null}

      {step === 4 ? (
        <div className="classification-stage execution-result">
          <div className={`execution-result__mark ${execution?.status === 'completed' ? 'is-success' : ''}`}>
            {execution?.status === 'completed' ? <PackageCheck size={34} /> : <RotateCcw size={34} />}
          </div>
          <span className="eyebrow">执行结果</span>
          <h2>{execution?.message ?? '操作完成'}</h2>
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
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="confirmation-dialog">
            <div className="confirmation-dialog__mark"><Undo2 size={25} /></div>
            <span className="eyebrow">撤销计划</span>
            <h2>把最近一次归类的文件移回原位</h2>
            <p>
              将重新检查 {undo.moveCount ?? 0} 个文件的当前位置、原位置和身份；遇到占用或变化时不会覆盖。
            </p>
            <dl><div><dt>导入目录</dt><dd>{undo.root}</dd></div><div><dt>归类完成时间</dt><dd>{formatDate(undo.completedAt)}</dd></div></dl>
            <div className="modal-actions">
              <Button tone="quiet" onClick={() => setUndoConfirming(false)}>取消</Button>
              <Button tone="primary" onClick={() => void executeUndo()}><Undo2 size={17} />检查并撤销</Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
