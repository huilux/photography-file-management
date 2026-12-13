import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react';
import { BrowserPanelDivider } from '../BrowserPanelDivider';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { mediaKind, MediaKindFilter, type KindFilter } from '../MediaKindFilter';
import { MediaPanelTools, MediaViewSwitch, ThumbnailSize, useFolderNavigation, type MediaView } from '../MediaTools';
import { SelectionInspector, SelectionLoupe, useSelectionViewer } from '../SelectionViewer';
import { PathDetails } from '../PathDetails';
import { VideoDuration } from './VideoDuration';
import type { useBrowserPanels } from '../../lib/use-browser-panels';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type {
  ExtensionCount,
  ImportIssue,
  ImportSourceFile,
  ImportSourceFolderNode,
} from '../../../shared/contracts';
import {
  createImportProjectionIndex,
  createImportSelectionIndex,
  selectionState,
  selectionSummary,
  setSelected,
  type SelectionState,
} from '../../lib/import-selection';
import { galleryFiles } from '../../lib/import-gallery';
import { formatBytes } from '../../lib/format';
import { Button, Notice } from '../Ui';
import { FileLocator } from '../FileLocator';
import { ContinuousList } from '../ContinuousList';
import { CopyRoute } from './CopyRoute';
import { VirtualFolderGallery } from './VirtualFolderGallery';

