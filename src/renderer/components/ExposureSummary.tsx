import type { MediaMetadata, MetadataField } from '../../shared/contracts';

const labels = ['快门', '光圈', 'ISO'] as const;
export function exposureFields(metadata: MediaMetadata): MetadataField[] {
  return labels.flatMap(label => {
    const field = metadata.summary.find(item => item.label === label && item.value.trim());
    return field ? [field] : [];
  });
}

/** One source of exposure hierarchy for browsing, shared viewers and comparison. */
export function ExposureSummary({ metadata, compact = false }: { metadata: MediaMetadata | null; compact?: boolean }) {
  const fields = metadata ? exposureFields(metadata) : [];
  if (!fields.length) return null;
  return <dl className={`exposure-summary ${compact ? 'exposure-summary--compact' : 'browser-exposure-summary'}`} aria-label="拍摄参数">
    {labels.map(label => <div key={label}><dt>{label}</dt><dd title={fields.find(field => field.label === label)?.value ?? '元数据未提供此参数'}>
      {fields.find(field => field.label === label)?.value ?? '—'}
    </dd></div>)}
  </dl>;
}
