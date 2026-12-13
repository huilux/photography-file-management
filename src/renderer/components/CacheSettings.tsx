import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ThumbnailCacheSummary } from '../../shared/contracts';
import { errorMessage, formatBytes } from '../lib/format';
import { Button, Notice } from './Ui';

export function CacheSettings() {
  const [summary, setSummary] = useState<ThumbnailCacheSummary | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void window.photography.getThumbnailCacheSummary().then(value => {
      if (active) setSummary(value);
    }).catch(cause => { if (active) setError(errorMessage(cause)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function update(clear: boolean) {
    setBusy(true); setError(''); setMessage('');
    try {
      setSummary(await (clear ? window.photography.clearThumbnailCache() : window.photography.getThumbnailCacheSummary()));
      if (clear) setMessage('磁盘预览缓存已清理，下次查看素材时会按需重新生成。');
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <div className="settings-module">
    <header className="settings-module__heading"><h2>预览缓存</h2><p>管理图片缩略图、RAW 内嵌预览和视频海报的磁盘缓存。</p></header>
    <section className="settings-card maintenance-panel" aria-label="预览缓存管理" aria-busy={busy}>
      <dl className="maintenance-facts">
        <div><dt>当前磁盘占用</dt><dd>{summary ? formatBytes(summary.bytes) : '—'}</dd></div>
        <div><dt>缓存文件</dt><dd>{summary ? `${summary.files.toLocaleString()} 个` : '—'}</dd></div>
        <div><dt>容量上限</dt><dd>{summary ? formatBytes(summary.limitBytes) : '—'}</dd></div>
      </dl>
      {summary ? (
        <meter
          aria-label="预览缓存占用"
          min={0}
          max={summary.limitBytes}
          value={summary.bytes}
        />
      ) : null}
      <p>达到上限时自动淘汰较久未使用的预览。清理只处理应用的磁盘预览缓存，素材、设置和恢复记录均保留。当前画面已加载的预览仍可显示。</p>
      {busy ? <p role="status">正在处理预览缓存…</p> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="success">{message}</Notice> : null}
      <div className="maintenance-actions">
        <Button tone="quiet" disabled={busy} onClick={() => void update(false)}><RefreshCw size={14} />刷新缓存用量</Button>
        <Button title={!busy && summary?.files === 0 ? '没有可清理的磁盘预览' : undefined} disabled={busy || !summary?.files} onClick={() => void update(true)}>清理磁盘预览缓存</Button>
      </div>
    </section>
  </div>;
}
