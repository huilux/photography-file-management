import { Folder, FolderOpen } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { ClassificationPurpose } from '../../../shared/contracts';

export interface Destination {
  path: string;
  count: number;
  detail: string;
  kind: ClassificationPurpose;
  ruleId?: string;
}

interface Branch {
  name: string;
  path: string;
  destinations: Destination[];
  children: Map<string, Branch>;
}

const natural = new Intl.Collator('zh-CN', { numeric: true });

/** Exact segment matches merge a destination. Display sorting must never
 * merge different on-disk names that happen to collate the same way. */
function buildTree(destinations: Destination[]) {
  const roots = new Map<string, Branch>();
  let depth = 1;
  for (const item of destinations) {
    let siblings = roots;
    let path = '';
    const segments = item.path.split('/');
    depth = Math.max(depth, segments.length);
    for (const name of segments) {
      path = path ? path + '/' + name : name;
      let branch = siblings.get(name);
      if (!branch) {
        branch = { name, path, destinations: [], children: new Map() };
        siblings.set(name, branch);
      }
      if (path === item.path) branch.destinations.push(item);
      siblings = branch.children;
    }
  }
  return { roots, depth };
}

function Folders({ nodes, onEdit }: { nodes: Map<string, Branch>; onEdit: (id: string) => void }) {
  const sorted = [...nodes.values()].sort((a, b) => natural.compare(a.name, b.name)
    || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return <ul>{sorted.map(({ name, path, destinations, children }) => {
    const count = destinations.reduce((sum, entry) => sum + entry.count, 0);
    const single = destinations.length === 1 ? destinations[0] : undefined;
    const ruleId = single?.ruleId;
    const contents = <>
      <Folder size={16} aria-hidden="true" />
      <span className="directory-sketch__text">
        <span className="directory-sketch__label">{name}</span>
        {single && single.detail !== name && <small className={`purpose-badge--${single.kind}`}>{single.detail}</small>}
      </span>
      {count > 0 && <strong>{count}</strong>}
    </>;
    return <li key={path}>
      {ruleId
        ? <button type="button" className="directory-sketch__name" title={path}
          aria-label={`编辑 ${path} 的 ${single.detail} 规则`} onClick={() => onEdit(ruleId)}>{contents}</button>
        : <div className="directory-sketch__name" title={path}>{contents}</div>}
      {destinations.length > 1 && <div className="directory-sketch__rules">
        {destinations.map(({ detail, ruleId: id, kind, count }, index) => id
          ? <button type="button" key={id} aria-label={`编辑 ${path} 的 ${detail} 规则`} onClick={() => onEdit(id)}>
            {detail} · {count}
          </button>
          : <small key={index} className={`purpose-badge--${kind}`}>{detail} · {count}</small>)}
      </div>}
      {children.size > 0 && <Folders nodes={children} onEdit={onEdit} />}
    </li>;
  })}</ul>;
}

/** Counts describe direct assignments, not a claim that the on-disk paths exist. */
export function DirectorySketch({ root, destinations, onEdit }: {
  root: string;
  destinations: Destination[];
  onEdit: (id: string) => void;
}) {
  const { roots, depth } = buildTree(destinations);
  return <div className="directory-sketch" style={{ '--branch-depth': depth } as CSSProperties}>
    <div className="directory-sketch__root"><FolderOpen size={16} aria-hidden="true" />
      <strong title={root} className="end-ellipsis"><bdi dir="ltr">{root.split('/').at(-1) || '/'}</bdi></strong>
    </div>
    {roots.size > 0 ? <Folders nodes={roots} onEdit={onEdit} /> : <p>分配后缀后，可在这里预览目录层级。</p>}
  </div>;
}
