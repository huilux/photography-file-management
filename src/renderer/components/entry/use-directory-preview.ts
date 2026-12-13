import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DirectoryListing, DirectoryPlace } from '../../../shared/contracts';
import { directoryReadMessage, requestDirectoryListing, withinDirectory } from '../../lib/directory-request';

export interface FolderTarget {
  label: string;
  mark: string;
  path: string;
  assign: (path: string) => void;
  /** Picking a copy destination should not replace the view of the card. */
  keepPreview?: boolean;
}

type Location = { root: string; path: string };
type Observation = { location: Location; listing?: DirectoryListing; error?: string };

/** Browsing and assigning a folder are separate. Nothing from the preview
 * listing is ever passed to a scanner, a plan or the preferences store. */
export function useDirectoryPreview(active: boolean, targets: FolderTarget[], sidecars: string[], includeHidden: boolean,
  initialDirectory = '') {
  const [location, setLocation] = useState<Location>({ root: initialDirectory, path: initialDirectory });
  const [places, setPlaces] = useState<DirectoryPlace[]>([]);
  const [opened, setOpened] = useState<string[]>([]);
  const [observation, setObservation] = useState<Observation>();
  const [choiceError, setChoiceError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef(0);

  useEffect(() => {
    if (!active) { setChoosing(false); return; }
    let current = true;
    void window.photography.getDirectoryPlaces?.().then(next => {
      if (current) setPlaces(next);
    }).catch(() => { /* Native Open remains available even without shortcuts. */ });
    return () => { current = false; chooser.current += 1; };
  }, [active]);

  const open = useCallback((path: string) => {
    setChoiceError('');
    setLocation(previous => {
      if (previous.path === path) return previous;
      return { root: previous.root && withinDirectory(path, previous.root) ? previous.root : path, path };
    });
    setOpened(previous => [path, ...previous.filter(item => item !== path)].slice(0, 6));
  }, []);

  // Only a new direct choice updates the view. Restoring a draft or
  // switching A/B must never silently open a device or reset the cursor.
  const previousTargets = useRef(targets);
  useLayoutEffect(() => {
    const previous = previousTargets.current;
    previousTargets.current = targets;
    if (!active) return;
    const picked = targets.find(target => target.path && !target.keepPreview
      && !previous.some(prior => prior.path === target.path));
    if (picked && picked.path !== location.path) open(picked.path);
  }, [active, targets, location.path, open]);

  const refresh = () => setLocation(current => ({ ...current }));
  const close = () => { setLocation({ root: '', path: '' }); setChoiceError(''); };

  useEffect(() => {
    if (!active || !location.path) { setObservation(undefined); return; }
    let current = true;
    const request = requestDirectoryListing(location.path, sidecars);
    void request.promise.then(listing => {
      if (!current) return;
      if (listing.directory !== location.path) throw new Error('目录路径已变化，请重新选择。');
      setObservation({ location, listing });
    }).catch(cause => {
      if (current) setObservation({ location, error: directoryReadMessage(cause) });
    });
    return () => { current = false; request.cancel(); };
  }, [active, location, sidecars]);

  const current = active && observation?.location === location ? observation : undefined;
  const listing = useMemo(() => {
    const value = current?.listing;
    if (!value || includeHidden) return value;
    return {
      ...value,
      directories: value.directories.filter(child => !child.name.startsWith('.')),
      files: value.files.filter(file => !file.name.startsWith('.')),
    };
  }, [current, includeHidden]);

  async function pick() {
    if (choosing) return;
    const generation = ++chooser.current;
    setChoosing(true);
    setChoiceError('');
    try {
      const next = await window.photography.chooseDirectory('打开预览目录', location.path || undefined);
      if (generation === chooser.current && next) open(next.path);
    } catch (cause) {
      if (generation === chooser.current) setChoiceError(directoryReadMessage(cause));
    } finally {
      if (generation === chooser.current) setChoosing(false);
    }
  }

  return {
    ...location, places, opened, open, close, pick, choosing, choiceError, refresh,
    listing, error: current?.error, loading: Boolean(active && location.path && !current),
  };
}

export type DirectoryPreview = ReturnType<typeof useDirectoryPreview>;
