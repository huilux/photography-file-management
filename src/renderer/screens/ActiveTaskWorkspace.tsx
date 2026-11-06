import { useEffect, useRef, useState } from 'react';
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
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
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
    setStopping(true); setError('');
    try { await window.photography.stopFileTask(task.id); }
    catch (caught) { setStopping(false); setError(errorMessage(caught)); }
  }
  const canStop = task.running && !task.kind.endsWith('-recovery')
    && !['rolling-back', 'finalizing', 'complete', 'stopping'].includes(task.progress?.phase ?? '');
  return <main className="recovery-screen"><div className="recovery-card">
    <span className="eyebrow">接回文件任务</span>
    <h1 tabIndex={-1} ref={heading}>{labels[task.kind]}{task.running ? '仍在执行' : '已结束'}</h1>
    <p>界面已重新连接主进程任务。任务结束后重新检查本地恢复状态，再返回工作区。</p>
    <FileTaskProgress progress={task.progress} />
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {task.outcome ? <Notice tone={task.outcome.failed ? 'danger' : 'success'}>{task.outcome.message}</Notice> : null}
    {!task.running && task.outcome ? <TaskReportAction {...task.outcome} /> : null}
    <div className="recovery-actions">
      {canStop ? <Button tone="danger" disabled={stopping || task.stopRequested} onClick={() => void stop()}>{stopping || task.stopRequested ? '正在安全停止…' : '停止任务'}</Button> : null}
      {!task.running ? <Button tone="primary" onClick={onFinished}>重新检查本地状态</Button> : null}
    </div>
  </div></main>;
}
