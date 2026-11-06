import { useLayoutEffect, useRef, type PropsWithChildren } from 'react';

/** Keeps confirmation keys inside the dialog; a busy operation cannot be dismissed. */
export function ConfirmationModal({ children, labelledBy, onCancel, busy = false }: PropsWithChildren<{
  labelledBy: string;
  onCancel: () => void;
  busy?: boolean;
}>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const focusable = () => {
    const elements = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea, summary, a[href], [tabindex]',
    ) ?? [])].filter(element => !element.matches(':disabled') && element.tabIndex >= 0 && !element.closest('[hidden]'));
    return elements.filter(element => {
      if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name) return true;
      const group = elements.filter((item): item is HTMLInputElement => item instanceof HTMLInputElement
        && item.type === 'radio' && item.name === element.name && item.form === element.form);
      return element === (group.find(item => item.checked) ?? group[0]);
    });
  };

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current!;
    // The first button is the safe return/cancel action in these confirmations.
    (dialog.querySelector<HTMLElement>('[data-confirmation-cancel]') ?? focusable().find(element => element.tagName === 'BUTTON') ?? dialog).focus();
    const keepFocus = (event: FocusEvent) => {
      if (!dialog.contains(event.target as Node)) (focusable()[0] ?? dialog).focus();
    };
    document.addEventListener('focusin', keepFocus);
    return () => {
      document.removeEventListener('focusin', keepFocus);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useLayoutEffect(() => {
    if (busy && (!dialogRef.current?.contains(document.activeElement) || document.activeElement?.matches(':disabled'))) {
      dialogRef.current?.focus();
    }
  }, [busy]);

  return <div ref={dialogRef} className="modal-backdrop" role="dialog" aria-modal="true"
    aria-labelledby={labelledBy} aria-busy={busy || undefined} tabIndex={-1}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        if (!busy) onCancel();
      } else if (event.key === 'Tab') {
        const elements = focusable();
        const first = elements[0];
        const last = elements.at(-1);
        if (!first || !last) { event.preventDefault(); dialogRef.current?.focus(); }
        else if (!elements.includes(document.activeElement as HTMLElement)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }
    }}>{children}</div>;
}
