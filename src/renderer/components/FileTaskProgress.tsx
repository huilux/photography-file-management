import type { FileTaskSnapshot } from '../../shared/contracts';
import { formatBytes } from '../lib/format';

export function FileTaskProgress({ progress }: { progress?: FileTaskSnapshot['progress'] }) {
  if (!progress) return <div role="status" className="preparation-status">正在准备任务…<progress aria-label="等待任务进度" /></div>;
  if ('operation' in progress && progress.operation === 'recovery') {
    const stages = { checking: '检查恢复文件', restoring: '回滚文件与目录', cleaning: '清理半成品与空目录', finalizing: '安全收尾' };
    return <div className="preparation-status" role="status">
      <span>{stages[progress.phase]} · {progress.completed}{progress.total === null ? ' 项已处理' : ` / ${progress.total}`}</span>
      <progress aria-label="恢复任务进度" value={progress.total ? progress.completed : undefined} max={progress.total || undefined} />
      {progress.currentPath ? <code title={progress.currentPath}>{progress.currentPath}</code> : null}
    </div>;
  }
  const importing = 'completedFiles' in progress;
  const completed = importing ? progress.completedFiles : progress.completed;
  const total = importing ? progress.totalFiles : progress.total;
  const stages = { validating: '执行前检查', copying: '复制素材', verifying: '完整内容校验', stopping: '正在安全停止', moving: '移动素材', 'rolling-back': '回滚文件', finalizing: '安全收尾', complete: '整理任务结果' };
  const currentPath = importing ? progress.currentRelativePath : progress.source;
  return <div className="preparation-status" role="status">
    <span>{stages[progress.phase]} · {completed} / {total}</span>
    <progress aria-label="文件任务进度" max={total || undefined} value={total ? completed : undefined} />
    {importing ? <small>{progress.phase === 'verifying'
      ? `已校验 ${formatBytes(progress.verifiedBytes ?? 0)} / ${formatBytes(progress.totalVerificationBytes ?? 0)}`
      : `已复制 ${formatBytes(progress.copiedBytes)} / ${formatBytes(progress.totalBytes)}`}</small> : null}
    {currentPath ? <code title={currentPath}>{importing ? '当前文件' : '来源'} · {currentPath}</code> : null}
    {!importing && progress.target && <code title={progress.target}>目标 · {progress.target}</code>}
  </div>;
}
