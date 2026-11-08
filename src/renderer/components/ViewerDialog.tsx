import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './Ui';
import { modifiedShortcut, previewCloseKey } from '../lib/preview-shortcuts';
import { useKeyboardMode } from '../lib/keyboard-mode';

export function isTopViewer(element: HTMLElement | null): boolean {
  return Boolean(element && !document.querySelector('.open-with-overlay') && [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) === element);
}

/** Modal boundary with native Tab order, background isolation and opener restoration. */
export function ViewerDialog({ title, onClose, children, toolbar, className = '', closeLabel }: { title: string; onClose: () => void; children: ReactNode; toolbar?: ReactNode; className?: string; closeLabel?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const close = useRef(onClose); close.current = onClose;
  const keyboardMode = useKeyboardMode();
  const mode = useRef(keyboardMode); mode.current = keyboardMode;
  useEffect(() => {
    const dialog = ref.current!;
    const background: Array<{ node: HTMLElement; inert: boolean; hidden: string | null }> = [];
    let branch: HTMLElement = dialog;
    while (branch.parentElement) {
      const parent = branch.parentElement;
      for (const node of parent.children) if (node !== branch && node instanceof HTMLElement) {
        background.push({ node, inert: node.inert === true, hidden: node.getAttribute('aria-hidden') });
        node.inert = true; node.setAttribute('aria-hidden', 'true');
      }
      if (parent === document.body) break;
      branch = parent;
    }
    dialog.querySelector<HTMLButtonElement>('[data-viewer-close]')?.focus();
    const key = (event: KeyboardEvent) => {
      if (previewCloseKey(event, mode.current) && !modifiedShortcut(event) && !document.fullscreenElement && isTopViewer(dialog)) { event.preventDefault(); close.current(); }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      for (const { node, inert, hidden } of background) { node.inert = inert; if (hidden === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', hidden); }
      if (opener.current?.isConnected) opener.current.focus();
    };
  }, []);
  const focus = (last: boolean) => {
    const controls = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href], [tabindex]:not([tabindex="-1"]):not([data-viewer-guard])') ?? [])];
    (last ? controls.at(-1) : controls[0])?.focus();
  };
  return <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`viewer-dialog ${className}`}>
    <span tabIndex={0} aria-hidden="true" data-viewer-guard onFocus={() => focus(true)} />
    <div className="viewer-dialog__header"><strong>{title}</strong>{toolbar}<IconButton label={closeLabel ?? `关闭${title}`} data-viewer-close onClick={onClose}><X size={18} /></IconButton></div>
    {children}
    <span tabIndex={0} aria-hidden="true" data-viewer-guard onFocus={() => focus(false)} />
  </div>;
}
