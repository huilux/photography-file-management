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
      const top = panel.getBoundingClientRect().top - scrollport.getBoundingClientRect().top;
      const aligned = Math.abs(top - 12) < 24;
      panel.style.setProperty('--classification-viewport-height', `${Math.max(1, height - 24)}px`);
      panel.dataset.stacked = String(panel.getBoundingClientRect().width < 720);
      // Only focus on entry. Resizing retains alignment without pulling users back from the overview.
      if (first || aligned) scrollport.scrollTop += panel.getBoundingClientRect().top - scrollport.getBoundingClientRect().top - 12;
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
