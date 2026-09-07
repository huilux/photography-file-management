import { useEffect, useState } from 'react';
import type { OpenWithChoices } from '../../shared/contracts';
import { extensionOf } from '../../shared/media-formats';
import { errorMessage } from '../lib/format';
import { Button, Notice } from './Ui';

export function OpenWithDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const [choices, setChoices] = useState<OpenWithChoices | null>(null);
  const [applicationId, setApplicationId] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void window.photography.listOpenApplications(path).then((value) => {
      if (!active) return;
      setChoices(value);
      setApplicationId(value.defaultApplicationId ?? '');
    }).catch((caught) => { if (active) setError(errorMessage(caught)); });
    return () => { active = false; };
  }, [path]);
  async function open() {
    setBusy(true);
    setError('');
    try {
      await window.photography.openWith({ path, applicationId: applicationId || null, remember });
      onClose();
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  }
  return (
    <div className="modal-backdrop open-with-overlay" role="dialog" aria-modal="true" aria-labelledby="open-with-title" onKeyDown={(event) => event.stopPropagation()}>
      <div className="confirmation-dialog">
        <h2 id="open-with-title">选择打开应用</h2>
        <p className="open-with-path">{path}</p>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <label className="field">
          <span>应用</span>
          <select aria-label="打开应用" value={applicationId} disabled={!choices || busy} onChange={(event) => setApplicationId(event.target.value)}>
            <option value="">系统默认应用</option>
            {choices?.defaultApplicationId && !choices.applications.some((application) => application.id === choices.defaultApplicationId)
              ? <option value={choices.defaultApplicationId} disabled>原默认应用已不可用，请重新选择</option> : null}
            {choices?.applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}
          </select>
        </label>
        <label className="open-with-remember">
          <input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} />
          设为 {extensionOf(path) || '无后缀文件'} 的默认应用（仅本软件）
        </label>
        {!choices && !error ? <p>正在读取已安装的应用…</p> : null}
        <div className="modal-actions">
          <Button tone="quiet" disabled={busy} onClick={onClose}>取消</Button>
          <Button disabled={!choices || busy} onClick={() => void open()}>{busy ? '正在打开…' : '打开'}</Button>
        </div>
      </div>
    </div>
  );
}
