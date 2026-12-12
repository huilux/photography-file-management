import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { AppPreferences, ClassificationRule, ProxyFolderRule } from '../../shared/contracts';
import { DEFAULT_PURPOSE_CONFIG, validatePurposeConfig } from '../../shared/classification-purpose';
import { DEFAULT_CLASSIFICATION_RULES, validateClassificationRules } from '../../shared/classification-rules';
import { errorMessage, parseExtensionInput } from '../lib/format';
import { Button, IconButton } from './Ui';
import { SettingsSaveBar } from './SettingsSaveBar';

const editable = (rules: ClassificationRule[]) =>
  rules.map((rule) => ({
    id: rule.id,
    folderName: rule.folderName,
    extensionInput: rule.extensions.join(', '),
  }));

export function createClassificationSettingsDraft(preferences: AppPreferences) {
  const defaults = preferences.classification ?? {
    defaultRules: DEFAULT_CLASSIFICATION_RULES,
    keepEmptySourceFolders: true,
  };
  return {
    rows: editable(defaults.defaultRules),
    keepEmpty: defaults.keepEmptySourceFolders,
    purposeConfig: defaults.purposeConfig ?? DEFAULT_PURPOSE_CONFIG,
    excludedInput: (defaults.excludedExtensions ?? []).join(', '),
    saving: false,
    error: '',
    message: '',
  };
}
export type ClassificationSettingsDraft = ReturnType<typeof createClassificationSettingsDraft>;

