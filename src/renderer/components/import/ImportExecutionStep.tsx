import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  CopyCheck,
  FolderOpen,
  FolderTree,
  OctagonX,
  RefreshCw,
  Square,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ImportExecutionResult,
  ImportPlan,
  ImportProgress,
  ImportRecoverySummary,
} from '../../../shared/contracts';
import { errorMessage, formatBytes } from '../../lib/format';
import { Button, Notice } from '../Ui';
import { CopyRoute } from './CopyRoute';
import { ContinuousList } from '../ContinuousList';
import { BatchOutcome, BatchProgress } from '../BatchStatus';

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '计算中';
  if (seconds < 60) return `约 ${Math.ceil(seconds)} 秒`;
  const minutes = Math.ceil(seconds / 60);
  return `约 ${minutes} 分钟`;
}

const resultTitle: Record<ImportExecutionResult['status'], string> = {
  completed: '复制完成',
  stopped: '复制已停止',
  blocked: '复制未开始',
  failed: '复制未完整完成',
};

export function ImportExecutionStep({
  plan,
  progress,
  result,
  recoverySummary,
  stopping,
  onStop,
  onOpenDestination,
  onOpenClassification,
  onNewBatch,
  onReplan,
}: {
  plan: ImportPlan;
  progress: ImportProgress | null;
  result: ImportExecutionResult | null;
  recoverySummary: ImportRecoverySummary | null;
  stopping: boolean;
  onStop: () => void;
  onOpenDestination: (destinationRoot: string) => Promise<string>;
  onOpenClassification: (destinationRoot: string) => void;
  onNewBatch?: () => void;
  onReplan: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const [openError, setOpenError] = useState('');
  const resultRef = useRef<HTMLElement>(null);
  useEffect(() => {
    setAccepted(false);
    setHandedOff(false);
    setOpenError('');
    if (result) resultRef.current?.focus();
  }, [result]);
  async function openDestination(directory: string) {
    setOpenError('');
    try {
      const message = await onOpenDestination(directory);
      if (message) setOpenError(`无法打开批次目录：${message}`);
    } catch (caught) {
      setOpenError(`无法打开批次目录：${errorMessage(caught)}`);
    }
  }
  const eta = useMemo(() => {
    if (!progress?.bytesPerSecond || progress.bytesPerSecond <= 0) return '计算中';
    return formatDuration((progress.totalBytes - progress.copiedBytes) / progress.bytesPerSecond);
  }, [progress]);

  if (!result) {
    const current = progress ?? {
      phase: 'validating' as const,
      completedFiles: 0,
      totalFiles: plan.summary.copy,
      copiedBytes: 0,
      totalBytes: plan.summary.copyBytes,
    };
    const verifying = current.phase === 'verifying';
    const waiting = current.phase === 'validating';
    const finishing = current.phase === 'complete';
    const stopPending = stopping || current.phase === 'stopping';
    const measuredBytes = verifying ? current.verifiedBytes ?? 0 : current.copiedBytes;
    const measuredTotal = verifying ? current.totalVerificationBytes ?? 0 : current.totalBytes;
    const status = stopPending ? '正在安全停止' : finishing ? '正在整理复制结果' : waiting ? '正在重新核对磁盘状态'
      : verifying ? '正在进行 SHA-256 完整校验' : '正在复制到批次目录';
    const stopLabel = stopPending ? '正在停止…' : finishing ? '正在收尾' : '停止导入';
    const meterKnown = !waiting && measuredTotal > 0;
    return (
      <section className="import-execution" aria-label="正在复制素材">
        <CopyRoute source={plan.sourceRoot} destination={plan.destinationRoot} />
        <BatchProgress title="复制素材" status={status} active={waiting ? 0 : finishing ? 2 : 1}
          steps={['复核文件', plan.verification === 'sha256' ? '复制与完整校验' : '复制与大小校验', '安全收尾']}
          hint={stopPending ? '等待当前文件安全收尾。已完成的副本会保留。' : '来源文件始终保留。停止导入后，已经完成的副本会保留。'}
          stop={<Button tone="danger" disabled={stopPending || finishing} onClick={onStop}><Square size={15} />{stopLabel}</Button>}>
          <div className="execution-meter">
            <div>
              <strong>{current.completedFiles}</strong><span> / {current.totalFiles} 个文件</span>
              {meterKnown && <b>{Math.floor(measuredBytes / measuredTotal * 100)}%</b>}
            </div>
            <progress aria-label={verifying ? '素材完整校验进度' : '素材复制进度'}
              aria-valuetext={`${formatBytes(measuredBytes)} / ${formatBytes(measuredTotal)}`}
              value={meterKnown ? measuredBytes : undefined} max={measuredTotal || undefined} />
          </div>
          <div className="import-execution__telemetry">
            <span><small>已复制</small><strong>{formatBytes(current.copiedBytes)} / {formatBytes(current.totalBytes)}</strong></span>
            <span><small>{verifying ? '校验读取' : '当前速度'}</small>
              <strong>{verifying ? `${formatBytes(measuredBytes)} / ${formatBytes(measuredTotal)}`
                : current.bytesPerSecond ? `${formatBytes(current.bytesPerSecond)}/s` : '计算中'}</strong>
            </span>
            <span><small>预计剩余</small><strong>{stopPending || finishing ? '收尾中' : verifying ? '校验中' : eta}</strong></span>
          </div>
          <div className="execution-paths">
            <div className="copy-current">
              <small>当前文件 · 相对于来源目录</small>
              <code>{current.currentRelativePath ?? '正在准备第一项…'}</code>
            </div>
          </div>
        </BatchProgress>
      </section>
    );
  }

  // A stop between files has no interrupted entry. A published prefix always wins,
  // even if the final checkpoint still names its last completed file.
  const interrupted = result.currentEntryId
    ? plan.entries.filter(entry => entry.action === 'copy')[result.copied]
    : undefined;
  const unfinished = interrupted && interrupted.id === result.currentEntryId;
  const stopped = unfinished && result.status === 'stopped' ? 1 : 0;
  // Task errors can occur before any file starts or after its copy was published.
  const failed = unfinished && result.status === 'failed' ? 1 : 0;
  const unstarted = Math.max(0, plan.summary.copy - result.copied - failed - stopped);
  const attention = recoverySummary?.needsAttention === true;
  const canHandoff = !attention && Boolean(result.destinationRoot) && (
    result.status === 'completed'
      || ((result.status === 'stopped' || result.status === 'failed') && accepted)
  );
  const ResultIcon = result.status === 'completed'
    ? CheckCircle2
    : result.status === 'blocked'
      ? CircleAlert
      : result.status === 'failed'
        ? OctagonX
        : AlertTriangle;
  return (
    <section
      ref={resultRef}
      className={`execution-result import-result import-result--${result.status}`}
      aria-label="素材复制结果"
      aria-live="polite"
      role="status"
      tabIndex={-1}
    >
      <div className="execution-result__scroll">
        <BatchOutcome title={resultTitle[result.status]} icon={<ResultIcon size={30} aria-hidden="true" />}
          success={result.status === 'completed'} reportId={result.reportId} reportError={result.reportError}>
          {result.message}
        </BatchOutcome>
        <div className="outcome-layout">
          <div className="outcome-contents">
            <div className="import-result__counts" role="group" aria-label="复制结果统计">
              <span><small>已复制</small><strong>{result.copied}</strong></span>
              <span><small>已跳过</small><strong>{result.skipped}</strong></span>
              <span className={failed ? 'is-danger' : ''}><small>文件失败</small><strong>{failed}</strong></span>
              {stopped > 0 && <span className="is-stopped"><small>中途停止</small><strong>{stopped}</strong></span>}
              <span><small>未开始</small><strong>{unstarted}</strong></span>
            </div>
            {result.verification === 'sha256' ? <p>新副本 SHA-256 完整校验通过：{result.verified ?? 0} 个。已跳过文件沿用计划中的相同内容检查。</p> : null}
            <Notice tone={attention ? 'danger' : result.status === 'completed' ? 'success' : 'warning'} title={attention ? '需要人工检查恢复状态' : '来源未被移动'}>
              源文件仍在原处。已发布的副本会保留。{result.status !== 'completed' ? '重试前请重新检查复制计划。' : ''}
              {stopped > 0 && <code className="import-result__issue">中途停止 · {interrupted?.relativePath}</code>}
              {result.issues.length > 0 && <ContinuousList items={result.issues} label="导入结果问题" estimate={52} className="result-issues">{issue => (
                <div key={issue.id} className="import-result__issue">{issue.message}{issue.path && <code>{issue.path}</code>}</div>
              )}</ContinuousList>}
              {recoverySummary?.paths?.map((recoveryPath, index) => (
                <code key={`${index}:${recoveryPath}`} className="import-result__recovery-path">{recoveryPath}</code>
              ))}
            </Notice>
            {(result.status === 'stopped' || result.status === 'failed') && attention ? (
              <div className="import-result__accept import-result__accept--blocked">
                <p><strong>请先处理恢复状态</strong>列出的路径仍需人工核对；恢复状态解决前，不能接受结果或进入导入归类。</p>
              </div>
            ) : null}
            {(result.status === 'stopped' || result.status === 'failed') && !attention && !accepted ? (
              <div className="import-result__accept">
                <p>先核对上方统计与批次目录；接受当前结果后，才能把已复制内容交给归类工作区。</p>
                <Button tone="secondary" onClick={() => setAccepted(true)}><CopyCheck size={17} />接受当前结果</Button>
              </div>
            ) : null}
          </div>
          <aside className="outcome-action import-result__destination">
            <h3><FolderOpen size={17} />本次结果的批次目录</h3>
            <code>{result.destinationRoot || '未生成批次目录'}</code>
            {result.destinationRoot && <Button onClick={() => void openDestination(result.destinationRoot)}>打开批次目录</Button>}
            {openError && <Notice tone="danger">{openError}</Notice>}
          </aside>
        </div>
      </div>
      <footer className="stage-actions execution-result__actions">
        <span>归类需重新检查，确认前不会移动文件。</span>
        {result.status === 'blocked' ? (
          <Button tone="secondary" onClick={onReplan}><RefreshCw size={17} />返回挑选并重新检查</Button>
        ) : !attention && onNewBatch ? <Button tone="quiet" onClick={onNewBatch}>返回路径选择</Button> : null}
        {canHandoff ? (
          <Button
            tone="primary"
            disabled={handedOff}
            onClick={() => {
              if (handedOff) return;
              setHandedOff(true);
              onOpenClassification(result.destinationRoot);
            }}
          >
            <FolderTree size={17} />前往导入归类
          </Button>
        ) : null}
      </footer>
    </section>
  );
}
