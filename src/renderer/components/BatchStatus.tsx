import { Check, ShieldCheck } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { TaskReportAction } from './TaskReportDialog';
import { Spinner } from './Ui';

/** Progress and stopping are driven by each executor's own phase.
 * The safety note and the stop action stay together outside the scroller. */
export function BatchProgress({ title, status, steps, active, children, hint, stop }: {
  title: string;
  status: string;
  steps: string[];
  active: number;
  children: ReactNode;
  hint: string;
  stop: ReactNode;
}) {
  return <div className="execution-progress">
    <div className="execution-progress__body">
      <header>
        <h2>{title}</h2>
        <Spinner label={status} />
      </header>
      <ol className="execution-steps" aria-label="处理阶段">
        {steps.map((step, index) => <li key={step} aria-current={active === index ? 'step' : undefined}
          data-finished={index < active || undefined}>
          {index < active && <Check size={14} />}{step}
        </li>)}
      </ol>
      {children}
    </div>
    <footer className="stage-actions">
      <ShieldCheck size={16} /><span>{hint}</span>
      {stop}
    </footer>
  </div>;
}

export function BatchOutcome({ title, icon, success, children, reportId, reportError, heading }: {
  title: string;
  icon: ReactNode;
  success: boolean;
  children: ReactNode;
  reportId?: string;
  reportError?: string;
  heading?: RefObject<HTMLHeadingElement | null>;
}) {
  return <header className={`execution-outcome${success ? ' is-success' : ''}`}>
    {icon}
    <div>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      <p>{children}</p>
    </div>
    <TaskReportAction reportId={reportId} reportError={reportError} />
  </header>;
}
