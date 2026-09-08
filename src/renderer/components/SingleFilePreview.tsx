import { Maximize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FileDescriptor, MediaMetadata } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { PreviewPanel, initialCompareView } from './PreviewPanel';
import { Button } from './Ui';

/** Shared viewing and file actions for browsing and import; keyed by path by callers. */
export function SingleFilePreview({ file }: { file: FileDescriptor }) {
  const [view, setView] = useState(initialCompareView);
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null);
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
      if (event.key === '0') setView(initialCompareView('fit'));
      if (event.key === '1') setView(initialCompareView('actual'));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);
  return <section className="single-file-preview" aria-label="文件预览">
    <div className="single-file-preview__tools">
      <Button tone="quiet" title="快捷键 0" onClick={() => setView(initialCompareView('fit'))}><Maximize2 size={16} />适应窗口</Button>
      <Button tone="quiet" title="快捷键 1" onClick={() => setView(initialCompareView('actual'))}>100%</Button>
      <span>滚轮缩放 · 拖动平移 · 双击重置</span>
    </div>
    <PreviewPanel file={file} metadata={metadata} view={view} onViewChange={setView} />
  </section>;
}
