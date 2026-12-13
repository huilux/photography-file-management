import { CircleAlert, Check, Pencil, Save } from 'lucide-react';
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
  const status = saving ? 'saving' : error ? 'error' : dirty ? 'dirty' : 'saved';
  return (
    <footer className="stage-actions settings-actions settings-save-bar" data-status={status} role="group" aria-label={label}>
      <div className="settings-save-state">
        {error ? (
          <span role="alert"><CircleAlert size={16} aria-hidden="true" />未能保存 · {error}</span>
        ) : (
          <span role="status" className={message ? 'is-saved' : ''}>
            {saving ? <span className="spinner" aria-hidden="true" /> : dirty ? <Pencil size={15} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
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
