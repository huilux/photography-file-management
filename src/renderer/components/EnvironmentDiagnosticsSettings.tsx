import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { EnvironmentDiagnostics } from '../../shared/contracts';
import { errorMessage, formatDate } from '../lib/format';
import { Button, Notice } from './Ui';

const purposes = {
  exiv2: '照片与 RAW 元数据、RAW 内嵌预览和方向',
  ffmpeg: '视频海报生成',
  ffprobe: '视频时长、分辨率等媒体信息',
};
const statuses = { available: '可用', missing: '未安装', error: '检查失败' };

export function EnvironmentDiagnosticsSettings() {
  const [diagnostics, setDiagnostics] = useState<EnvironmentDiagnostics | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true); setError('');
    void window.photography.getEnvironmentDiagnostics().then(value => {
      if (active) setDiagnostics(value);
    }).catch(cause => { if (active) setError(errorMessage(cause)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [attempt]);
  return <div className="settings-module">
    <header className="settings-module__heading"><h2>环境诊断</h2><p>检查应用使用的媒体工具，定位预览和元数据读取问题。</p></header>
    <section className="settings-card maintenance-panel" aria-label="媒体工具诊断" aria-busy={busy}>
      <div className="maintenance-actions">
        <Button tone="quiet" disabled={busy} onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14} />重新检查环境</Button>
        <span role="status">{busy ? '正在检查媒体工具…' : diagnostics ? `上次检查：${formatDate(diagnostics.checkedAt)}` : '尚未完成检查'}</span>
      </div>
      {error ? <Notice tone="danger">{error}{diagnostics ? ' 下方保留上次的检查结果。' : ' 请重新检查环境。'}</Notice> : null}
      {diagnostics ? <ul className="diagnostic-tools">
        {diagnostics.tools.map(tool => <li key={tool.name}>
          <div className="diagnostic-tool__heading"><h3>{tool.name}</h3><strong className={`diagnostic-tool__status is-${tool.status}`}>{statuses[tool.status]}</strong></div>
          <code>{tool.path}</code><p>{purposes[tool.name]}</p>
          {tool.version ? <p className="diagnostic-tool__version">{tool.version}</p> : null}
          {tool.message ? <Notice tone="warning">{tool.message} 受影响：{purposes[tool.name]}。</Notice> : null}
        </li>)}
      </ul> : null}
      <p>可通过系统包管理器安装或修复 exiv2 与 FFmpeg，然后重新检查。工具缺失时，目录对账、按后缀归类和按字节查重仍可使用。</p>
      <p>此处仅检查工具能否运行并返回版本。具体 RAW 格式与视频解码能力仍需使用实际素材确认。</p>
    </section>
  </div>;
}
