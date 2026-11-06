import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Copy,
  FileCheck2,
  FolderTree,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ImportPlan, ImportPlanEntry } from '../../../shared/contracts';
import { formatBytes } from '../../lib/format';
import { Button, Notice } from '../Ui';
import { PaginatedList } from '../PaginatedList';

type PlanFilter = 'all' | ImportPlanEntry['action'] | 'blocking';

const filters: Array<{ id: PlanFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'copy', label: '复制' },
  { id: 'skip-identical', label: '相同跳过' },
  { id: 'conflict', label: '冲突' },
  { id: 'blocking', label: '阻止项' },
];

const actionCopy: Record<ImportPlanEntry['action'], { label: string; explanation: string }> = {
  copy: { label: '复制', explanation: '目标不存在，将按原相对路径创建副本。' },
  'skip-identical': { label: '相同跳过', explanation: '目标已有同一文件，不会再次写入。' },
  conflict: { label: '冲突', explanation: '目标已存在且内容不同；绝不覆盖，需要更换批次目录。' },
  blocked: { label: '已阻止', explanation: '来源或目标未通过安全检查，不会复制。' },
};

function parentPath(target: string): string {
  const slash = target.lastIndexOf('/');
  return slash > 0 ? target.slice(0, slash) : target;
}

function FinalCopyDialog({
  plan,
  onCancel,
  onConfirm,
}: {
  plan: ImportPlan;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const first = cancelRef.current;
      const last = confirmRef.current;
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel]);

  return (
    <div className="modal-backdrop import-confirmation" role="dialog" aria-modal="true" aria-labelledby="import-confirm-title">
      <div className="confirmation-dialog">
        <div className="confirmation-dialog__mark"><Copy size={25} /></div>
        <span className="eyebrow">最终确认</span>
        <h2 id="import-confirm-title">把挑选的素材复制到批次目录</h2>
        <p>来源文件会保留在原处。复制只创建新文件，目标存在时绝不覆盖。</p>
        <dl>
          <div><dt>只读来源</dt><dd>{plan.sourceRoot}</dd></div>
          <div><dt>批次目录</dt><dd>{plan.destinationRoot}</dd></div>
          <div><dt>准备复制</dt><dd>{plan.summary.copy} 个文件</dd></div>
          <div><dt>复制体积</dt><dd>{formatBytes(plan.summary.copyBytes)}</dd></div>
          <div><dt>相同文件</dt><dd>{plan.summary.skipped} 个将跳过</dd></div>
          <div><dt>新副本校验</dt><dd>{plan.verification === 'sha256' ? 'SHA-256 完整内容校验' : '写入与大小校验'}</dd></div>
        </dl>
        <div className="modal-actions">
          <button ref={cancelRef} className="button button--quiet" onClick={onCancel}>返回检查</button>
          <button ref={confirmRef} className="button button--primary" onClick={onConfirm}>
            <ShieldCheck size={17} />复制 {plan.summary.copy} 个文件
          </button>
        </div>
      </div>
    </div>
  );
}

