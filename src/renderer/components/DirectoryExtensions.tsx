import { Check, RefreshCw } from 'lucide-react';
import { usePreparationTask } from '../lib/usePreparationTask';
import { PreparationStatus } from './PreparationStatus';
import { useEffect, useRef, useState } from 'react';
import type { ExtensionCount } from '../../shared/contracts';
import { parseExtensionInput, errorMessage } from '../lib/format';

function directoryReadMessage(reason: string): string {
  if (/\b(?:ENOENT|ENOTDIR)\b/u.test(reason)) return '目录不存在或存储设备未连接，请重新选择目录。';
  if (/\b(?:EACCES|EPERM)\b/u.test(reason)) return '没有权限读取目录，请检查权限或重新选择目录。';
  if (reason.includes('符号链接或非目录')) return '所选路径不是可用的真实目录，请重新选择目录。';
  return `无法读取目录，请检查目录或重新选择。${reason}`;
}

export function DirectoryExtensions({ directory, side, value, sidecarExtensions, onChange, onBusy }: {
  directory: string; side: 'A' | 'B'; value: string; sidecarExtensions: string[];
  onChange: (value: string) => void; onBusy: (busy: boolean) => void;
}) {
  const preparation = usePreparationTask();
  const [extensions, setExtensions] = useState<ExtensionCount[]>([]);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const previousDirectory = useRef('');
  const latest = useRef({ value, onChange, onBusy });
  latest.current = { value, onChange, onBusy };
  const sidecarKey = sidecarExtensions.join(',');
  useEffect(() => {
    let active = true;
    const sameDirectory = previousDirectory.current === directory;
    previousDirectory.current = directory;
    setExtensions([]);
    setWarning('');
    setCancelled(false);
    if (!directory) { setBusy(false); latest.current.onBusy(false); return; }
    const taskId = preparation.start();
    setBusy(true);
    latest.current.onBusy(true);
    void window.photography.detectExtensions({ taskId, root: directory, recursive: false, includeHidden: false }).then((result) => {
      if (!active || !preparation.isCurrent(taskId)) return;
      const sidecars = new Set(parseExtensionInput(sidecarKey));
      const available = result.extensions.filter(({ extension }) => extension !== '（无后缀）' && !sidecars.has(extension));
      setExtensions(available);
      const previous = new Set(parseExtensionInput(latest.current.value));
      const retained = available.filter(({ extension }) => previous.has(extension));
      const next = (retained.length > 0 || sameDirectory ? retained : available).map(({ extension }) => extension).join(', ');
      if (next !== latest.current.value) latest.current.onChange(next);
      const rootWarning = result.warnings.find((item) => item.path === directory);
      if (rootWarning) setWarning(directoryReadMessage(rootWarning.reason));
      else if (result.warnings.length) setWarning(result.warnings.map((item) => `${item.path}：${item.reason}`).join('；'));
    }).catch((error) => {
      if (active && preparation.isCurrent(taskId)) { setWarning(directoryReadMessage(errorMessage(error))); latest.current.onChange(''); }
    }).finally(() => {
      if (active && preparation.isCurrent(taskId)) { setBusy(false); latest.current.onBusy(false); }
      preparation.finish(taskId);
    });
    return () => { active = false; void preparation.cancel().catch(() => undefined); latest.current.onBusy(false); };
  }, [directory, sidecarKey, refresh, preparation.start, preparation.isCurrent, preparation.finish, preparation.cancel]);
  const selected = new Set(parseExtensionInput(value));
  const allSelected = extensions.every(item => selected.has(item.extension));
  const fileCount = extensions.reduce((sum, item) => sum + (selected.has(item.extension) ? item.count : 0), 0);
  if (!directory) return null;
  return <div className="directory-extensions">
    <div className="directory-extensions__heading">
      <span>参与后缀 {extensions.length ? <small>已选 {selected.size} 种 · {fileCount} 个文件</small> : null}</span>
      <button className="button button--quiet" disabled={busy} aria-label={`刷新后缀 · 目录 ${side}`} onClick={() => setRefresh((current) => current + 1)}>
        <RefreshCw size={14} />刷新后缀
      </button>
      {extensions.length > 1 ? <button className="button button--quiet"
        aria-label={`${allSelected ? '清空' : '全选'}目录 ${side} 后缀`}
        onClick={() => onChange(allSelected ? '' : extensions.map(item => item.extension).join(', '))}>
        {allSelected ? '清空' : '全选'}
      </button> : null}
    </div>
    {busy ? <PreparationStatus label={`目录 ${side} 后缀预扫描`} progress={preparation.progress} onCancel={() => {
      setCancelled(true);
      setBusy(false); latest.current.onBusy(false); latest.current.onChange('');
      void preparation.cancel().catch(cause => setWarning(errorMessage(cause)));
    }} /> : <div className="extension-options">
      {extensions.map(({ extension, count }) => <button key={extension} type="button" className="extension-tag"
        aria-label={`目录 ${side} 参与 ${extension}`} aria-pressed={selected.has(extension)} onClick={() => {
          const next = new Set(selected);
          if (next.has(extension)) next.delete(extension); else next.add(extension);
          onChange([...next].join(', '));
        }}><Check size={13} /><strong>{extension}</strong><small>{count}</small></button>)}
      {!extensions.length && !warning ? <small>{cancelled ? '预扫描已取消，点击“刷新后缀”重试。' : '当前层没有可参与对账的后缀'}</small> : null}
    </div>}
    {warning ? <small role="alert">{warning}</small> : null}
  </div>;
}
