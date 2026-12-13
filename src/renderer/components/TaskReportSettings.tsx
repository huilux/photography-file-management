import { RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TaskReportList, TaskReportSummary } from '../../shared/contracts';
import { errorMessage, formatDate } from '../lib/format';
import { Button, Notice } from './Ui';
import { TaskReportDialog, taskKindLabels, taskStatusLabels } from './TaskReportDialog';

function ReportPaths({ report }: { report: TaskReportSummary }) {
  const { kind, sourceRoot, destinationRoot } = report;
  const [source, destination] = {
    import: ['来源', '目标'],
    classification: ['素材目录'],
    'reconcile-cleanup': ['目录 A', '目录 B'],
    'duplicate-cleanup': ['扫描目录'],
    'browser-cleanup': ['浏览起点', '清理目录'],
  }[kind];
  return (
    <div className="report-paths">
      <span>{source}</span>
      <code>{sourceRoot}</code>
      {destination ? (
        <>
          <span>{destination}</span>
          <code>{destinationRoot}</code>
        </>
      ) : null}
    </div>
  );
}

export function TaskReportSettings() {
  const [history, setHistory] = useState<TaskReportList | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    void window.photography
      .listTaskReports()
      .then((value) => {
        if (active) setHistory(value);
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const query = search.trim().toLocaleLowerCase();
  const reports = history?.reports ?? [];
  const matches = reports.filter((report) => {
    if (kind && kind !== report.kind) return false;
    return (
      !query ||
      [report.sourceRoot, report.destinationRoot, taskStatusLabels[report.status]].some((value) =>
        value.toLocaleLowerCase().includes(query),
      )
    );
  });

  return (
    <div className="settings-module">
      <header className="settings-module__heading">
        <h2>任务报告</h2>
        <p>保留最近 10 份导入、归类与清理报告。打开报告可查看逐文件结果。导出的 JSON 含完整路径，共享前请核对。</p>
      </header>
      <section className="settings-card maintenance-panel" aria-label="任务报告历史" aria-busy={busy}>
        <div className="report-filters">
          <label className="search-field">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索目录路径或任务状态"
              aria-label="搜索报告目录或状态"
            />
          </label>
          <select aria-label="报告任务类型" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">全部任务类型</option>
            {Object.entries(taskKindLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {kind || search ? (
            <Button
              tone="quiet"
              onClick={() => {
                setSearch('');
                setKind('');
              }}
            >
              清除筛选
            </Button>
          ) : null}
          <Button disabled={busy} onClick={() => setAttempt((value) => value + 1)}>
            <RefreshCw size={14} />
            刷新任务报告
          </Button>
        </div>
        <div role="status">
          {busy ? '正在读取任务报告…' : history ? `显示 ${matches.length} / ${reports.length} 份报告` : null}
        </div>
        {error ? (
          <Notice tone="danger">
            {error}
            {history ? ' 当前显示上次读取的报告。' : null}
          </Notice>
        ) : null}
        {history?.warnings.map((warning, index) => (
          <Notice tone="warning" key={index}>
            {warning}
          </Notice>
        ))}
        {history && !busy && !error && !matches.length ? (
          <p>
            {reports.length
              ? '没有匹配的报告，请更换搜索词或清除筛选。'
              : '暂无任务报告。执行导入、归类或清理任务后会自动生成。'}
          </p>
        ) : null}
        <ul className="task-report-history">
          {matches.map((report) => (
            <li key={report.id}>
              <div id={`report-${report.id}`}>
                <div className="report-summary">
                  <strong>{taskKindLabels[report.kind]}</strong>
                  <span className={`report-status is-${report.status}`}>{taskStatusLabels[report.status]}</span>
                  <time dateTime={report.finishedAt}>{formatDate(report.finishedAt)}</time>
                  <span>{report.fileCount} 个文件</span>
                </div>
                <ReportPaths report={report} />
                {report.status !== 'completed' && <p className="report-history-message">{report.message}</p>}
              </div>
              <Button aria-describedby={`report-${report.id}`} onClick={() => setSelectedId(report.id)}>
                查看报告
              </Button>
            </li>
          ))}
        </ul>
        <p>报告记录任务结束时的结果。后续修改或撤销不会改写报告，撤销与崩溃恢复暂不单独生成报告。</p>
      </section>
      {selectedId ? <TaskReportDialog id={selectedId} onClose={() => setSelectedId(null)} /> : null}
    </div>
  );
}
