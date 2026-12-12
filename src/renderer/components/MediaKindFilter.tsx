import { useMemo } from 'react';
import type { BrowserFile } from '../../shared/contracts';

export type KindFilter = 'all' | 'image' | 'raw' | 'video' | 'other';
export const kindFilters: Array<{ value: KindFilter; label: string }> = [
  { value: 'all', label: '全部' }, { value: 'image', label: '图片' },
  { value: 'raw', label: 'RAW' }, { value: 'video', label: '视频' }, { value: 'other', label: '其他' },
];

/** Counts refer to the same search results before filtering by kind in both workspaces. */
export function MediaKindFilter({ files, value, onChange, label = '文件类型', compact, pending }: {
  files: readonly BrowserFile[];
  value: KindFilter;
  onChange: (kind: KindFilter) => void;
  label?: string;
  compact?: boolean;
  pending?: boolean;
}) {
  const counts = useMemo(() => {
    const totals = { all: files.length, image: 0, raw: 0, video: 0, other: 0 };
    for (const file of files) if (file.kind !== 'sidecar') totals[file.kind]++;
    return totals;
  }, [files]);

  return <>
    {!compact && <div className="browser-kind-filters" role="group" aria-label={label}>
      {kindFilters.map(item => <button key={item.value} type="button" data-kind={item.value}
        aria-pressed={item.value === value} onClick={() => onChange(item.value)}>
        <span>{item.label}</span><small>{pending ? '…' : counts[item.value]}</small>
      </button>)}
    </div>}
    <select className="browser-kind-select" aria-label={label} value={value} onChange={event => onChange(event.target.value as KindFilter)}>
      {kindFilters.map(item => <option key={item.value} value={item.value}>
        {item.label} {pending ? '…' : counts[item.value]}
      </option>)}
    </select>
  </>;
}
