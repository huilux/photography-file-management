import type { PreparationProgress } from '../../shared/contracts';
import { formatBytes } from '../lib/format';
import { Button, Spinner } from './Ui';

export function PreparationStatus({ label, progress, onCancel, cancelLabel }: { label: string; progress: PreparationProgress | null; onCancel: () => void; cancelLabel?: string }) {
  const stages = { listing: '枚举目录', checking: '检查条目', hashing: '比较完整内容', finalizing: '整理检查结果' };
  return <div className="preparation-status" role="status">
    <Spinner label={label} />
    <span>{progress ? `${stages[progress.stage]} · ${progress.completed}${progress.total === null ? (progress.stage === 'listing' ? ' 个已发现文件' : ' 个已检查条目') : ` / ${progress.total}`}` : '正在准备…'}</span>
    <progress aria-label={label} value={progress?.total ? progress.completed : undefined} max={progress?.total || undefined} />
    {progress?.bytesRead !== undefined ? <small>已读取 {formatBytes(progress.bytesRead)} / {formatBytes(progress.totalBytes ?? 0)}</small> : null}
    {progress?.currentPath ? <code title={progress.currentPath}>{progress.currentPath}</code> : null}
    <Button tone="quiet" onClick={onCancel}>{cancelLabel ?? `取消${label.includes('扫描') || label.includes('后缀') ? '预扫描' : '计划检查'}`}</Button>
  </div>;
}
