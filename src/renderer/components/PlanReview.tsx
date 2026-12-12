import { AlertTriangle, ArrowRight, ChevronDown, CircleAlert, CircleCheck, FileText, Folder, Paperclip } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, FileIdentity } from '../../shared/contracts';
import { formatBytes } from '../lib/format';
import { Button } from './Ui';
import { ContinuousList } from './ContinuousList';
import { FilePreviewDialog } from './FilePreviewDialog';
import { MappingDetails } from './PlanEntries';
import { Thumbnail } from './Thumbnail';

export function relative(root: string, path: string) {
  const prefix = root.endsWith('/') ? root : root + '/';
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

type Operation = 'copy' | 'move';
interface Issue {
  id: string;
  severity: string;
  message: string;
  path?: string;
}

/** Only the presentation is shared. The caller supplies full-plan totals,
 * blocking decisions, issue resolutions and the confirmation action. */
export function PlanReview<T extends Issue>({
  operation, count, bytes, stats, blocking, issues, resolve, policy, children,
}: {
  operation: Operation;
  count: number;
  bytes: number;
  stats: [string, number | string][];
  blocking: boolean;
  issues: readonly T[];
  resolve?: (issue: T) => ReactNode;
  policy: ReactNode;
  children: ReactNode;
}) {
  const issuesRef = useRef<HTMLElement>(null);
  const copy = operation === 'copy';
  const action = copy ? '复制' : '移动';
  const blockers = issues.filter(issue => issue.severity === 'blocking').length;
  function revealProblems() {
    const list = issuesRef.current?.querySelector<HTMLElement>('.continuous-list');
    if (!list) return;
    list.scrollTop = 0;
    list.focus();
    issuesRef.current?.scrollIntoView?.({ block: 'nearest' });
  }
  return <>
    <section className={`plan-scope ${copy ? 'import-plan__summary' : 'move-scope'}`} aria-label={copy ? '计划统计' : '移动范围'}>
      <header><h2>{action}计划</h2><strong>{count} 个文件</strong><span>{formatBytes(bytes)}</span></header>
      <dl className="plan-summary">
        {stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {issues.length ? <Button className={blocking ? 'has-blocking' : 'has-warnings'} tone="quiet" onClick={revealProblems}>
        {blocking ? <CircleAlert size={16} /> : <AlertTriangle size={16} />}查看问题 · {issues.length}
      </Button> : blocking ? <span className="has-blocking">存在阻止项</span> :
        <span className="plan-all-clear"><CircleCheck size={16} />未发现阻止项</span>}
    </section>
    <div className={`plan-review${issues.length ? ' has-issues' : ''}${copy ? ' import-plan__body' : ''}`}>
      <section className="plan-content" aria-label={action + '计划详情'}>{children}</section>
      <aside className="plan-inspector" aria-label="核对与处理" tabIndex={0}>
        {issues.length > 0 && <section ref={issuesRef} className="plan-issues" aria-label="计划问题">
          <h3 className={blocking ? 'has-blocking' : 'has-warnings'}>
            {blocking ? <CircleAlert size={16} /> : <AlertTriangle size={16} />}
            {blockers ? `${blockers} 项阻止执行` : blocking ? '存在阻止项' : '需要留意'}
            <small>共 {issues.length} 项</small>
          </h3>
          <ContinuousList items={issues} label={copy ? '复制计划问题' : '归类计划问题'} estimate={112}
            className={copy ? 'import-plan__issues' : undefined} itemKey={issue => issue.id}>
            {issue => <div className={`plan-issue plan-issue--${issue.severity}`}>
              {issue.severity === 'blocking' ? <CircleAlert size={18} /> : <AlertTriangle size={18} />}
              <div>
                <span className="plan-issue__severity">{issue.severity === 'blocking' ? '阻止执行' : '需要留意'}</span>
                <strong>{issue.message}</strong>
                {issue.path && <code>{issue.path}</code>}
                {resolve?.(issue)}
              </div>
            </div>}
          </ContinuousList>
        </section>}
        {policy}
      </aside>
    </div>
  </>;
}

export function PlanFolders({ folders, root, label, expanded }: {
  folders: readonly string[]; root: string; label: string; expanded: boolean;
}) {
  return folders.length ? <details className="plan-sources" open={expanded}>
    <summary><ChevronDown size={15} /><strong>新建文件夹</strong><span>{folders.length} 处</span></summary>
    <ContinuousList items={folders} label={label} estimate={40} className="plan-folders">
      {folder => <div className="plan-file"><Folder size={15} /><code title={folder}>{relative(root, folder)}</code></div>}
    </ContinuousList>
  </details> : null;
}

interface PlanItem {
  id: string;
  source: string;
  target: string;
  identity: FileIdentity;
}

interface PreviewOptions<T> {
  sourceRoot: string;
  destinationRoot: string;
  /** Resolve the original only. A target can be absent or belong to another file. */
  sourceFile: (entry: T) => FileDescriptor | null;
  destinationLabel: (entry: T) => string;
}

export function usePlanPreview<T extends PlanItem>(options: PreviewOptions<T>) {
  const [gallery, setGallery] = useState<{ entries: T[]; index: number } | null>(null);
  const entry = gallery?.entries[gallery.index];
  const file = entry && options.sourceFile(entry);
  function thumbnail(item: T, getVisible: () => T[]) {
    const source = options.sourceFile(item);
    if (!source) return null;
    const name = relative(options.sourceRoot, item.source);
    return <button type="button" className="move-line-preview" aria-label={`预览原文件 ${name}`} title={`预览原文件 · ${name}`}
      onClick={() => {
        const entries = getVisible().filter(options.sourceFile);
        const index = entries.indexOf(item);
        if (index >= 0) setGallery({ entries, index });
      }}>
      <Thumbnail path={source.path} kind={source.kind} identity={source.identity} ctimeMs={source.ctimeMs} size={160} lazy />
    </button>;
  }
  const dialog = gallery && entry && file && <FilePreviewDialog file={file} index={gallery.index}
    total={gallery.entries.length} onClose={() => setGallery(null)}
    displayPath={relative(options.sourceRoot, entry.source)}
    details={<span className="preview-destination end-ellipsis" title={entry.target}>
      <bdi dir="ltr">{options.destinationLabel(entry)} {relative(options.destinationRoot, entry.target)}</bdi>
    </span>}
    onMove={amount => setGallery(current => current && ({
      ...current, index: Math.max(0, Math.min(current.entries.length - 1, current.index + amount)),
    }))} />;
  return { thumbnail, dialog };
}

export function PlanColumns({ copy = false }: { copy?: boolean }) {
  return <h3 className="plan-section-title">
    <span>{copy ? '只读来源' : '原路径'}</span>
    <span>目标路径 · 相对于{copy ? '批次目录' : '素材目录'}</span>
    <span>动作</span><span>大小</span>
  </h3>;
}

export function TransferLine({
  item, sourceRoot, destinationRoot, expanded, action, reason, thumbnail, companion = false, className, children,
}: {
  item: PlanItem;
  sourceRoot: string;
  destinationRoot: string;
  expanded: Set<string>;
  action: string;
  reason?: string;
  thumbnail: ReactNode;
  companion?: boolean;
  className: string;
  children: ReactNode;
}) {
  const source = relative(sourceRoot, item.source);
  const target = relative(destinationRoot, item.target);
  const prefix = target.slice(0, target.lastIndexOf('/') + 1);
  const filename = target.slice(prefix.length);
  const original = source.slice(source.lastIndexOf('/') + 1);
  const directory = source.slice(0, Math.max(0, source.lastIndexOf('/')));
  const renamed = filename !== original;
  const copy = sourceRoot !== destinationRoot;
  return <div className="move-line">
    <MappingDetails id={item.id} expanded={expanded} className={`plan-transfer ${className}`} summary={
      <summary>
        <div className="plan-transfer__source">
          <strong title={item.source}>{original}</strong>
          <small title={item.source}>{directory || (copy ? '来源第一层' : '素材目录第一层')}</small>
        </div>
        <ArrowRight size={16} aria-hidden="true" />
        <div className="plan-transfer__target">
          <strong title={item.target}>{renamed ? <mark>{filename}</mark> : filename}</strong>
          <small title={item.target}>{prefix || (copy ? '批次目录第一层' : '素材目录第一层')}</small>
        </div>
        <span className="move-method" title={reason}>{action}</span>
        <span className="move-size">{formatBytes(item.identity.size)}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>}>
      <dl>
        <div><dt>{copy ? '只读来源' : '原路径'}</dt><dd><code>{item.source}</code></dd></div>
        <div><dt>目标路径</dt><dd><code>{item.target}</code></dd></div>
        {children}
      </dl>
    </MappingDetails>
    {thumbnail ?? <span className="move-line-file" aria-hidden="true">
      {companion ? <Paperclip size={18} /> : <FileText size={20} />}
    </span>}
  </div>;
}
