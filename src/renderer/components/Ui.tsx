import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Info,
  XCircle,
} from 'lucide-react';
import type { ButtonHTMLAttributes, PropsWithChildren, ReactNode } from 'react';
import { PathDetails } from './PathDetails';

type ButtonTone = 'primary' | 'secondary' | 'quiet' | 'danger';

export function Button({
  tone = 'secondary',
  className = '',
  children,
  ...props
}: PropsWithChildren<ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ButtonTone }>) {
  return (
    <button type="button" className={`button button--${tone} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className = '',
  children,
  ...props
}: PropsWithChildren<
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}

export function PathPicker({
  label,
  path,
  onChoose,
  compact = false,
  disabled = false,
}: {
  label: string;
  path?: string;
  onChoose: () => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={`path-picker ${compact ? 'path-picker--compact' : ''}`}>
      <div className="path-picker__copy">
        <span className="eyebrow">{label}</span>
        {path ? <PathDetails label={label} path={path} /> : <span className="path-picker__path is-empty">尚未选择目录</span>}
      </div>
      <Button tone="quiet" aria-label={`${path ? '更换' : '选择'}${label}`} onClick={onChoose} disabled={disabled}>
        <FolderOpen size={16} />
        {path ? '更换' : '选择'}
      </Button>
    </div>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
}: PropsWithChildren<{ tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string }>) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? AlertTriangle
        : tone === 'danger'
          ? XCircle
          : Info;
  return (
    <div className={`notice notice--${tone}`} role={tone === 'danger' ? 'alert' : tone === 'success' ? 'status' : undefined}>
      <Icon size={18} aria-hidden="true" />
      <div>
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

/** One entry pattern for every workspace that starts with a folder choice. */
export function WorkspaceHeading({ icon, title, description, children, className = '' }: PropsWithChildren<{
  icon: ReactNode;
  title: string;
  description: string;
  className?: string;
}>) {
  return <header className={`scope-heading ${className}`}>
    <span className="scope-heading__icon" aria-hidden="true">{icon}</span>
    <div className="scope-heading__copy"><h2>{title}</h2><p>{description}</p></div>
    {children}
  </header>;
}

export function WorkspaceStart({ icon, title, description, hint, children, actions, className = '' }: PropsWithChildren<{
  icon: ReactNode;
  title: string;
  description: string;
  hint: string;
  actions: ReactNode;
  className?: string;
}>) {
  return <section className={`workspace-start ${className}`} aria-label={title}>
    <div className="workspace-start__body">
      <WorkspaceHeading icon={icon} title={title} description={description} />
      {children}
    </div>
    <footer className="workspace-start__footer"><span>{hint}</span>{actions}</footer>
  </section>;
}

export function Spinner({ label = '正在处理' }: { label?: string }) {
  return (
    <span className="spinner-label" role="status">
      <span className="spinner" />
      {label}
    </span>
  );
}
