import { Search, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { MetadataField } from '../../shared/contracts';
import { IconButton } from './Ui';
export type MetadataViewMode = 'summary' | 'all';

/** Full technical keys use their own line; values are never clipped or reformatted. */
export function MetadataFields({ fields, mode, filePath, pending = false }: {
  fields: MetadataField[];
  mode: MetadataViewMode;
  filePath?: string;
  pending?: boolean;
}) {
  const [search, setSearch] = useState({ filePath, query: '' });
  const query = search.filePath === filePath ? search.query : '';
  const setQuery = (value: string) => setSearch({ filePath, query: value });
  if (filePath !== search.filePath) setQuery('');
  // Keep only the labels while a new observation is in flight. No old values,
  // filenames, camera settings or EXIF values can migrate to the next file.
  const template = useRef<{ mode: MetadataViewMode; fields: MetadataField[] } | null>(null);
  useLayoutEffect(() => {
    if (!pending) template.current = { mode, fields: fields.map(({ group, label }) => ({ group, label, value: '' })) };
  }, [fields, pending, mode]);
  const rows = pending && template.current?.mode === mode ? template.current.fields : fields;
  const inputRef = useRef<HTMLInputElement>(null);
  const needle = mode === 'all' ? query.trim().toLocaleLowerCase() : '';
  const visible = needle ? rows.filter(field => `${field.group}\n${field.label}\n${field.value}`.toLocaleLowerCase().includes(needle)) : rows;
  const groups = new Map<string, MetadataField[]>();
  for (const field of visible) {
    const bucket = groups.get(field.group);
    if (bucket) bucket.push(field); else groups.set(field.group, [field]);
  }
  return <div className={`metadata-fields metadata-fields--${mode}`}>
    {mode === 'all' ? <div className="metadata-fields__search">
      <label className="search-field"><Search size={14} aria-hidden="true" /><input ref={inputRef}
        aria-label="搜索当前文件元数据" placeholder="搜索字段或值" value={query} onChange={event => setQuery(event.target.value)} />
        {query ? <IconButton label="清除字段搜索" onClick={() => { setQuery(''); inputRef.current?.focus(); }}><X size={14} /></IconButton> : null}
      </label>
      <small role="status">{pending ? '正在核对当前文件' : `${visible.length} / ${fields.length} 项 · 当前文件`}</small>
    </div> : null}
    {[...groups].map(([group, entries]) => <section className="browser-metadata-group" key={group}>
      <h3>{group === '拍摄' ? '拍摄信息' : group === '文件' ? '文件属性' : group === '视频' ? '视频信息' : group}</h3>
      <dl className="metadata-list">{entries.map((field, index) => <div key={`${field.label}:${index}`}>
        <dt title={field.label}>{field.label}</dt><dd>{pending ? <span className="metadata-pending" aria-hidden="true" /> : field.value}</dd>
      </div>)}</dl>
    </section>)}
    {!pending && !visible.length ? <p className="metadata-fields__empty" role="status">{needle ? '没有匹配的字段，请调整或清除字段搜索' : '没有额外的媒体元数据'}</p> : null}
  </div>;
}
