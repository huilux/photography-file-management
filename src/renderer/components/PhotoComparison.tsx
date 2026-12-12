import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, PanelRightOpen, RotateCw } from 'lucide-react';
import type { FileDescriptor } from '../../shared/contracts';
import { useFileMetadata } from '../lib/use-file-metadata';
import { fileReadKey } from '../lib/metadata-file-info';
import { modifiedShortcut, zoomPreview } from '../lib/preview-shortcuts';
import { zoomAtPoint } from '../lib/preview-zoom';
import { PreviewPanel, initialCompareView, type CompareView } from './PreviewPanel';
import { ViewerDialog, isTopViewer } from './ViewerDialog';
import { Button, IconButton } from './Ui';
import { MetadataInspector } from './MetadataInspector';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';

type PaneMetadata = ReturnType<typeof useFileMetadata>;

function ComparisonPane({ file, view, change, number, active, report }: { file: FileDescriptor; view: CompareView; number: number; active: boolean; change: (updater: (view: CompareView) => CompareView) => void; report: (key: string, value: PaneMetadata) => void }) {
  const { metadata, loading, retry } = useFileMetadata(file.path, undefined, fileReadKey(file));
  const key = fileReadKey(file);
  useEffect(() => report(key, { metadata, loading, retry }), [key, metadata, loading, retry, report]);
  return <PreviewPanel file={file} metadata={metadata} metadataLoading={loading} onRetryMetadata={retry} view={view} onViewChange={change} compact externalInspector toolbar={<><span className="photo-comparison__index">{number}{active ? ' · 当前' : ''}</span><div className="photo-comparison__identity" title={file.path}>
    <strong className="end-ellipsis"><bdi dir="ltr">{file.name}</bdi></strong>
    <small className="end-ellipsis"><bdi dir="ltr">{file.path.slice(0, file.path.lastIndexOf('/')) || '/'}</bdi></small>
  </div></>} />;
}