export function ClassificationDefaultsSettings({
  preferences,
  setPreferences,
  onDirtyChange,
  session,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
  onDirtyChange?: (dirty: boolean) => void;
  session?: DraftSession<ClassificationSettingsDraft>;
}) {
  const defaults = preferences.classification ?? {
    defaultRules: DEFAULT_CLASSIFICATION_RULES,
    keepEmptySourceFolders: true,
  };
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
  const dirty =
    JSON.stringify(rules) !== JSON.stringify(defaults.defaultRules) ||
    keepEmpty !== defaults.keepEmptySourceFolders ||
    JSON.stringify(purposeConfig) !== JSON.stringify(defaults.purposeConfig ?? DEFAULT_PURPOSE_CONFIG) ||
    JSON.stringify(excludedExtensions) !== JSON.stringify(defaults.excludedExtensions ?? []);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const pendingFocus = useRef<string | null>(null);
  function focusNewRule(id: string, input: HTMLInputElement | HTMLTextAreaElement | null) {
    if (input && pendingFocus.current === id) {
      pendingFocus.current = null;
      input.focus();
    }
  }

  function clearFeedback() {
    setMessage('');
    setError('');
  }

  function addRule() {
    const id = crypto.randomUUID();
    pendingFocus.current = id;
    setRows((current) => [...current, { id, folderName: '', extensionInput: '' }]);
    clearFeedback();
  }

  function addProxyRule() {
    const id = crypto.randomUUID();
    pendingFocus.current = id;
    setPurposeConfig({
      ...purposeConfig,
      proxyRules: [...purposeConfig.proxyRules, { id, pattern: 'PROXY', match: 'contains', caseSensitive: false }],
    });
    clearFeedback();
  }

  function updateRule(id: string, fields: Partial<Omit<(typeof rows)[number], 'id'>>) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...fields } : row));
    clearFeedback();
  }

  function updateProxyRule(id: string, fields: Partial<Omit<ProxyFolderRule, 'id'>>) {
    setPurposeConfig((current) => ({
      ...current,
      proxyRules: current.proxyRules.map((rule) => rule.id === id ? { ...rule, ...fields } : rule),
    }));
    clearFeedback();
  }

  async function save() {
    if (excludedExtensions.some((extension) => !/^[\p{L}\p{N}_+-]+$/u.test(extension))) {
      setError('排除后缀只能包含字母、数字、下划线、加号或减号');
      return;
    }
    const ruleError = validateClassificationRules(rules) || validatePurposeConfig(purposeConfig);
    if (ruleError) {
      setError(ruleError);
      return;
    }
    const sidecars = new Set(preferences.sidecarExtensions);
    if (rules.some((rule) => rule.extensions.some((extension) => sidecars.has(extension)))) {
      setError('附属文件会跟随主体移动，请从默认归类规则中移除附属后缀');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await window.photography.updatePreferences({
        classification: { defaultRules: rules, keepEmptySourceFolders: keepEmpty, purposeConfig, excludedExtensions },
      });
      setPreferences((current) =>
        current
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
          : saved,
      );
      setRows(editable(saved.classification?.defaultRules ?? rules));
      setExcludedInput((saved.classification?.excludedExtensions ?? excludedExtensions).join(', '));
      setMessage('归类设置已保存，将用于后续归类。');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="classification-defaults-settings">
      <div className="preference-form">
      <section className="settings-card settings-card--rules" id="settings-classification-rules">
        <header>
          <div>
            <h3>默认归类规则</h3>
            <p>在归类时点击“生成可编辑的建议”，按后缀匹配下方规则。保存后不会立即移动文件。</p>
          </div>
        </header>
        <div className="classification-default-rules">
          <div className="classification-default-rules__heading">
            <span aria-hidden="true" />
            <span>文件后缀</span>
            <span>目标目录 · 相对于素材目录</span>
            <span aria-hidden="true" />
          </div>
          {rows.map((row, index) => (
            <div className="classification-default-rules__row" key={row.id}>
              <span className="classification-default-rules__number" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <textarea
                rows={1}
                spellCheck={false}
                ref={(input) => focusNewRule(row.id, input)}
                className="classification-default-rules__extensions-input"
                title={row.extensionInput}
                aria-label={`规则 ${index + 1} 文件后缀`}
                value={row.extensionInput}
                disabled={saving}
                placeholder="JPG, JPEG"
                onChange={(event) => updateRule(row.id, { extensionInput: event.target.value })}
              />
              <input
                className="classification-default-rules__target-input"
                title={row.folderName}
                aria-label={`规则 ${index + 1} 目标目录`}
                value={row.folderName}
                disabled={saving}
                placeholder="JPG 或 Photo/JPG"
                onChange={(event) => updateRule(row.id, { folderName: event.target.value })}
              />
              <IconButton
                label={`删除默认规则 ${index + 1}`}
                disabled={saving}
                onClick={() => {
                  setRows((current) => current.filter((item) => item.id !== row.id));
                  clearFeedback();
                }}
              >
                <Trash2 size={16} />
              </IconButton>
            </div>
          ))}
          <Button tone="quiet" disabled={saving} onClick={addRule}>
            <Plus size={16} />
            添加默认规则
          </Button>
        </div>
        <p className="classification-defaults-help">
          用逗号、空格或换行分隔后缀。用 / 划分目录层级，例如 Photo/RAW。未匹配的普通素材保持原位。
        </p>
      </section>
      <section className="settings-card settings-card--exclusions" id="settings-exclusions">
        <header>
          <h3>全局排除后缀</h3>
        </header>
        <div className="purpose-settings">
          <label className="field">
            <input
              aria-label="全局排除后缀"
              value={excludedInput}
              disabled={saving}
              placeholder="例如 JPG, MP4。留空表示不排除"
              onChange={(event) => {
                setExcludedInput(event.target.value);
                clearFeedback();
              }}
            />
          </label>
          <p>
            仅对导入归类生效，普通素材、延时和代理均跳过这些后缀。主体和附属文件保持原位。用逗号或空格分隔，忽略大小写。
          </p>
          {excludedExtensions.length ? (
            <div className="extension-checks extension-checks--static">
              {excludedExtensions.map((extension) => (
                <span key={extension}>{extension}</span>
              ))}
            </div>
          ) : null}
        </div>
      </section>
      <section className="settings-card settings-card--purpose" id="settings-purpose">
        <header>
          <div>
            <h3>延时与代理</h3>
            <p>标为延时或代理的素材使用下方目标目录，跳过普通后缀规则。</p>
          </div>
        </header>
        <div className="purpose-settings">
          <div className="purpose-targets">
            <label className="field">
              <span>延时组根目录</span>
              <input
                aria-label="延时组根目录"
                value={purposeConfig.timeLapseTarget}
                disabled={saving}
                onChange={(event) => {
                  setPurposeConfig({ ...purposeConfig, timeLapseTarget: event.target.value });
                  clearFeedback();
                }}
              />
            </label>
            <label className="field">
              <span>代理目标目录</span>
              <input
                aria-label="代理目标目录"
                value={purposeConfig.proxyTarget}
                disabled={saving}
                onChange={(event) => {
                  setPurposeConfig({ ...purposeConfig, proxyTarget: event.target.value });
                  clearFeedback();
                }}
              />
            </label>
          </div>
          <h4>代理来源识别</h4>
          <p>按文件夹名称识别，子目录继承。归类时可手动修正。删除全部规则后仅支持手动指定。</p>
          {purposeConfig.proxyRules.map((rule, index) => (
            <div className="proxy-rule-row" key={rule.id}>
              <select
                aria-label={`代理规则 ${index + 1} 匹配方式`}
                value={rule.match}
                disabled={saving}
                onChange={(event) => updateProxyRule(rule.id, { match: event.target.value as typeof rule.match })}
              >
                <option value="contains">名称包含</option>
                <option value="equals">名称等于</option>
                <option value="glob">通配符</option>
              </select>
              <input
                ref={(input) => focusNewRule(rule.id, input)}
                aria-label={`代理规则 ${index + 1} 名称`}
                value={rule.pattern}
                placeholder="PROXY 或 *PROXY*"
                disabled={saving}
                onChange={(event) => updateProxyRule(rule.id, { pattern: event.target.value })}
              />
              <label>
                <input
                  type="checkbox"
                  checked={rule.caseSensitive}
                  disabled={saving}
                  onChange={(event) => updateProxyRule(rule.id, { caseSensitive: event.target.checked })}
                />
                区分大小写
              </label>
              <IconButton
                label={`删除代理规则 ${index + 1}`}
                disabled={saving}
                onClick={() => {
                  setPurposeConfig({
                    ...purposeConfig,
                    proxyRules: purposeConfig.proxyRules.filter((item) => item.id !== rule.id),
                  });
                  clearFeedback();
                }}
              >
                <Trash2 size={16} />
              </IconButton>
            </div>
          ))}
          <Button tone="quiet" disabled={saving} onClick={addProxyRule}>
            <Plus size={16} />
            添加代理识别规则
          </Button>
          <small>通配符 * 表示任意多个字符，? 表示一个字符。默认忽略大小写。</small>
        </div>
      </section>
      <section className="settings-card settings-card--save" id="settings-save">
        <header>
          <h3>空目录</h3>
        </header>
        <label className="classification-cleanup-option">
          <input
            type="checkbox"
            checked={keepEmpty}
            disabled={saving}
            onChange={(event) => {
              setKeepEmpty(event.target.checked);
              clearFeedback();
            }}
          />
          <span>
            <strong>默认保留空的来源文件夹</strong>
            <small>每次归类时仍可单独调整。保存设置不会改变磁盘上的素材。</small>
          </span>
        </label>
      </section>
      </div>
      <SettingsSaveBar
        label="保存归类设置"
        saving={saving}
        dirty={dirty}
        error={error}
        message={message}
        idle="归类设置已保存"
        onSave={save}
      >
        <Button
          tone="quiet"
          disabled={saving}
          onClick={() => {
            setRows(editable(DEFAULT_CLASSIFICATION_RULES));
            setKeepEmpty(true);
            setPurposeConfig(structuredClone(DEFAULT_PURPOSE_CONFIG));
            setExcludedInput('');
            clearFeedback();
          }}
        >
          <RotateCcw size={15} />
          恢复归类默认值
        </Button>
      </SettingsSaveBar>
    </div>
  );
}
