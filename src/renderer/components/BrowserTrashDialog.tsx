import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BrowserTrashPlan, BrowserTrashResult, FileDescriptor } from '../../shared/contracts';
import { ConfirmationHint, ConfirmationModal } from './ConfirmationModal';
import { Button, Notice } from './Ui';
import { Thumbnail } from './Thumbnail';
import { PreparationStatus } from './PreparationStatus';
import { CleanupStatus } from './CleanupStatus';
import { PaginatedList } from './PaginatedList';
import { usePreparationTask } from '../lib/usePreparationTask';
import { useCleanupTask } from '../lib/useCleanupTask';
import { errorMessage, formatBytes } from '../lib/format';

export function BrowserTrashDialog({ root, files, hiddenCount = 0, onClose, onExecuting, onResult }: {
  root: string; files: FileDescriptor[]; hiddenCount?: number; onClose(): void; onExecuting(busy: boolean): void; onResult(result: BrowserTrashResult): void;
}) {
  const preparation = usePreparationTask();
  const cleanup = useCleanupTask();
  const [plan, setPlan] = useState<BrowserTrashPlan | null>(null);
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(true);
  const [executing, setExecuting] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const taskId = preparation.start();
    if (files.some(file => file.ctimeMs === undefined)) { setError('缺少文件观察信息，请关闭后刷新目录再重试'); setPreparing(false); preparation.finish(taskId); }
    else void window.photography.prepareBrowserTrash({ taskId, root, files: files.map(file => ({ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs! })) })
      .then(value => { if (preparation.isCurrent(taskId)) setPlan(value); })
      .catch(caught => { if (preparation.isCurrent(taskId)) setError(errorMessage(caught)); })
      .finally(() => { if (preparation.isCurrent(taskId)) { preparation.finish(taskId); setPreparing(false); } });
    return () => { alive.current = false; void window.photography.invalidateBrowserTrash?.().catch(() => undefined); };
  }, [root, files]);

  async function execute() {
    if (!plan || executing) return;
    const taskId = cleanup.start(); if (!taskId) return;
    setExecuting(true); onExecuting(true); setError('');
    try {
      const result = await window.photography.executeBrowserTrash({ taskId, planId: plan.id });
      if (alive.current) { onResult(result); onClose(); }
    } catch (caught) { if (alive.current) { setError(`${errorMessage(caught)}。请关闭后刷新目录，再重新确认。`); setPlan(null); } }
    finally { cleanup.finish(taskId); onExecuting(false); if (alive.current) setExecuting(false); }
  }

  const plannedFiles = useMemo(() => plan?.groups.flatMap(group => [
    { file: group.file, owner: '' }, ...group.sidecars.map(file => ({ file, owner: group.file.name })),
  ]) ?? files.map(file => ({ file, owner: '' })), [plan, files]);
  const total = useMemo(() => plannedFiles.reduce((sum, item) => sum + item.file.size, 0), [plannedFiles]);
  const sidecarCount = plan ? plannedFiles.length - plan.groups.length : 0;
  return createPortal(<ConfirmationModal labelledBy="browser-trash-title" busy={executing} onCancel={onClose}>
    <section className="confirmation-dialog browser-trash-dialog">
      <div className="browser-trash-dialog__body" role="region" aria-label="回收范围" tabIndex={0}>
        <header><h2 id="browser-trash-title">移入回收站</h2><p>只处理本次确认的素材及唯一归属附属文件。可通过系统回收站恢复。</p>
          <ConfirmationHint />
        </header>
        {hiddenCount > 0 && <Notice tone="warning">包含筛选外的 {hiddenCount} 个素材。取消后可重新全选当前结果。</Notice>}
        {plan?.affectsUndo && <Notice tone="warning">所选素材涉及最近一次归类撤销记录。移入回收站后，该归类可能无法完整撤销。撤销记录会保留。</Notice>}
        {preparing && <PreparationStatus label="核对回收范围" progress={preparation.progress} onCancel={onClose} cancelLabel="取消核对" />}
        {error && <Notice tone="danger">{error}</Notice>}
        {plan && <p>将移入回收站：{files.length} 个素材{sidecarCount ? `和 ${sidecarCount} 个附属文件` : ''}，共 {formatBytes(total)}。</p>}
        <PaginatedList items={plannedFiles} label="回收文件">{visible => <ul className="browser-trash-files">{visible.map(({ file, owner }) => <li key={file.path} className="browser-trash-file">
          {!owner ? <Thumbnail className="browser-trash-file__thumbnail" path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={128} alt={file.name} lazy /> : null}
          <div><strong>{file.name}</strong>{owner ? <small>附属文件 · 所属素材：{owner}</small> : null}<code>{file.path}</code></div>
        </li>)}</ul>}</PaginatedList>
        {plan && plan.retainedSidecars.length > 0 && <>
          <Notice tone="warning">{plan.retainedSidecars.length} 个附属文件归属待确认，将保留原位。</Notice>
          <PaginatedList items={plan.retainedSidecars} label="保留的附属文件">
            {visible => <ul>{visible.map(item => <li key={item.path}><code>{item.path}</code></li>)}</ul>}
          </PaginatedList>
        </>}
      </div>
      {executing ? <CleanupStatus progress={cleanup.progress} stopping={cleanup.stopping} onStop={() => void cleanup.stop().catch(caught => setError(errorMessage(caught)))} /> : null}
      <footer className="modal-actions">
        <span className="modal-actions__scope">
          {hiddenCount > 0 ? `含筛选外 ${hiddenCount} 个 · ` : ''}{plan ? `${files.length} 个素材 · ${sidecarCount} 个附属 · ${formatBytes(total)}` : preparing ? '正在核对回收范围' : '未能确认回收范围'}
          {plan?.affectsUndo && <strong>可能影响最近一次归类撤销</strong>}
        </span>
        <Button data-confirmation-cancel disabled={executing} onClick={onClose}>取消</Button>
        <Button data-confirmation-confirm tone="danger" disabled={preparing || executing || !plan} onClick={() => void execute()}>{executing ? '正在移入回收站…' : '移入回收站'}</Button>
      </footer>
    </section>
  </ConfirmationModal>, document.body);
}
