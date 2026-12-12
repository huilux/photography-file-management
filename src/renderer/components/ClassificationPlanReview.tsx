import { useCallback, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronDown, CircleAlert, CircleCheck, Folder, Link2, Paperclip, ShieldCheck } from 'lucide-react';
import type { ClassificationIssue, ClassificationMove, ClassificationPlan, FileDescriptor, TimeLapseGroup } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension, stemOf } from '../../shared/media-formats';
import { FilePreviewDialog } from './FilePreviewDialog';
import { Thumbnail } from './Thumbnail';
import { PURPOSE_LABELS } from '../../shared/classification-purpose';
import { formatBytes } from '../lib/format';
import { Button, Notice } from './Ui';
import { ContinuousList } from './ContinuousList';
import { MappingDetails, PlanEntries } from './PlanEntries';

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

function previewKind(move: ClassificationMove) {
  if (move.kind !== 'media') return null;
  const kind = mediaKindForExtension(extensionOf(move.source), []);
  return kind === 'image' || kind === 'raw' || kind === 'video' ? kind : null;
}

function sourceDescriptor(move: ClassificationMove): FileDescriptor {
  const name = move.source.split('/').at(-1)!;
  return {
    path: move.source, name, stem: stemOf(name), extension: extensionOf(name), kind: previewKind(move)!,
    identity: move.identity, size: move.identity.size, mtimeMs: move.identity.mtimeMs,
  };
}

function MoveLine({ move, root, expanded, onPreview }: {
  move: ClassificationMove;
  root: string;
  expanded: Set<string>;
  onPreview: () => void;
}) {
  const source = relative(root, move.source);
  const target = relative(root, move.target);
  const prefix = target.slice(0, target.lastIndexOf('/') + 1);
  const filename = target.slice(prefix.length);
  const original = source.slice(source.lastIndexOf('/') + 1);
  const directory = source.slice(0, Math.max(0, source.lastIndexOf('/')));
  const renamed = filename !== original;
  const companion = move.kind === 'sidecar';
  const kind = previewKind(move);
  const reason = move.purposeReason ?? '普通后缀规则';
  const shortReason = reason.replace(`手动指定：${root}/`, '手动指定：').replace(`手动指定：${root}`, '手动指定：目录第一层');
  return <div className="move-line">
    <MappingDetails id={move.id} expanded={expanded} className={`plan-transfer plan-transfer--${move.kind}`} summary={
    <summary>
      <div className="plan-transfer__source">
        <strong title={move.source}>{companion && <Paperclip size={13} aria-label="附属文件" />}{original}</strong>
        <small title={move.source}>{directory || '素材目录第一层'}</small>
      </div>
      <ArrowRight size={16} aria-hidden="true" />
      <div className="plan-transfer__target">
        <strong title={move.target}>{renamed ? <mark>{filename}</mark> : filename}</strong>
        <small title={move.target}>{prefix || '素材目录第一层'}</small>
      </div>
      <span className="move-method" title={companion ? move.follows : shortReason}>
        {companion ? '附属跟随' : renamed ? '移动并改名' : '移动'}
      </span>
      <span className="move-size">{formatBytes(move.identity.size)}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </summary>}>
      <dl>
        <div><dt>原路径</dt><dd><code>{move.source}</code></dd></div>
        <div><dt>目标路径</dt><dd><code>{move.target}</code></dd></div>
        {!companion && <div><dt>用途依据</dt><dd>{reason}</dd></div>}
        {move.follows && <div><dt>跟随主体</dt><dd><code>{move.follows}</code></dd></div>}
      </dl>
    </MappingDetails>
    {kind && <button type="button" className="move-line-preview" onClick={onPreview}
      aria-label={`预览原文件 ${source}`} title={`预览原文件 · ${source}`}>
      <Thumbnail path={move.source} kind={kind} identity={move.identity} size={160} lazy />
    </button>}
  </div>;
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
  onSelectSources: () => void;
  onBack: () => void;
  onConfirm: () => void;
}

