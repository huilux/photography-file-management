import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { CircleOff, Clapperboard, FolderTree, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, type Dispatch, type SetStateAction } from 'react';
import type { AppPreferences, ClassificationRule } from '../../shared/contracts';
import { DEFAULT_PURPOSE_CONFIG, validatePurposeConfig } from '../../shared/classification-purpose';
import { DEFAULT_CLASSIFICATION_RULES, validateClassificationRules } from '../../shared/classification-rules';
import { errorMessage, parseExtensionInput } from '../lib/format';
import { Button, IconButton, Notice } from './Ui';

const editable = (rules: ClassificationRule[]) => rules.map((rule) => ({
  id: rule.id, folderName: rule.folderName, extensionInput: rule.extensions.join(', '),
}));

export function createClassificationSettingsDraft(preferences: AppPreferences) {
  const defaults = preferences.classification ?? { defaultRules: DEFAULT_CLASSIFICATION_RULES, keepEmptySourceFolders: true };
  return { rows: editable(defaults.defaultRules), keepEmpty: defaults.keepEmptySourceFolders,
    purposeConfig: defaults.purposeConfig ?? DEFAULT_PURPOSE_CONFIG,
    excludedInput: (defaults.excludedExtensions ?? []).join(', '), saving: false, error: '', message: '' };
}
export type ClassificationSettingsDraft = ReturnType<typeof createClassificationSettingsDraft>;

