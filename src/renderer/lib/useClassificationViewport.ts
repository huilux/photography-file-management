import { useLayoutEffect, type RefObject } from 'react';

/** Size the workbench in CSS pixels, inside the actual app scrollport (including zoom). */
export function useClassificationViewport(ref: RefObject<HTMLDivElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const panel = ref.current;
    const scrollport = panel?.closest<HTMLElement>('.workspace');
    if (!active || !panel || !scrollport) return;
    let first = true;
    const update = () => {
      const height = scrollport.clientHeight;
      if (!height) return;
      const scope = panel.closest('.classification-source');
      const header = scope?.querySelector(':scope > .path-picker')?.getBoundingClientRect().height ?? 0;
      const footer = scope?.querySelector('.stage-actions')?.getBoundingClientRect().height ?? 0;
      const topInset = 12 + header + (header ? 8 : 0);
      const reserved = header + (header ? 8 : 0) + footer + (footer ? 12 : 0);
      const top = panel.getBoundingClientRect().top - scrollport.getBoundingClientRect().top;
      const aligned = Math.abs(top - topInset) < 24;
      panel.style.setProperty('--classification-viewport-height', `${Math.max(1, height - 24 - reserved)}px`);
      panel.dataset.stacked = String(panel.getBoundingClientRect().width < 720);
      // Only focus on entry. Resizing retains alignment without pulling users back from the overview.
      if (first || aligned) scrollport.scrollTop += panel.getBoundingClientRect().top - scrollport.getBoundingClientRect().top - topInset;
      first = false;
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(scrollport);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [ref, active]);
}
