import { AppWindow, Check, Search, Monitor, Film, Image, Wrench, Briefcase, Globe, Code, Grid2X2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OpenWithChoices } from '../../shared/contracts';
import { extensionOf } from '../../shared/media-formats';
import { errorMessage } from '../lib/format';
import { Button, Notice } from './Ui';
import { ConfirmationHint, useConfirmationKeys } from './ConfirmationModal';

const categories = [
  ['all', '全部应用'], ['AudioVideo', '影音应用'], ['Graphics', '图形与摄影'],
  ['System', '系统应用'], ['Utility', '实用工具'], ['Office', '办公应用'],
  ['Network', '网络应用'], ['Development', '开发工具'], ['other', '其他应用'],
];

export function OpenWithDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const [choices, setChoices] = useState<OpenWithChoices | null>(null);
  const [applicationId, setApplicationId] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Closing the picker remains available after a launch request has been submitted.
  const confirmationKey = useConfirmationKeys(dialogRef, onClose);
  const requestGeneration = useRef(0);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const background: Array<{ node: HTMLElement; inert: boolean; hidden: string | null }> = [];
    let branch: HTMLElement = dialogRef.current!;
    while (branch.parentElement) {
      const parent = branch.parentElement;
      for (const node of parent.children) if (node !== branch && node instanceof HTMLElement) {
        background.push({ node, inert: node.inert === true, hidden: node.getAttribute('aria-hidden') });
        node.inert = true; node.setAttribute('aria-hidden', 'true');
      }
      if (parent === document.body) break;
      branch = parent;
    }
    dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    return () => {
      for (const { node, inert, hidden } of background) {
        node.inert = inert;
        if (hidden === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', hidden);
      }
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (busy && dialog && [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) === dialog
      && (!dialog.contains(document.activeElement) || document.activeElement?.matches(':disabled'))) {
      dialog.querySelector<HTMLButtonElement>('[data-confirmation-cancel]')?.focus();
    }
  }, [busy]);
  function matchesCategory(tags: string[], id: string) {
    if (id === 'all') return true;
    if (id === 'AudioVideo') return tags.some((tag) => ['AudioVideo', 'Audio', 'Video'].includes(tag));
    if (id === 'other') return !tags.some((tag) => [...categories.map(([key]) => key), 'Audio', 'Video'].includes(tag));
    return tags.includes(id);
  }
  const searched = choices?.applications.filter((app) => [app.name, ...(app.searchNames ?? [])]
    .some((name) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))) ?? [];
  const filtered = searched.filter((app) => matchesCategory(app.categories ?? [], category));
  const selectedName = applicationId ? choices?.applications.find((app) => app.id === applicationId)?.name : '系统默认应用';
  const categoryIcons = [Grid2X2, Film, Image, Monitor, Wrench, Briefcase, Globe, Code, AppWindow];
  const selectedAvailable = !applicationId || !!choices?.applications.some((app) => app.id === applicationId);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    setChoices(null); setError(''); setBusy(false);
    void window.photography.listOpenApplications(path).then((value) => {
      if (generation !== requestGeneration.current) return;
      setChoices(value);
      setApplicationId(value.defaultApplicationId ?? '');
      if (loadAttempt) dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    }).catch((caught) => { if (generation === requestGeneration.current) setError(errorMessage(caught)); });
    return () => { requestGeneration.current += 1; };
  }, [path, loadAttempt]);
  async function open() {
    const generation = requestGeneration.current;
    setBusy(true);
    setError('');
    try {
      await window.photography.openWith({ path, applicationId: applicationId || null, remember });
      if (generation === requestGeneration.current) onClose();
    } catch (caught) { if (generation === requestGeneration.current) setError(errorMessage(caught)); }
    finally { if (generation === requestGeneration.current) setBusy(false); }
  }
  return (
    <div ref={dialogRef} className="modal-backdrop open-with-overlay" role="dialog" aria-modal="true" aria-labelledby="open-with-title" onKeyDown={(event) => {
      if (confirmationKey(event)) return;
      event.stopPropagation();
      if (event.key === 'Tab') {
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')];
        const index = controls.indexOf(document.activeElement as HTMLElement);
        if (controls.length) {
          event.preventDefault();
          controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
        }
      }
    }}>
      <div className="confirmation-dialog application-picker">
        <h2 id="open-with-title">选择打开应用</h2>
        <p className="open-with-path" title={path}>{path}</p>
        <ConfirmationHint />
        {error ? <div role="alert"><Notice tone="danger">{error}</Notice>
          {!choices ? <Button tone="quiet" onClick={() => setLoadAttempt(value => value + 1)}>重新读取应用</Button> : null}
        </div> : null}
        <label className="application-picker__search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="搜索应用" placeholder="搜索中文或英文应用名" value={search} disabled={busy} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="application-picker__body">
          <nav className="application-picker__categories" aria-label="应用分类">
            {categories.map(([id, label], index) => {
              const Icon = categoryIcons[index];
              const count = searched.filter((app) => matchesCategory(app.categories ?? [], id)).length;
              return <button key={id} type="button" aria-label={`分类 ${label}`} aria-pressed={category === id} disabled={busy} onClick={() => setCategory(id)}>
                <Icon size={17} aria-hidden="true" /><span>{label}</span><small>{count}</small>
              </button>;
            })}
          </nav>
          <div className="application-picker__results" aria-label="应用列表">
            <button type="button" className="application-picker__item application-picker__default" aria-label="选择应用 系统默认应用" aria-pressed={applicationId === ''} disabled={!choices || busy} onClick={() => setApplicationId('')}>
              <Monitor size={23} aria-hidden="true" /><span><strong>系统默认应用</strong><small>使用系统设置的打开方式</small></span>{applicationId === '' ? <Check size={18} aria-hidden="true" /> : null}
            </button>
            <div className="application-picker__count" role="status">{categories.find(([id]) => id === category)?.[1]} · {filtered.length} 个应用</div>
            {choices && filtered.length === 0 ? <p className="application-picker__empty">没有匹配的应用<br /><span>试试其他分类或修改搜索词</span></p> : null}
            {filtered.map((application) => <button key={application.id} type="button" className="application-picker__item" aria-label={`选择应用 ${application.name}`} aria-pressed={applicationId === application.id} disabled={busy} onClick={() => setApplicationId(application.id)}>
              <AppWindow size={23} aria-hidden="true" /><span><strong>{application.name}</strong><small>{categories.filter(([id]) => id !== 'all' && matchesCategory(application.categories ?? [], id)).map(([, label]) => label).join(' · ')}</small></span>{applicationId === application.id ? <Check size={18} aria-hidden="true" /> : null}
            </button>)}
          </div>
        </div>
        {!selectedAvailable ? <Notice tone="warning">原默认应用已不可用，请重新选择。</Notice> : null}
        <label className="open-with-remember">
          <input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} />
          设为 {extensionOf(path) || '无后缀文件'} 的默认应用（仅本软件）
        </label>
        {!choices && !error ? <p role="status">正在读取已安装的应用…</p> : null}
        <div className="modal-actions">
          <span className="application-picker__selection">已选：{selectedName ?? '应用不可用'}</span>
          <Button data-confirmation-cancel tone="quiet" onClick={onClose}>取消</Button>
          <Button data-confirmation-confirm disabled={!choices || busy || !selectedAvailable} onClick={() => void open()}>{busy ? '正在打开…' : '打开'}</Button>
        </div>
      </div>
    </div>
  );
}
