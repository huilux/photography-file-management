import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BrowserTrashPlan, BrowserTrashResult, FileDescriptor } from '../../shared/contracts';
import { ConfirmationModal } from './ConfirmationModal';
import { Button, Notice } from './Ui';
import { Thumbnail } from './Thumbnail';
import { PreparationStatus } from './PreparationStatus';
import { CleanupStatus } from './CleanupStatus';
import { PaginatedList } from './PaginatedList';
import { usePreparationTask } from '../lib/usePreparationTask';
import { useCleanupTask } from '../lib/useCleanupTask';
import { errorMessage, formatBytes } from '../lib/format';

export function BrowserTrashDialog({ root, file, onClose, onExecuting, onResult }: {
  root: string; file: FileDescriptor; onClose(): void; onExecuting(busy: boolean): void; onResult(result: BrowserTrashResult): void;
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
    if (file.ctimeMs === undefined) { setError('缺少文件观察信息，请关闭后刷新目录再重试'); setPreparing(false); preparation.finish(taskId); }
    else void window.photography.prepareBrowserTrash({ taskId, root, path: file.path, identity: file.identity, ctimeMs: file.ctimeMs })
      .then(value => { if (preparation.isCurrent(taskId)) setPlan(value); })
      .catch(caught => { if (preparation.isCurrent(taskId)) setError(errorMessage(caught)); })
      .finally(() => { if (preparation.isCurrent(taskId)) { preparation.finish(taskId); setPreparing(false); } });
    return () => { alive.current = false; void window.photography.invalidateBrowserTrash?.().catch(() => undefined); };
  }, [root, file]);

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

  const total = plan ? [plan.file, ...plan.sidecars].reduce((sum, item) => sum + item.size, 0) : file.size;
  return createPortal(<ConfirmationModal labelledBy="browser-trash-title" busy={executing} onCancel={onClose}>
    <section className="confirmation-dialog browser-trash-dialog">
      <header><h2 id="browser-trash-title">移入回收站</h2><p>只处理本次确认的素材及唯一归属附属文件。可通过系统回收站恢复。</p></header>
      <div className="browser-trash-dialog__body">
        <div className="browser-trash-file"><Thumbnail className="browser-trash-file__thumbnail" path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={128} alt={file.name} /><div><strong>{file.name}</strong><code>{file.path}</code><span>{formatBytes(total)}</span></div></div>
        {preparing ? <PreparationStatus label="核对回收范围" progress={preparation.progress} onCancel={onClose} cancelLabel="取消核对" /> : null}
        {plan ? <>
          <p>将移入回收站：1 个素材{plan.sidecars.length ? `和 ${plan.sidecars.length} 个附属文件` : ''}。</p>
          {plan.sidecars.length ? <PaginatedList items={plan.sidecars} label="附属文件">{visible => <ul>{visible.map(item => <li key={item.path}><strong>{item.name}</strong><code>{item.path}</code></li>)}</ul>}</PaginatedList> : null}
          {plan.retainedSidecars.length ? <><Notice tone="warning">{plan.retainedSidecars.length} 个附属文件归属待确认，将保留原位。</Notice><PaginatedList items={plan.retainedSidecars} label="保留的附属文件">{visible => <ul>{visible.map(item => <li key={item.path}><code>{item.path}</code></li>)}</ul>}</PaginatedList></> : null}
          {plan.affectsUndo ? <Notice tone="warning">此文件涉及最近一次归类撤销记录。移入回收站后，该归类可能无法完整撤销；撤销记录会保留。</Notice> : null}
        </> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {executing ? <CleanupStatus progress={cleanup.progress} stopping={cleanup.stopping} onStop={() => void cleanup.stop().catch(caught => setError(errorMessage(caught)))} /> : null}
      </div>
      <footer className="modal-actions"><Button data-confirmation-cancel disabled={executing} onClick={onClose}>取消</Button><Button tone="danger" disabled={preparing || executing || !plan} onClick={() => void execute()}>{executing ? '正在移入回收站…' : '移入回收站'}</Button></footer>
    </section>
  </ConfirmationModal>, document.body);
}
