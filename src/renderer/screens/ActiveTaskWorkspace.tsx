import { RecoveryFrame } from '../components/RecoveryFrame';
import { useEffect, useState } from 'react';
import type { FileTaskSnapshot } from '../../shared/contracts';
import { FileTaskProgress } from '../components/FileTaskProgress';
import { TaskReportAction } from '../components/TaskReportDialog';
import { Button, Notice } from '../components/Ui';
import { errorMessage } from '../lib/format';

const labels = { import: '素材导入', classification: '导入归类', undo: '撤销归类', 'import-recovery': '素材导入恢复', 'classification-recovery': '归类恢复' };

export function ActiveTaskWorkspace({ initial, onFinished }: { initial: FileTaskSnapshot; onFinished: () => void }) {
  const [task, setTask] = useState(initial);
  const [error, setError] = useState('');
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState('');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await window.photography.getFileTask(initial.id);
        if (!active) return;
        if (!next) throw new Error('活动任务状态暂不可用');
        setTask(next); setError('');
        if (!next.running) return;
      } catch (caught) {
        if (!active) return;
        setError(`任务状态读取失败，正在重试：${errorMessage(caught)}`);
      }
      if (active) timer = setTimeout(() => void refresh(), 500);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [initial.id]);

  async function stop() {
    setStopping(true); setStopError('');
    try { await window.photography.stopFileTask(task.id); }
    catch (caught) { setStopping(false); setStopError(errorMessage(caught)); }
  }
  const scope = task.progress?.scope;
  const canStop = task.running && !task.kind.endsWith('-recovery')
    && !['rolling-back', 'finalizing', 'complete', 'stopping'].includes(task.progress?.phase ?? '');
  const effect = task.kind === 'import' ? '停止导入会保留已完成的副本。'
    : task.kind === 'undo' ? '停止后会回滚本次撤销操作。' : '停止后会回滚本次已完成的移动。';
  return <RecoveryFrame
    label="接回文件任务"
    title={`${labels[task.kind]}${task.running ? '仍在执行' : '已结束'}`}
    lead={task.running ? '已重新连接到正在执行的任务。完成或停止后，请重新检查本地状态。' : '请重新检查本地恢复状态，再返回工作区。'}
    actions={<>
      {canStop && <Button tone="danger" disabled={stopping || task.stopRequested} onClick={() => void stop()}>
        {stopping || task.stopRequested ? '正在安全停止…' : '停止任务'}
      </Button>}
      {task.running && !canStop && <span role="status">请等待当前阶段结束，期间无法强制停止。</span>}
      {!task.running && <Button tone="primary" onClick={onFinished}>重新检查本地状态</Button>}
    </>}
  >
    {scope && <dl className="recovery-facts">
      {'root' in scope ? <div><dt>素材目录</dt><dd>{scope.root}</dd></div> : <>
        <div><dt>只读来源</dt><dd>{scope.sourceRoot}</dd></div>
        <div><dt>批次目录</dt><dd>{scope.destinationRoot}</dd></div>
      </>}
    </dl>}
    {task.running && <FileTaskProgress progress={task.progress} />}
    {canStop && <p>{effect}</p>}
    {canStop && !task.stopRequested && stopError && <Notice tone="danger">停止请求失败，请重试。{stopError}</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    {task.outcome && <Notice tone={task.outcome.failed ? 'danger' : task.outcome.interrupted ? 'warning' : 'success'}>{task.outcome.message}</Notice>}
    {!task.running && task.outcome && <TaskReportAction {...task.outcome} />}
  </RecoveryFrame>;
}
