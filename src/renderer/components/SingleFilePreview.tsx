import { Maximize2, RotateCcw, RotateCw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { PreviewPanel, initialCompareView } from './PreviewPanel';
import { Button, IconButton } from './Ui';

/** Shared viewing and file actions for browsing and import; keyed by path by callers. */
export function SingleFilePreview({
  file,
  compact = false,
  toolbarInfo,
  onClose,
}: {
  file: FileDescriptor;
  compact?: boolean;
  toolbarInfo?: ReactNode;
  onClose?: () => void;
}) {
  const [view, setView] = useState(initialCompareView);
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
  const rotate = (degrees: 90 | -90) => setView((current) => ({
    ...initialCompareView('fit'),
    rotation: ((current.rotation + degrees + 360) % 360) as typeof current.rotation,
  }));
  useEffect(() => {
    let active = true;
    void window.photography.getMetadata(file.path).then((value) => {
      if (active) setMetadata(value);
    }).catch((error) => {
      if (active) setMetadata({ path: file.path, summary: [], fields: [], source: 'filesystem', warning: errorMessage(error) });
    });
    return () => { active = false; };
  }, [file.path]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (document.querySelector('.open-with-overlay') || (event.target instanceof HTMLElement && event.target.matches('input, select, textarea'))) return;
      if (event.key === '0') setView((current) => ({ ...initialCompareView('fit'), rotation: current.rotation }));
      if (event.key === '1') setView((current) => ({ ...initialCompareView('actual'), rotation: current.rotation }));
      if (compact && event.key.toLowerCase() === 'r') rotate(event.shiftKey ? -90 : 90);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [compact]);
  const zoomControls = <div className="single-file-preview__zoom-controls">
    <Button tone="quiet" title="快捷键 0" onClick={() => setView((current) => ({ ...initialCompareView('fit'), rotation: current.rotation }))}><Maximize2 size={16} />适应窗口</Button>
    <Button tone="quiet" title="快捷键 1" onClick={() => setView((current) => ({ ...initialCompareView('actual'), rotation: current.rotation }))}>100%</Button>
    {compact ? <>
      <IconButton label="逆时针旋转 90°" title="逆时针旋转 90°（Shift+R）" onClick={() => rotate(-90)}><RotateCcw size={17} /></IconButton>
      <IconButton label="顺时针旋转 90°" title="顺时针旋转 90°（R）" onClick={() => rotate(90)}><RotateCw size={17} /></IconButton>
    </> : null}
  </div>;
  return <section className={`single-file-preview ${compact ? 'single-file-preview--compact' : ''}`} aria-label="文件预览">
    {!compact ? <div className="single-file-preview__tools">
      {zoomControls}
      <span>滚轮缩放 · 拖动平移 · 双击重置</span>
    </div> : null}
    <PreviewPanel
      file={file}
      metadata={metadata}
      view={view}
      onViewChange={setView}
      compact={compact}
      toolbar={compact ? <>{toolbarInfo}{zoomControls}</> : undefined}
      onClose={onClose}
    />
  </section>;
}
