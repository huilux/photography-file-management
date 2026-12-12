import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, FolderOpen } from 'lucide-react';
import type { BrowserFile, ClassificationFileSortField, SortDirection } from '../../../shared/contracts';
import { BrowserThumbnail } from '../BrowserThumbnail';
import { FileLocator } from '../FileLocator';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { mediaKind, MediaKindFilter, type KindFilter } from '../MediaKindFilter';
import { PathDetails } from '../PathDetails';
import { InspectorSidecars } from '../InspectorSidecars';
import { ThumbnailCheck } from '../ThumbnailCheck';
import { Button, IconButton } from '../Ui';
import { VirtualMediaGrid } from '../VirtualMediaGrid';
import { SelectionInspector, SelectionLoupe, useSelectionViewer } from '../SelectionViewer';
import type { MediaView } from '../MediaTools';

interface Props {
  directory: string;
  folderName: string;
  files: BrowserFile[];
  loaded: boolean;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  mode: MediaView;
  density: number;
  divider?: ReactNode;
  showInspector: boolean;
  selected: Set<string>;
  eligible: Set<string>;
  onToggle: (path: string, extend: boolean, visible: BrowserFile[]) => void;
  onSelectAll: (visible: BrowserFile[]) => void;
  onClear: () => void;
  sort: ClassificationFileSortField;
  direction: SortDirection;
  reorder: (sort: ClassificationFileSortField, direction: SortDirection) => void;
  roleFor: (file: BrowserFile) => { label: string; tone: string; reason: string };
  capture: (file: BrowserFile) => string;
  captureErrors: Record<string, string>;
  status: ReactNode;
  empty: ReactNode;
  views?: ReactNode;
  densityControl?: ReactNode;
  folderRole: string;
  inScope: boolean;
}

