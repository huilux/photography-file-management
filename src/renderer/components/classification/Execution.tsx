import { ArrowRight, Check, CircleAlert, CircleCheck, Folder, FolderOpen, RotateCcw, ShieldCheck, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { ClassificationExecutionResult, ClassificationPlan, ClassificationProgress, UndoSummary } from '../../../shared/contracts';
import { formatBytes, formatDate } from '../../lib/format';
import { ContinuousList } from '../ContinuousList';
import { TaskReportAction } from '../TaskReportDialog';
import { Button, Notice, Spinner } from '../Ui';

type Operation = 'classify' | 'undo';

export function ClassificationRunning({ operation, progress, total, finished, stopping, error, onStop }: {
  operation: Operation;
  progress: ClassificationProgress | null;
  total: number;
  finished: boolean;
  stopping: boolean;
  error: string;
  onStop: () => void;
}) {
  const undo = operation === 'undo';
  const phase = progress?.phase;
  const rollback = phase === 'rolling-back';
  const finalizing = phase === 'finalizing';
  const active = phase === 'complete' || finalizing ? 2 : rollback || phase === 'moving' ? 1 : 0;
  const stages = ['复核文件', rollback ? '回滚移动' : undo ? '还原位置' : '移动文件', '安全收尾'];
  const label = finished ? '正在整理执行结果' : rollback ? '正在回滚' : finalizing ? '正在保存安全记录'
    : !phase || phase === 'validating' ? '正在重新校验文件' : undo ? '正在撤销归类' : '正在移动文件';
  const stopLabel = finished ? '正在整理结果' : finalizing ? '正在完成安全收尾'
    : rollback ? '正在回滚' : stopping ? '正在停止并回滚' : '停止并回滚';
  const completed = progress?.completed ?? 0;
  const known = Boolean(progress && total > 0);
  const hint = finished ? '文件操作已结束，正在核对本地记录。'
    : finalizing ? '已进入安全收尾，请等待记录保存完成。'
    : rollback ? '正在按相反顺序归还素材，请等待回滚完成。'
    : stopping ? '已收到停止请求，正在等待当前文件操作安全结束。'
    : '停止后将回滚本次已完成的移动。';

  return <section className="classification-stage classification-progress" aria-label="归类执行状态">
    <div className="execution-progress">
      <div className="execution-progress__body">
        <header>
          <h2>{undo ? '撤销归类' : '执行归类'}</h2>
          <span role="status"><Spinner label={label} /></span>
        </header>
        <ol className="execution-steps" aria-label="处理阶段">
          {stages.map((stage, i) => <li key={stage} aria-current={active === i ? 'step' : undefined} data-finished={i < active || undefined}>
            {i < active && <Check size={14} />}{stage}
          </li>)}
        </ol>
        <div className="execution-meter">
          <div><strong>{known ? completed.toLocaleString() : '—'}</strong>
            <span>{total ? ` / ${total.toLocaleString()} 个文件` : '正在核对总数'}</span>
            {known && <b>{Math.floor(completed / total * 100)}%</b>}
          </div>
          <progress aria-label={undo ? '撤销归类进度' : '素材归类进度'} value={known ? completed : undefined} max={total || undefined} />
        </div>
        <div className="execution-paths">
          {progress?.source || progress?.target ? <>
            <div><small>来源</small><code>{progress.source || '—'}</code></div>
            <ArrowRight size={18} />
            <div><small>目标</small><code>{progress.target || '—'}</code></div>
          </> : <p>{finished ? '正在核对可撤销的批次及任务报告。' : finalizing ? '正在同步移动记录。' : '正在核对来源和目标目录。'}</p>}
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
      <footer className="stage-actions">
        <ShieldCheck size={16} /><span>{hint}</span>
        <Button tone="danger" disabled={finished || stopping || finalizing || rollback} onClick={onStop}>{stopLabel}</Button>
      </footer>
    </div>
  </section>;
}

function completedFolders(plan: ClassificationPlan) {
  const folders = new Map<string, { path: string; media: number; sidecars: number; bytes: number }>();
  for (const move of plan.moves) {
    const row = folders.get(move.targetFolder) ?? { path: move.targetFolder, media: 0, sidecars: 0, bytes: 0 };
    if (move.kind === 'sidecar') row.sidecars++;
    else row.media++;
    row.bytes += move.identity.size;
    folders.set(row.path, row);
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }));
}

