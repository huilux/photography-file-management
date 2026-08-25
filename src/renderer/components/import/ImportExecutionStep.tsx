import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  CopyCheck,
  FolderOpen,
  FolderTree,
  OctagonX,
  Square,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ImportExecutionResult, ImportPlan, ImportProgress } from '../../../shared/contracts';
import { formatBytes } from '../../lib/format';
import { Button, Notice, Spinner } from '../Ui';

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
  stopping,
  onStop,
  onOpenDestination,
  onOpenClassification,
}: {
  plan: ImportPlan;
  progress: ImportProgress | null;
  result: ImportExecutionResult | null;
  stopping: boolean;
  onStop: () => void;
  onOpenDestination: () => void;
  onOpenClassification: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  useEffect(() => {
    setAccepted(false);
    setHandedOff(false);
  }, [result]);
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
    return (
      <section className="import-execution" aria-label="正在复制素材" aria-live="polite">
        <div className="import-execution__scanline" aria-hidden="true" />
        <header>
          <span className="eyebrow">LOCKED COPY SESSION</span>
          <h2>{current.phase === 'validating' ? '正在重新核对磁盘状态' : current.phase === 'stopping' ? '正在安全停止' : '正在复制到批次目录'}</h2>
          <p>挑选视图已卸载，复制期间不会再读取预览缩略图。来源文件始终保留。</p>
        </header>
        <div className="import-execution__meter">
          <div><Spinner label={current.phase === 'validating' ? '核对不可变计划' : '无覆盖复制'} /><strong>{current.completedFiles} / {current.totalFiles}</strong></div>
          <progress value={current.copiedBytes} max={current.totalBytes || 1} />
          <div className="import-execution__telemetry">
            <span><small>已复制</small><strong>{formatBytes(current.copiedBytes)} / {formatBytes(current.totalBytes)}</strong></span>
            <span><small>当前速度</small><strong>{current.bytesPerSecond ? `${formatBytes(current.bytesPerSecond)}/s` : '计算中'}</strong></span>
            <span><small>预计剩余</small><strong>{eta}</strong></span>
          </div>
          <code>{current.currentRelativePath ?? '正在准备第一项…'}</code>
        </div>
        <Button tone="danger" disabled={stopping} onClick={onStop}><Square size={15} />{stopping ? '正在停止…' : '停止导入'}</Button>
      </section>
    );
  }

  const unstarted = Math.max(0, plan.summary.copy - result.copied - result.failed);
  const canHandoff = result.status === 'completed'
    || ((result.status === 'stopped' || result.status === 'failed') && accepted);
  const ResultIcon = result.status === 'completed'
    ? CheckCircle2
    : result.status === 'blocked'
      ? CircleAlert
      : result.status === 'failed'
        ? OctagonX
        : AlertTriangle;
  const attention = result.issues.length > 0
    || result.message.includes('人工检查')
    || result.message.includes('需要');

  return (
    <section className={`import-result import-result--${result.status}`} aria-label="素材复制结果">
      <header>
        <span className="import-result__mark"><ResultIcon size={30} /></span>
        <div><span className="eyebrow">COPY RESULT</span><h2>{resultTitle[result.status]}</h2><p>{result.message}</p></div>
      </header>
      <div className="import-result__counts" aria-label="复制结果统计">
        <span><small>已复制</small><strong>{result.copied}</strong></span>
        <span><small>已跳过</small><strong>{result.skipped}</strong></span>
        <span className={result.failed ? 'is-danger' : ''}><small>失败</small><strong>{result.failed}</strong></span>
        <span><small>未开始</small><strong>{unstarted}</strong></span>
      </div>
      <Notice tone={attention ? 'danger' : result.status === 'completed' ? 'success' : 'warning'} title={attention ? '需要人工检查恢复状态' : '来源未被移动'}>
        源文件仍在原处；批次目录只包含已完成且安全发布的副本。
        {result.issues.map((issue) => <span key={issue.id} className="import-result__issue">{issue.message}{issue.path ? <code>{issue.path}</code> : null}</span>)}
      </Notice>
      {(result.status === 'stopped' || result.status === 'failed') && !accepted ? (
        <div className="import-result__accept">
          <p>先核对上方统计与批次目录；接受当前结果后，才能把已复制内容交给归类工作区。</p>
          <Button tone="secondary" onClick={() => setAccepted(true)}><CopyCheck size={17} />接受当前结果</Button>
        </div>
      ) : null}
      <footer>
        <Button tone="quiet" onClick={onOpenDestination}><FolderOpen size={17} />打开批次目录</Button>
        {canHandoff ? (
          <Button
            tone="primary"
            disabled={handedOff}
            onClick={() => {
              if (handedOff) return;
              setHandedOff(true);
              onOpenClassification();
            }}
          >
            <FolderTree size={17} />前往导入归类
          </Button>
        ) : null}
      </footer>
    </section>
  );
}
