import { Button, Notice, Spinner } from './Ui';

export function MetadataReadWarning({ warning, onRetry, loading = false }: {
  warning: string;
  onRetry?: () => void;
  loading?: boolean;
}) {
  return <Notice tone="warning">
    <div className="metadata-read-warning" role="status" aria-live="polite">
      <span>{warning}</span>
      {onRetry ? <Button tone="quiet" aria-label="重试读取元数据" disabled={loading} onClick={onRetry}>
        {loading ? <Spinner label="正在重试…" /> : '重试读取元数据'}
      </Button> : null}
    </div>
  </Notice>;
}
