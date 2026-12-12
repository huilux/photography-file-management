import { Save } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Ui';

interface SettingsSaveBarProps {
  label: string;
  saving: boolean;
  dirty: boolean;
  error: string;
  message: string;
  idle: string;
  hint?: string;
  onSave: () => void;
  children?: ReactNode;
}

export function SettingsSaveBar({
  label,
  saving,
  dirty,
  error,
  message,
  idle,
  hint,
  onSave,
  children,
}: SettingsSaveBarProps) {
  const state = saving ? '正在保存设置…' : message || (dirty ? '有未保存的修改' : idle);
  return (
    <footer className="settings-actions settings-save-bar" aria-label={label}>
      <div className="settings-save-state">
        {error ? (
          <span role="alert">{error}</span>
        ) : (
          <span role="status" className={message ? 'is-saved' : ''}>
            {state}
          </span>
        )}
        {hint ? <small>{hint}</small> : null}
      </div>
      {children}
      <kbd aria-hidden="true">Ctrl+S</kbd>
      <Button tone="primary" disabled={saving || !dirty} aria-keyshortcuts="Control+S" onClick={onSave}>
        <Save size={15} />
        {saving ? '正在保存…' : label}
      </Button>
    </footer>
  );
}
