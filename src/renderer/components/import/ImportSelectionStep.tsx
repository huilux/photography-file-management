import { Folder, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SetStateAction,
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
import { buildGalleryRows } from '../../lib/import-gallery';
import { formatBytes } from '../../lib/format';
import { Button, Notice } from '../Ui';
import { FileLocator, type FileLocation } from '../FileLocator';
import { ContinuousList } from '../ContinuousList';
import { CopyRoute } from './CopyRoute';
import { ImportPreview } from './ImportPreview';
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

function FolderBranch({
  folder,
  index,
  selected,
  depth,
  onSelectionChange,
  onNavigate,
}: {
  folder: ImportSourceFolderNode;
  index: ReturnType<typeof createImportSelectionIndex>;
  selected: ReadonlySet<string>;
  depth: number;
  onSelectionChange: (ids: readonly string[], checked: boolean) => void;
  onNavigate: (folderId: string) => void;
}) {
  const ids = index.byFolderSubtree.get(folder.id) ?? [];
  const state = selectionState(selected, ids);
  return (
    <li>
      <div className={`import-folder-node is-${state}`} style={{ paddingInlineStart: `min(${10 + depth * 12}px, 30%)` }}>
        <TriStateCheckbox
          state={state}
          label={`选择文件夹 ${folder.name}`}
          onChange={(checked) => onSelectionChange(ids, checked)}
        />
        <button type="button" title={folder.path} onClick={() => onNavigate(folder.id)}>
          <Folder size={14} />
          <span>{folder.name}</span>
          <small>{folder.directFileIds.length} / {folder.totalFileCount}</small>
        </button>
      </div>
      {folder.children.length > 0 ? (
        <ul>
          {folder.children.map((child) => (
            <FolderBranch
              key={child.id}
              folder={child}
              index={index}
              selected={selected}
              depth={depth + 1}
              onSelectionChange={onSelectionChange}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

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
  treeWidth,
  onTreeWidthChange,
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
  treeWidth: number;
  onTreeWidthChange: Dispatch<SetStateAction<number>>;
  onSelectedChange: (selected: Set<string>) => void;
}) {
  const [location, setLocation] = useState<FileLocation | null>(null);
  const [folderNavigation, setFolderNavigation] = useState({ id: '', activation: 0 });
  const [showTree, setShowTree] = useState(true);
  const hasBlockingIssue = issues.some((issue) => issue.severity === 'blocking');
  const rangeAnchor = useRef<string | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [bodyWidth, setBodyWidth] = useState(537);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const draggingTreeRef = useRef(false);
  const maxTreeWidth = () => Math.max(160, bodyWidth - 327);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? body.clientWidth;
      if (width <= 0) return;
      setBodyWidth(width);
      onTreeWidthChange((current) => Math.min(current, Math.max(160, width - 327)));
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [onTreeWidthChange]);
  const setClampedTreeWidth = (width: number) => {
    onTreeWidthChange(Math.round(Math.min(maxTreeWidth(), Math.max(160, width))));
  };
  const handleTreePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingTreeRef.current || !bodyRef.current) return;
    setClampedTreeWidth(event.clientX - bodyRef.current.getBoundingClientRect().left);
  };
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
  const orderedFileIds = useMemo(
    () => buildGalleryRows(projection, 1).flatMap((row) =>
      row.kind === 'file-row' ? row.files.map((file) => file.id) : []
    ),
    [projection],
  );
  const paths = useMemo(() => orderedFileIds.map(id => {
    const file = filesById.get(id)!;
    return file.folderRelativePath ? `${file.folderRelativePath}/${file.name}` : file.name;
  }), [orderedFileIds, filesById]);
  const changeMany = (ids: readonly string[], checked: boolean) => {
    rangeAnchor.current = null;
    onSelectedChange(setSelected(selected, ids, checked));
  };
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
      <div className="import-selection-toolbar">
        <Button tone="quiet" aria-expanded={showTree} aria-controls="import-folder-tree" onClick={() => setShowTree(!showTree)}>
          {showTree ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          {showTree ? '收起文件夹' : '展开文件夹'}
        </Button>
        {route}
        <span className="import-selection-count">{folders.length} 个顶层目录 · {extensions.length} 种格式 · 共 {filesById.size} 个文件</span>
        <Button tone="quiet" disabled={summary.files === filesById.size} onClick={() => changeMany(orderedFileIds, true)}>全选来源</Button>
        <Button tone="quiet" disabled={!summary.files} onClick={() => changeMany(orderedFileIds, false)}>清空选择</Button>
      </div>

      <div className="import-extension-strip" role="group" aria-label="按实际格式选择">
        <span className="eyebrow">按格式挑选</span>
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
        {paths.length > 0 && <FileLocator label="定位来源文件或相对路径" names={paths} onLocate={setLocation} />}
      </div>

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

      <div
        ref={bodyRef}
        className={`import-selection__body${showTree ? '' : ' is-tree-hidden'}`}
        style={{ '--import-tree-width': `${treeWidth}px` } as CSSProperties}
      >
        <aside id="import-folder-tree" className="import-folder-tree" aria-label="来源文件夹">
          <header><strong>来源文件夹</strong><span>本层 / 全部</span></header>
          <ul>
            <FolderBranch
              folder={rootFolder}
              index={index}
              selected={selected}
              depth={0}
              onSelectionChange={changeMany}
              onNavigate={(id) => setFolderNavigation((current) => ({
                id,
                activation: current.activation + 1,
              }))}
            />
          </ul>
        </aside>

        <div
          className="import-folder-resizer"
          role="separator"
          aria-label="调整文件树宽度"
          title="拖动调整文件树宽度"
          aria-orientation="vertical"
          aria-controls="import-folder-tree"
          aria-valuemin={160}
          aria-valuemax={maxTreeWidth()}
          aria-valuenow={treeWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            draggingTreeRef.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={handleTreePointerMove}
          onPointerUp={(event) => {
            draggingTreeRef.current = false;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => { draggingTreeRef.current = false; }}
          onLostPointerCapture={() => { draggingTreeRef.current = false; }}
          onDoubleClick={() => setClampedTreeWidth(210)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
            if (event.key === 'ArrowLeft') setClampedTreeWidth(treeWidth - 20);
            else if (event.key === 'ArrowRight') setClampedTreeWidth(treeWidth + 20);
            else if (event.key === 'Home') setClampedTreeWidth(160);
            else if (event.key === 'End') setClampedTreeWidth(maxTreeWidth());
            else return;
            event.preventDefault();
          }}
        />

        {!filesById.size ? <div className="inline-empty">没有可挑选的文件，请检查素材来源与隐藏项目设置。</div> : <VirtualFolderGallery
          projection={projection}
          selected={selected}
          previewOpen={previewFileId !== null}
          location={location}
          locatedId={location ? orderedFileIds[location.index] : undefined}
          focusedFolderId={folderNavigation.id}
          folderNavigationActivation={folderNavigation.activation}
          onFileSelectionChange={changeFile}
          onOpenPreview={setPreviewFileId}
        />}
      </div>

      <footer className="import-selection-summary">
        <div aria-live="polite">
          <strong>已选 {summary.files} 个文件 · {formatBytes(summary.bytes)}</strong>
          <small>{summary.files ? 'Shift 跨目录连选 · 空格勾选 · Enter 预览' : '每份文件独立勾选，同名 RAW、JPG 和附属文件互不联动'}</small>
        </div>
        {children}
      </footer>

      {previewFileId ? (
        <ImportPreview
          orderedFileIds={orderedFileIds}
          filesById={filesById}
          activeFileId={previewFileId}
          onActiveFileChange={setPreviewFileId}
          onClose={() => setPreviewFileId(null)}
        />
      ) : null}
    </section>
  );
}
