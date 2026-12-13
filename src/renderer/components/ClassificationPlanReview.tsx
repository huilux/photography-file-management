import { useCallback, useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, CircleAlert, Link2, ShieldCheck } from 'lucide-react';
import type { ClassificationIssue, ClassificationMove, ClassificationPlan, FileDescriptor, TimeLapseGroup } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension, stemOf } from '../../shared/media-formats';
import { PlanColumns, PlanFolders, PlanReview, relative, TransferLine, usePlanPreview } from './PlanReview';
import { PURPOSE_LABELS } from '../../shared/classification-purpose';
import { formatBytes } from '../lib/format';
import { Button, Notice } from './Ui';
import { ContinuousList } from './ContinuousList';
import { PlanEntries } from './PlanEntries';

const purposes = ['ordinary', 'timelapse', 'proxy'] as const;
const targetOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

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

function sourceDescriptor(move: ClassificationMove): FileDescriptor | null {
  if (move.kind !== 'media') return null;
  const kind = mediaKindForExtension(extensionOf(move.source), []);
  if (kind !== 'image' && kind !== 'raw' && kind !== 'video') return null;
  const name = move.source.split('/').at(-1)!;
  return {
    path: move.source, name, stem: stemOf(name), extension: extensionOf(name), kind,
    identity: move.identity, size: move.identity.size, mtimeMs: move.identity.mtimeMs,
  };
}

function SidecarResolution({ issue, onResolve }: {
  issue: ClassificationIssue;
  onResolve: (path: string, owner: string | null) => void;
}) {
  const path = issue.path;
  if (issue.code !== 'ambiguous-sidecar' || !path || !issue.candidates) return null;
  return (
    <div className="sidecar-resolution">
      <span>选择主体素材</span>
      {issue.candidates.map(candidate => (
        <Button key={candidate} title={candidate} onClick={() => onResolve(path, candidate)}>
          <Link2 size={15} />{candidate.split('/').at(-1)}
        </Button>
      ))}
      <Button tone="quiet" onClick={() => onResolve(path, null)}>不是附属文件，保持原位</Button>
    </div>
  );
}

interface Props {
  plan: ClassificationPlan;
  timeLapseGroups: TimeLapseGroup[];
  onResolve: (path: string, owner: string | null) => void;
  onSelectSources: () => void;
  onBack: () => void;
  onConfirm: () => void;
}