/** Keep the frozen plan separate from the projection selected for review. */
export function ClassificationPlanReview({ plan, timeLapseGroups, onResolve, onSelectSources, onBack, onConfirm }: Props) {
  const { summary, root } = plan;
  const issuesRef = useRef<HTMLElement>(null);
  const [gallery, setGallery] = useState<{ items: ClassificationMove[]; index: number } | null>(null);
  const preview = gallery?.items[gallery.index];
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
  function revealProblems() {
    const list = issuesRef.current?.querySelector<HTMLElement>('.continuous-list');
    if (list) { list.scrollTop = 0; list.focus(); issuesRef.current?.scrollIntoView?.({ block: 'nearest' }); }
  }

  return <div className="classification-stage plan-stage">
    <section className="move-scope" aria-label="移动范围">
      <header>
        <h2>移动计划</h2>
        <strong>{plan.moves.length} 个文件</strong>
        <span>{formatBytes(size)}</span>
      </header>
      <dl className="plan-summary">
        <div><dt>素材移动</dt><dd>{summary.mediaMoves}</dd></div>
        <div><dt>附属跟随</dt><dd>{summary.sidecarMoves}</dd></div>
        <div><dt>新建目录</dt><dd>{summary.foldersToCreate}</dd></div>
        <div><dt>保持原位</dt><dd>{summary.staying}</dd></div>
      </dl>
      {issues.length ? <Button className={blocking ? 'has-blocking' : 'has-warnings'} tone="quiet" onClick={revealProblems}>
        {blocking ? <CircleAlert size={16} /> : <AlertTriangle size={16} />}查看问题 · {issues.length}
      </Button> : blocking ? <span className="has-blocking">存在阻止项</span> : <span className="plan-all-clear"><CircleCheck size={16} />未发现阻止项</span>}
    </section>
    <div className={`plan-review${issues.length ? ' has-issues' : ''}`}>
      <section className="plan-content" aria-label="移动计划详情">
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
          className="plan-scroll plan-tree" estimate={60} empty="没有需要移动的文件，请核对用途和保持原位的文件。"
          heading={<h3 className="plan-section-title">
            <span>原路径</span><span>目标路径 · 相对于素材目录</span><span>动作</span><span>大小</span>
          </h3>}>
          {(move, expanded, reviewEntries) => <MoveLine move={move} root={root} expanded={expanded}
            onPreview={() => {
              const items = reviewEntries().filter(previewKind);
              setGallery({ items, index: items.indexOf(move) });
            }} />}
        </PlanEntries>}
      </section>
      <aside className="plan-inspector" aria-label="核对与处理" tabIndex={0}>
        {issues.length > 0 ? <section ref={issuesRef} className="plan-issues" aria-label="计划问题">
          <h3 className={blocking ? 'has-blocking' : 'has-warnings'}>
            {blocking ? <CircleAlert size={16} /> : <AlertTriangle size={16} />}
            {blocking ? `${summary.blocking || issues.filter(issue => issue.severity === 'blocking').length} 项阻止执行` : '需要留意'}
            <small>共 {issues.length} 项</small>
          </h3>
          <ContinuousList items={issues} label="归类计划问题" estimate={112} itemKey={issue => issue.id}>
            {issue => <PlanIssue issue={issue} onResolve={onResolve} />}
          </ContinuousList>
        </section> : null}
        <section className="classification-plan-policy">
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
        {plan.foldersToCreate.length > 0 && <details className="plan-sources" open={!issues.length}>
          <summary><ChevronDown size={15} /><strong>新建文件夹</strong><span>{plan.foldersToCreate.length} 处</span></summary>
          <ContinuousList items={plan.foldersToCreate} label="归类新建目录" estimate={40} className="plan-folders">
            {folder => <div className="plan-file"><Folder size={15} /><code title={folder}>{relative(root, folder)}</code></div>}
          </ContinuousList>
        </details>}
      </aside>
    </div>
    {gallery && preview && <FilePreviewDialog file={sourceDescriptor(preview)} index={gallery.index}
      total={gallery.items.length} onClose={() => setGallery(null)}
      displayPath={relative(root, preview.source)}
      details={<span className="preview-destination end-ellipsis" title={preview.target}>
        <bdi dir="ltr">拟移至 {relative(root, preview.target)}</bdi>
      </span>}
      onMove={amount => setGallery(current => current && ({
        ...current, index: Math.max(0, Math.min(current.items.length - 1, current.index + amount)),
      }))} />}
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