function TriStateCheckbox({
  state,
  label,
  onChange,
}: {
  state: SelectionState;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'partial';
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={state === 'all'}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

const FolderBranch = memo(function Branch({
  folder,
  index,
  selected,
  depth,
  active,
  onSelectionChange,
  onNavigate,
}: {
  folder: ImportSourceFolderNode;
  index: ReturnType<typeof createImportSelectionIndex>;
  selected: ReadonlySet<string>;
  depth: number;
  active: string;
  onSelectionChange: (ids: readonly string[], checked: boolean) => void;
  onNavigate: (folderId: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const ids = index.byFolderSubtree.get(folder.id) ?? [];
  const state = selectionState(selected, ids);
  return (
    <li>
      <div className={`import-folder-node is-${state}`} style={{ paddingInlineStart: `min(${2 + depth * 12}px, 30%)` }}>
        {folder.children.length ? <button type="button" className="source-folder-toggle"
          aria-label={`${expanded ? '收起' : '展开'} ${folder.name} 的子目录`} aria-expanded={expanded}
          onClick={() => setExpanded(open => !open)}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button> : <span className="import-folder-spacer" />}
        <TriStateCheckbox
          state={state}
          label={`选择文件夹 ${folder.name}`}
          onChange={(checked) => onSelectionChange(ids, checked)}
        />
        <button type="button" className="import-folder-open" data-folder-open aria-pressed={folder.id === active}
          title={folder.path} onClick={() => onNavigate(folder.id)}>
          {folder.id === active ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span>{folder.name}</span>
          <small>{folder.directFileIds.length} / {folder.totalFileCount}</small>
        </button>
      </div>
      {folder.children.length > 0 ? (
        <ul hidden={!expanded}>
          {folder.children.map((child) => (
            <Branch
              key={child.id}
              folder={child}
              index={index}
              selected={selected}
              depth={depth + 1} active={active}
              onSelectionChange={onSelectionChange}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
});

export function ImportSelectionStep({
  sourceRoot,
  destinationRoot,
  route = <CopyRoute source={sourceRoot} destination={destinationRoot} />,
  children,
  filesById,
  folders,
  extensions,
  issues,
  selected,
  panels, mode, setMode, density, setDensity,
  onSelectedChange,
}: {
  route?: ReactNode;
  sourceRoot: string;
  destinationRoot: string;
  children: ReactNode;
  filesById: ReadonlyMap<string, ImportSourceFile>;
  folders: readonly ImportSourceFolderNode[];
  extensions: readonly ExtensionCount[];
  issues: readonly ImportIssue[];
  selected: ReadonlySet<string>;
  panels: ReturnType<typeof useBrowserPanels>;
  mode: MediaView;
  setMode: (mode: MediaView) => void;
  density: number;
  setDensity: (density: number) => void;
  onSelectedChange: (selected: Set<string>) => void;
}) {
  const [folderNavigation, setFolderNavigation] = useState({ id: '', activation: 0 });
  const navigateFolders = useFolderNavigation();
  const [kind, setKind] = useState<KindFilter>('all');
  const hasBlockingIssue = issues.some(issue => issue.severity === 'blocking');
  const rangeAnchor = useRef<string | null>(null);
  const { layoutRef, tree, inspector, showFolders, showInspector } = panels;
  const rootFolder = useMemo<ImportSourceFolderNode>(() => {
    const directFileIds = [...filesById.values()]
      .filter((file) => file.folderRelativePath === '')
      .map((file) => file.id);
    return {
      id: '',
      path: sourceRoot,
      relativePath: '',
      name: '来源根目录',
      directFileIds,
      totalFileCount: filesById.size,
      totalBytes: [...filesById.values()].reduce((total, file) => total + file.size, 0),
      extensions: extensions.map((item) => ({ ...item })),
      children: [...folders],
    };
  }, [extensions, filesById, folders, sourceRoot]);
  const sourceFolders = useMemo(() => [rootFolder], [rootFolder]);
  const projection = useMemo(
    () => createImportProjectionIndex(filesById, sourceFolders),
    [filesById, sourceFolders],
  );
  const index = useMemo(() => createImportSelectionIndex(projection), [projection]);
  const summary = useMemo(
    () => selectionSummary(selected, index.filesById),
    [index.filesById, selected],
  );
  const files = useMemo(() => galleryFiles(projection), [projection]);
  const visible = useMemo(() => kind === 'all' ? files : files.filter(file => mediaKind(file) === kind), [files, kind]);
  const visibleIds = useMemo(() => kind === 'all' ? undefined : new Set(visible.map(file => file.id)), [kind, visible]);
  const hidden = useMemo(() => visibleIds ? [...selected].filter(id => !visibleIds.has(id)).length : 0, [selected, visibleIds]);
  const orderedFileIds = useMemo(() => visible.map(file => file.id), [visible]);
  const paths = useMemo(() => visible.map(file => file.relativePath), [visible]);
  const viewer = useSelectionViewer(visible, { mode, enabled: true, showInspector, scope: files });
  const { file, target, dialog, location, locate, setCursor } = viewer;
  const navigateFolder = useCallback((id: string) => {
    const subtree = index.byFolderSubtree.get(id) ?? [];
    const key = subtree.find(item => !visibleIds || visibleIds.has(item));
    if (!key && subtree.length) setKind('all');
    const first = filesById.get(key ?? subtree[0]);
    if (first) setCursor(first.path);
    locate(null);
    setFolderNavigation(current => ({ id, activation: current.activation + 1 }));
  }, [filesById, index, locate, setCursor, visibleIds]);
  const changeMany = useCallback((ids: readonly string[], checked: boolean) => {
    rangeAnchor.current = null;
    onSelectedChange(setSelected(selected, ids, checked));
  }, [onSelectedChange, selected]);
  const changeFile = (id: string, checked: boolean, shift: boolean) => {
    if (shift && rangeAnchor.current !== null) {
      const start = orderedFileIds.indexOf(rangeAnchor.current);
      const end = orderedFileIds.indexOf(id);
      if (start >= 0 && end >= 0) {
        const range = orderedFileIds.slice(Math.min(start, end), Math.max(start, end) + 1);
        onSelectedChange(setSelected(selected, range, checked));
        return;
      }
    }
    rangeAnchor.current = id;
    onSelectedChange(setSelected(selected, [id], checked));
  };

  return (
    <section className="import-selection" aria-label="选择要复制的素材">
      <header className="import-selection-toolbar">
        {route ?? <span>选择要复制的素材</span>}
        <MediaPanelTools workspace="import" panels={panels} />
      </header>
      {issues.length > 0 ? (
        <Notice tone={hasBlockingIssue ? 'danger' : 'warning'}>
          <details className="import-scan-issues">
            <summary>扫描注意事项 · {issues.length} 项{hasBlockingIssue ? '，需解决阻止项后重新扫描' : ''}</summary>
            <ContinuousList items={issues} label="导入扫描问题" estimate={52} className="result-issues">{issue => (
              <p key={issue.id}>
                <strong>{issue.severity === 'blocking' ? '阻止复制' : '提示'} · </strong>
                {issue.message}{issue.path ? <code>{issue.path}</code> : null}
              </p>
            )}</ContinuousList>
          </details>
        </Notice>
      ) : null}

      <div ref={layoutRef} tabIndex={-1}
        className={`browser-layout import-selection__body${showFolders ? '' : ' browser-layout--no-folders'}${showInspector ? '' : ' browser-layout--no-inspector'}`}
        style={{ '--browser-tree-width': `${tree.width}px`, '--browser-inspector-width': `${inspector.width}px` } as CSSProperties}>
        <aside id="import-folder-tree" className="folder-rail import-folder-tree" aria-label="来源文件夹">
          <header className="folder-rail__toolbar">
            <strong>来源目录</strong>
            <Button tone="quiet" aria-label="全选来源" title="勾选全部来源文件" disabled={summary.files === filesById.size}
              onClick={() => changeMany(projection.orderedFileIds, true)}>全选<span className="visually-hidden">来源</span></Button>
            <Button tone="quiet" aria-label="清空选择" title="清空全部勾选" disabled={!summary.files} onClick={() => changeMany(projection.orderedFileIds, false)}>
              清空<span className="visually-hidden">选择</span>
            </Button>
          </header>
          <div className="source-selection__columns"><span>{folders.length} 个顶层目录</span><span>本层 / 全部</span></div>
          <ul className="import-folders" onKeyDown={navigateFolders}>
            <FolderBranch folder={rootFolder} index={index} selected={selected} depth={0}
              active={target?.folderRelativePath ?? folderNavigation.id}
              onSelectionChange={changeMany} onNavigate={navigateFolder} />
          </ul>
          <div className="import-extension-strip" role="group" aria-label="按实际格式选择">
            <h2>按格式勾选 <small>{extensions.length} 种</small></h2>
            <div className="import-extension-options">
              {extensions.map((item) => {
                const ids = index.byExtension.get(item.extension) ?? [];
                const state = selectionState(selected, ids);
                return (
                  <label key={item.extension} className={`import-extension-chip is-${state}`}>
                    <TriStateCheckbox
                      state={state}
                      label={`选择格式 ${item.extension}（${item.count} 个文件）`}
                      onChange={(checked) => changeMany(ids, checked)}
                    />
                    <strong>{item.extension}</strong>
                    <span>{item.count}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </aside>
        <BrowserPanelDivider side="left" controls="import-folder-tree" {...tree} />
        <section className="media-grid-wrap import-media" aria-label="来源素材">
          <header className="media-grid-heading subject-heading">
            <h2>来源素材</h2>
            {files.length > 0 && <div className="subject-tools">
              <MediaKindFilter label="按类型查看来源" files={files} value={kind} onChange={value => {
                setKind(value);
                locate(null);
              }} />
              <FileLocator label="定位来源文件或相对路径" names={paths} onLocate={locate} />
            </div>}
          </header>
          {!filesById.size ? <div className="inline-empty">没有可挑选的文件，请检查素材来源与隐藏项目设置。</div>
            : !visible.length ? <div className="inline-empty">来源没有匹配的素材<Button onClick={() => setKind('all')}>显示全部类型</Button></div>
            : viewer.single && file ? <SelectionLoupe viewer={viewer} checked={selected.has(file.id)}
                onCheck={extend => changeFile(file.id, !selected.has(file.id), extend)} />
            : <VirtualFolderGallery projection={projection} density={density} list={mode === 'list'} visibleIds={visibleIds}
                currentId={target?.id} onActivate={item => setCursor(item.path)}
                selected={selected} previewOpen={Boolean(dialog)} location={location}
                locatedId={location ? orderedFileIds[location.index] : undefined}
                focusedFolderId={folderNavigation.id} folderNavigationActivation={folderNavigation.activation}
                onFileSelectionChange={changeFile} onOpenPreview={id => viewer.open(filesById.get(id)!.path)} />}
          {!!files.length && <div className="subject-selection">
            <MediaViewSwitch label="导入浏览视图" mode={mode} onChange={setMode} />
            <span className="import-selection-count">共 {files.length} 个文件{visibleIds && ` · 显示 ${visible.length}`}{hidden > 0 && <em>（含筛选外勾选 {hidden}）</em>}</span>
            {visibleIds && <Button tone="quiet" disabled={!visible.length} onClick={() => changeMany(orderedFileIds, true)}>全选当前结果</Button>}
            {mode === 'grid' && <ThumbnailSize value={density} onChange={setDensity} />}
          </div>}
        </section>
        {showInspector && <BrowserPanelDivider side="right" controls="import-inspector" {...inspector} />}
        <SelectionInspector id="import-inspector" viewer={viewer}>
          {file && <dl className="subject-facts">
            <div><dt>来源位置</dt><dd><PathDetails label="来源文件" path={file.path} display={file.relativePath} /></dd></div>
            <div><dt>复制到</dt><dd><PathDetails label="拟复制目录"
              path={file.folderRelativePath ? destinationRoot.replace(/\/$/, '') + '/' + file.folderRelativePath : destinationRoot} /></dd></div>
            <div><dt>本次挑选</dt><dd className={selected.has(file.id) ? 'is-included' : ''}>{selected.has(file.id) ? '已勾选' : '未勾选'}</dd></div>
          </dl>}
          {!file && <div className="inline-empty">暂无可查看的素材</div>}
        </SelectionInspector>
      </div>

      <footer className="stage-actions import-selection-summary">
        <div aria-live="polite">
          <strong>已选 {summary.files} 个文件 · {formatBytes(summary.bytes)}</strong>
          <small>{summary.files ? 'Shift 跨目录连选 · 空格勾选 · Enter 预览' : '每份文件独立勾选，同名 RAW、JPG 和附属文件互不联动'}</small>
        </div>
        {children}
      </footer>

      {dialog && <FilePreviewDialog {...dialog} displayPath={dialog.file.relativePath}
        details={dialog.file.kind === 'video' ? <VideoDuration path={dialog.file.path} labelled /> : null} />}
    </section>
  );
}
