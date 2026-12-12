import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, FileText, FolderOpen, Maximize2, Paperclip, Square } from 'lucide-react';
import type { BrowserFile, ClassificationFileSortField, SortDirection } from '../../../shared/contracts';
import { useKeyboardMode, useNavigationKey } from '../../lib/keyboard-mode';
import { descriptorMetadata, fileReadKey, fileWithMetadataInfo } from '../../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys } from '../../lib/preview-shortcuts';
import { useFileMetadata } from '../../lib/use-file-metadata';
import { usePreviewFrame } from '../../lib/use-preview-frame';
import { formatBytes, formatDate } from '../../lib/format';
import { BrowserThumbnail } from '../BrowserThumbnail';
import { FileLocator, type FileLocation } from '../FileLocator';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { MediaKindFilter, type KindFilter } from '../MediaKindFilter';
import { PathDetails } from '../PathDetails';
import { MetadataDetails } from '../MetadataInspector';
import { SingleFilePreview } from '../SingleFilePreview';
import { ThumbnailCheck } from '../ThumbnailCheck';
import { Thumbnail } from '../Thumbnail';
import { Button, IconButton } from '../Ui';
import { VirtualFilmstrip } from '../VirtualFilmstrip';
import { VirtualMediaGrid } from '../VirtualMediaGrid';

