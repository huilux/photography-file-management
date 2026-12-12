import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { Activity, FileText, FolderTree, HardDrive, Keyboard, Paperclip, Plus, RotateCcw, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from 'react';
import type { AppPreferences, KeyboardMode } from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS } from '../../shared/media-formats';
import { Button } from '../components/Ui';
import { SettingsSaveBar } from '../components/SettingsSaveBar';
import { SettingsKeyboardGuide } from '../components/SettingsKeyboardGuide';
import { errorMessage, parseExtensionInput } from '../lib/format';
import {
  ClassificationDefaultsSettings,
  createClassificationSettingsDraft,
  type ClassificationSettingsDraft,
} from '../components/ClassificationDefaultsSettings';
import { CacheSettings } from '../components/CacheSettings';
import { EnvironmentDiagnosticsSettings } from '../components/EnvironmentDiagnosticsSettings';
import { TaskReportSettings } from '../components/TaskReportSettings';

const moduleGroups = [
  {
    title: '素材整理',
    items: [
      { id: 'classification', label: '导入归类', icon: FolderTree },
      { id: 'sidecars', label: '附属文件', icon: Paperclip },
    ],
  },
  {
    title: '使用偏好',
    items: [
      { id: 'keyboard', label: '键位方式', icon: Keyboard },
      { id: 'cache', label: '预览缓存', icon: HardDrive },
    ],
  },
  {
    title: '检查与记录',
    items: [
      { id: 'environment', label: '环境诊断', icon: Activity },
      { id: 'reports', label: '任务报告', icon: FileText },
    ],
  },
] as const;

type SettingsModule = (typeof moduleGroups)[number]['items'][number]['id'];

export interface SettingsDraft {
  extensions: string[];
  draft: string;
  activeModule: SettingsModule;
  message: string;
  error: string;
  saving: boolean;
  classificationDirty: boolean;
  classification: ClassificationSettingsDraft;
  keyboardMode: KeyboardMode;
  keyboardSaving: boolean;
  keyboardMessage: string;
  keyboardError: string;
}
function createSettingsDraft(preferences: AppPreferences): SettingsDraft {
  return {
    extensions: preferences.sidecarExtensions,
    draft: '',
    activeModule: 'classification',
    message: '',
    error: '',
    saving: false,
    classificationDirty: false,
    classification: createClassificationSettingsDraft(preferences),
    keyboardMode: preferences.keyboardMode,
    keyboardSaving: false,
    keyboardMessage: '',
    keyboardError: '',
  };
}

