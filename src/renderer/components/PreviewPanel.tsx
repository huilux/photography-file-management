import { Columns2, Copy, FolderSearch, SquareArrowOutUpRight, PanelRightOpen, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { Thumbnail } from './Thumbnail';
import { MetadataInspector } from './MetadataInspector';
import { OpenWithDialog } from './OpenWithDialog';
import { IconButton, Notice } from './Ui';
import { errorMessage } from '../lib/format';

const importInspectorStorageKey = 'photography.importPreview.showInspector';
let importInspectorVisibilityInMemory = false;

function initialInspectorVisibility(compact: boolean): boolean {
  if (!compact) return true;
  try {
    return window.localStorage.getItem(importInspectorStorageKey) === 'true';
  } catch {
    return importInspectorVisibilityInMemory;
  }
}

export function PreviewPanel({
  label,
  file,
  metadata,
  view,
  onViewChange,
  externalInspector = false,
  compact = false,
  toolbar,
  onClose,
}: {
  label?: string;
  externalInspector?: boolean;
  compact?: boolean;
  toolbar?: ReactNode;
  onClose?: () => void;
  file?: FileDescriptor;
  metadata: MediaMetadata | null;
  view: CompareView;
  onViewChange: (updater: (current: CompareView) => CompareView) => void;
}) {
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const [chooseApplication, setChooseApplication] = useState(false);
  const [openError, setOpenError] = useState('');
  const [showInspector, setShowInspector] = useState(() => initialInspectorVisibility(compact));
  const quarterTurn = view.rotation % 180 !== 0;
  const changeInspectorVisibility = (visible: boolean) => {
    setShowInspector(visible);
    if (!compact) return;
    importInspectorVisibilityInMemory = visible;
    try {
      window.localStorage.setItem(importInspectorStorageKey, String(visible));
    } catch {
      // Keep the choice for this session when persistent storage is unavailable.
    }
  };

  if (!file) {
    return (
      <div className="compare-preview__panel compare-preview__panel--missing">
        <X size={34} />
        <strong>{label} 缺少对应文件</strong>
        <span>当前磁盘上没有同名主体</span>
      </div>
    );
  }

  return (
    <div className={`compare-preview__panel ${!externalInspector && showInspector ? 'has-inspector' : ''} ${compact ? 'is-compact' : ''}`}>
      <div
        className={`compare-preview__canvas ${
          dragOrigin.current ? 'is-dragging' : ''
        }`}
        onWheel={(event) => {
          event.preventDefault();
          const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
          onViewChange((current) => ({
            ...current,
            scale: Math.min(8, Math.max(0.25, current.scale * factor)),
          }));
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.classList.add('is-dragging');
        }}
        onPointerMove={(event) => {
          if (!dragOrigin.current) return;
          const deltaX = event.clientX - dragOrigin.current.x;
          const deltaY = event.clientY - dragOrigin.current.y;
          dragOrigin.current = { x: event.clientX, y: event.clientY };
          onViewChange((current) => ({
            ...current,
            offsetX: current.offsetX + deltaX,
            offsetY: current.offsetY + deltaY,
          }));
        }}
        onPointerUp={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={(event) => {
          dragOrigin.current = null;
          event.currentTarget.classList.remove('is-dragging');
        }}
        onDoubleClick={() =>
          onViewChange((current) => ({
            ...current,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
          }))
        }
      >
        <div
          className={`compare-preview__media compare-preview__media--${view.mode} ${quarterTurn ? 'is-quarter-turn' : ''}`}
          style={{
            transform: quarterTurn
              ? `translate3d(calc(-50% + ${view.offsetX}px), calc(-50% + ${view.offsetY}px), 0) rotate(${view.rotation}deg) scale(${view.scale})`
              : `translate3d(${view.offsetX}px, ${view.offsetY}px, 0) rotate(${view.rotation}deg) scale(${view.scale})`,
          }}
        >
          <Thumbnail path={file.path} kind={file.kind} size={2048} alt={file.name} />
        </div>
        <span className="compare-preview__zoom-readout">
          {view.mode === 'fit' ? '适应' : '100% 预览'} · {Math.round(view.scale * 100)}%{view.rotation ? ` · ${view.rotation}°` : ''}
        </span>
      </div>
      <div className="compare-preview__caption">
        {toolbar ?? <div>
          <span className="eyebrow">{label ? `目录 ${label}` : file.kind === 'video' ? '视频海报帧 · 不自动播放' : file.kind === 'raw' ? 'RAW 内嵌预览' : '图片预览'}</span>
          <strong>{file.name}</strong>
          <small title={file.path}>{file.path}</small>
        </div>}
        {!externalInspector && (compact || !showInspector) ? (
          <div className="compare-preview__view-actions">
            <IconButton
              label={showInspector ? '收起元数据' : '显示元数据'}
              aria-pressed={showInspector}
              onClick={() => changeInspectorVisibility(!showInspector)}
            ><PanelRightOpen size={17} /></IconButton>
          </div>
        ) : null}
        <div className="compare-preview__actions">
          <IconButton label="在文件管理器中显示" onClick={() => void window.photography.showInFolder(file.path)}>
            <FolderSearch size={17} />
          </IconButton>
          <IconButton label="复制路径" onClick={() => void window.photography.copyPath(file.path)}>
            <Copy size={17} />
          </IconButton>
          <span className="compare-preview__action-divider" aria-hidden="true" />
          <IconButton label="用默认应用打开" onClick={() => {
            setOpenError('');
            void window.photography.openPath(file.path).then((error) => { if (error) setOpenError(error); }).catch((error) => setOpenError(errorMessage(error)));
          }}>
            <SquareArrowOutUpRight size={17} />
          </IconButton>
          <IconButton label="选择打开应用" onClick={() => setChooseApplication(true)}><Columns2 size={17} /></IconButton>
        </div>
        {onClose ? <IconButton label="关闭快速预览" onClick={onClose}><X size={19} /></IconButton> : null}
      </div>
      {openError ? <div className="preview-open-error" role="alert"><Notice tone="danger">{openError}</Notice></div> : null}
      {!externalInspector && showInspector ? <MetadataInspector file={file} metadata={metadata} onClose={() => changeInspectorVisibility(false)} /> : null}
      {chooseApplication ? <OpenWithDialog path={file.path} onClose={() => setChooseApplication(false)} /> : null}
    </div>
  );
}

export interface CompareView {
  mode: 'fit' | 'actual';
  scale: number;
  offsetX: number;
  offsetY: number;
  rotation: 0 | 90 | 180 | 270;
}

export function initialCompareView(mode: CompareView['mode'] = 'fit'): CompareView {
  return {
    mode,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
  };
}
