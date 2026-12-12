import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronDown, CircleAlert, FolderInput, FolderPlus, Link2, Paperclip, RotateCcw, ShieldCheck } from 'lucide-react';
import type { ClassificationIssue, ClassificationMove, ClassificationPlan, TimeLapseGroup } from '../../shared/contracts';
import { PURPOSE_LABELS } from '../../shared/classification-purpose';
import { formatBytes } from '../lib/format';
import { Button, Notice } from './Ui';
import { PaginatedList } from './PaginatedList';
import { PathDetails } from './PathDetails';

const purposes = ['ordinary', 'timelapse', 'proxy'] as const;
const targetOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function relative(root: string, path: string) {
  const prefix = root.endsWith('/') ? root : root + '/';
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function groupByDestination(moves: readonly ClassificationMove[]) {
  const groups = new Map<string, ClassificationMove[]>();
  for (const move of moves) {
    const key = `${move.purposeLabel ?? '普通素材'} · ${move.targetFolder}`;
    const group = groups.get(key);
    if (group) group.push(move);
    else groups.set(key, [move]);
  }
  return groups;
}

function MoveLine({ move, root }: { move: ClassificationMove; root: string }) {
  const source = relative(root, move.source);
  const target = relative(root, move.target);
  const prefix = target.slice(0, target.lastIndexOf('/') + 1);
  const filename = target.slice(prefix.length);
  const renamed = filename !== source.split('/').at(-1);
  const companion = move.kind === 'sidecar';
  const reason = move.purposeReason ?? '普通后缀规则';
  const shortReason = reason.replace(`手动指定：${root}/`, '手动指定：').replace(`手动指定：${root}`, '手动指定：目录第一层');
  return <details className={`plan-transfer plan-transfer--${move.kind}`}>
    <summary>
      <div className="plan-transfer__source">
        <code title={move.source}>{source}</code>
        <small title={reason}>{companion ? <><Paperclip size={13} />附属文件 · 跟随 {move.follows?.split('/').at(-1)}</> : shortReason}</small>
      </div>
      <ArrowRight size={16} aria-hidden="true" />
      <div className="plan-transfer__target">
        <code title={move.target}><span>{prefix}</span>{renamed ? <mark>{filename}</mark> : filename}</code>
        {renamed && <small>移动并改名</small>}
      </div>
      <span>{formatBytes(move.identity.size)}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </summary>
    <div className="transfer-detail">
      <dl>
        <div><dt>原路径</dt><dd><code>{move.source}</code></dd></div>
        <div><dt>目标路径</dt><dd><code>{move.target}</code></dd></div>
        {!companion && <div><dt>用途依据</dt><dd>{reason}</dd></div>}
        {move.follows && <div><dt>跟随主体</dt><dd><code>{move.follows}</code></dd></div>}
      </dl>
    </div>
  </details>;
}

function PlanIssue({ issue, onResolve }: {
  issue: ClassificationIssue;
  onResolve: (path: string, owner: string | null) => void;
}) {
  const blocked = issue.severity === 'blocking';
  const path = issue.path;
  return <div className={`plan-issue plan-issue--${issue.severity}`}>
    {blocked ? <CircleAlert size={18} /> : <AlertTriangle size={18} />}
    <div>
      <span className="plan-issue__severity">{blocked ? '阻止执行' : '需要留意'}</span>
      <strong>{issue.message}</strong>
      {path && <code>{path}</code>}
      {issue.code === 'ambiguous-sidecar' && path && issue.candidates && (
        <div className="sidecar-resolution">
          <span>选择主体素材</span>
          {issue.candidates.map(candidate => (
            <Button key={candidate} title={candidate} onClick={() => onResolve(path, candidate)}>
              <Link2 size={15} />{candidate.split('/').at(-1)}
            </Button>
          ))}
          <Button tone="quiet" onClick={() => onResolve(path, null)}>不是附属文件，保持原位</Button>
        </div>
      )}
    </div>
  </div>;
}

interface Props {
  plan: ClassificationPlan;
  timeLapseGroups: TimeLapseGroup[];
  onResolve: (path: string, owner: string | null) => void;
  onBack: () => void;
  onConfirm: () => void;
}

/** Keep the frozen plan separate from the projection selected for review. */
export function ClassificationPlanReview({ plan, timeLapseGroups, onResolve, onBack, onConfirm }: Props) {
  const { summary, root } = plan;
  const issuesRef = useRef<HTMLElement>(null);
  const movesRef = useRef<HTMLDivElement>(null);
  const stayingRef = useRef<HTMLDetailsElement>(null);
  const [filter, setFilter] = useState<typeof purposes[number] | 'all'>('all');
  const issues = useMemo(() => [...plan.issues].sort((a, b) =>
    Number(b.severity === 'blocking') - Number(a.severity === 'blocking')), [plan.issues]);
  const blocking = summary.blocking > 0 || issues.some(issue => issue.severity === 'blocking');
  const { moves, numbered, size, counts } = useMemo(() => {
    const groups = groupByDestination(plan.moves);
    const sequenceIds = new Set(timeLapseGroups.filter(group => group.sequenceNaming).map(group => group.id));
    const counts = { ordinary: 0, proxy: 0, timelapse: 0, skip: 0 };
    let size = 0;
    let numbered = false;
    for (const group of groups.values()) {
      if (group.some(move => move.timeLapseGroupId && sequenceIds.has(move.timeLapseGroupId))) {
        numbered = true;
        group.sort((a, b) => targetOrder.compare(a.target, b.target));
      }
      for (const move of group) {
        size += move.identity.size;
        counts[move.purpose ?? 'ordinary'] += 1;
      }
    }
    const moves = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, group]) => group);
    return { moves, numbered, size, counts };
  }, [plan.moves, timeLapseGroups]);
  const filtered = useMemo(() => filter === 'all' ? moves : moves.filter(move => (move.purpose ?? 'ordinary') === filter), [moves, filter]);
  function reveal(section: HTMLElement | null) {
    if (section instanceof HTMLDetailsElement) section.open = true;
    section?.scrollIntoView?.({ block: 'start' });
    section?.focus({ preventScroll: true });
  }
  function selectPurpose(next: typeof filter) {
    setFilter(next);
    requestAnimationFrame(() => reveal(movesRef.current));
  }

  return <div className="classification-stage plan-stage">
    <header className="plan-verdict">
      <div><FolderInput size={16} /><span>素材目录</span><PathDetails label="归类素材目录" path={root} /></div>
      <span>同一文件系统内移动 · 当前文件尚未移动</span>
    </header>
    <div className="plan-review">
      <aside className="move-scope" aria-label="移动范围">
        <header>
          <h2>移动计划</h2>
          <strong>{plan.moves.length} 个文件</strong>
          <span>共 {formatBytes(size)} · 创建 {summary.foldersToCreate} 个文件夹</span>
        </header>
        <nav className="plan-navigation" aria-label="计划内容定位">
          {issues.length > 0 && <Button tone="quiet" onClick={() => reveal(issuesRef.current)}>查看问题 · {issues.length}</Button>}
          <Button tone="quiet" aria-pressed={filter === 'all'} onClick={() => selectPurpose('all')}>移动明细 · {plan.moves.length}</Button>
          {plan.staying.length > 0 && <Button tone="quiet" onClick={() => reveal(stayingRef.current)}>保持原位 · {plan.staying.length}</Button>}
        </nav>
        <div className="plan-purpose-summary" role="group" aria-label="按用途汇总（含附属文件）">
          <h3>按用途核对 <small>含附属文件</small></h3>
          {purposes.map(purpose => <button key={purpose} className={`plan-purpose--${purpose}`}
            aria-pressed={filter === purpose} disabled={!counts[purpose]} onClick={() => selectPurpose(purpose)}>
            <span>{PURPOSE_LABELS[purpose]}</span><strong>{counts[purpose]} 个文件</strong>
          </button>)}
        </div>
        <dl className="plan-summary">
          <div><dt>素材移动</dt><dd>{summary.mediaMoves}</dd></div>
          <div><dt>附属跟随</dt><dd>{summary.sidecarMoves}</dd></div>
          <div><dt>保持原位</dt><dd>{summary.staying}</dd></div>
          <div className={blocking ? 'has-blocking' : ''}><dt>阻止项</dt><dd>{summary.blocking}</dd></div>
        </dl>
        <div className="classification-plan-policy">
          <p>目录第一层：{plan.includeRootFiles === false ? '未勾选，不参与' : '参与归类'}</p>
          <p>空来源文件夹：{plan.keepEmptySourceFolders === false ? '归类成功后清理，撤销时恢复' : '保留'}</p>
          <p>后缀排除：{plan.exclusions?.length ? plan.exclusions.map(item =>
            `${item.path === root ? '整个素材目录' : relative(root, item.path)} → ${item.extensions.join('、')}`).join('，') : '无'}</p>
        </div>
        {plan.sourceFolders.length > 0 && <details className="plan-sources">
          <summary><ChevronDown size={16} /><strong>来源文件夹</strong><span>{plan.sourceFolders.length} 处</span></summary>
          <PaginatedList items={plan.sourceFolders} label="归类来源目录">{folders => folders.map(folder => (
            <div className="plan-file" key={folder}><code>{folder}</code></div>
          ))}</PaginatedList>
        </details>}
        {plan.foldersToCreate.length > 0 && <details className="plan-sources">
          <summary><ChevronDown size={16} /><strong>新建文件夹</strong><span>{plan.foldersToCreate.length} 处</span></summary>
          <PaginatedList items={plan.foldersToCreate} label="归类新建目录">{folders => folders.map(folder => (
            <div className="plan-file" key={folder}><code>{folder}</code></div>
          ))}</PaginatedList>
        </details>}
      </aside>
      <section className="plan-content" aria-label="移动计划详情">
        {numbered && <Notice>延时连续编号已开启。按来源顺序核对原名与新名，标亮的文件名会随移动更改。</Notice>}
        <div className="plan-scroll" tabIndex={0} role="region" aria-label="移动计划文件">
          {issues.length > 0 && <section ref={issuesRef} id="classification-plan-issues" tabIndex={-1} className="plan-issues" aria-label="计划问题">
            <h3>需要处理与核对</h3>
            <PaginatedList items={issues} label="归类计划问题">{page => page.map(issue =>
              <PlanIssue key={issue.id} issue={issue} onResolve={onResolve} />)}</PaginatedList>
          </section>}
          <div className="plan-tree" ref={movesRef} id="classification-plan-moves" tabIndex={-1}>
            <h3 className="plan-section-title">
              <span>原路径</span><span>目标路径 · 相对于素材目录</span><span>大小</span>
            </h3>
            <PaginatedList items={filtered} label="归类移动明细">{visible =>
              [...groupByDestination(visible)].map(([folder, group]) => (
                <details key={folder} open className={`plan-move-group plan-purpose--${group[0].purpose ?? 'ordinary'}`}>
                  <summary>
                    <ChevronDown size={16} /><FolderPlus size={16} />
                    <span className="plan-group-purpose">{group[0].purposeLabel ?? '普通素材'}</span>
                    <strong>{relative(root, group[0].targetFolder)}</strong>
                    <span>{filtered.length > 100 ? '本页 ' : ''}{group.length} 个文件</span>
                  </summary>
                  {group.map(move => <MoveLine key={move.id} move={move} root={root} />)}
                </details>
              ))
            }</PaginatedList>
            {!filtered.length && <div className="inline-empty">没有需要移动的文件，请核对用途和保持原位的文件。</div>}
          </div>
          {plan.staying.length > 0 && <details ref={stayingRef} tabIndex={-1} id="classification-plan-staying" className="plan-staying">
            <summary><ChevronDown size={16} /><RotateCcw size={16} /><strong>保持原位</strong><span>{plan.staying.length} 个文件</span></summary>
            <PaginatedList items={plan.staying} label="归类保持原位">{files => files.map(file => (
              <div className="plan-file" key={file}><code>{file}</code></div>
            ))}</PaginatedList>
          </details>}
        </div>
      </section>
    </div>
    <div className="stage-actions stage-actions--split">
      <Button tone="quiet" onClick={onBack}><ArrowLeft size={17} />返回修改规则</Button>
      <div className="stage-actions__scope">
        {blocking ? <strong className="is-risk"><CircleAlert size={16} />请先解决全部阻止项</strong> :
          <span>{plan.keepEmptySourceFolders === false ? '清理已勾选的空来源目录' : '保留空来源目录'} · 移动不生成备份</span>}
        <strong>移动 {plan.moves.length} 份 · {formatBytes(size)}</strong>
      </div>
      <Button tone="primary" disabled={blocking} onClick={onConfirm}><ShieldCheck size={17} />确认并开始归类</Button>
    </div>
  </div>;
}