export type SubjectView = 'grid' | 'single' | 'list';
interface Props {
  directory: string;
  folderName: string;
  files: BrowserFile[];
  loaded: boolean;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  mode: SubjectView;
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
  const loupe = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardMode();
  const navKey = useNavigationKey();
  const [kind, setKind] = useState<KindFilter>('all');
  const [cursor, setCursor] = useState('');
  const [location, setLocation] = useState<FileLocation | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const restoreLoupeButton = useRef(false);
  const single = mode === 'single';
  const visible = useMemo(() => kind === 'all' ? files : files.filter(f => f.kind === kind), [kind, files]);
  const names = useMemo(() => visible.map(file => file.name), [visible]);
  const visiblePaths = useMemo(() => new Set(visible.map(file => file.path)), [visible]);
  const index = Math.max(0, visible.findIndex(file => file.path === cursor));
  const target = loaded && expanded ? visible[index] : undefined;
  const previewIndex = preview === null ? -1 : visible.findIndex(file => file.path === preview);
  const shown = previewIndex >= 0;
  const metadataNeeded = !shown && (single || (showInspector && info));
  const media = target && ['image', 'raw', 'video'].includes(target.kind);
  const read = useFileMetadata(metadataNeeded && media ? target.path : undefined, undefined, fileReadKey(target));
  const metadata = target && (!metadataNeeded || !media) ? descriptorMetadata(target) : read.metadata;
  const { frame, waiting, showProgress } = usePreviewFrame({
    file: target ? fileWithMetadataInfo(target, metadata) : undefined, metadata,
  }, shown ? null : single ? 2048 : showInspector ? 760 : null, files);
  const { file, metadata: displayedMetadata } = frame;
  const purpose = file ? roleFor(file) : null;
  const showMetadata = info || single;
  const hidden = useMemo(() => {
    let count = 0;
    if (kind !== 'all') for (const path of selected) if (!visiblePaths.has(path)) count++;
    return count;
  }, [kind, selected, visiblePaths]);
  const oldMode = useRef(mode);
  const locate = useCallback((next: FileLocation | null) => {
    setLocation(next);
    if (next && visible[next.index]) setCursor(visible[next.index].path);
    if (next?.focus) loupe.current?.focus({ preventScroll: true });
  }, [visible]);
  useLayoutEffect(() => {
    if (oldMode.current === mode) return;
    oldMode.current = mode;
    if (!loaded || !expanded || shown) return;
    if (single) { setLocation(null); loupe.current?.focus({ preventScroll: true }); }
    else if (target) setLocation({ index, focus: true });
  }, [mode, expanded, loaded, shown, target, single, index]);
  useEffect(() => {
    if (preview && !shown) setPreview(null);
    if (!shown && restoreLoupeButton.current) {
      restoreLoupeButton.current = false;
      loupe.current?.querySelector<HTMLElement>('[data-loupe-open]')?.focus({ preventScroll: true });
    }
  }, [preview, shown]);
  function move(amount: number) {
    const next = visible[Math.min(visible.length - 1, Math.max(0, index + amount))];
    if (!next || target?.path === next.path) return;
    if (document.activeElement?.closest('.single-file-preview')) loupe.current?.focus({ preventScroll: true });
    setCursor(next.path);
  }
  function mark(path: string, extend = false) {
    setCursor(path);
    if (!eligible.has(path)) return;
    onToggle(path, extend, visible);
  }
  function open(path: string) {
    setCursor(path);
    setPreview(path);
  }
  const tool = <div className="subject-tools">
    <MediaKindFilter files={files} label="按类型查看本层文件" value={kind} onChange={value => {
      setKind(value);
      setLocation(null);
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
            : single && file ? <div className="browser-single-view" ref={loupe} tabIndex={-1} role="group" aria-label="单图浏览"
              onKeyDown={event => {
                if (shown || modifiedShortcut(event.nativeEvent) || ownsPreviewKeys(event.target)) return;
                const key = navKey(event);
                if (key === 'ArrowRight' || (keyboard === 'vim' && key === 'ArrowDown')) move(1);
                else if (key === 'ArrowLeft' || (keyboard === 'vim' && key === 'ArrowUp')) move(-1);
                else if (key === 'Home') move(-index);
                else if (key === 'End') move(visible.length - 1 - index);
                else if (key === 'Enter' && event.target === loupe.current && !event.repeat && !waiting) open(file.path);
                else if (key === ' ' && event.target === loupe.current && !event.repeat && !waiting) mark(file.path, event.shiftKey);
                else return;
                event.preventDefault();
              }}>
              <SingleFilePreview compact externalInspector file={file} covered={shown} pending={waiting}
                externalMetadata={displayedMetadata} externalMetadataLoading={read.loading}
                progressName={showProgress ? target?.name : undefined}
                position={{ index, total: visible.length, move }}
                headerActions={<>
                  <IconButton label={selected.has(file.path) ? '取消勾选当前文件' : '勾选当前文件'} aria-pressed={selected.has(file.path)}
                    disabled={waiting || !eligible.has(file.path)} onClick={() => mark(file.path)}>
                    {selected.has(file.path) ? <Check size={16} /> : <Square size={16} />}
                  </IconButton>
                  <IconButton label="全窗口预览" disabled={waiting} data-loupe-open onClick={() => {
                    restoreLoupeButton.current = true;
                    open(file.path);
                  }}><Maximize2 size={16} /></IconButton>
                </>} />
              {!shown && <VirtualFilmstrip files={visible} index={index} onSelect={next => move(next - index)} />}
            </div> : <VirtualMediaGrid files={visible} gridRef={grid} thumbSize={density} listMode={mode === 'list'}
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
    <aside id="classification-inspector" className="media-inspector subject-inspector" hidden={!showInspector}
      aria-label="素材检查器" aria-busy={waiting || undefined}>
      <header className="browser-inspector-heading"><h2>检查器</h2></header>
      {file && showInspector && <div className="subject-inspection">
        {!single && <div className="media-inspector__preview" onDoubleClick={() => !waiting && open(file.path)}>
          {file.kind === 'other' ? <FileText size={32} /> :
            <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs} size={760} alt={file.name} progressive retryable />}
          <IconButton label="全窗口预览" disabled={waiting} onClick={() => open(file.path)}><Maximize2 size={16} /></IconButton>
        </div>}
        <div className="media-inspector__title">
          <span className={`format-stamp format-stamp--${file.kind}`}>{file.extension}</span>
          <strong className="end-ellipsis" title={file.name}><bdi dir="ltr">{file.name}</bdi></strong>
          <small>{formatBytes(file.size)} · {formatDate(file.mtimeMs)}</small>
        </div>
      </div>}
      <dl className="subject-facts">
        <div><dt>所在目录</dt><dd><PathDetails label="正在查看的目录" path={directory} /></dd></div>
        <div>
          <dt>{file ? '当前用途' : '目录用途'}</dt>
          <dd className={`purpose-badge--${purpose?.tone ?? 'ordinary'}`} title={purpose?.reason}>{purpose?.label ?? folderRole}</dd>
        </div>
        {file?.sidecars?.length ? <div><dt>附属文件</dt><dd>{file.sidecars.map(path =>
          <span className="subject-companion" key={path} title={path}><Paperclip size={13} />{path.split('/').at(-1)}</span>)}</dd></div> : null}
        {file?.possibleSidecars?.length ? <div><dt>归属待核对</dt><dd>{file.possibleSidecars.length} 个附属文件</dd></div> : null}
      </dl>
      {!inScope && <p className="subject-outside"><FolderOpen size={16} />此目录尚未勾选</p>}
      {file && showInspector && <>
        {!single && <button type="button" className="subject-metadata-toggle" aria-label="文件信息"
          aria-expanded={info} onClick={() => setInfo(value => !value)}>
          拍摄参数与元数据<ChevronDown size={15} />
        </button>}
        {showMetadata && <MetadataDetails embedded file={file} metadata={displayedMetadata}
          onRetry={media ? read.retry : undefined} loading={waiting || read.loading} />}
      </>}
    </aside>
    {shown && <FilePreviewDialog file={visible[previewIndex]} index={previewIndex} total={visible.length}
      onClose={() => setPreview(null)} onMove={amount => setPreview(visible[Math.max(0, Math.min(visible.length - 1, previewIndex + amount))].path)} />}
  </>;
}
