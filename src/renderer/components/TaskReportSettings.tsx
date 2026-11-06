import { useEffect, useState } from 'react';
import type { TaskReportList } from '../../shared/contracts';
import { errorMessage, formatDate } from '../lib/format';
import { Button, Notice } from './Ui';
import { TaskReportDialog, taskKindLabels, taskStatusLabels } from './TaskReportDialog';

export function TaskReportSettings() {
  const [history, setHistory] = useState<TaskReportList | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setBusy(true); setError('');
    void window.photography.listTaskReports().then(value => { if (active) setHistory(value); })
      .catch(cause => { if (active) setError(errorMessage(cause)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [attempt]);
  return <div className="settings-module">
    <header className="settings-module__heading"><h2>任务报告</h2><p>保留最近 10 个导入、归类与清理任务报告，可查看逐文件结果并导出 JSON。报告是历史记录，后续修改或撤销不会改写报告；撤销与崩溃恢复暂不单独生成报告。</p></header>
    <section className="settings-card maintenance-panel" aria-label="任务报告历史" aria-busy={busy}>
      <div><Button tone="quiet" disabled={busy} onClick={() => setAttempt(value => value + 1)}>刷新任务报告</Button></div>
      {busy ? <p role="status">正在读取任务报告…</p> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {history?.warnings.map((warning, index) => <Notice tone="warning" key={index}>{warning}</Notice>)}
      {history && !history.reports.length && !busy ? <p>暂无任务报告。执行导入、归类或清理任务后会自动生成。</p> : null}
      <ul className="task-report-history">{history?.reports.map(report => <li key={report.id}>
        <div><strong>{taskKindLabels[report.kind]} · {taskStatusLabels[report.status]}</strong><span>{formatDate(report.finishedAt)} · {report.fileCount} 个文件</span><code>{report.destinationRoot}</code></div>
        <Button tone="quiet" onClick={() => setSelectedId(report.id)}>查看报告</Button>
      </li>)}</ul>
    </section>
    {selectedId ? <TaskReportDialog id={selectedId} onClose={() => setSelectedId(null)} /> : null}
  </div>;
}
