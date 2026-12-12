import type { KeyboardMode } from '../../shared/contracts';

/** Leave text editing and native media controls to their own keyboard handlers. */
export function ownsPreviewKeys(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, video, audio, [data-media-controls], [contenteditable]:not([contenteditable="false"]), [role="slider"]'));
}

export function modifiedShortcut(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey;
}

export function previewCloseKey(event: KeyboardEvent, mode: KeyboardMode): boolean {
  // Customizable native pickers dispatch Escape from the active option.
  // Let Chromium close that list before Escape can dismiss the parent dialog.
  if (event.target instanceof HTMLOptionElement ||
      (event.target instanceof HTMLSelectElement && window.CSS?.supports?.('selector(:open)') && event.target.matches(':open'))) {
    return false;
  }
  return event.key === 'Escape' || (mode === 'vim' && event.key === 'q' && !event.shiftKey && !ownsPreviewKeys(event.target));
}

export function zoomPreview(scale: number, direction: 1 | -1): number {
  return Math.min(8, Math.max(0.25, scale * (direction === 1 ? 1.12 : 1 / 1.12)));
}
