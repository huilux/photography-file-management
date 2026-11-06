import { AlertTriangle, ArchiveRestore, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ImportRecoverySummary } from '../../shared/contracts';
import { Button, Notice, Spinner } from '../components/Ui';
import { errorMessage, formatDate } from '../lib/format';
import { useRecoveryProgress } from '../lib/use-recovery-progress';
import { FileTaskProgress } from '../components/FileTaskProgress';
import { PaginatedList } from '../components/PaginatedList';

export function ImportRecoveryWorkspace({
  summary,
  onRecovered,
}: {
  summary: ImportRecoverySummary;
  onRecovered: (summary: ImportRecoverySummary) => Promise<void>;
}) {
  const [currentSummary, setCurrentSummary] = useState(summary);
  const [busy, setBusy] = useState<'recover' | 'discard' | null>(null);
  const progress = useRecoveryProgress(busy === 'recover', 'import-recovery');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function recover() {
    setBusy('recover');
    setError('');
    try {
      const result = await window.photography.recoverImport();
      setMessage(result.message);
      if (result.status === 'cleared' && !result.summary.required) {
        await onRecovered(currentSummary);
        return;
      }
      setCurrentSummary((previous) => ({
        ...previous,
        ...result.summary,
        required: true,
        needsAttention: true,
        paths: result.summary.paths ?? previous.paths,
      }));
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
      await window.photography.discardImportRecovery();
      await onRecovered(currentSummary);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  const paths = currentSummary.paths ?? [];

  return (
    <main className="recovery-screen">
      <div className="recovery-card">
        <div className="recovery-card__mark">
          <ArchiveRestore size={30} />
        </div>
        <span className="eyebrow">素材导入安全恢复</span>
        <h1 ref={headingRef} tabIndex={-1}>检测到未完成的素材复制</h1>
        <p className="recovery-card__lead">
          普通工作区暂时锁定。应用只会检查并清理本次复制留下的半成品；来源素材与已经完成的目标文件会保留不变。
        </p>

        <dl className="recovery-facts">
          <div>
            <dt>素材来源</dt>
            <dd>{currentSummary.sourceRoot ?? '记录不完整'}</dd>
          </div>
          <div>
            <dt>批次目录</dt>
            <dd>{currentSummary.destinationRoot ?? '记录不完整'}</dd>
          </div>
          <div>
            <dt>已完成复制</dt>
            <dd>{currentSummary.completedFiles ?? 0} / {currentSummary.totalFiles ?? 0}</dd>
          </div>
          <div>
            <dt>最后更新</dt>
            <dd>{formatDate(currentSummary.updatedAt)}</dd>
          </div>
        </dl>

        {currentSummary.needsAttention ? (
          <Notice tone="warning" title="需要人工检查">
            自动清理尚未完成。请保留并检查以下路径，然后重新检查恢复状态。
          </Notice>
        ) : null}
        {paths.length > 0 && currentSummary.needsAttention ? (
          <PaginatedList items={paths} label="需要人工检查的路径">{visible => <ul
            className="recovery-paths"
            aria-label="需要人工检查的路径"
            tabIndex={0}
          >
            {visible.map((path) => <li key={path}><code>{path}</code></li>)}
          </ul>}</PaginatedList>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {busy === 'recover' ? <FileTaskProgress progress={progress} /> : null}
        {message ? <div aria-live="polite"><Notice tone="warning">{message}</Notice></div> : null}

        <div className="recovery-warning">
          <AlertTriangle size={17} />
          <span>
            “放弃恢复记录”仅移除应用恢复记录，不会移动或删除任何素材、半成品或正式目标；之后需由你自行检查列出的路径。
          </span>
        </div>

        <div className="recovery-actions">
          <Button
            tone="primary"
            disabled={busy !== null}
            onClick={() => void recover()}
          >
            {busy === 'recover' ? (
              <Spinner label="正在检查并清理" />
            ) : currentSummary.needsAttention ? (
              <><RefreshCw size={17} />重新检查</>
            ) : (
              <><ShieldCheck size={17} />检查并清理半成品</>
            )}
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
