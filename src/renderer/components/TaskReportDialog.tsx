import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileWarning, Search } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { TaskFileStatus, TaskReport } from '../../shared/contracts';
import { errorMessage, formatDate } from '../lib/format';
import { Button, Notice } from './Ui';
import { ViewerDialog } from './ViewerDialog';
import { ContinuousList } from './ContinuousList';
import { PaginatedList } from './PaginatedList';

export const taskFileLabels: Record<TaskFileStatus, string> = {
  trashed: '已移入回收站', deleted: '已永久删除',
  copied: '已复制', skipped: '相同跳过', moved: '已移动', unchanged: '保持原位',
  'rolled-back': '已回滚／保持原位', failed: '失败', stopped: '已停止',
  'not-started': '未开始', 'needs-attention': '待人工核对',
};
export const taskStatusLabels = { completed: '完成', stopped: '已停止', blocked: '未开始', failed: '未完整完成', 'rolled-back': '已回滚' };

export const taskKindLabels = { import: '素材导入', classification: '导入归类', 'reconcile-cleanup': '对账清理', 'duplicate-cleanup': '重复清理', 'browser-cleanup': '浏览清理' };

export function TaskReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [report, setReport] = useState<TaskReport | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState<string | null>('');
  const [filter, setFilter] = useState<'all' | TaskFileStatus>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  function changePage(next: number) {
    setPage(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (rowsRef.current) rowsRef.current.scrollTop = 0;
  }
  useEffect(() => {
    let active = true;
    setReport(null); setError(''); setExported(''); setFilter('all'); setQuery(''); setPage(0);
    void window.photography.getTaskReport(id).then(value => { if (active) setReport(value); })
      .catch(cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [id, attempt]);
  const needle = query.trim().toLocaleLowerCase('zh-CN');
  const files = useMemo(() => report?.files.filter(file =>
    (filter === 'all' || file.status === filter) && (!needle || file.source.toLocaleLowerCase('zh-CN').includes(needle)
      || file.target?.toLocaleLowerCase('zh-CN').includes(needle))) ?? [], [report, filter, needle]);
  const counts = useMemo(() => {
    const totals = new Map<TaskFileStatus, number>();
    for (const file of report?.files ?? []) totals.set(file.status, (totals.get(file.status) ?? 0) + 1);
    return totals;
  }, [report]);
  const pages = Math.max(1, Math.ceil(files.length / 100));
  const currentPage = Math.min(page, pages - 1);
  const cleanup = report?.kind === 'reconcile-cleanup' || report?.kind === 'duplicate-cleanup' || report?.kind === 'browser-cleanup';
  const heading = <tr><th scope="col">原路径</th><th scope="col">{cleanup ? '文件类型' : '计划目标'}</th>
    <th scope="col">结果</th>{!cleanup && <th scope="col">内容校验</th>}</tr>;
  const fileCells = (file: TaskReport['files'][number]) => <>
    <td><code>{file.source}</code></td>
    <td>{cleanup ? file.role === 'sidecar' ? '附属文件' : '主体文件' : <code>{file.target}</code>}</td>
    <td className={`report-status is-${file.status}`}>{taskFileLabels[file.status]}</td>
    {!cleanup && <td>{file.verification === 'sha256' ? 'SHA-256 通过' : file.verification === 'size'
      ? '写入与大小通过' : file.verification === 'existing-identical' ? '计划中内容相同' : '—'}</td>}
  </>;
  const issueRow = (issue: TaskReport['issues'][number], index: number) => (
    <Notice tone="warning" key={index}>{issue.message}{issue.path && <code>{issue.path}</code>}</Notice>
  );
  async function exportReport() {
    setExporting(true); setError(''); setExported('');
    try { setExported(await window.photography.exportTaskReport(id)); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setExporting(false); }
  }
  return createPortal(<ViewerDialog title="任务报告" className="task-report-dialog" onClose={onClose} toolbar={
    <>
      <span className="report-export-note">导出全部记录，包含完整路径</span>
      <Button disabled={!report || exporting} onClick={() => void exportReport()}><Download size={16} />{exporting ? '正在导出…' : '导出报告（JSON）'}</Button>
    </>
  }>
    <div className="task-report-body" ref={bodyRef}>
      {error ? <Notice tone="danger">{error}{!report ? <Button tone="quiet" onClick={() => setAttempt(value => value + 1)}>重新读取报告</Button> : null}</Notice> : null}
      {!report && !error ? <p role="status">正在读取任务报告…</p> : null}
      {exported === null && <p role="status">导出已取消，未写入文件。</p>}
      {exported ? <Notice tone="success">报告已导出：<code>{exported}</code></Notice> : null}
      {report ? <div className="report-workspace">
        <aside className="report-context" aria-label="任务概况">
        <div><h2>{taskKindLabels[report.kind]} · {taskStatusLabels[report.status]}</h2><p>{report.message}</p></div>
        <dl className="task-report-facts">
          <div><dt>开始</dt><dd>{formatDate(report.startedAt)}</dd></div><div><dt>结束</dt><dd>{formatDate(report.finishedAt)}</dd></div>
          <div><dt>{report.kind === 'reconcile-cleanup' ? '目录 A' : report.kind === 'browser-cleanup' ? '浏览起点' : cleanup ? '扫描目录' : '来源'}</dt><dd><code>{report.sourceRoot}</code></dd></div>
          {report.kind !== 'duplicate-cleanup' ? <div><dt>{report.kind === 'browser-cleanup' ? '清理目录' : cleanup ? '目录 B' : '目标'}</dt><dd><code>{report.destinationRoot}</code></dd></div> : null}
          {cleanup ? <div><dt>清理方式</dt><dd>{report.deletionMode === 'permanent' ? '永久删除' : '系统回收站'}</dd></div> : null}
          {report.kind === 'import' ? <div><dt>新副本校验</dt><dd>{report.verification === 'sha256' ? 'SHA-256 完整内容校验' : '写入与大小校验'}</dd></div> : null}
        </dl>
        <div className="report-counts" role="group" aria-label="按结果筛选文件">
          {[...counts].map(([status, count]) => <button key={status}
            aria-pressed={filter === status} className={`report-status is-${status}`}
            onClick={() => { setFilter(filter === status ? 'all' : status); changePage(0); }}>
            {taskFileLabels[status]}<strong>{count}</strong>
          </button>)}
        </div>
        <p>{cleanup ? '报告记录当时实际清理结果，区分主体、附属文件及未处理项；不代表当前磁盘状态，也不能据此恢复文件或再次清理。回收站内部位置不在报告中。' : '报告记录任务结束时的结果，原路径与计划目标不代表当前磁盘状态，也不是恢复或撤销依据。失败和待核对项不能据此判断目标是否存在；相同跳过项沿用计划中的内容判断。'}</p>
        </aside>
        <div className="report-detail">
        {report.issues.length ? <details className="report-issues" open>
          <summary><FileWarning size={16} />{report.issues.length} 条问题记录</summary>
          {cleanup ? <PaginatedList items={report.issues} label="任务报告问题">{page => page.map(issueRow)}</PaginatedList>
            : <ContinuousList items={report.issues} label="任务报告问题" estimate={64} className="report-issue-list">{issueRow}</ContinuousList>}
        </details> : null}
        <div className="task-report-pagination" role="group" aria-label={cleanup ? '任务报告分页' : '任务报告筛选'}>
          {!cleanup && <label className="search-field">
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="搜索报告中的文件" placeholder="查找文件名或路径" value={query}
              onChange={event => { setQuery(event.target.value); changePage(0); }} />
          </label>}
          <label>结果筛选 <select aria-label="结果筛选" value={filter} onChange={event => { setFilter(event.target.value as typeof filter); changePage(0); }}>
            <option value="all">全部结果</option>
            {[...counts].map(([status, count]) => <option key={status} value={status}>{taskFileLabels[status]} · {count}</option>)}
          </select></label>
          <span aria-live="polite">{files.length} 个文件{cleanup ? ` · 第 ${currentPage + 1} / ${pages} 页` : ` · 共 ${report.files.length} 个`}</span>
          {cleanup && <>
            <Button tone="quiet" disabled={currentPage === 0} onClick={() => changePage(currentPage - 1)}>上一页报告</Button>
            <Button tone="quiet" disabled={currentPage + 1 >= pages} onClick={() => changePage(currentPage + 1)}>下一页报告</Button>
          </>}
        </div>
        {cleanup ? <div className="report-table-scroll" ref={rowsRef} tabIndex={0} role="region" aria-label="逐文件结果">
          <table className="task-report-table"><thead>{heading}</thead><tbody>
            {files.slice(currentPage * 100, (currentPage + 1) * 100).map((file, index) =>
              <tr key={`${currentPage}:${index}`}>{fileCells(file)}</tr>)}
          </tbody></table>
        </div> : <ContinuousList items={files} label="逐文件结果" className="report-table-scroll" estimate={80}
          table={{ className: 'task-report-table', header: heading }}>{fileCells}</ContinuousList>}
        {!files.length && <p className="inline-empty">当前筛选下没有文件记录。</p>}
        </div>
      </div> : null}
    </div>
  </ViewerDialog>, document.body);
}

export function TaskReportAction({ reportId, reportError }: { reportId?: string; reportError?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    {reportError ? <Notice tone="warning">{reportError}</Notice> : null}
    {reportId ? <Button tone="quiet" onClick={() => setOpen(true)}>查看任务报告</Button> : null}
    {open && reportId ? <TaskReportDialog id={reportId} onClose={() => setOpen(false)} /> : null}
  </>;
}
