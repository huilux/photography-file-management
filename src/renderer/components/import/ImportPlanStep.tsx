import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  Copy,
  FolderTree,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ImportPlan, ImportPlanEntry } from '../../../shared/contracts';
import { formatBytes } from '../../lib/format';
import { CopyRoute } from './CopyRoute';
import { Button, Notice } from '../Ui';
import { PaginatedList } from '../PaginatedList';
import { ConfirmationHint, ConfirmationModal } from '../ConfirmationModal';

type PlanFilter = 'all' | Exclude<ImportPlanEntry['action'], 'blocked'> | 'blocking';

const filters: Array<{ id: PlanFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'copy', label: '复制' },
  { id: 'skip-identical', label: '相同跳过' },
  { id: 'conflict', label: '冲突' },
  { id: 'blocking', label: '受阻文件' },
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
  blocking,
  onCancel,
  onConfirm,
}: {
  plan: ImportPlan;
  blocking: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmationModal className="import-confirmation" labelledBy="import-confirm-title" onCancel={onCancel}>
      <div className="confirmation-dialog">
        <div className="confirmation-body" role="region" aria-label="复制确认详情" tabIndex={0}>
          <div className="confirmation-dialog__mark"><Copy size={25} /></div>
          <span className="eyebrow">最终确认</span>
          <h2 id="import-confirm-title">把挑选的素材复制到批次目录</h2>
          <p>来源文件会保留在原处。复制只创建新文件，目标存在时绝不覆盖。</p>
          <ConfirmationHint />
          <dl>
            <div><dt>只读来源</dt><dd>{plan.sourceRoot}</dd></div>
            <div><dt>批次目录</dt><dd>{plan.destinationRoot}</dd></div>
            <div><dt>准备复制</dt><dd>{plan.summary.copy} 个文件</dd></div>
            <div><dt>复制体积</dt><dd>{formatBytes(plan.summary.copyBytes)}</dd></div>
            <div><dt>相同文件</dt><dd>{plan.summary.skipped} 个将跳过</dd></div>
            <div><dt>新副本校验</dt><dd>{plan.verification === 'sha256' ? 'SHA-256 完整内容校验' : '写入与大小校验'}</dd></div>
          </dl>
          {blocking ? <Notice tone="danger">计划存在冲突或阻止项，请返回检查。</Notice> : null}
        </div>
        <div className="modal-actions">
          <span className="modal-actions__scope">
            {formatBytes(plan.summary.copyBytes)} · {plan.verification === 'sha256' ? 'SHA-256 完整校验' : '写入与大小校验'}
          </span>
          <button data-confirmation-cancel className="button button--quiet" onClick={onCancel}>返回检查</button>
          <button data-confirmation-confirm disabled={blocking} className="button button--primary" onClick={onConfirm}>
            <ShieldCheck size={17} />复制 {plan.summary.copy} 个文件
          </button>
        </div>
      </div>
    </ConfirmationModal>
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
  const sheet = useRef<HTMLDivElement>(null);
  const finalButtonRef = useRef<HTMLButtonElement>(null);
  const summary = plan.summary;
  const blockedEntries = useMemo(() => plan.entries.filter(entry =>
    entry.action === 'blocked' || entry.action === 'conflict'), [plan.entries]);
  const blocking = summary.blocking > 0 || summary.conflicts > 0 || blockedEntries.length > 0
    || plan.issues.some(issue => issue.severity === 'blocking');
  const visibleEntries = useMemo(() => {
    if (filter === 'all') return plan.entries;
    if (filter === 'blocking') return blockedEntries;
    return plan.entries.filter(entry => entry.action === filter);
  }, [filter, plan.entries, blockedEntries]);
  const counts = { all: summary.selected, copy: summary.copy, 'skip-identical': summary.skipped,
    conflict: summary.conflicts, blocking: blockedEntries.length };
  const verification = plan.verification === 'sha256' ? 'SHA-256 完整校验' : '写入与大小校验';

  return (
    <section className="import-plan" aria-label="检查复制计划">
      <CopyRoute source={plan.sourceRoot} destination={plan.destinationRoot} />
      <div className="import-plan__body">
        <aside className="import-plan__summary" aria-label="计划统计">
          <header>
            <h2>复制计划</h2>
            <strong>{summary.copy} 个文件</strong>
            <span>实际复制 {formatBytes(summary.copyBytes)}</span>
          </header>
          <div className="import-plan__filters" role="group" aria-label="筛选计划条目">
            {filters.map(item => (
              <button key={item.id} aria-label={item.label} aria-description={`${counts[item.id]} 个文件`}
                className={counts[item.id] && (item.id === 'conflict' || item.id === 'blocking') ? 'is-risk' : undefined}
                aria-pressed={filter === item.id} onClick={() => {
                  setFilter(item.id);
                  if (sheet.current) sheet.current.scrollTop = 0;
                }}>
                {item.label}<strong>{counts[item.id]}</strong>
              </button>
            ))}
          </div>
          <dl className="import-plan__facts">
            <div><dt>已选体积</dt><dd>{formatBytes(summary.selectedBytes)}</dd></div>
            <div><dt>来源文件夹</dt><dd>{summary.sourceFolders}</dd></div>
            <div><dt>创建目录</dt><dd>{plan.foldersToCreate.length}</dd></div>
            <div><dt>阻止项</dt><dd>{summary.blocking}</dd></div>
          </dl>
          <div className="import-plan__verification">
            <strong><ShieldCheck size={16} />{verification}</strong>
            <p>{plan.verification === 'sha256'
              ? '发布前重新读取来源与副本，比较完整内容。相同跳过项不计入新副本校验。'
              : '确认副本写入成功且大小一致。返回挑选可改用 SHA-256。'}</p>
          </div>
        </aside>
        <section className="import-plan__review" aria-label="逐项核对复制位置">
          {plan.issues.length > 0 && <div className="import-plan__issues" role="region" aria-label="计划问题" tabIndex={0}>
            <PaginatedList items={plan.issues} label="复制计划问题">{issues => issues.map(issue => (
              <Notice key={issue.id} tone={issue.severity === 'blocking' ? 'danger' : 'warning'}
                title={issue.severity === 'blocking' ? '这项问题会阻止复制' : '计划注意事项'}>
                {issue.message}{issue.path && <code>{issue.path}</code>}
              </Notice>
            ))}</PaginatedList>
          </div>}
          <div className="import-plan__heading">
            <span>来源文件</span><span>大小</span><span>计划动作</span>
            <span>目标位置 · 相对于批次目录</span>
          </div>
          <div className="import-plan__sheet" role="region" aria-label="复制计划条目" tabIndex={0} ref={sheet}>
            <PaginatedList items={visibleEntries} label="复制计划明细">{visible => {
              const grouped = new Map<string, ImportPlanEntry[]>();
              for (const entry of visible) {
                const parent = parentPath(entry.target);
                const group = grouped.get(parent);
                if (group) group.push(entry); else grouped.set(parent, [entry]);
              }
              return grouped.size ? [...grouped].map(([parent, entries]) => (
                <details key={parent} className="import-plan-folder" open>
                  <summary title={parent}>
                    <ChevronDown size={16} /><FolderTree size={16} />
                    <code className="end-ellipsis"><bdi dir="ltr">{parent === plan.destinationRoot ? '批次目录第一层' : parent.slice(plan.destinationRoot.length).replace(/^\//, '')}</bdi></code>
                    <span>{visibleEntries.length > 100 ? '本页 ' : ''}{entries.length} 项</span>
                  </summary>
                  {entries.map(entry => <CopyLine key={entry.id} entry={entry} />)}
                </details>
              )) : <div className="inline-empty">这个筛选下没有计划条目。</div>;
            }}</PaginatedList>
          </div>
        </section>
      </div>
      <footer className="import-plan__actions stage-actions">
        <Button tone="quiet" onClick={onBack} title="返回会废弃这份计划，保留挑选"><ArrowLeft size={17} />返回挑选</Button>
        <div className="stage-actions__scope">
          {blocking ? <strong className="is-risk"><CircleAlert size={16} />解决所有冲突与阻止项后才能复制。</strong> :
            <span>来源只读 · 不覆盖 · {verification}</span>}
          <strong>复制 {summary.copy} 份 · {formatBytes(summary.copyBytes)}</strong>
        </div>
        <button ref={finalButtonRef} className="button button--primary" disabled={blocking} onClick={() => setConfirming(true)}>
          <ShieldCheck size={17} />最终确认
        </button>
      </footer>

      {confirming ? (
        <FinalCopyDialog
          plan={plan}
          blocking={blocking}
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

function CopyLine({ entry }: { entry: ImportPlanEntry }) {
  const [open, setOpen] = useState(false);
  const copy = actionCopy[entry.action];
  const name = entry.relativePath.split('/').at(-1);
  const blocked = entry.action === 'blocked' || entry.action === 'conflict';
  return (
    <details className={`import-plan-entry import-plan-entry--${entry.action}`}
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary title={`${entry.source} → ${entry.target}\n${copy.explanation}`}>
        <strong className="end-ellipsis"><bdi dir="ltr">{name}</bdi></strong>
        <span>{formatBytes(entry.identity.size)}</span>
        <span className="copy-action">{blocked && <AlertTriangle size={15} />}{copy.label}</span>
        <code className="end-ellipsis"><bdi dir="ltr">{entry.relativePath}</bdi></code>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      {open && <div className="transfer-detail">
        <p>{copy.explanation}</p>
        <dl>
          <div><dt>只读来源</dt><dd><code>{entry.source}</code></dd></div>
          <div><dt>目标路径</dt><dd><code>{entry.target}</code></dd></div>
        </dl>
      </div>}
    </details>
  );
}
