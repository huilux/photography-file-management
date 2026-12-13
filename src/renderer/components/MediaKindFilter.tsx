import { useMemo } from 'react';
import type { FileDescriptor } from '../../shared/contracts';

export type KindFilter = 'all' | 'image' | 'raw' | 'video' | 'other';
export const kindFilters: Array<{ value: KindFilter; label: string }> = [
  { value: 'all', label: '全部' }, { value: 'image', label: '图片' },
  { value: 'raw', label: 'RAW' }, { value: 'video', label: '视频' }, { value: 'other', label: '其他' },
];

export function mediaKind(file: FileDescriptor) {
  return file.kind === 'sidecar' ? 'other' : file.kind;
}

/** Count and display the same files, including independently selectable sidecars. */
export function MediaKindFilter({ files, value, onChange, label = '文件类型', compact, pending }: {
  files: readonly FileDescriptor[];
  value: KindFilter;
  onChange: (kind: KindFilter) => void;
  label?: string;
  compact?: boolean;
  pending?: boolean;
}) {
  const counts = useMemo(() => {
    const totals = { all: files.length, image: 0, raw: 0, video: 0, other: 0 };
    for (const file of files) totals[mediaKind(file)]++;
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
