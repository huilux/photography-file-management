import { File, FolderOpen } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import type { ImportSourceFile } from '../../../shared/contracts';
import {
  buildGalleryRows,
  visibleGalleryRows,
} from '../../lib/import-gallery';
import type { ImportProjectionIndex } from '../../lib/import-selection';
import { formatBytes } from '../../lib/format';
import { Thumbnail } from '../Thumbnail';
import { VideoDuration } from './VideoDuration';

const CARD_WIDTH = 184;

export function VirtualFolderGallery({
  projection,
  selected,
  focusedFolderId,
  folderNavigationActivation,
  onFileSelectionChange,
  onOpenPreview,
}: {
  projection: ImportProjectionIndex;
  selected: ReadonlySet<string>;
  focusedFolderId: string | null;
  folderNavigationActivation: number;
  onFileSelectionChange: (fileId: string, checked: boolean, shift: boolean) => void;
  onOpenPreview: (fileId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(760);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const columns = Math.max(1, Math.floor(Math.max(CARD_WIDTH, width - 24) / CARD_WIDTH));
  const rows = useMemo(
    () => buildGalleryRows(projection, columns),
    [columns, projection],
  );
  const totalHeight = rows.at(-1)
    ? (rows.at(-1)?.top ?? 0) + (rows.at(-1)?.height ?? 0)
    : 0;
  const visibleRows = useMemo(
    () => visibleGalleryRows(rows, scrollTop, viewportHeight, viewportHeight * 2),
    [rows, scrollTop, viewportHeight],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setWidth(rect.width);
      setViewportHeight(rect.height || container.clientHeight || 640);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (focusedFolderId === null || folderNavigationActivation === 0 || !containerRef.current) return;
    const header = rows.find((row) => row.kind === 'folder-header' && row.folder.id === focusedFolderId);
    if (header) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      containerRef.current.scrollTo({
        top: header.top,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [focusedFolderId, folderNavigationActivation, rows]);

  return (
    <div
      className="import-gallery"
      ref={containerRef}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      aria-label="按来源文件夹分组的素材图库"
    >
      <div className="import-gallery__spacer" style={{ height: totalHeight }}>
        {visibleRows.map((row) => {
          const style: CSSProperties = { top: row.top, height: row.height };
          if (row.kind === 'group-gap') {
            return <div className="import-gallery__gap" key={`gap:${row.folderId}`} style={style} />;
          }
          if (row.kind === 'folder-header') {
            return (
              <div className="import-gallery__folder-header" key={`folder:${row.folder.id || 'root'}`} style={style}>
                <FolderOpen size={15} />
                <strong>{row.folder.relativePath || '来源根目录'}</strong>
                <span>{row.folder.directFileIds.length} 个当前层文件</span>
              </div>
            );
          }
          return (
            <div
              className="import-gallery__file-row"
              key={`row:${row.folderId}:${row.top}`}
              style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {row.files.map((file) => (
                <ImportFileCard
                  key={file.id}
                  file={file}
                  selected={selected.has(file.id)}
                  galleryRef={containerRef}
                  onSelectionChange={(checked, shift) => onFileSelectionChange(file.id, checked, shift)}
                  onOpen={() => onOpenPreview(file.id)}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ImportFileCard({
  file,
  selected,
  galleryRef,
  onSelectionChange,
  onOpen,
}: {
  file: ImportSourceFile;
  selected: boolean;
  galleryRef: RefObject<HTMLDivElement | null>;
  onSelectionChange: (checked: boolean, shift: boolean) => void;
  onOpen: () => void;
}) {
  const hasMediaPreview = ['image', 'raw', 'video'].includes(file.kind);
  return (
    <article
      className={`import-file-card ${selected ? 'is-selected' : ''}`}
      data-file-id={file.id}
      tabIndex={0}
      aria-label={`${file.name}，${file.extension || '无后缀'}，${formatBytes(file.size)}`}
      onDoubleClick={(event) => {
        event.currentTarget.focus();
        onOpen();
      }}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (event.key === ' ' && event.target === event.currentTarget) {
          event.preventDefault();
          if (!event.repeat) onSelectionChange(!selected, event.shiftKey);
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <label className="import-file-card__check" title={selected ? '取消选择文件' : '选择文件'} onDoubleClick={(event) => event.stopPropagation()}>
        <input
          type="checkbox"
          aria-label={`选择文件 ${file.name}`}
          checked={selected}
          onChange={(event) => onSelectionChange(
            event.target.checked,
            event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey,
          )}
          onClick={(event) => event.stopPropagation()}
        />
      </label>
      <div className="import-file-card__visual">
        {hasMediaPreview ? (
          <Thumbnail
            path={file.path}
            kind={file.kind}
            identity={file.identity}
            ctimeMs={file.ctimeMs}
            size={320}
            alt={file.name}
            lazy
            root={galleryRef}
          />
        ) : (
          <div className="import-file-card__generic"><File size={38} strokeWidth={1.25} /></div>
        )}
        <span>{file.extension || 'FILE'}</span>
      </div>
      <div className="import-file-card__meta">
        <strong title={file.name}>{file.name}</strong>
        <small>
          {formatBytes(file.size)}
          {file.kind === 'video' ? (
            <VideoDuration path={file.path} lazy root={galleryRef} />
          ) : null}
        </small>
      </div>
    </article>
  );
}