export function PhotoComparison({ files, onClose }: { files: FileDescriptor[]; onClose: () => void }) {
  const keyboardMode = useKeyboardMode();
  const navigationKey = useNavigationKey();
  const [views, setViews] = useState(() => files.map(() => initialCompareView()));
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const [sync, setSync] = useState(true);
  const [showInspector, setShowInspector] = useState(false);
  const [metadataByFile, setMetadataByFile] = useState<Record<string, PaneMetadata>>({});
  const report = useCallback((key: string, value: PaneMetadata) => setMetadataByFile(current => {
    const previous = current[key];
    return previous?.metadata === value.metadata && previous.loading === value.loading && previous.retry === value.retry ? current : { ...current, [key]: value };
  }), []);
  const ref = useRef<HTMLDivElement>(null);
  const activate = (index: number, focus = false) => {
    const next = Math.max(0, Math.min(files.length - 1, index));
    activeRef.current = next; setActive(next);
    if (focus) ref.current?.children[next]?.querySelector<HTMLElement>('.compare-preview__canvas')?.focus();
  };
  const change = (index: number, update: (current: CompareView) => CompareView, synchronize = sync) => setViews((current) => {
    const next = update(current[index]);
    return current.map((view, i) => i === index ? next : synchronize ? { ...next, rotation: view.rotation } : view);
  });
  const reset = (mode: CompareView['mode']) => change(activeRef.current, current => ({ ...initialCompareView(mode), rotation: current.rotation }));
  const rotate = () => change(activeRef.current, current => ({ ...current, rotation: ((current.rotation + 90) % 360) as CompareView['rotation'] }), false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!isTopViewer(ref.current?.closest('[role="dialog"]') as HTMLElement)) return;
      const blocked = modifiedShortcut(event);
      const resolved = navigationKey(event);
      if (blocked || !resolved) return;
      if (resolved === 'ArrowLeft' || (keyboardMode === 'vim' && resolved === 'ArrowUp')) activate(activeRef.current - 1, true);
      else if (resolved === 'ArrowRight' || (keyboardMode === 'vim' && resolved === 'ArrowDown')) activate(activeRef.current + 1, true);
      else if (keyboardMode === 'vim' && resolved === 'Home') activate(0, true);
      else if (keyboardMode === 'vim' && resolved === 'End') activate(files.length - 1, true);
      else if (event.key === '0') reset('fit');
      else if (event.key === '1') reset('actual');
      else if (event.key === '+' || event.key === '=') change(activeRef.current, current => zoomAtPoint(current, zoomPreview(current.scale, 1)));
      else if (event.key === '-') change(activeRef.current, current => zoomAtPoint(current, zoomPreview(current.scale, -1)));
      else if (event.key.toLowerCase() === 'r') rotate();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (files.length < 2 || files.length > 4) return null;
  const activeFile = files[Math.min(active, files.length - 1)];
  const activeMetadata = metadataByFile[fileReadKey(activeFile)];
  return <ViewerDialog title="照片同步对比" onClose={onClose} className="photo-comparison" toolbar={<>
    <div className="photo-comparison__navigation" role="group" aria-label="选择当前对比照片">
      <IconButton label="上一张对比照片" title="上一张对比照片（←）" disabled={active === 0} onClick={() => activate(activeRef.current - 1, true)}><ChevronLeft size={17} /></IconButton>
      <span className="photo-comparison__current" aria-live="polite">当前 {active + 1} / {files.length}</span>
      <IconButton label="下一张对比照片" title="下一张对比照片（→）" disabled={active === files.length - 1} onClick={() => activate(activeRef.current + 1, true)}><ChevronRight size={17} /></IconButton>
    </div>
    <Button tone="quiet" aria-pressed={sync} onClick={() => { if (!sync) change(activeRef.current, current => current, true); setSync(value => !value); }}>{sync ? '同步缩放：开' : '同步缩放：关'}</Button>
    <Button
      tone="quiet"
      aria-pressed={views[active].mode === 'actual'}
      title={views[active].mode === 'actual' || Math.abs(views[active].scale - 1) > 0.001 ? '适应窗口（快捷键 0 / 双击）' : '100% 原图（快捷键 1 / 双击）'}
      onClick={() => reset(views[active].mode === 'actual' || Math.abs(views[active].scale - 1) > 0.001 ? 'fit' : 'actual')}
    >
      {views[active].mode === 'actual' || Math.abs(views[active].scale - 1) > 0.001 ? '适应窗口' : '100%'}
    </Button>
    <IconButton label="旋转当前对比照片" title="旋转当前照片（R）" onClick={rotate}><RotateCw size={17} /></IconButton>
    <IconButton className="photo-comparison__metadata-toggle" label={showInspector ? '收起当前照片元数据' : '显示当前照片元数据'} aria-pressed={showInspector} onClick={() => setShowInspector(value => !value)}><PanelRightOpen size={17} /></IconButton>
  </>}>
    <div className="photo-comparison__hint">{files.length} 张照片 · {keyboardMode === 'vim' ? 'h/k 上一张 · j/l 下一张 · gg/G 首尾 · q 关闭' : '点击画面或用 ← → 选择当前照片'} · 滚轮缩放、拖动平移 · 旋转仅作用于当前照片 · RAW 使用内嵌图</div>
    <div className={`photo-comparison__workspace ${showInspector ? 'has-inspector' : ''}`}>
    <div ref={ref} className={`photo-comparison__grid ${files.length > 2 ? 'has-four-cells' : ''}`}>
      {files.map((file, index) => <section key={fileReadKey(file)} className={`photo-comparison__cell ${index === active ? 'is-active' : ''}`} aria-current={index === active || undefined} aria-label={`对比照片 ${index + 1}：${file.path}`} onPointerDownCapture={() => activate(index)} onFocusCapture={() => activate(index)}>
        <ComparisonPane file={file} number={index + 1} active={index === active} view={views[index]} change={updater => change(index, updater)} report={report} />
      </section>)}
    </div>
    {showInspector ? <MetadataInspector file={activeFile} metadata={activeMetadata?.metadata ?? null} loading={activeMetadata?.loading ?? true} onRetry={activeMetadata?.retry} onClose={() => {
      setShowInspector(false); ref.current?.closest('.photo-comparison')?.querySelector<HTMLButtonElement>('.photo-comparison__metadata-toggle')?.focus();
    }} /> : null}
    </div>
  </ViewerDialog>;
}
