import { useEffect, useRef, useState } from 'react';
import { RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import type { FileDescriptor } from '../../shared/contracts';
import { useFileMetadata } from '../lib/use-file-metadata';
import { fileReadKey } from '../lib/metadata-file-info';
import { modifiedShortcut, ownsPreviewKeys, zoomPreview } from '../lib/preview-shortcuts';
import { zoomAtPoint } from '../lib/preview-zoom';
import { PreviewPanel, initialCompareView, type CompareView } from './PreviewPanel';
import { ViewerDialog, isTopViewer } from './ViewerDialog';
import { Button, IconButton } from './Ui';

function ComparisonPane({ file, view, change }: { file: FileDescriptor; view: CompareView; change: (updater: (view: CompareView) => CompareView) => void }) {
  const { metadata, loading, retry } = useFileMetadata(file.path, undefined, fileReadKey(file));
  return <PreviewPanel file={file} metadata={metadata} metadataLoading={loading} onRetryMetadata={retry} view={view} onViewChange={change} compact toolbar={<div className="photo-comparison__identity" title={file.path}><strong>{file.name}</strong><small>{file.path.slice(0, file.path.lastIndexOf('/')) || '/'}</small></div>} />;
}

export function PhotoComparison({ files, onClose }: { files: FileDescriptor[]; onClose: () => void }) {
  const [views, setViews] = useState(() => files.map(() => initialCompareView()));
  const [active, setActive] = useState(0);
  const [sync, setSync] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const change = (index: number, update: (current: CompareView) => CompareView, synchronize = sync) => setViews((current) => {
    const next = update(current[index]);
    return current.map((view, i) => i === index ? next : synchronize ? { ...next, rotation: view.rotation } : view);
  });
  const reset = (mode: CompareView['mode']) => change(active, current => ({ ...initialCompareView(mode), rotation: current.rotation }));
  const rotate = () => change(active, current => ({ ...current, rotation: ((current.rotation + 90) % 360) as CompareView['rotation'] }), false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (modifiedShortcut(event) || ownsPreviewKeys(event.target) || !isTopViewer(ref.current?.closest('[role="dialog"]') as HTMLElement)) return;
      if (event.key === '0') reset('fit');
      else if (event.key === '1') reset('actual');
      else if (event.key === '+' || event.key === '=') change(active, current => zoomAtPoint(current, zoomPreview(current.scale, 1)));
      else if (event.key === '-') change(active, current => zoomAtPoint(current, zoomPreview(current.scale, -1)));
      else if (event.key.toLowerCase() === 'r') rotate();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (files.length < 2 || files.length > 4) return null;
  return <ViewerDialog title="照片同步对比" onClose={onClose} className="photo-comparison" toolbar={<>
    <Button tone="quiet" aria-pressed={sync} onClick={() => { if (!sync) change(active, current => current, true); setSync(value => !value); }}>{sync ? '同步缩放和平移：开' : '同步缩放和平移：关'}</Button>
    <Button tone="quiet" onClick={() => reset('fit')}>适应窗口</Button>
    <Button tone="quiet" onClick={() => reset('actual')}>100%</Button>
    <IconButton label="缩小对比照片" disabled={views[active].scale <= 0.25} onClick={() => change(active, current => zoomAtPoint(current, zoomPreview(current.scale, -1)))}><ZoomOut size={17} /></IconButton>
    <IconButton label="放大对比照片" disabled={views[active].scale >= 8} onClick={() => change(active, current => zoomAtPoint(current, zoomPreview(current.scale, 1)))}><ZoomIn size={17} /></IconButton>
    <IconButton label="旋转当前对比照片" onClick={rotate}><RotateCw size={17} /></IconButton>
  </>}>
    <div className="photo-comparison__hint">{files.length} 张照片 · 点击画面选择当前照片 · 滚轮缩放、拖动平移 · 旋转仅作用于当前照片 · RAW 使用内嵌图</div>
    <div ref={ref} className={`photo-comparison__grid ${files.length > 2 ? 'has-four-cells' : ''}`}>
      {files.map((file, index) => <section key={fileReadKey(file)} className={`photo-comparison__cell ${index === active ? 'is-active' : ''}`} aria-label={`对比照片 ${index + 1}：${file.path}`} onPointerDownCapture={() => setActive(index)} onFocusCapture={() => setActive(index)}>
        <ComparisonPane file={file} view={views[index]} change={updater => change(index, updater)} />
      </section>)}
    </div>
  </ViewerDialog>;
}
