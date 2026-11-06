import { AlertTriangle, ArchiveRestore, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ClassificationIssue, RecoverySummary } from '../../shared/contracts';
import { Button, Notice, Spinner } from '../components/Ui';
import { errorMessage, formatDate } from '../lib/format';
import { useRecoveryProgress } from '../lib/use-recovery-progress';
import { FileTaskProgress } from '../components/FileTaskProgress';
import { PaginatedList } from '../components/PaginatedList';

export function RecoveryWorkspace({
  summary,
  onRecovered,
}: {
  summary: RecoverySummary;
  onRecovered: () => void;
}) {
  const [busy, setBusy] = useState<'rollback' | 'discard' | null>(null);
  const progress = useRecoveryProgress(busy === 'rollback', 'classification-recovery');
  const [message, setMessage] = useState('');
  const [issues, setIssues] = useState<ClassificationIssue[]>([]);
  const [messageTone, setMessageTone] = useState<'success' | 'danger'>('success');
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const committed = summary.phase === 'committed';
  const unreadable = summary.needsAttention === true;

  async function rollback() {
    setBusy('rollback');
    setError(''); setMessage(''); setIssues([]);
    try {
      const result = await window.photography.rollbackRecovery();
      setMessage(result.message);
      setIssues(result.issues);
      const recovered = result.status === 'completed' || result.status === 'rolled-back';
      setMessageTone(recovered ? 'success' : 'danger');
      if (recovered) {
        onRecovered();
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    setBusy('discard');
    setError('');
    try {
      await window.photography.discardRecovery();
      onRecovered();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="recovery-screen">
      <div className="recovery-card">
        <div className="recovery-card__mark">
          <ArchiveRestore size={30} />
        </div>
        <span className="eyebrow">文件安全恢复</span>
        <h1 ref={headingRef} tabIndex={-1}>{unreadable ? '归类恢复记录需要核对' : committed ? '文件移动已完成，需要安全收尾' : '检测到未完成的文件移动'}</h1>
        <p className="recovery-card__lead">
          {unreadable ? '普通工作区暂时锁定。请检查恢复记录路径，修正后重新检查，或仅清除记录并手动核对素材。'
            : committed ? '普通工作区暂时锁定。应用将补齐撤销状态并清除安全记录，素材保持在已完成的位置。'
            : '普通工作区暂时锁定。应用会核对每个计划文件的实际位置和身份，再按相反顺序把已经移动的项目放回原位。'}
        </p>

        <dl className="recovery-facts">
          <div>
            <dt>素材目录</dt>
            <dd>{summary.root ?? '记录不可读，无法确定'}</dd>
          </div>
          <div>
            <dt>操作类型</dt>
            <dd>{summary.operation ? summary.operation === 'undo' ? '撤销归类' : '导入归类' : '无法确定'}</dd>
          </div>
          <div>
            <dt>已记录移动</dt>
            <dd>
              {summary.totalMoves === undefined ? '无法读取' : `${summary.completedMoves ?? 0} / ${summary.totalMoves}`}
            </dd>
          </div>
          <div>
            <dt>最后更新</dt>
            <dd>{formatDate(summary.updatedAt)}</dd>
          </div>
        </dl>

        {summary.reason && !message && !error ? <Notice tone="danger">{summary.reason}</Notice> : null}
        {summary.paths?.length && issues.length === 0 ? <PaginatedList items={summary.paths} label="恢复记录路径">{paths => <ul className="recovery-paths" aria-label="恢复记录路径" tabIndex={0}>
          {paths.map((value) => <li key={value}><code>{value}</code></li>)}
        </ul>}</PaginatedList> : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {message ? <Notice tone={messageTone}>{message}</Notice> : null}
        {issues.length > 0 ? <PaginatedList items={issues} label="需要核对的恢复路径">{visible => <ul className="recovery-paths" aria-label="需要核对的恢复路径" tabIndex={0}>
          {visible.map((item) => <li key={item.id}>{item.message !== message ? <strong>{item.message}</strong> : null}
            {[...new Set([...(item.candidates ?? []), ...(item.path ? [item.path] : [])])].map((value) => <code key={value}>{value}</code>)}
          </li>)}
        </ul>}</PaginatedList> : null}
        {busy === 'rollback' ? <FileTaskProgress progress={progress} /> : null}

        <div className="recovery-warning">
          <AlertTriangle size={17} />
          <span>
            {committed ? '“放弃恢复记录”不会移动或删除任何素材，但应用将无法自动补齐本次操作的撤销状态。'
              : '“放弃恢复记录”不会移动或删除任何素材，但应用将无法再自动回滚本次操作。'}
          </span>
        </div>

        <div className="recovery-actions">
          <Button
            tone="primary"
            disabled={busy !== null}
            onClick={() => void rollback()}
          >
            {busy === 'rollback' ? <Spinner label={committed ? '正在完成安全收尾' : '正在检查并恢复'} /> : <><ShieldCheck size={17} />{unreadable ? '重新检查并恢复' : committed ? '完成安全收尾' : '检查并回滚'}</>}
          </Button>
          <Button
            tone="danger"
            disabled={busy !== null}
            onClick={() => void discard()}
          >
            {busy === 'discard' ? '正在清除…' : '放弃恢复记录'}
          </Button>
        </div>


      </div>
    </main>
  );
}
