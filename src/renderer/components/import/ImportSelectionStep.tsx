import { Folder } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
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
import { Notice } from '../Ui';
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
      <div className={`import-folder-node is-${state}`} style={{ paddingInlineStart: 9 + depth * 14 }}>
        <TriStateCheckbox
          state={state}
          label={`选择文件夹 ${folder.name}`}
          onChange={(checked) => onSelectionChange(ids, checked)}
        />
        <button type="button" onClick={() => onNavigate(folder.id)}>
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
  filesById,
  folders,
  extensions,
  issues,
  selected,
  treeWidth,
  onTreeWidthChange,
  onSelectedChange,
}: {
  sourceRoot: string;
  filesById: ReadonlyMap<string, ImportSourceFile>;
  folders: readonly ImportSourceFolderNode[];
  extensions: readonly ExtensionCount[];
  issues: readonly ImportIssue[];
  selected: ReadonlySet<string>;
  treeWidth: number;
  onTreeWidthChange: Dispatch<SetStateAction<number>>;
  onSelectedChange: (selected: Set<string>) => void;
}) {
  const [folderNavigation, setFolderNavigation] = useState({ id: '', activation: 0 });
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
  const changeMany = (ids: readonly string[], checked: boolean) => {
    onSelectedChange(setSelected(selected, ids, checked));
  };

  return (
    <section className="import-selection" aria-label="选择要复制的素材">
      <div className="import-contact-rail" aria-label="本次接触印样范围">
        <span><small>SOURCE</small><strong>{folders.length} 个顶层目录</strong></span>
        <span><small>FORMAT</small><strong>{extensions.length} 种实际格式</strong></span>
        <span className={summary.files > 0 ? 'is-live' : ''}>
          <small>SELECTED</small><strong>{summary.files} / {filesById.size}</strong>
        </span>
      </div>

      <div className="import-extension-strip" aria-label="按实际格式选择">
        <span className="eyebrow">FORMAT SCOPE</span>
        <div>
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

      {issues.length > 0 ? (
        <Notice tone={issues.some((issue) => issue.severity === 'blocking') ? 'danger' : 'warning'} title="扫描注意事项">
          本次扫描记录了 {issues.length} 个问题；阻止项需要解决后重新扫描。
        </Notice>
      ) : null}

      <div
        ref={bodyRef}
        className="import-selection__body"
        style={{ '--import-tree-width': `${treeWidth}px` } as CSSProperties}
      >
        <aside id="import-folder-tree" className="import-folder-tree" aria-label="来源文件夹">
          <header><span className="eyebrow">SOURCE TREE</span><strong>文件夹范围</strong></header>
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
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setClampedTreeWidth(treeWidth - 20);
            else if (event.key === 'ArrowRight') setClampedTreeWidth(treeWidth + 20);
            else if (event.key === 'Home') setClampedTreeWidth(160);
            else if (event.key === 'End') setClampedTreeWidth(maxTreeWidth());
            else return;
            event.preventDefault();
          }}
        />

        <VirtualFolderGallery
          projection={projection}
          selected={selected}
          focusedFolderId={folderNavigation.id}
          folderNavigationActivation={folderNavigation.activation}
          onFileSelectionChange={(fileId, checked) => changeMany([fileId], checked)}
          onOpenPreview={setPreviewFileId}
        />
      </div>

      <footer className="import-selection-summary" aria-live="polite">
        <span><small>当前挑选</small><strong>已选 {summary.files} 个文件</strong></span>
        <span><small>复制体积</small><strong>{formatBytes(summary.bytes)}</strong></span>
        <p>尚未复制。选择完成后将检查无覆盖复制计划。</p>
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
