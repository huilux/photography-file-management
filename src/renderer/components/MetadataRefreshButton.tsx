import { RefreshCw } from 'lucide-react';
import { IconButton } from './Ui';

export function MetadataRefreshButton({ onRefresh, loading = false }: { onRefresh: () => void; loading?: boolean }) {
  return <IconButton label="刷新元数据" disabled={loading} aria-busy={loading} onClick={onRefresh}>
    <RefreshCw size={16} />
  </IconButton>;
}