export function SettingsWorkspace({
  preferences,
  setPreferences,
  session,
}: {
  preferences: AppPreferences;
  session?: DraftSession<SettingsDraft>;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    function handleSaveShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !event.ctrlKey ||
        event.metaKey ||
        event.key.toLowerCase() !== 's' ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      )
        return;
      const action = content.current?.querySelector<HTMLButtonElement>(
        '.settings-module:not([hidden]) button[aria-keyshortcuts="Control+S"]',
      );
      if (!action) return;
      event.preventDefault();
      if (!event.repeat && !action.disabled) action.click();
    }
    window.addEventListener('keydown', handleSaveShortcut);
    return () => window.removeEventListener('keydown', handleSaveShortcut);
  }, []);

  const [form, setForm] = useWorkspaceDraft(() => createSettingsDraft(preferences), session);
  const [extensions, setExtensions] = useDraftField(form, setForm, 'extensions');
  const [draft, setDraft] = useDraftField(form, setForm, 'draft');
  const [message, setMessage] = useDraftField(form, setForm, 'message');
  const [error, setError] = useDraftField(form, setForm, 'error');
  const [saving, setSaving] = useDraftField(form, setForm, 'saving');
  const [activeModule, setActiveModule] = useDraftField(form, setForm, 'activeModule');
  const [classificationDirty, setClassificationDirty] = useDraftField(form, setForm, 'classificationDirty');
  const [classification, setClassification] = useDraftField(form, setForm, 'classification');
  const updateClassification = useCallback<Dispatch<SetStateAction<ClassificationSettingsDraft | null>>>(
    (next) => {
      setClassification((current) => (typeof next === 'function' ? (next(current) ?? current) : (next ?? current)));
    },
    [setClassification],
  );
  const dirty = useMemo(
    () => [...extensions].sort().join('|') !== [...preferences.sidecarExtensions].sort().join('|'),
    [extensions, preferences.sidecarExtensions],
  );

  const keyboardDirty = form.keyboardMode !== preferences.keyboardMode;
  const unsaved: Partial<Record<SettingsModule, boolean>> = {
    classification: classificationDirty,
    sidecars: dirty || Boolean(draft.trim()),
    keyboard: keyboardDirty,
  };

  const savingModules: Partial<Record<SettingsModule, boolean>> = {
    classification: classification.saving,
    sidecars: saving,
    keyboard: form.keyboardSaving,
  };
  const moduleErrors: Partial<Record<SettingsModule, string>> = {
    classification: classification.error,
    sidecars: error,
    keyboard: form.keyboardError,
  };

  function clearFeedback() {
    setError('');
    setMessage('');
  }

  function addDraft() {
    const values = parseExtensionInput(draft);
    if (values.length === 0) {
      setError('请输入有效的附属文件后缀');
      return;
    }
    setExtensions((current) => [...new Set([...current, ...values])].sort());
    setDraft('');
    clearFeedback();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !draft.trim()) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addDraft();
    }
  }

  async function save() {
    if (extensions.length === 0) {
      setError('至少保留一个附属文件后缀');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await window.photography.updatePreferences({
        sidecarExtensions: extensions,
      });
      setPreferences((current) => (current ? { ...current, sidecarExtensions: saved.sidecarExtensions } : saved));
      setExtensions(saved.sidecarExtensions);
      setMessage('附属文件后缀已保存。尚未执行的归类计划已失效。');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function saveKeyboardMode() {
    setForm((current) => ({ ...current, keyboardSaving: true, keyboardError: '', keyboardMessage: '' }));
    try {
      const saved = await window.photography.updatePreferences({ keyboardMode: form.keyboardMode });
      setPreferences((current) => (current ? { ...current, keyboardMode: saved.keyboardMode } : saved));
      setForm((current) => ({
        ...current,
        keyboardMode: saved.keyboardMode,
        keyboardMessage: '键位设置已保存并生效。',
      }));
    } catch (caught) {
      setForm((current) => ({ ...current, keyboardError: errorMessage(caught) }));
    } finally {
      setForm((current) => ({ ...current, keyboardSaving: false }));
    }
  }

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar" aria-label="设置模块">
        <h2>设置</h2>
        <nav aria-label="设置分类" onKeyDown={event => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
          const controls = [...event.currentTarget.querySelectorAll('button')];
          const index = controls.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
            : event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 : undefined;
          if (next === undefined) return;
          event.preventDefault();
          controls[next]?.focus();
          controls[next]?.click();
        }}>
          {moduleGroups.map((group) => (
            <div key={group.title}>
              <h3>{group.title}</h3>
              {group.items.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" aria-pressed={activeModule === id} onClick={() => setActiveModule(id)}>
                  <Icon size={16} aria-hidden="true" />
                  {label}
                  {savingModules[id] ? <small className="settings-saving">保存中</small>
                    : moduleErrors[id] ? <small className="settings-unsaved is-error">需检查</small>
                    : unsaved[id] ? <small className="settings-unsaved">未保存</small> : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <p>
          {Object.values(unsaved).some(Boolean) && <strong role="status">{Object.values(unsaved).filter(Boolean).length} 个模块有未保存的更改</strong>}
          每个模块独立保存。切换工作区保留本次草稿，重启后只保留已保存的设置。
        </p>
      </aside>

      <section ref={content} className="settings-main" aria-label="设置内容">
        <div className="settings-module settings-module--classification" hidden={activeModule !== 'classification'}>
          <header className="settings-module__heading">
            <h2>导入归类</h2>
            <nav aria-label="导入归类设置项">
              <a href="#settings-classification-rules">目标目录规则</a>
              <a href="#settings-exclusions">排除后缀</a>
              <a href="#settings-purpose">延时与代理</a>
              <a href="#settings-save">空目录</a>
            </nav>
          </header>
          <ClassificationDefaultsSettings
            preferences={preferences}
            setPreferences={setPreferences}
            onDirtyChange={setClassificationDirty}
            session={{ value: classification, set: updateClassification }}
          />
        </div>

        <div className="settings-module" hidden={activeModule !== 'sidecars'}>
          <header className="settings-module__heading">
            <h2>附属文件</h2>
            <p>
              归类时，附属文件跟随唯一主体。有多个候选时，请在移动计划中确认归属。导入时，附属文件仍需单独勾选。
            </p>
          </header>
          <section className="settings-card settings-card--sidecars" id="settings-sidecars">
            <div className="preference-form">
            <header>
              <div>
                <h3>附属文件后缀</h3>
                <p>默认识别 {DEFAULT_SIDECAR_EXTENSIONS.join('、')}。保存设置不会移动、重命名或删除素材。</p>
              </div>
            </header>
            <div className="tag-editor">
              <div className="tag-list">
                {extensions.map((extension) => (
                  <span key={extension}>
                    .{extension.toLocaleLowerCase('en-US')}
                    <button
                      aria-label={`删除 ${extension}`}
                      disabled={saving}
                      onClick={() => {
                        setExtensions((current) => current.filter((item) => item !== extension));
                        clearFeedback();
                      }}
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))}
              </div>
              <div className="tag-editor__input">
                <input
                  value={draft}
                  disabled={saving}
                  aria-label="新增附属文件后缀"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    clearFeedback();
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="输入后缀，例如 COS"
                />
                <Button disabled={saving || !draft.trim()} onClick={addDraft}>
                  <Plus size={16} />
                  添加
                </Button>
              </div>
              <small>按 Enter 或逗号添加。忽略开头的点、大小写和重复项，保存时统一为大写。</small>
            </div>
            </div>
            <SettingsSaveBar
              label="保存更改"
              saving={saving}
              dirty={dirty}
              error={error}
              message={message}
              idle={draft.trim() ? '请先添加输入的后缀' : '附属后缀已保存'}
              hint={draft.trim() && (dirty || message) ? '输入框中的后缀尚未添加，不会随本次修改保存。' : undefined}
              onSave={save}
            >
              <Button
                tone="quiet"
                disabled={saving}
                onClick={() => {
                  setExtensions(DEFAULT_SIDECAR_EXTENSIONS);
                  clearFeedback();
                }}
              >
                <RotateCcw size={15} />
                恢复默认值
              </Button>
            </SettingsSaveBar>
          </section>
        </div>

        <div className="settings-module" hidden={activeModule !== 'keyboard'}>
          <header className="settings-module__heading">
            <h2>键位方式</h2>
            <p>保存后立即生效，重启后保留。Vim 模式仍可使用原有快捷键。输入框和原生媒体控件保留自身键位。</p>
          </header>
          <section className="settings-card settings-card--keyboard">
            <div className="preference-form">
            <fieldset className="keyboard-mode-options" aria-label="选择键位方式" disabled={form.keyboardSaving}>
              {(['standard', 'vim'] as const).map((mode) => (
                <label key={mode}>
                  <input
                    type="radio"
                    name="keyboard-mode"
                    value={mode}
                    checked={form.keyboardMode === mode}
                    onChange={() =>
                      setForm((current) => ({ ...current, keyboardMode: mode, keyboardMessage: '', keyboardError: '' }))
                    }
                  />
                  <span>
                    <strong>{mode === 'vim' ? 'Vim' : '标准'}</strong>
                    <small>
                      {mode === 'vim' ? '用 h / j / k / l 导航，支持组合键' : '使用方向键、空格与常用快捷键'}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
            <SettingsKeyboardGuide />
            <p>用 Tab 切换焦点，Enter 或空格激活控件。按 Alt+1～6 切换工作区，Ctrl+S 保存当前设置模块。</p>
            </div>
            <SettingsSaveBar
              label="保存键位设置"
              saving={form.keyboardSaving}
              dirty={keyboardDirty}
              error={form.keyboardError}
              message={form.keyboardMessage}
              idle={`当前使用${preferences.keyboardMode === 'vim' ? ' Vim ' : '标准'}键位`}
              hint={keyboardDirty ? `当前仍为${preferences.keyboardMode === 'vim' ? ' Vim ' : '标准'}键位` : undefined}
              onSave={saveKeyboardMode}
            />
          </section>
        </div>

        {activeModule === 'reports' ? <TaskReportSettings /> : null}
        {activeModule === 'cache' ? <CacheSettings /> : null}
        {activeModule === 'environment' ? <EnvironmentDiagnosticsSettings /> : null}
      </section>
    </div>
  );
}
