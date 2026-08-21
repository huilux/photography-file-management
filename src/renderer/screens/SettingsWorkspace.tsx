import { Check, Paperclip, Plus, RotateCcw, Save, X } from 'lucide-react';
import {
  useMemo,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from 'react';
import type { AppPreferences } from '../../shared/contracts';
import { DEFAULT_SIDECAR_EXTENSIONS } from '../../shared/media-formats';
import { Button, Notice } from '../components/Ui';
import { errorMessage, parseExtensionInput } from '../lib/format';

export function SettingsWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [extensions, setExtensions] = useState(preferences.sidecarExtensions);
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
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
      setPreferences(saved);
      setExtensions(saved.sidecarExtensions);
      setMessage('附属文件后缀已保存；尚未执行的归类计划已失效。');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-layout">
      <section className="settings-card">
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
              onChange={(event) => {
                setDraft(event.target.value);
                setError('');
              }}
              onKeyDown={handleKeyDown}
              placeholder="输入后缀，例如 COS"
            />
            <Button tone="quiet" disabled={!draft.trim()} onClick={addDraft}>
              <Plus size={16} />添加
            </Button>
          </div>
          <small>开头的点会被忽略；保存时统一为大写，重复项不会再次添加。</small>
        </div>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {message ? <Notice tone="success">{message}</Notice> : null}

        <div className="settings-actions">
          <Button
            tone="quiet"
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
        <span className="eyebrow">第一版范围</span>
        <h3>设置只管理识别规则</h3>
        <p>
          图片、RAW 和视频格式由应用内置识别。目录对账与重复扫描的参与后缀在各自工作区选择并记住。
        </p>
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
  );
}
