import { useWorkspaceDraft, useDraftField, type DraftSession } from '../lib/workspace-draft';
import { Check, Keyboard, Paperclip, Plus, RotateCcw, Save, X } from 'lucide-react';
import {
  useCallback,
  useMemo,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from 'react';
import type { AppPreferences, KeyboardMode } from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS } from '../../shared/media-formats';
import { Button, Notice } from '../components/Ui';
import { errorMessage, parseExtensionInput } from '../lib/format';
import { ClassificationDefaultsSettings, createClassificationSettingsDraft, type ClassificationSettingsDraft } from '../components/ClassificationDefaultsSettings';
import { CacheSettings } from '../components/CacheSettings';
import { EnvironmentDiagnosticsSettings } from '../components/EnvironmentDiagnosticsSettings';
import { TaskReportSettings } from '../components/TaskReportSettings';

type SettingsModule = 'classification' | 'sidecars' | 'keyboard' | 'cache' | 'environment' | 'reports';

export interface SettingsDraft {
  extensions: string[]; draft: string; activeModule: SettingsModule;
  message: string; error: string; saving: boolean; classificationDirty: boolean;
  classification: ClassificationSettingsDraft;
  keyboardMode: KeyboardMode; keyboardSaving: boolean; keyboardMessage: string; keyboardError: string;
}
function createSettingsDraft(preferences: AppPreferences): SettingsDraft {
  return { extensions: preferences.sidecarExtensions, draft: '', activeModule: 'classification', message: '', error: '',
    saving: false, classificationDirty: false, classification: createClassificationSettingsDraft(preferences),
    keyboardMode: preferences.keyboardMode, keyboardSaving: false, keyboardMessage: '', keyboardError: '' };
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
  const [form, setForm] = useWorkspaceDraft(() => createSettingsDraft(preferences), session);
  const [extensions, setExtensions] = useDraftField(form, setForm, 'extensions');
  const [draft, setDraft] = useDraftField(form, setForm, 'draft');
  const [message, setMessage] = useDraftField(form, setForm, 'message');
  const [error, setError] = useDraftField(form, setForm, 'error');
  const [saving, setSaving] = useDraftField(form, setForm, 'saving');
  const [activeModule, setActiveModule] = useDraftField(form, setForm, 'activeModule');
  const [classificationDirty, setClassificationDirty] = useDraftField(form, setForm, 'classificationDirty');
  const [classification, setClassification] = useDraftField(form, setForm, 'classification');
  const updateClassification = useCallback<Dispatch<SetStateAction<ClassificationSettingsDraft | null>>>(next => {
    setClassification(current => typeof next === 'function' ? next(current) ?? current : next ?? current);
  }, [setClassification]);
  const dirty = useMemo(
    () => [...extensions].sort().join('|') !== [...preferences.sidecarExtensions].sort().join('|'),
    [extensions, preferences.sidecarExtensions],
  );

  function addDraft() {
    const values = parseExtensionInput(draft);
    if (values.length === 0) return;
    setExtensions((current) => [...new Set([...current, ...values])].sort());
    setDraft('');
    setMessage('');
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addDraft();
    }
  }

  function showModule(module: SettingsModule) {
    setActiveModule(module);
    const workspace = document.querySelector<HTMLElement>('.workspace--settings');
    if (workspace) workspace.scrollTop = 0;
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
      setPreferences((current) => current
        ? { ...current, sidecarExtensions: saved.sidecarExtensions }
        : saved);
      setExtensions(saved.sidecarExtensions);
      setMessage('附属文件后缀已保存；尚未执行的归类计划已失效。');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  async function saveKeyboardMode() {
    setForm(current => ({ ...current, keyboardSaving: true, keyboardError: '', keyboardMessage: '' }));
    try {
      const saved = await window.photography.updatePreferences({ keyboardMode: form.keyboardMode });
      setPreferences(current => current ? { ...current, keyboardMode: saved.keyboardMode } : saved);
      setForm(current => ({ ...current, keyboardMode: saved.keyboardMode, keyboardMessage: '键位设置已保存并生效。' }));
    } catch (caught) {
      setForm(current => ({ ...current, keyboardError: errorMessage(caught) }));
    } finally {
      setForm(current => ({ ...current, keyboardSaving: false }));
    }
  }

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar" aria-label="设置模块">
        <div className="settings-sidebar__heading"><span className="eyebrow">应用设置</span><h2>按模块查看</h2></div>
        <nav>
          <button type="button" aria-pressed={activeModule === 'classification'} onClick={() => showModule('classification')}>
            <strong>导入归类 {classificationDirty ? <small className="settings-unsaved">未保存</small> : null}</strong><span>目录规则、用途与清理</span>
          </button>
          <button type="button" aria-pressed={activeModule === 'sidecars'} onClick={() => showModule('sidecars')}>
            <strong>附属文件 {dirty || draft.trim() ? <small className="settings-unsaved">未保存</small> : null}</strong><span>识别后缀与主体关系</span>
          </button>
          <button type="button" aria-pressed={activeModule === 'cache'} onClick={() => showModule('cache')}>
            <strong>预览缓存</strong><span>磁盘用量与缓存清理</span>
          </button>
          <button type="button" aria-pressed={activeModule === 'keyboard'} onClick={() => showModule('keyboard')}>
            <strong>键位方式 {form.keyboardMode !== preferences.keyboardMode ? <small className="settings-unsaved">未保存</small> : null}</strong><span>标准与 Vim 导航</span>
          </button>
          <button type="button" aria-pressed={activeModule === 'environment'} onClick={() => showModule('environment')}>
            <strong>环境诊断</strong><span>媒体工具状态与处理提示</span>
          </button>
          <button type="button" aria-pressed={activeModule === 'reports'} onClick={() => showModule('reports')}>
            <strong>任务报告</strong><span>逐文件结果与导出</span>
          </button>
        </nav>
        <p>目录对账和重复检查的后缀范围，可在各自工作区调整。</p>
      </aside>
      <section className="settings-main" aria-label="设置内容">
        <div className="settings-module" hidden={activeModule !== 'keyboard'}>
          <header className="settings-module__heading"><span className="eyebrow">操作习惯</span><h2>键位方式</h2><p>保存后立即生效，重启后保留。Vim 模式仍可使用方向键和原有快捷键。</p></header>
          <section className="settings-card settings-card--keyboard">
            <header><div className="settings-card__icon"><Keyboard size={20} /></div><div><h2>导航键位</h2><p>用于素材浏览、目录树和素材预览；输入框、原生媒体控件保持正常输入。</p></div></header>
            <fieldset className="keyboard-mode-options" disabled={form.keyboardSaving}>
              <legend>选择键位方式</legend>
              {(['standard', 'vim'] as const).map(mode => <label key={mode}>
                <input type="radio" name="keyboard-mode" value={mode} checked={form.keyboardMode === mode}
                  onChange={() => setForm(current => ({ ...current, keyboardMode: mode, keyboardMessage: '', keyboardError: '' }))} />
                <span><strong>{mode === 'vim' ? 'Vim' : '标准'}</strong><small>{mode === 'vim' ? '使用 h / j / k / l 导航' : '使用方向键与现有快捷键'}</small></span>
              </label>)}
            </fieldset>
            {form.keyboardError ? <Notice tone="danger">{form.keyboardError}</Notice> : null}
            {form.keyboardMessage ? <Notice tone="success">{form.keyboardMessage}</Notice> : null}
            <Button tone="primary" disabled={form.keyboardSaving || form.keyboardMode === preferences.keyboardMode} onClick={() => void saveKeyboardMode()}><Save size={16} />{form.keyboardSaving ? '正在保存键位…' : '保存键位设置'}</Button>
            <table className="keyboard-shortcuts-table">
              <caption>Vim 模式快捷键</caption>
              <tbody>
                <tr><th scope="row">网格与目录树</th><td><kbd>h j k l</kbd> 左、下、上、右；树中 h/l 收起、展开</td></tr>
                <tr><th scope="row">首项 / 末项</th><td><kbd>gg</kbd> / <kbd>G</kbd>，用于网格、目录树与单图 / 多图预览</td></tr>
                <tr><th scope="row">网格翻半页</th><td><kbd>Ctrl+u</kbd> / <kbd>Ctrl+d</kbd> 向上 / 向下</td></tr>
                <tr><th scope="row">素材搜索</th><td><kbd>/</kbd> 聚焦文件名搜索，<kbd>Esc</kbd> 返回网格并保留筛选</td></tr>
                <tr><th scope="row">切换预览照片</th><td><kbd>h / k</kbd> 上一项，<kbd>j / l</kbd> 下一项</td></tr>
                <tr><th scope="row">关闭预览</th><td><kbd>q</kbd> 或 <kbd>Esc</kbd>；全屏时先用 Esc 退出全屏</td></tr>
                <tr><th scope="row">浏览清理</th><td><kbd>dd</kbd> 或 <kbd>Delete</kbd> 打开回收站确认；仅限素材浏览</td></tr>
                <tr><th scope="row">确认弹窗</th><td><kbd>y</kbd> 确认，<kbd>n</kbd> / <kbd>Esc</kbd> 取消；保留按钮禁用和必要的确认条件</td></tr>
              </tbody>
            </table>
            <p>Tab 切换焦点，Enter / 空格保留原有操作，Alt+1～6 切换工作区。</p>
          </section>
        </div>
        {activeModule === 'reports' ? <TaskReportSettings /> : null}
        {activeModule === 'cache' ? <CacheSettings /> : null}
        {activeModule === 'environment' ? <EnvironmentDiagnosticsSettings /> : null}
        <div className="settings-module" hidden={activeModule !== 'classification'}>
          <header className="settings-module__heading">
            <span className="eyebrow">导入归类</span><h2>归类方式</h2>
            <p>配置普通素材的目标目录、排除后缀、延时与代理，以及归类后是否保留空来源文件夹。</p>
            <nav aria-label="导入归类设置项"><a href="#settings-classification-rules">目标目录规则</a><a href="#settings-exclusions">排除后缀</a><a href="#settings-purpose">延时与代理</a><a href="#settings-save">空目录与保存</a></nav>
          </header>
          <ClassificationDefaultsSettings preferences={preferences} setPreferences={setPreferences} onDirtyChange={setClassificationDirty} session={{ value: classification, set: updateClassification }} />
        </div>
        <div className="settings-module" hidden={activeModule !== 'sidecars'}>
          <header className="settings-module__heading"><span className="eyebrow">附属文件</span><h2>跟随主体的文件</h2><p>设置识别哪些后缀为附属文件。归类时，附属文件与对应的主体一起移动。</p></header>
          <section className="settings-card settings-card--sidecars" id="settings-sidecars">
            <header>
              <div className="settings-card__icon"><Paperclip size={20} /></div>
              <div>
                <span className="eyebrow">素材组关系</span>
                <h2>附属文件后缀</h2>
                <p>
                  这些文件不会作为独立素材展示或单独归类；识别到唯一主体后，会与主体保持同级并一起移动。
                </p>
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
                        setMessage('');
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
                    setError('');
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="输入后缀，例如 COS"
                />
                <Button tone="quiet" disabled={saving || !draft.trim()} onClick={addDraft}>
                  <Plus size={16} />添加
                </Button>
              </div>
              <small>开头的点会被忽略；保存时统一为大写，重复项不会再次添加。</small>
            </div>

            {error ? <Notice tone="danger">{error}</Notice> : null}
            {message ? <Notice tone="success">{message}</Notice> : null}

            <div className="settings-actions">
              <span className="settings-save-state" role="status">{saving ? '正在保存设置…' : dirty ? '有未保存的修改' : draft.trim() ? '请先添加输入的后缀' : '附属后缀已保存'}</span>
              <Button
                tone="quiet"
                disabled={saving}
                onClick={() => {
                  setExtensions(DEFAULT_SIDECAR_EXTENSIONS);
                  setMessage('');
                }}
              >
                <RotateCcw size={16} />恢复默认值
              </Button>
              <Button tone={dirty ? 'primary' : 'quiet'} disabled={saving || !dirty} onClick={() => void save()}>
                {dirty ? <Save size={16} /> : <Check size={16} />}
                {saving ? '正在保存' : dirty ? '保存更改' : '已保存'}
              </Button>
            </div>
          </section>

            <aside className="settings-note">
              <span className="eyebrow">规则说明</span>
              <h3>附属文件如何处理</h3>
              <p>识别到唯一主体时，附属文件跟随主体移动。存在多个可能的主体时，归类计划会要求先确定它的归属。</p>
            <div>
              <strong>默认值</strong>
              <span>XMP · ACR · PP3</span>
            </div>
            <div>
              <strong>不会发生</strong>
              <span>保存设置不会移动、重命名或删除素材</span>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