/** Keep the frozen plan separate from the projection selected for review. */
export function ClassificationPlanReview({ plan, timeLapseGroups, onResolve, onSelectSources, onBack, onConfirm }: Props) {
  const { summary, root } = plan;
  const preview = usePlanPreview<ClassificationMove>({
    sourceRoot: root, destinationRoot: root, sourceFile: sourceDescriptor, destinationLabel: () => '拟移至',
  });
  const [staying, setStaying] = useState(false);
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
  const folderFor = useCallback((move: ClassificationMove) => ({
    key: `${move.purposeLabel ?? '普通素材'} · ${move.targetFolder}`,
    name: relative(root, move.targetFolder) || '素材目录第一层',
    path: move.targetFolder,
    purpose: move.purposeLabel ?? '普通素材',
    tone: `plan-move-group plan-purpose--${move.purpose ?? 'ordinary'}`,
  }), [root]);
  function selectPurpose(next: typeof filter) {
    setFilter(next);
    setStaying(false);
  }
  return <div className="classification-stage plan-stage">
    <PlanReview operation="move" count={plan.moves.length} bytes={size} blocking={blocking} issues={issues}
      stats={[['素材移动', summary.mediaMoves], ['附属跟随', summary.sidecarMoves], ['新建目录', summary.foldersToCreate], ['保持原位', summary.staying]]}
      resolve={issue => <SidecarResolution issue={issue} onResolve={onResolve} />}
      policy={<>
        <section className="plan-policy">
          <h3><ShieldCheck size={16} />移动前核对</h3>
          <p>同一文件系统内移动。当前文件尚未移动。</p>
          <dl>
            <div><dt>目录第一层</dt><dd>{plan.includeRootFiles === false ? '未勾选，不参与' : '参与归类'}</dd></div>
            <div><dt>空来源文件夹</dt><dd>{plan.keepEmptySourceFolders === false ? '归类成功后清理，撤销时恢复' : '保留'}</dd></div>
            <div><dt>后缀排除</dt><dd>{plan.exclusions?.length ? plan.exclusions.map(item =>
              `${item.path === root ? '整个素材目录' : relative(root, item.path)} → ${item.extensions.join('、')}`).join('，') : '无'}</dd></div>
          </dl>
          {numbered && <Notice>延时连续编号已开启。按来源顺序核对原名与新名，标亮的文件名会随移动更改。</Notice>}
        </section>
        {plan.sourceFolders.length > 0 && <details className="plan-sources">
          <summary><ChevronDown size={15} /><strong>来源文件夹</strong><span>{plan.sourceFolders.length} 处</span></summary>
          <ContinuousList items={plan.sourceFolders} label="归类来源目录" estimate={40} className="plan-folders">
            {folder => <div className="plan-file"><code>{folder}</code></div>}
          </ContinuousList>
        </details>}
        <PlanFolders root={root} folders={plan.foldersToCreate} label="归类新建目录" expanded={!issues.length} />
      </>}>
      <nav className="plan-navigation" aria-label="计划内容定位">
        <Button tone="quiet" aria-pressed={!staying && filter === 'all'} onClick={() => selectPurpose('all')}>
          移动明细 · {plan.moves.length}
        </Button>
        <div className="plan-purpose-summary" role="group" aria-label="按用途汇总（含附属文件）">
          {purposes.map(purpose => <button type="button" key={purpose} className={`plan-purpose--${purpose}`}
            aria-pressed={!staying && filter === purpose} disabled={!counts[purpose]} onClick={() => selectPurpose(purpose)}>
            <span>{PURPOSE_LABELS[purpose]}</span><strong>{counts[purpose]}</strong>
          </button>)}
        </div>
        {plan.staying.length > 0 && <Button tone="quiet" aria-pressed={staying} onClick={() => setStaying(true)}>
          保持原位 · {plan.staying.length}
        </Button>}
      </nav>
      {staying ? <>
        <h3 className="plan-stay-title">保持原位 · {plan.staying.length} 个文件</h3>
        <ContinuousList items={plan.staying} label="归类保持原位" className="plan-scroll plan-staying" estimate={40}>
          {file => <div className="plan-file"><code>{file}</code></div>}
        </ContinuousList>
      </> : <PlanEntries key={filter} entries={filtered} folderFor={folderFor} label="归类移动明细"
        className="plan-scroll plan-tree" estimate={54} empty="没有需要移动的文件，请核对用途和保持原位的文件。"
        heading={<PlanColumns />}>
        {(move, expanded, reviewEntries) => {
          const companion = move.kind === 'sidecar';
          const renamed = move.source.split('/').at(-1) !== move.target.split('/').at(-1);
          const reason = move.purposeReason ?? '普通后缀规则';
          return <TransferLine item={move} sourceRoot={root} destinationRoot={root} expanded={expanded}
            className={`plan-transfer--${move.kind}`} companion={companion}
            action={companion ? '附属跟随' : renamed ? '移动并改名' : '移动'}
            reason={companion ? move.follows : reason} thumbnail={preview.thumbnail(move, reviewEntries)}>
            {!companion && <div><dt>用途依据</dt><dd>{reason}</dd></div>}
            {move.follows && <div><dt>跟随主体</dt><dd><code>{move.follows}</code></dd></div>}
          </TransferLine>;
        }}
      </PlanEntries>}
    </PlanReview>
    {preview.dialog}
    <div className="stage-actions stage-actions--split">
      <Button tone="quiet" onClick={onBack}><ArrowLeft size={17} />返回修改规则</Button>
      <Button tone="quiet" onClick={onSelectSources}>重选素材</Button>
      <div className="stage-actions__scope">
        {blocking ? <strong className="is-risk"><CircleAlert size={16} />请先解决全部阻止项</strong> :
          <span>{plan.keepEmptySourceFolders === false ? '清理已勾选的空来源目录' : '保留空来源目录'} · 移动不生成备份</span>}
        <strong>移动 {plan.moves.length} 份 · {formatBytes(size)}</strong>
      </div>
      <Button tone="primary" disabled={blocking} onClick={onConfirm}><ShieldCheck size={17} />确认并开始归类</Button>
    </div>
  </div>;
}
