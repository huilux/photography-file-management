/** Leave text editing and native media controls to their own keyboard handlers. */
export function ownsPreviewKeys(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, video, audio, [data-media-controls], [contenteditable]:not([contenteditable="false"]), [role="slider"]'));
}

export function modifiedShortcut(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey;
}

export function zoomPreview(scale: number, direction: 1 | -1): number {
  return Math.min(8, Math.max(0.25, scale * (direction === 1 ? 1.12 : 1 / 1.12)));
}