export function ClassificationDefaultsSettings({ preferences, setPreferences, onDirtyChange, session }: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
  onDirtyChange?: (dirty: boolean) => void;
  session?: DraftSession<ClassificationSettingsDraft>;
}) {
  const defaults = preferences.classification ?? { defaultRules: DEFAULT_CLASSIFICATION_RULES, keepEmptySourceFolders: true };
  const [draft, setDraft] = useWorkspaceDraft(() => createClassificationSettingsDraft(preferences), session);
  const [rows, setRows] = useDraftField(draft, setDraft, 'rows');
  const [keepEmpty, setKeepEmpty] = useDraftField(draft, setDraft, 'keepEmpty');
  const [purposeConfig, setPurposeConfig] = useDraftField(draft, setDraft, 'purposeConfig');
  const [excludedInput, setExcludedInput] = useDraftField(draft, setDraft, 'excludedInput');
  const [saving, setSaving] = useDraftField(draft, setDraft, 'saving');
  const [error, setError] = useDraftField(draft, setDraft, 'error');
  const [message, setMessage] = useDraftField(draft, setDraft, 'message');
  const excludedExtensions = parseExtensionInput(excludedInput);
  const rules = rows.map(({ extensionInput, ...row }) => ({ ...row, extensions: parseExtensionInput(extensionInput) }));
  const dirty = JSON.stringify(rules) !== JSON.stringify(defaults.defaultRules) || keepEmpty !== defaults.keepEmptySourceFolders
    || JSON.stringify(purposeConfig) !== JSON.stringify(defaults.purposeConfig ?? DEFAULT_PURPOSE_CONFIG)
    || JSON.stringify(excludedExtensions) !== JSON.stringify(defaults.excludedExtensions ?? []);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  async function save() {
    if (excludedExtensions.some((extension) => !/^[\p{L}\p{N}_+-]+$/u.test(extension))) { setError('排除后缀只能包含字母、数字、下划线、加号或减号'); return; }
    const ruleError = validateClassificationRules(rules) || validatePurposeConfig(purposeConfig);
    if (ruleError) { setError(ruleError); return; }
    const sidecars = new Set(preferences.sidecarExtensions);
    if (rules.some((rule) => rule.extensions.some((extension) => sidecars.has(extension)))) {
      setError('附属文件会跟随主体移动，请从默认归类规则中移除附属后缀');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await window.photography.updatePreferences({ classification: { defaultRules: rules, keepEmptySourceFolders: keepEmpty, purposeConfig, excludedExtensions } });
      setPreferences((current) => current
        ? {
            ...current,
            classification: {
              ...current.classification,
              defaultRules: saved.classification?.defaultRules ?? rules,
              keepEmptySourceFolders: saved.classification?.keepEmptySourceFolders ?? keepEmpty,
              purposeConfig: saved.classification?.purposeConfig ?? purposeConfig,
              excludedExtensions: saved.classification?.excludedExtensions ?? excludedExtensions,
            },
          }
        : saved);
      setRows(editable(saved.classification?.defaultRules ?? rules));
      setExcludedInput((saved.classification?.excludedExtensions ?? excludedExtensions).join(', '));
      setMessage('归类设置已保存，将用于后续归类。');
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setSaving(false); }
  }

  return <div className="classification-defaults-settings">
    <section className="settings-card settings-card--rules" id="settings-classification-rules">
    <header>
      <div className="settings-card__icon"><FolderTree size={20} /></div>
      <div><span className="eyebrow">导入归类</span><h2>默认归类规则</h2>
        <p>设置每种文件后缀的目标目录。“生成可编辑的建议”会选用与当前素材匹配的规则。</p>
      </div>
    </header>
    <div className="classification-default-rules">
      <div className="classification-default-rules__heading"><span aria-hidden="true" /><span>文件后缀</span><span>目标目录 · 相对于素材目录</span><span aria-hidden="true" /></div>
      {rows.map((row, index) => <div className="classification-default-rules__row" key={row.id}>
        <span className="classification-default-rules__number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
        <span className="classification-default-rules__mobile-label classification-default-rules__mobile-label--extensions">文件后缀</span>
        <input className="classification-default-rules__extensions-input" aria-label={`规则 ${index + 1} 文件后缀`} value={row.extensionInput} disabled={saving} placeholder="JPG, JPEG"
          onChange={(event) => { setRows((current) => current.map((item) => item.id === row.id ? { ...item, extensionInput: event.target.value } : item)); setMessage(''); }} />
        <span className="classification-default-rules__mobile-label classification-default-rules__mobile-label--target">目标目录</span>
        <input className="classification-default-rules__target-input" aria-label={`规则 ${index + 1} 目标目录`} value={row.folderName} disabled={saving} placeholder="JPG 或 Photo/JPG"
          onChange={(event) => { setRows((current) => current.map((item) => item.id === row.id ? { ...item, folderName: event.target.value } : item)); setMessage(''); }} />
        <IconButton label={`删除默认规则 ${index + 1}`} disabled={saving} onClick={() => { setRows((current) => current.filter((item) => item.id !== row.id)); setMessage(''); }}><Trash2 size={16} /></IconButton>
      </div>)}
      <Button tone="quiet" disabled={saving} onClick={() => { setRows((current) => [...current, { id: crypto.randomUUID(), folderName: '', extensionInput: '' }]); setMessage(''); }}><Plus size={16} />添加默认规则</Button>
    </div>
    <p className="classification-defaults-help">后缀用逗号或空格分隔；目录用 / 表示层级，例如 Photo/RAW、Video/Original/MOV。未配置的格式保持原位。</p>
    </section>
    <section className="settings-card settings-card--exclusions" id="settings-exclusions">
      <header><div className="settings-card__icon"><CircleOff size={20} /></div><div><span className="eyebrow">筛选范围</span><h2>全局排除</h2><p>所有导入归类任务共用这份排除清单。</p></div></header>
    <div className="purpose-settings">
      <h3>不参与归类的后缀</h3>
      <label className="field"><span>所有归类任务均跳过这些后缀</span><input aria-label="全局排除后缀" value={excludedInput} disabled={saving} placeholder="例如 JPG, MP4；留空表示不排除" onChange={(event) => { setExcludedInput(event.target.value); setMessage(''); }} /></label>
      <p>使用逗号或空格分隔，忽略大小写。适用于普通素材、延时和代理的所有目录；主体及其附属文件保持原位。此设置只影响导入归类。</p>
      {excludedExtensions.length ? <div className="extension-checks extension-checks--static">{excludedExtensions.map((extension) => <span key={extension}>{extension}</span>)}</div> : null}
    </div>
    </section>
    <section className="settings-card settings-card--purpose" id="settings-purpose">
      <header><div className="settings-card__icon"><Clapperboard size={20} /></div><div><span className="eyebrow">素材用途</span><h2>延时与代理</h2><p>设置归类目标与代理文件夹的识别方式。</p></div></header>
    <div className="purpose-settings">
      <h3>目标目录与识别规则</h3>
      <p>普通后缀规则只处理未指定为延时或代理的素材；这些设置用于下一次归类。</p>
      <div className="purpose-targets">
        <label className="field"><span>延时组根目录</span><input aria-label="延时组根目录" value={purposeConfig.timeLapseTarget} disabled={saving}
          onChange={(event) => { setPurposeConfig({ ...purposeConfig, timeLapseTarget: event.target.value }); setMessage(''); }} /></label>
        <label className="field"><span>代理目标目录</span><input aria-label="代理目标目录" value={purposeConfig.proxyTarget} disabled={saving}
          onChange={(event) => { setPurposeConfig({ ...purposeConfig, proxyTarget: event.target.value }); setMessage(''); }} /></label>
      </div>
      <h4>代理来源识别</h4><p>只匹配文件夹名称，子目录继承。可在归类时手动修正；删除全部规则后仅手动指定。</p>
      {purposeConfig.proxyRules.map((rule, index) => <div className="proxy-rule-row" key={rule.id}>
        <select aria-label={`代理规则 ${index + 1} 匹配方式`} value={rule.match} disabled={saving} onChange={(event) => {
          setPurposeConfig({ ...purposeConfig, proxyRules: purposeConfig.proxyRules.map((item) => item.id === rule.id ? { ...item, match: event.target.value as typeof rule.match } : item) }); setMessage('');
        }}><option value="contains">名称包含</option><option value="equals">名称等于</option><option value="glob">通配符</option></select>
        <input aria-label={`代理规则 ${index + 1} 名称`} value={rule.pattern} placeholder="PROXY 或 *PROXY*" disabled={saving} onChange={(event) => {
          setPurposeConfig({ ...purposeConfig, proxyRules: purposeConfig.proxyRules.map((item) => item.id === rule.id ? { ...item, pattern: event.target.value } : item) }); setMessage('');
        }} />
        <label><input type="checkbox" checked={rule.caseSensitive} disabled={saving} onChange={(event) => {
          setPurposeConfig({ ...purposeConfig, proxyRules: purposeConfig.proxyRules.map((item) => item.id === rule.id ? { ...item, caseSensitive: event.target.checked } : item) }); setMessage('');
        }} />区分大小写</label>
        <IconButton label={`删除代理规则 ${index + 1}`} disabled={saving} onClick={() => { setPurposeConfig({ ...purposeConfig, proxyRules: purposeConfig.proxyRules.filter((item) => item.id !== rule.id) }); setMessage(''); }}><Trash2 size={16} /></IconButton>
      </div>)}
      <Button tone="quiet" disabled={saving} onClick={() => { setPurposeConfig({ ...purposeConfig, proxyRules: [...purposeConfig.proxyRules, { id: crypto.randomUUID(), pattern: 'PROXY', match: 'contains', caseSensitive: false }] }); setMessage(''); }}>添加代理识别规则</Button>
      <small>通配符 * 表示任意多个字符，? 表示一个字符。默认忽略大小写。</small>
    </div>
    </section>
    <section className="settings-card settings-card--save" id="settings-save">
      <div className="settings-save-heading"><div><span className="eyebrow">完成设置</span><h2>保存归类设置</h2></div><p>保存后用于下一次归类；当前磁盘文件不会改变。</p></div>
    <label className="classification-cleanup-option">
      <input type="checkbox" checked={keepEmpty} disabled={saving} onChange={(event) => { setKeepEmpty(event.target.checked); setMessage(''); }} />
      <span><strong>默认保留空的来源文件夹</strong><small>每次归类时仍可单独调整。</small></span>
    </label>
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {message ? <Notice tone="success">{message}</Notice> : null}
    </section>
    <footer className="settings-actions settings-save-bar" aria-label="保存归类设置">
      <span role="status">{saving ? '正在保存设置…' : dirty ? '有未保存的修改' : '归类设置已保存'}</span>
      <Button tone="quiet" disabled={saving} onClick={() => { setRows(editable(DEFAULT_CLASSIFICATION_RULES)); setKeepEmpty(true); setPurposeConfig(structuredClone(DEFAULT_PURPOSE_CONFIG)); setExcludedInput(''); setMessage(''); }}><RotateCcw size={16} />恢复归类默认值</Button>
      <Button tone="primary" disabled={saving || !dirty} onClick={() => void save()}><Save size={16} />{saving ? '正在保存' : '保存归类设置'}</Button>
    </footer>
  </div>;
}
