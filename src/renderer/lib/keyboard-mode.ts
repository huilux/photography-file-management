import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import type { KeyboardMode } from '../../shared/contracts';
import { ownsPreviewKeys } from './preview-shortcuts';

export const KeyboardModeContext = createContext<KeyboardMode>('standard');
export const useKeyboardMode = () => useContext(KeyboardModeContext);
const vimDirections: Record<string, string> = { h: 'ArrowLeft', j: 'ArrowDown', k: 'ArrowUp', l: 'ArrowRight' };
const vimPages: Record<string, string> = { u: 'PageUp', d: 'PageDown' };

type KeyEvent = Pick<KeyboardEvent, 'key' | 'target' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'preventDefault' | 'stopPropagation'> & {
  isComposing?: boolean;
  nativeEvent?: { isComposing: boolean };
};

/** Resolve keys in the owning navigation surface; never synthesize DOM key events. */
export function useNavigationKey() {
  const mode = useKeyboardMode();
  const prefix = useRef<{ time: number; target: EventTarget | null } | null>(null);
  useEffect(() => {
    prefix.current = null;
    if (mode !== 'vim') return;
    const reset = () => { prefix.current = null; };
    document.addEventListener('focusin', reset);
    window.addEventListener('blur', reset);
    return () => { document.removeEventListener('focusin', reset); window.removeEventListener('blur', reset); };
  }, [mode]);

  return useCallback((event: KeyEvent): string | null => {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.isComposing || event.nativeEvent?.isComposing || ownsPreviewKeys(event.target)) {
      prefix.current = null;
      return null;
    }
    if (event.ctrlKey) {
      prefix.current = null;
      return mode === 'vim' && !event.shiftKey ? (vimPages[event.key] ?? null) : null;
    }
    if (mode === 'vim' && event.key === 'g' && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return null;
      const previous = prefix.current;
      const now = Date.now();
      prefix.current = previous && previous.target === event.target && now - previous.time < 1000 ? null : { time: now, target: event.target };
      return prefix.current ? null : 'Home';
    }
    prefix.current = null;
    if (mode === 'vim') {
      if (event.key === 'G') return 'End';
      if (!event.shiftKey) return vimDirections[event.key] ?? event.key;
    }
    return event.key;
  }, [mode]);
}

/** Deletion shortcuts only request confirmation in the surface that owns the file. */
export function useTrashKey(enabled = true) {
  const mode = useKeyboardMode();
  const prefix = useRef<{ time: number; target: EventTarget | null } | null>(null);
  useEffect(() => {
    const reset = () => { prefix.current = null; };
    reset();
    document.addEventListener('focusin', reset);
    window.addEventListener('blur', reset);
    return () => { document.removeEventListener('focusin', reset); window.removeEventListener('blur', reset); };
  }, [enabled, mode]);
  return useCallback((event: KeyEvent, blocked = false): boolean => {
    if (!enabled || blocked || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.nativeEvent?.isComposing || ownsPreviewKeys(event.target)) {
      prefix.current = null; return false;
    }
    const previous = prefix.current;
    prefix.current = null;
    if (event.key !== 'Delete' && !(mode === 'vim' && event.key === 'd')) return false;
    event.preventDefault(); event.stopPropagation();
    if (event.repeat) return false;
    if (event.key === 'Delete') return true;
    const now = Date.now();
    if (previous?.target === event.target && now - previous.time < 1000) return true;
    prefix.current = { time: now, target: event.target };
    return false;
  }, [enabled, mode]);
}
