import { Button, Notice, Spinner } from './Ui';

export function MetadataReadWarning({ warning, onRetry, loading = false }: {
  warning: string;
  onRetry?: () => void;
  loading?: boolean;
}) {
  const summary = warning.split(/[:：\n]/u)[0] || '元数据未完整读取';
  return <Notice tone="warning">
    <div className="metadata-read-warning" role="status" aria-live="polite">
      <div className="metadata-read-warning__header">
        <strong>{summary}</strong>
        {onRetry ? <Button tone="quiet" aria-label="重试读取元数据" disabled={loading} onClick={onRetry}>
          {loading ? <Spinner label="正在重试…" /> : '重试读取元数据'}
        </Button> : null}
      </div>
      <span>本次未完整确认；保留的媒体字段仅供参考。</span>
      <details><summary>查看读取失败原因</summary><p>{warning}</p></details>
    </div>
  </Notice>;
}
