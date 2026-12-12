import { useRef } from 'react';

type Props = {
  controls?: string;
  label?: string;
  side: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  onResize: (width: number | undefined) => void;
};

/** Both dividers move in the direction of the pressed arrow, irrespective of which panel grows. */
export function BrowserPanelDivider({ side, width, min, max, onResize, label: title, controls }: Props) {
  const dragging = useRef<number | null>(null);
  const left = side === 'left';
  const label = title ?? (left ? '调整文件树宽度' : '调整检查器宽度');
  const resize = (next: number) => onResize(Math.max(min, Math.min(max, Math.round(next))));
  return (
    <div
      className={left ? 'browser-tree-resizer' : 'browser-inspector-resizer'}
      role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={label} aria-controls={controls ?? (left ? 'browser-folder-rail' : 'browser-inspector')}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
      title={`${label} · 拖动或使用左右键，双击恢复默认`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        dragging.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (dragging.current !== event.pointerId) return;
        const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
        resize(left ? event.clientX - bounds.left : bounds.right - event.clientX);
      }}
      onLostPointerCapture={() => { dragging.current = null; }}
      onPointerCancel={() => { dragging.current = null; }}
      onPointerUp={event => {
        dragging.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onDoubleClick={() => onResize(undefined)}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const step = left ? 20 : -20;
        if (event.key === 'ArrowLeft') resize(width - step);
        else if (event.key === 'ArrowRight') resize(width + step);
        else if (event.key === 'Home') resize(min);
        else if (event.key === 'End') resize(max);
        else return;
        event.preventDefault();
      }}
    />
  );
}
