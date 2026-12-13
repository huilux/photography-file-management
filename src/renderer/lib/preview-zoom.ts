interface ZoomView { scale: number; offsetX: number; offsetY: number }

/** Keep the image point under a canvas-relative anchor in the same screen position. */
export function zoomAtPoint<T extends ZoomView>(view: T, scale: number, anchor = { x: 0, y: 0 }): T {
  if (view.scale === scale) return view;
  const ratio = scale / view.scale;
  return { ...view, scale, offsetX: anchor.x - (anchor.x - view.offsetX) * ratio, offsetY: anchor.y - (anchor.y - view.offsetY) * ratio };
}

export function scaleForWheel(scale: number, delta: number, mode: number, pageHeight: number): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? pageHeight : 1);
  return Math.min(8, Math.max(0.25, scale * Math.pow(1.12, -Math.max(-100, Math.min(100, pixels)) / 100)));
}