/** Viewing, marking files and including folders are independent operations. */
export function SubjectBrowser({
  directory, folderName, files, loaded, expanded, setExpanded, mode, density, divider, showInspector,
  selected, eligible, onToggle, onSelectAll, onClear, sort, direction, reorder, roleFor, capture, captureErrors,
  status, empty, views, densityControl, folderRole, inScope,
}: Props) {
  const grid = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<KindFilter>('all');
  const visible = useMemo(() => kind === 'all' ? files : files.filter(f => mediaKind(f) === kind), [kind, files]);
  const names = useMemo(() => visible.map(file => file.name), [visible]);
  const visiblePaths = useMemo(() => new Set(visible.map(file => file.path)), [visible]);
  const viewer = useSelectionViewer(visible, { mode, enabled: loaded && expanded, showInspector, scope: files });
  const { file, single, location, locate, setCursor, target, index, open } = viewer;
  const purpose = file ? roleFor(file) : null;
  const hidden = useMemo(() => {
    let count = 0;
    if (kind !== 'all') for (const path of selected) if (!visiblePaths.has(path)) count++;
    return count;
  }, [kind, selected, visiblePaths]);
  function mark(path: string, extend = false) {
    setCursor(path);
    if (!eligible.has(path)) return;
    onToggle(path, extend, visible);
  }
  const tool = <div className="subject-tools">
    <MediaKindFilter files={files} label="按类型查看本层文件" value={kind} onChange={value => {
      setKind(value);
      locate(null);
    }} />
    <FileLocator label="定位本层文件" names={names} onLocate={locate} />
    <label className="browser-sort">
      <span>排序</span>
      <select aria-label="文件排序" value={sort} onChange={event => reorder(event.target.value as ClassificationFileSortField, direction)}>
        <option value="name">文件名</option><option value="capture">拍摄时间</option><option value="modified">修改时间</option>
      </select>
    </label>
    <IconButton label={direction === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序'}
      onClick={() => reorder(sort, direction === 'asc' ? 'desc' : 'asc')}>
      {direction === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
    </IconButton>
  </div>;
  return <>
    <section className="media-grid-wrap classification-purpose-editor" aria-label="本层素材">
      <header className="media-grid-heading subject-heading">
        <h2><button type="button" className="subject-folder-toggle" aria-expanded={expanded} aria-controls="classification-files"
          aria-label={expanded ? '收起本层文件' : '展开本层文件'} title={directory} onClick={() => setExpanded(!expanded)}>
          <ChevronDown size={14} /><span className="end-ellipsis"><bdi dir="ltr">{folderName}</bdi></span>
        </button></h2>
        {loaded && expanded && files.length ? tool : null}
      </header>
      <div className="purpose-files" id="classification-files" hidden={!expanded}>
        {status}
        {loaded && files.length > 0 && <>
          {visible.length === 0 ? <div className="inline-empty">本层没有匹配的素材<Button onClick={() => setKind('all')}>显示全部类型</Button></div>
            : single && file ? <SelectionLoupe viewer={viewer} checked={selected.has(file.path)}
              disabled={!eligible.has(file.path)} onCheck={extend => mark(file.path, extend)} /> : <VirtualMediaGrid files={visible} gridRef={grid} thumbSize={density} listMode={mode === 'list'}
              className={`purpose-file-grid ${mode === 'list' ? 'is-list' : 'is-sheet'}`}
              location={location} selectedPath={target?.path ?? ''} onSelect={setCursor} retainSortPosition
              onRangeSelect={path => mark(path, true)} renderFile={(item, i) => {
                const chosen = eligible.has(item.path) && selected.has(item.path);
                const current = i === index;
                const role = roleFor(item);
                const time = capture(item);
                return <div key={item.path} className="purpose-file-card" data-list-index={i}
                  data-located={current && location?.index === i || undefined}>
                  <button type="button" data-grid-index={i} className={`media-card${current ? ' is-selected' : ''}${chosen ? ' is-batch-selected' : ''}`}
                    aria-label={`预览 ${item.name}`} aria-current={current || undefined} tabIndex={current ? 0 : -1}
                    title={item.path + '\n单击查看，双击预览，空格勾选'}
                    onClick={event => {
                      if (event.detail > 1) return;
                      if (event.shiftKey || event.ctrlKey || event.metaKey) mark(item.path, event.shiftKey);
                      else setCursor(item.path);
                    }}
                    onDoubleClick={() => open(item.path)}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
                      if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        if (!event.repeat) event.key === ' ' ? mark(item.path, event.shiftKey) : open(item.path);
                      }
                    }}>
                    <BrowserThumbnail file={item} root={grid} comparison={0} captureStatus=""
                      detail={<span className={`purpose-file-role purpose-badge--${role.tone}`} title={role.reason}>{role.label}</span>} />
                    {time && <small className="purpose-file-time" title={captureErrors[item.path] || time}>{time}</small>}
                  </button>
                  <ThumbnailCheck className="subject-check" name={item.name} checked={chosen} tabIndex={current ? 0 : -1}
                    disabled={!eligible.has(item.path)} onChange={(_, shift) => mark(item.path, shift)}
                    title={eligible.has(item.path) ? chosen ? '取消勾选' : '加入用途选择' : '已排除，保持原位'} />
                </div>;
              }} />}
        </>}
        {loaded && !files.length ? empty : null}
      </div>
      {!expanded && <div className="inline-empty"><Button onClick={() => setExpanded(true)}>显示本层素材</Button></div>}
      {loaded && expanded && files.length > 0 && <div className="subject-selection">
        {views}
        <span aria-live="polite"><span>本层文件 · </span>已选 {selected.size} / {files.length}
          {hidden > 0 && <em>（含筛选外 {hidden}）</em>}
        </span>
        <Button tone="quiet" disabled={!visible.some(f => eligible.has(f.path))} onClick={() => onSelectAll(visible)}
          aria-label={kind === 'all' ? '全选本层文件' : '全选当前结果'}>
          全选<span className="visually-hidden">{kind === 'all' ? '本层文件' : '当前结果'}</span>
        </Button>
        <Button tone="quiet" disabled={!selected.size} onClick={onClear} aria-label="清空选择">清空<span className="visually-hidden">选择</span></Button>
        {densityControl}
      </div>}
    </section>
    {divider}
    <SelectionInspector id="classification-inspector" viewer={viewer}
      afterMetadata={file && <InspectorSidecars file={file} />}>
      <dl className="subject-facts">
        <div><dt>所在目录</dt><dd><PathDetails label="正在查看的目录" path={directory} /></dd></div>
        <div>
          <dt>{file ? '当前用途' : '目录用途'}</dt>
          <dd className={`subject-purpose purpose-badge--${purpose?.tone ?? 'ordinary'}`}
            title={purpose ? `${purpose.label} · ${purpose.reason}` : folderRole}>{purpose?.label ?? folderRole}</dd>
        </div>
      </dl>
      {!inScope && <p className="subject-outside"><FolderOpen size={16} />此目录尚未勾选</p>}
    </SelectionInspector>
    {viewer.dialog && <FilePreviewDialog {...viewer.dialog} />}
  </>;
}
