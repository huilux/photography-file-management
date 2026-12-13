import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { FileDescriptor, TimelapseAuditProgress, TimelapseAuditReport, TimelapseIssueCode } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { ViewerDialog } from './ViewerDialog';
import { PhotoComparison } from './PhotoComparison';
import { MediaPreview } from './MediaPreview';
import { Button, IconButton, Notice, Spinner } from './Ui';

const labels: Record<TimelapseIssueCode, string> = { 'number-gap': '疑似缺帧', 'number-reset': '编号重复/倒退', rollover: '正常编号回绕', 'time-order': '时间倒退', interval: '间隔异常', exposure: '曝光参数变化', 'white-balance': '白平衡变化', 'missing-time': '缺少拍摄时间', metadata: '元数据读取失败', 'companion-mismatch': '同名配对异常', 'duplicate-content': '内容重复候选', unreadable: '文件不可用/变化', 'empty-folder': '空素材文件夹', 'time-precision': '时间精度限制' };
const auditMessage = (error: unknown) => errorMessage(error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '');
const phases: Record<TimelapseAuditProgress['phase'], string> = { scan: '读取文件夹', metadata: '读取拍摄信息', hash: '检查重复内容', verify: '复核文件状态' };

export function TimelapseAuditDialog({ initialDirectory, onClose }: { initialDirectory: string; onClose: () => void }) {
  const [folders, setFolders] = useState<string[]>(initialDirectory ? [initialDirectory] : []);
  const [pathInput, setPathInput] = useState('');
  const [interval, setInterval] = useState('');
  const [duplicates, setDuplicates] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState<TimelapseAuditProgress | null>(null);
  const [report, setReport] = useState<TimelapseAuditReport | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [filter, setFilter] = useState<TimelapseIssueCode | 'all'>('all');
  const [page, setPage] = useState(0);
  const [previewFiles, setPreviewFiles] = useState<FileDescriptor[]>([]);
  const [compareFiles, setCompareFiles] = useState<FileDescriptor[]>([]);
  const filesByPath = useMemo(() => new Map(report?.files.map(file => [file.path, file]) ?? []), [report]);
  const relatedFiles = (paths: string[]) => paths.flatMap(path => {
    const file = filesByPath.get(path);
    return file && ['image', 'raw'].includes(file.kind) ? [file] : [];
  });
  const resultsRef = useRef<HTMLDivElement>(null);
  const changePage = (next: number) => {
    setPage(next);
    resultsRef.current?.scrollTo?.({ top: 0 });
  };
  const activeId = useRef('');
  const stopRequested = useRef(false);
  const foldersRef = useRef(folders); foldersRef.current = folders;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = window.photography.onTimelapseAuditProgress(value => { if (value.id === activeId.current) setProgress(value); });
    return () => { mounted.current = false; unsubscribe(); if (activeId.current) void window.photography.cancelTimelapseAudit(activeId.current).catch(() => undefined); activeId.current = ''; };
  }, []);
  const invalidate = () => { setReport(null); setPreviewFiles([]); setCompareFiles([]); setPage(0); setFilter('all'); setError(''); setStatus(''); };
  const updateFolders = (next: string[]) => { invalidate(); setFolders(next); };
  const add = (directory: string) => {
    const normalized = directory.trim().replace(/\/+$/u, '') || '/';
    if (activeId.current) return;
    const currentFolders = foldersRef.current;
    if (currentFolders.includes(normalized)) { setError('这个文件夹已经加入。'); return; }
    if (currentFolders.length >= 32) { setError('一次最多加入 32 个文件夹。'); return; }
    updateFolders([...currentFolders, normalized]); setPathInput('');
  };
  const choose = async () => {
    try { const selected = await window.photography.chooseDirectory('选择延时素材文件夹', folders.at(-1)); if (mounted.current && selected) add(selected.path); }
    catch (error) { if (mounted.current) setError(auditMessage(error)); }
  };
  const manualInterval = interval.trim() ? Number(interval) : undefined;
  const validInterval = manualInterval === undefined || (Number.isFinite(manualInterval) && manualInterval >= 0.001 && manualInterval <= 86400);
  const start = async () => {
    if (activeId.current || running || !validInterval || !folders.length) return;
    invalidate(); stopRequested.current = false; setRunning(true); setStopping(false); setProgress(null);
    const id = crypto.randomUUID(); activeId.current = id;
    try {
      const result = await window.photography.auditTimelapse({ id, folders, expectedIntervalSeconds: manualInterval, checkDuplicates: duplicates });
      if (mounted.current && activeId.current === id) { if (!stopRequested.current) setReport(result); else setStatus('延时素材体检已停止，可调整范围后重试。'); }
    } catch (error) { if (mounted.current && activeId.current === id) {
      const text = auditMessage(error);
      if (stopRequested.current && text.includes('已停止')) setStatus('延时素材体检已停止，可调整范围后重试。');
      else setError(text);
    } }
    finally { if (mounted.current && activeId.current === id) { activeId.current = ''; setRunning(false); setStopping(false); } }
  };
  const stop = async () => {
    const id = activeId.current; if (!id) return;
    stopRequested.current = true; setStopping(true);
    try { await window.photography.cancelTimelapseAudit(id); }
    catch (error) { if (mounted.current && activeId.current === id) { stopRequested.current = false; setStopping(false); setError(`停止失败：${auditMessage(error)}`); } }
  };
  const show = async (path: string) => { try { await window.photography.showInFolder(path); } catch (error) { setError(auditMessage(error)); } };
  const findings = report?.issues.filter(issue => filter === 'all' || issue.code === filter) ?? [];
  const pages = Math.max(1, Math.ceil(findings.length / 100));
  return <ViewerDialog title="延时素材体检" onClose={onClose} className="timelapse-audit" toolbar={<span className="audit-readonly">只读检查 · 不改名、不修改原片</span>}>
    <div className="timelapse-audit__scroll" ref={resultsRef}>
      <section className="audit-setup">
        <h2>按拍摄先后排列文件夹</h2>
        <p>每个文件夹只检查本层照片与 RAW。同目录同名 JPG/RAW 按一帧计算，9999 → 0001 可正常衔接。</p>
        <ol className="audit-folders">{folders.map((directory, index) => <li key={directory}><code title={directory}>{directory}</code>
          <IconButton label={`上移文件夹 ${index + 1}`} disabled={running || index === 0} onClick={() => { const next=[...folders]; [next[index - 1],next[index]]=[next[index],next[index - 1]]; updateFolders(next); }}><ArrowUp size={15} /></IconButton>
          <IconButton label={`下移文件夹 ${index + 1}`} disabled={running || index === folders.length - 1} onClick={() => { const next=[...folders]; [next[index],next[index + 1]]=[next[index + 1],next[index]]; updateFolders(next); }}><ArrowDown size={15} /></IconButton>
          <IconButton label={`移除文件夹 ${index + 1}`} disabled={running} onClick={() => updateFolders(folders.filter((_, i) => i !== index))}><X size={15} /></IconButton>
        </li>)}</ol>
        <div className="audit-actions"><input aria-label="延时素材文件夹路径" placeholder="粘贴文件夹绝对路径" value={pathInput} disabled={running} onChange={event => setPathInput(event.target.value)} />
          <Button tone="quiet" disabled={running || !pathInput.trim().startsWith('/') || folders.length >= 32} onClick={() => add(pathInput)}>加入路径</Button>
          <Button tone="quiet" disabled={running || folders.length >= 32} onClick={() => void choose()}>选择文件夹</Button>
        </div>
        <div className="audit-options"><label>预期间隔（秒，可留空估算）<input aria-label="预期拍摄间隔（秒）" type="number" min="0.001" max="86400" step="any" value={interval} disabled={running} onChange={event => { invalidate(); setInterval(event.target.value); }} /></label>
          <label><input type="checkbox" checked={duplicates} disabled={running} onChange={event => { invalidate(); setDuplicates(event.target.checked); }} />检查重复内容（读取同大小文件的全部字节，RAW 较慢）</label></div>
        {!validInterval ? <p role="alert">间隔应在 0.001～86400 秒之间。</p> : null}
        <div className="audit-actions"><Button tone="primary" disabled={running || !folders.length || !validInterval} onClick={() => void start()}>开始体检</Button>
          {running ? <><Spinner label={stopping ? '正在停止体检…' : progress ? `${phases[progress.phase]} ${progress.completed} / ${progress.total}` : '准备体检…'} /><Button disabled={stopping} onClick={() => void stop()}>停止体检</Button></> : null}
        </div>
      </section>
      {status ? <p role="status">{status}</p> : null}
      {error ? <div role="alert"><Notice tone="warning">{error}</Notice></div> : null}
      {report ? <section className="audit-report" aria-label="延时体检报告">
        <h2>体检报告 <small>仅供人工核对</small></h2>
        <p>{report.files.length} 个图片文件 · {report.frames} 帧 · 拍摄时间可读 {report.captureTimes}/{report.frames} · 曝光参数可读 {report.exposureFrames}/{report.frames} · 元数据失败 {report.metadataFailures}</p>
        <p>参考间隔：{report.expectedIntervalSeconds === null ? '无法估算，请填写预期间隔后重查' : `${Number(report.expectedIntervalSeconds.toFixed(4))} 秒（${report.intervalSource === 'manual' ? '手动指定' : '正间隔中位数估算'}）`} · 重复内容：{report.duplicatesChecked ? `${report.duplicateCandidates} 个候选文件` : '未检查'}</p>
        <small>编号缺口和参数变化供人工复核；未检测画面亮度或闪烁。相机时钟、缺失字段及秒级时间精度会限制判断。报告反映本轮读取结果，文件改变后请重新体检。</small>
        <div className="audit-counts">{Object.entries(report.issueCounts).map(([code, count]) => <Button key={code} tone="quiet" aria-pressed={filter === code} onClick={() => { setFilter(code as TimelapseIssueCode); changePage(0); }}>{labels[code as TimelapseIssueCode]} {count}</Button>)}</div>
        {report.omittedIssues ? <Notice tone="warning">问题较多，展示前 5000 项；另 {report.omittedIssues} 项已计入分类数量，请缩小范围后复查。</Notice> : null}
        <div className="audit-actions audit-report__toolbar"><label>报告筛选 <select aria-label="体检结果类型" value={filter} onChange={event => { setFilter(event.target.value as typeof filter); changePage(0); }}><option value="all">全部结果</option>{Object.keys(report.issueCounts).map(code => <option key={code} value={code}>{labels[code as TimelapseIssueCode]}</option>)}</select></label><span aria-live="polite">{findings.length} 项 · 第 {page + 1}/{pages} 页</span>
          <Button tone="quiet" disabled={page === 0} onClick={() => changePage(page - 1)}>上一页结果</Button><Button tone="quiet" disabled={page + 1 >= pages} onClick={() => changePage(page + 1)}>下一页结果</Button></div>
        {!report.issues.length ? <Notice tone="success">所选检查已完成，未发现可报告问题。请结合字段覆盖数量确认检查范围。</Notice> : null}
        <ol className="audit-findings">{findings.slice(page * 100, (page + 1) * 100).map((issue, index) => {
          const paths = [...new Set(issue.paths)];
          const related = relatedFiles(paths);
          return <li key={`${page}:${index}`}>
          <strong className={issue.severity === 'warning' ? 'audit-warning' : ''}>{labels[issue.code]}</strong><p>{issue.message}</p>
          <details><summary>{paths[0]}{paths.length > 1 ? `（共 ${paths.length} 个路径）` : ''}</summary>{paths.slice(0, 100).map(path => <code key={path}>{path}</code>)}{paths.length > 100 ? <span>另 {paths.length - 100} 个路径，可缩小范围复查。</span> : null}</details>
          <div className="audit-actions">
            {related.length ? <Button tone="quiet" onClick={() => { setCompareFiles([]); setPreviewFiles(related); }}>预览相关照片</Button> : null}
            {related.length >= 2 ? <Button tone="quiet" onClick={() => { setPreviewFiles([]); setCompareFiles(related.slice(0, 4)); }}>{related.length > 4 ? '对比前 4 张相关照片' : '对比相关照片'}</Button> : null}
            <Button tone="quiet" onClick={() => void show(paths[0])}>定位文件</Button>
          </div>
        </li>; })}</ol>
      </section> : null}
    </div>
    {previewFiles.length && report ? <MediaPreview files={previewFiles} initialPath={previewFiles[0].path} onClose={() => setPreviewFiles([])} /> : null}
    {compareFiles.length >= 2 && report ? <PhotoComparison files={compareFiles} onClose={() => setCompareFiles([])} /> : null}
  </ViewerDialog>;
}
