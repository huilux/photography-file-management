import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';

export interface DraftSession<T> { value: T | null; set: Dispatch<SetStateAction<T | null>> }

/** App owns session drafts so an unmounted settings save still updates the next visit. */
export function useWorkspaceDraft<T>(initial: () => T, session?: DraftSession<T>): [T, Dispatch<SetStateAction<T>>] {
  const [fallback, setFallback] = useState<T | null>(initial);
  const initialValue = useRef(fallback!);
  const value = session?.value ?? fallback!;
  const update = session?.set ?? setFallback;
  const set = useCallback((next: SetStateAction<T>) => update(current => typeof next === 'function'
    ? (next as (value: T) => T)(current ?? initialValue.current) : next), [update]);
  return [value, set];
}

export function useDraftField<T, K extends keyof T>(draft: T, update: Dispatch<SetStateAction<T>>, key: K): [T[K], Dispatch<SetStateAction<T[K]>>] {
  const set = useCallback((next: SetStateAction<T[K]>) => update(current => {
    const value = typeof next === 'function' ? (next as (value: T[K]) => T[K])(current[key]) : next;
    return Object.is(value, current[key]) ? current : { ...current, [key]: value };
  }), [key, update]);
  return [draft[key], set];
}
