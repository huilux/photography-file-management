import { AlertTriangle, ArchiveRestore, LockKeyhole } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  label: string;
  title: string;
  lead: ReactNode;
  warning?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}

/** Shared presentation only. Each recovery gate owns its own operation and retry policy. */
export function RecoveryFrame({ label, title, lead, warning, actions, children }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <main className="recovery-screen">
      <section className="recovery-card" aria-labelledby="recovery-title">
        <header className="recovery-heading">
          <div className="recovery-heading__label"><ArchiveRestore size={18} />{label}</div>
          <span><LockKeyhole size={15} />工作区已锁定</span>
        </header>
        <div className="recovery-body">
          <h1 id="recovery-title" tabIndex={-1} ref={heading}>{title}</h1>
          <p className="recovery-card__lead">{lead}</p>
          {children}
        </div>
        {warning && <div className="recovery-warning"><AlertTriangle size={17} /><span>{warning}</span></div>}
        <div className="recovery-actions">{actions}</div>
      </section>
    </main>
  );
}
