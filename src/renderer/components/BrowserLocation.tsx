import { ChevronDown, ChevronRight, Copy, FolderOpen } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from './Ui';

type Props = {
  root: string;
  directory: string;
  onNavigate: (directory: string) => void;
  onCopy: (directory: string) => void;
};

export function BrowserLocation({ root, directory, onNavigate, onCopy }: Props) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const close = (restore = false) => {
    const details = detailsRef.current;
    if (!details?.open) return;
    details.open = false;
    if (restore) details.querySelector('summary')?.focus();
  };

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented
        || !detailsRef.current?.open || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    const resize = () => close(detailsRef.current?.contains(document.activeElement));
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
    };
  }, []);
  useEffect(() => { close(); }, [directory]);

  // Keep the visible path inside the browsing root. The popup retains every ancestor.
  const ancestors: string[] = [];
  const prefix = root === '/' ? '/' : root + '/';
  if (directory.startsWith(prefix) && directory !== root) {
    for (let path = directory; path !== root && path !== '/';) {
      path = path.slice(0, path.lastIndexOf('/')) || '/';
      ancestors.unshift(path);
    }
  }
  const name = (path: string) => path.split('/').at(-1) || '/';
  const ancestor = (path: string) => (
    <button type="button" key={path} aria-label={`进入目录 ${path}`} title={path}
      onClick={() => { close(true); onNavigate(path); }}>{name(path)}</button>
  );

  return (
    <div className="browser-location">
      <FolderOpen size={16} aria-hidden="true" />
      {ancestors.length > 2 && <span title={directory}>…</span>}
      {ancestors.slice(-2).map(path => (
        <div key={path} className="browser-ancestor">
          {ancestor(path)}<ChevronRight size={13} aria-hidden="true" />
        </div>
      ))}
      <details className="browser-current-path" ref={detailsRef}>
        <summary title={directory} aria-label={`当前目录 ${directory}`}>
          <strong>{name(directory)}</strong><ChevronDown size={13} />
        </summary>
        <div className="browser-path-popover">
          <strong>当前目录完整路径</strong>
          <textarea aria-label="当前目录完整路径" readOnly value={directory} onFocus={event => event.target.select()} />
          {!!ancestors.length && <div className="browser-parents" role="group" aria-label="上级目录">{ancestors.map(ancestor)}</div>}
          <footer>
            <Button tone="quiet" onClick={() => onCopy(directory)}><Copy size={14} />复制目录路径</Button>
            <Button onClick={() => close(true)}>收起完整路径</Button>
          </footer>
        </div>
      </details>
    </div>
  );
}