export function ImportPlanStep({
  plan,
  onBack,
  onExecute,
}: {
  plan: ImportPlan;
  onBack: () => void;
  onExecute: () => void;
}) {
  const [filter, setFilter] = useState<PlanFilter>('all');
  const [confirming, setConfirming] = useState(false);
  const finalButtonRef = useRef<HTMLButtonElement>(null);
  const blocking = plan.summary.blocking > 0
    || plan.summary.conflicts > 0
    || plan.entries.some((entry) => entry.action === 'blocked')
    || plan.issues.some((issue) => issue.severity === 'blocking');
  const visibleEntries = useMemo(() => plan.entries.filter((entry) => {
    if (filter === 'all') return true;
    if (filter === 'blocking') return entry.action === 'blocked' || entry.action === 'conflict';
    return entry.action === filter;
  }), [filter, plan.entries]);


  return (
    <section className="import-plan" aria-label="检查复制计划">
      <div className="import-plan__body">
      <header className="import-plan__header">
        <div>
          <span className="eyebrow">检查复制计划</span>
          <h2>逐项检查这次无覆盖复制</h2>
          <p>计划已锁定来源、目标和文件身份；返回挑选会废弃这份计划。</p>
          <p>新副本校验：{plan.verification === 'sha256' ? 'SHA-256，发布前重新读取来源和副本。' : '写入成功与文件大小。'}</p>
        </div>
        <div className="import-plan__route" aria-label="复制路径">
          <span><small>只读来源</small><code>{plan.sourceRoot}</code></span>
          <ArrowRight size={18} />
          <span><small>批次目录</small><code>{plan.destinationRoot}</code></span>
        </div>
      </header>

      <div className="import-plan__summary" aria-label="计划统计">
        <span><small>来源文件夹</small><strong>{plan.summary.sourceFolders}</strong></span>
        <span><small>已选</small><strong>{plan.summary.selected}</strong></span>
        <span className="is-copy"><small>复制</small><strong>{plan.summary.copy}</strong></span>
        <span><small>相同跳过</small><strong>{plan.summary.skipped}</strong></span>
        <span className={plan.summary.conflicts ? 'is-danger' : ''}><small>冲突</small><strong>{plan.summary.conflicts}</strong></span>
        <span className={plan.summary.blocking ? 'is-danger' : ''}><small>阻止</small><strong>{plan.summary.blocking}</strong></span>
      </div>

      <div className="import-plan__facts">
        <span><FileCheck2 size={16} /><small>已选体积</small><strong>{formatBytes(plan.summary.selectedBytes)}</strong></span>
        <span><Copy size={16} /><small>实际复制</small><strong>{formatBytes(plan.summary.copyBytes)}</strong></span>
        <span><FolderTree size={16} /><small>创建目录</small><strong>{plan.foldersToCreate.length}</strong></span>
      </div>

      <div className="import-plan__issues">
        <PaginatedList items={plan.issues} label="复制计划问题">{issues => issues.map((issue) => (
          <Notice key={issue.id} tone={issue.severity === 'blocking' ? 'danger' : 'warning'} title={issue.severity === 'blocking' ? '这项问题会阻止复制' : '计划注意事项'}>
            {issue.message}{issue.path ? <code>{issue.path}</code> : null}
          </Notice>
        ))}</PaginatedList>
      </div>

      <div className="import-plan__filters" role="toolbar" aria-label="筛选计划条目">
        {filters.map((item) => (
          <button key={item.id} className={filter === item.id ? 'is-active' : ''} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      <div className="import-plan__sheet" role="region" aria-label="复制计划条目" tabIndex={0}>
        <PaginatedList items={visibleEntries} label="复制计划明细">{visible => {
          const grouped = new Map<string, ImportPlanEntry[]>();
          for (const entry of visible) {
            const parent = parentPath(entry.target);
            const group = grouped.get(parent);
            if (group) group.push(entry); else grouped.set(parent, [entry]);
          }
          return grouped.size ? [...grouped].map(([parent, entries]) => (
          <details key={parent} open>
            <summary><ChevronDown size={15} /><FolderTree size={16} /><code>{parent}</code><span>{visibleEntries.length > 100 ? '本页 ' : ''}{entries.length} 项</span></summary>
            <div>
              {entries.map((entry) => {
                const copy = actionCopy[entry.action];
                return (
                  <article key={entry.id} className={`import-plan-entry import-plan-entry--${entry.action}`}>
                    {entry.action === 'copy' || entry.action === 'skip-identical' ? <CheckCircle2 size={16} /> : entry.action === 'conflict' ? <AlertTriangle size={16} /> : <CircleAlert size={16} />}
                    <div><strong>{entry.relativePath.split('/').at(-1)}</strong><small>{copy.explanation}</small></div>
                    <span>{copy.label}</span>
                    <code>{entry.target}</code>
                  </article>
                );
              })}
            </div>
          </details>
        )) : (
          <div className="import-plan__empty">这个筛选下没有计划条目。</div>
        ); }}</PaginatedList>
      </div>

      </div>
      <footer className="import-plan__actions">
        <Button tone="quiet" onClick={onBack}><ArrowLeft size={17} />返回挑选</Button>
        <div>
          {blocking ? <span>解决所有冲突与阻止项后才能复制。</span> : <span>下一步仍会要求最终确认。</span>}
          <button ref={finalButtonRef} className="button button--primary" disabled={blocking} onClick={() => setConfirming(true)}>
            <ShieldCheck size={17} />最终确认
          </button>
        </div>
      </footer>

      {confirming ? (
        <FinalCopyDialog
          plan={plan}
          onCancel={() => {
            setConfirming(false);
            requestAnimationFrame(() => finalButtonRef.current?.focus());
          }}
          onConfirm={onExecute}
        />
      ) : null}
    </section>
  );
}
