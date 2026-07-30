import { AlertTriangle, ArchiveRestore, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { RecoverySummary } from '../../shared/contracts';
import { Button, Notice, Spinner } from '../components/Ui';
import { errorMessage, formatDate } from '../lib/format';

export function RecoveryWorkspace({
  summary,
  onRecovered,
}: {
  summary: RecoverySummary;
  onRecovered: () => void;
}) {
  const [busy, setBusy] = useState<'rollback' | 'discard' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function rollback() {
    setBusy('rollback');
    setError('');
    try {
      const result = await window.photography.rollbackRecovery();
      setMessage(result.message);
      if (result.status !== 'failed') {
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
        <h1>检测到未完成的文件移动</h1>
        <p className="recovery-card__lead">
          普通工作区暂时锁定。应用只会把已经移动的项目按相反顺序放回原位，不会继续原来的归类计划。
        </p>

        <dl className="recovery-facts">
          <div>
            <dt>导入目录</dt>
            <dd>{summary.root}</dd>
          </div>
          <div>
            <dt>操作类型</dt>
            <dd>{summary.operation === 'undo' ? '撤销归类' : '导入归类'}</dd>
          </div>
          <div>
            <dt>已记录移动</dt>
            <dd>
              {summary.completedMoves ?? 0} / {summary.totalMoves ?? 0}
            </dd>
          </div>
          <div>
            <dt>最后更新</dt>
            <dd>{formatDate(summary.updatedAt)}</dd>
          </div>
        </dl>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {message ? <Notice tone="success">{message}</Notice> : null}

        <div className="recovery-actions">
          <Button
            tone="primary"
            disabled={busy !== null}
            onClick={() => void rollback()}
          >
            {busy === 'rollback' ? <Spinner label="正在检查并回滚" /> : <><ShieldCheck size={17} />检查并回滚</>}
          </Button>
          <Button
            tone="danger"
            disabled={busy !== null}
            onClick={() => void discard()}
          >
            {busy === 'discard' ? '正在清除…' : '放弃恢复记录'}
          </Button>
        </div>

        <div className="recovery-warning">
          <AlertTriangle size={17} />
          <span>
            “放弃恢复记录”不会移动或删除任何素材，但应用将无法再自动回滚本次操作。
          </span>
        </div>
      </div>
    </main>
  );
}

