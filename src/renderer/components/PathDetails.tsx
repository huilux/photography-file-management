import { ChevronDown, Copy, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/format';

/** Read-only full path, rendered outside clipping/scrolling workflow containers. */
export function PathDetails({ label, path, display = path }: { label: string; path: string; display?: string }) {
  const id = useId();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const currentPath = useRef(path); currentPath.current = path;
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8, width: 480 });
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const close = (restore = false) => {
    if (detailsRef.current) detailsRef.current.open = false;
    setOpen(false);
    if (restore) detailsRef.current?.querySelector('summary')?.focus();
  };
  useEffect(() => { close(); setCopied(false); setError(''); }, [path]);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = detailsRef.current!.getBoundingClientRect();
    const width = Math.min(560, window.innerWidth - 16);
    const height = popupRef.current?.getBoundingClientRect().height || 238;
    setPosition({ width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 8)) });
    fieldRef.current?.focus(); fieldRef.current?.select();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      const modal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1);
      if (modal && !modal.contains(detailsRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    const resize = () => close(popupRef.current?.contains(document.activeElement));
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) close();
    };
    document.addEventListener('focusin', focus);
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', resize);
    return () => { document.removeEventListener('focusin', focus); document.removeEventListener('pointerdown', pointer); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', resize); };
  }, [open]);
  return <details className="path-picker__details" ref={detailsRef} onToggle={event => {
    const next = event.currentTarget.open; setOpen(next);
    if (next) { setCopied(false); setError(''); }
  }}>
    <summary className="path-picker__path" title={path} aria-label={`查看${label}完整路径`} aria-controls={open ? id : undefined}>
      <span><bdi dir="ltr">{display}</bdi></span><ChevronDown size={13} aria-hidden="true" />
    </summary>
    {open ? createPortal(<div ref={popupRef} id={id} className="path-details-popover" role="dialog" aria-modal="false" aria-label={`${label}路径详情`} style={position}>
      <header><h2>{label}</h2><button type="button" className="icon-button" aria-label="关闭完整路径" onClick={() => close(true)}><X size={16} /></button></header>
      <textarea ref={fieldRef} readOnly aria-label={`${label}完整路径`} value={path} />
      <footer><span role="status">{copied ? '路径已复制' : '只读路径 · 可选择复制'}</span><button type="button" className="button button--quiet" onClick={() => {
        setError('');
        void window.photography.copyPath(path).then(() => { if (currentPath.current === path) setCopied(true); }).catch(cause => { if (currentPath.current === path) setError(errorMessage(cause)); });
      }}><Copy size={14} />复制路径</button></footer>
      {error ? <p role="alert">复制失败：{error}</p> : null}
    </div>, document.body) : null}
  </details>;
}
