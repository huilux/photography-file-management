import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { IconButton } from './Ui';

export interface FileLocation {
  index: number;
  focus: boolean;
}

/** Only the mounted workflow search owns Ctrl+F. Leave editors and modal viewers alone. */
export function useFindField(input: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey || !event.ctrlKey
        || event.key.toLowerCase() !== 'f' || !input.current || document.querySelector('[role="dialog"][aria-modal="true"]')
        || input.current.closest('[inert], [hidden], details:not([open])')
        || (event.target instanceof Element && event.target !== input.current && event.target.closest('input,select,textarea,[contenteditable=true]'))) return;
      event.preventDefault();
      input.current.focus();
      input.current.select();
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, [input]);
}

/** Locate in the existing order so a search never changes the range of a Shift selection. */
export function FileLocator({ label, names, onLocate }: {
  label: string;
  names: readonly string[];
  onLocate: (location: FileLocation | null) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [match, setMatch] = useState(0);
  const needle = query.trim().toLocaleLowerCase('zh-CN');
  const results = useMemo(() => {
    const indices: number[] = [];
    if (needle) names.forEach((name, index) => {
      if (name.toLocaleLowerCase('zh-CN').includes(needle)) indices.push(index);
    });
    return indices;
  }, [needle, names]);
  const current = Math.min(match, Math.max(0, results.length - 1));
  const index = results[current];
  useFindField(field);
  useEffect(() => {
    onLocate(index === undefined ? null : { index, focus: false });
  }, [index, results, onLocate]);
  function step(delta: number) {
    if (results.length) setMatch((current + delta + results.length) % results.length);
  }
  function change(value: string) {
    setQuery(value);
    setMatch(0);
  }
  return <div className="file-locator" role="search" aria-label={label}>
    <label className="search-field">
      <Search size={15} aria-hidden="true" />
      <input type="search" placeholder="定位文件" title="Ctrl+F 定位 · ↑ ↓ 切换匹配 · Enter 移到文件"
        ref={field} aria-label={label} aria-keyshortcuts="Control+f" value={query}
        onChange={event => change(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
          if (event.key === 'ArrowDown') step(1);
          else if (event.key === 'ArrowUp') step(-1);
          else if (event.key === 'Enter' && index !== undefined) onLocate({ index, focus: true });
          else if (event.key === 'Escape' && query) change('');
          else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
      {query && <IconButton label="清除文件定位" onClick={() => { change(''); field.current?.focus(); }}><X size={14} /></IconButton>}
    </label>
    {needle ? <>
      <span role="status">{results.length ? `${current + 1} / ${results.length}` : '未找到'}</span>
      {results.length > 1 && <>
        <IconButton label="上一个匹配文件" onClick={() => step(-1)}><ChevronUp size={16} /></IconButton>
        <IconButton label="下一个匹配文件" onClick={() => step(1)}><ChevronDown size={16} /></IconButton>
      </>}
    </> : <kbd>Ctrl F</kbd>}
  </div>;
}