export function ClassificationResult({ result, operation, root, plan, undo, onUndo, onChoose, onRestart }: {
  result: ClassificationExecutionResult | null;
  operation: Operation;
  root: string;
  plan: ClassificationPlan | null;
  undo: UndoSummary;
  onUndo: () => void;
  onRestart: () => void;
  onChoose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const success = result?.status === 'completed';
  const reverted = result?.status === 'rolled-back';
  const undoing = operation === 'undo';
  const completePlan = !undoing && success && plan && result.moved === plan.moves.length ? plan : null;
  const folders = useMemo(() => completePlan ? completedFolders(completePlan) : [], [completePlan]);
  const currentUndo = !undoing && success && undo.available && (!undo.root || undo.root === root);
  const title = !result ? '执行结果尚未确认' : success ? undoing ? '撤销完成' : '归类完成'
    : reverted ? '操作已停止，文件已回滚' : result.status === 'blocked' ? '未执行移动' : '需要核对文件状态';
  const Icon = success ? CircleCheck : reverted ? RotateCcw : CircleAlert;
  return <section className="classification-stage execution-result" aria-label="归类执行结果">
    <div className="execution-result__scroll">
      <header className={`execution-outcome${success ? ' is-success' : ''}`}>
        <Icon aria-hidden="true" size={30} />
        <div>
          <h2 ref={heading} tabIndex={-1}>{title}</h2>
          <p>{success ? `已${undoing ? '移回' : '移动'} ${result.moved} 个文件，恢复日志已安全关闭。`
            : reverted ? '已开始的移动按原顺序反向处理。本次操作没有替换上一条撤销记录。'
            : '请先核对文件位置和问题明细，重新检查计划后再继续。'}</p>
        </div>
        <TaskReportAction reportId={result?.reportId} reportError={result?.reportError} />
      </header>
      {result?.message && result.message !== title && <p className="execution-message">{result.message}</p>}
      <div className="outcome-layout">
        <div className="outcome-contents">
          {result?.issues.length ? <section aria-label="执行提示">
            <h3>需要核对 · {result.issues.length} 项</h3>
            <ContinuousList items={result.issues} label="归类结果问题" estimate={72} className="result-issues">
              {item => <Notice tone={item.severity === 'blocking' ? 'danger' : 'warning'}>
                {item.message}{item.path && <code>{item.path}</code>}
              </Notice>}
            </ContinuousList>
          </section> : null}
          {completePlan && folders.length > 0 ? <section className="outcome-folders">
            <h3>已归入 {folders.length} 个目录</h3>
            <div className="outcome-row"><span>目标目录</span><span>主体</span><span>附属</span><span>体积</span></div>
            <ContinuousList items={folders} label="已归类目标目录" estimate={50} itemKey={row => row.path}>
              {row => <div className="outcome-row">
                <span><Folder size={16} /><code title={row.path}>{row.path.startsWith(root + '/') ? row.path.slice(root.length + 1) : row.path}</code></span>
                <span>{row.media}</span><span>{row.sidecars}</span><span>{formatBytes(row.bytes)}</span>
              </div>}
            </ContinuousList>
            {completePlan.staying.length > 0 && <p>另有 {completePlan.staying.length} 个文件保持原位。</p>}
          </section> : <section className="outcome-location">
            <h3><FolderOpen size={17} />{undoing && success ? '已还原的素材目录' : '本次素材目录'}</h3>
            <code>{root || '未记录路径'}</code>
            {undoing && success && <p>已按撤销记录恢复原文件位置。此次撤销不会改写原归类报告。</p>}
          </section>}
        </div>
        <aside className="outcome-action">
          <h3><Undo2 size={17} />撤销记录</h3>
          {undo.available ? <>
            <p>{currentUndo ? '本次归类可撤销。再次成功归类后，这条记录将被替换。' : '当前可撤销的是下面这批素材，请核对目录和时间。'}</p>
            <code>{undo.root || '未记录路径'}</code>
            <p>{formatDate(undo.completedAt)} · {undo.moveCount ?? '—'} 个文件</p>
            <Button onClick={onUndo}>{currentUndo ? '撤销本次归类' : '查看并撤销'}</Button>
          </> : <p>{success && undoing ? '上次归类已经撤销。' : '当前没有可用的撤销信息。'}</p>}
        </aside>
      </div>
    </div>
    <footer className="stage-actions execution-result__actions">
      <span>重新扫描不会自动移动文件。</span>
      <Button tone="quiet" onClick={onRestart}>{!success && !undoing ? '重新核对本次草稿' : '返回目录选择'}</Button>
      <Button tone="primary" onClick={onChoose}>归类另一批素材<ArrowRight size={16} /></Button>
    </footer>
  </section>;
}
