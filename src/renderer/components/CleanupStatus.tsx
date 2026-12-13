import type { CleanupProgress } from '../../shared/contracts';
import { formatBytes } from '../lib/format';
import { Button, Spinner } from './Ui';

export function CleanupStatus({ progress, stopping, onStop, permanent = false }: {
  progress: CleanupProgress | null; stopping: boolean; onStop: () => void; permanent?: boolean;
}) {
  const labels = { checking: '核对文件与附属归属', comparing: '清理前比较完整内容', cleaning: permanent ? '正在永久删除' : '正在移入回收站' };
  return <div className="cleanup-status preparation-status" role="status">
    <Spinner label={stopping ? '正在停止，等待当前素材组处理结束' : progress ? labels[progress.stage] : '正在准备清理'} />
    {progress ? <>
      <span>{progress.completed} / {progress.total} 个素材组</span>
      <progress aria-label="批量清理进度" value={progress.completed} max={progress.total || 1} />
      {progress.bytesRead !== undefined ? <small>已读取 {formatBytes(progress.bytesRead)} / {formatBytes(progress.totalBytes ?? 0)}</small> : null}
      {progress.currentPath ? <code title={progress.currentPath}>{progress.currentPath}</code> : null}
    </> : <progress aria-label="等待清理进度" />}
    <p>停止后不再处理后续素材组；已完成的清理不会自动撤回。</p>
    <Button tone="quiet" disabled={stopping} onClick={onStop}>{stopping ? '正在停止清理…' : '停止清理'}</Button>
  </div>;
}
