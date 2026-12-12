import type { MediaMetadata, MetadataField } from '../../shared/contracts';

const coreLabels = ['焦距', '光圈', '快门', 'ISO'] as const;
type CoreLabel = (typeof coreLabels)[number];

function findSummaryField(metadata: MediaMetadata, label: string): MetadataField | undefined {
  return metadata.summary.find((item) => item.label === label && item.value.trim());
}

function resolveCoreField(metadata: MediaMetadata, label: CoreLabel): { field?: MetadataField; title?: string } {
  if (label === '焦距') {
    const focal = findSummaryField(metadata, '焦距');
    const equivalent = findSummaryField(metadata, '等效焦距');
    if (focal) {
      return {
        field: focal,
        title: equivalent ? `${focal.value}（等效 ${equivalent.value}）` : focal.value,
      };
    }
    if (equivalent) {
      return {
        field: equivalent,
        title: `等效焦距 ${equivalent.value}`,
      };
    }
    return {};
  }
  const field = findSummaryField(metadata, label);
  return field ? { field, title: field.value } : {};
}

export function exposureFields(metadata: MediaMetadata): MetadataField[] {
  return coreLabels.flatMap((label) => {
    const { field } = resolveCoreField(metadata, label);
    return field ? [field] : [];
  });
}

/** One source of exposure and focal-length hierarchy for browsing, shared viewers and comparison. */
export function ExposureSummary({ metadata, compact = false, pending = false }: { metadata: MediaMetadata | null; compact?: boolean; pending?: boolean }) {
  const fields = metadata ? exposureFields(metadata) : [];
  if (!pending && !fields.length) return null;
  return (
    <dl className={`exposure-summary ${compact ? 'exposure-summary--compact' : 'browser-exposure-summary'}`} aria-label="拍摄参数" aria-busy={pending || undefined}>
      {coreLabels.map((label) => {
        const resolved = metadata ? resolveCoreField(metadata, label) : {};
        const displayLabel = label === '焦距' && resolved.field?.label === '等效焦距' ? '等效焦距' : label;
        return (
          <div key={label}>
            <dt>{displayLabel}</dt>
            <dd title={pending ? '正在读取拍摄参数' : resolved.title ?? '元数据未提供此参数'}>
              {resolved.field?.value ?? '—'}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
