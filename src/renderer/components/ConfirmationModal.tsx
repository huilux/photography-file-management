import { canTabTo, isolateDialog } from '../lib/modal-focus';
import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PropsWithChildren, type ReactNode, type RefObject } from 'react';
import { useKeyboardMode } from '../lib/keyboard-mode';
import { ownsPreviewKeys } from '../lib/preview-shortcuts';

export function ConfirmationHeading({ icon, label, id, children }: PropsWithChildren<{
  icon: ReactNode;
  label: string;
  id: string;
}>) {
  return <header className="confirmation-heading">
    <span className="confirmation-dialog__mark" aria-hidden="true">{icon}</span>
    <div>
      <span className="eyebrow">{label}</span>
      <h2 id={id}>{children}</h2>
    </div>
  </header>;
}

function isTopConfirmation(dialog: HTMLElement | null): boolean {
  return Boolean(dialog && [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) === dialog);
}

/** Mark the actual buttons so shortcuts obey their disabled state and validation. */
export function useConfirmationKeys(dialogRef: RefObject<HTMLElement | null>, onCancel: () => void, busy = false) {
  const vim = useKeyboardMode() === 'vim';
  useLayoutEffect(() => {
    const cancel = dialogRef.current?.querySelector<HTMLElement>('[data-confirmation-cancel]');
    const confirm = dialogRef.current?.querySelector<HTMLElement>('[data-confirmation-confirm]');
    cancel?.setAttribute('aria-keyshortcuts', vim ? 'N Escape' : 'Escape');
    if (vim) confirm?.setAttribute('aria-keyshortcuts', 'Y'); else confirm?.removeAttribute('aria-keyshortcuts');
  }, [dialogRef, vim]);
  return (event: ReactKeyboardEvent<HTMLElement>): boolean => {
    const dialog = dialogRef.current;
    if (!dialog || !isTopConfirmation(dialog)
      || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return false;
    const choice = event.target instanceof HTMLInputElement && ['checkbox', 'radio'].includes(event.target.type);
    const cancel = event.key === 'Escape' || vim && event.key === 'n' && (!ownsPreviewKeys(event.target) || choice);
    const confirm = vim && event.key === 'y' && (!ownsPreviewKeys(event.target) || choice);
    if (!cancel && !confirm) return false;
    event.preventDefault(); event.stopPropagation();
    if (busy || event.repeat) return true;
    const button = dialog.querySelector<HTMLButtonElement>(cancel ? '[data-confirmation-cancel]' : '[data-confirmation-confirm]');
    if (button) {
      if (!button.matches(':disabled, [aria-disabled="true"]') && !button.closest('[hidden], [inert], [aria-hidden="true"]')) button.click();
    } else if (cancel) onCancel();
    return true;
  };
}

export function ConfirmationHint() {
  const vim = useKeyboardMode() === 'vim';
  return <p className="confirmation-shortcuts">{vim ? <><kbd>y</kbd> 核对完成后确认 · <kbd>n</kbd> / <kbd>Esc</kbd> 取消 · </> : null}<kbd>Tab</kbd> 切换按钮，<kbd>Enter</kbd> 激活所选按钮</p>;
}

/** Keeps confirmation keys inside the dialog; a busy operation cannot be dismissed. */
export function ConfirmationModal({ children, labelledBy, onCancel, busy = false, className = '' }: PropsWithChildren<{
  labelledBy: string;
  onCancel: () => void;
  busy?: boolean;
  className?: string;
}>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmationKey = useConfirmationKeys(dialogRef, onCancel, busy);
  const focusable = () => {
    const elements = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea, summary, a[href], [tabindex]',
    ) ?? [])].filter(canTabTo);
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
    if (isTopConfirmation(dialog)) (dialog.querySelector<HTMLElement>('[data-confirmation-cancel]') ?? focusable().find(element => element.tagName === 'BUTTON') ?? dialog).focus();
    const restoreBackground = isolateDialog(dialog);
    const keepFocus = (event: FocusEvent) => {
      if (isTopConfirmation(dialog) && !dialog.contains(event.target as Node)) (focusable()[0] ?? dialog).focus();
    };
    document.addEventListener('focusin', keepFocus);
    return () => {
      document.removeEventListener('focusin', keepFocus);
      restoreBackground();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    if (busy && isTopConfirmation(dialogRef.current) && (!dialogRef.current?.contains(document.activeElement) || document.activeElement?.matches(':disabled'))) {
      dialogRef.current?.focus();
    }
  }, [busy]);

  return <div ref={dialogRef} className={`modal-backdrop ${className}`} role="dialog" aria-modal="true"
    aria-labelledby={labelledBy} aria-busy={busy || undefined} tabIndex={-1}
    onKeyDown={event => {
      if (confirmationKey(event)) return;
      if (event.key === 'Tab' && isTopConfirmation(dialogRef.current)) {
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
