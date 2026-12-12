import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';

type Fault = { title: string; where: string };
type State = { fault: Fault | null; safe: boolean };

function safeToken(value: string) {
  return value.replace(/[^\w.-]/g, '').slice(0, 72) || 'unknown';
}

function locationOf(error: unknown) {
  const line = error instanceof Error ? error.stack?.match(/:(\d{1,8}):(\d{1,8})\)?(\n|$)/) : null;
  return line ? line[1] + ':' + line[2] : '0:0';
}

function report(kind: 'render' | 'error' | 'rejection', error: unknown, component = 'window') {
  const name = error instanceof Error ? error.name : typeof error;
  console.error(`[photo-ui] ${kind} ${safeToken(name)} ${safeToken(component)} ${locationOf(error)}`);
}

// Event handlers and asynchronous errors are outside React's render boundary.
export function observeWindowErrors() {
  const error = (event: ErrorEvent) => report('error', event.error);
  const rejected = (event: PromiseRejectionEvent) => report('rejection', event.reason);
  window.addEventListener('error', error);
  window.addEventListener('unhandledrejection', rejected);
  return () => {
    window.removeEventListener('error', error);
    window.removeEventListener('unhandledrejection', rejected);
  };
}

function RetryScreen({ fault, retry }: { fault: Fault; retry: (safe: boolean) => void }) {
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => { action.current?.focus(); }, []);
  return (
    <main className="recovery-screen">
      <section className="recovery-card" role="alert" aria-labelledby="ui-fault-title">
        <header className="recovery-heading">
          <div className="recovery-heading__label"><TriangleAlert size={18} />界面恢复</div>
        </header>
        <div className="recovery-body">
          <h1 id="ui-fault-title">工作区显示遇到问题</h1>
          <p>重新载入会先检查正在运行的任务与恢复记录，不会重复复制、移动或清理。尚未保存的界面选择可能需要重新设置。</p>
          <details className="ui-fault-details">
            <summary>查看本次错误</summary>
            <code>{fault.title}</code><small>{fault.where}</small>
          </details>
        </div>
        <div className="recovery-actions">
          <button type="button" className="button button--quiet" data-recover-safe onClick={() => retry(true)}>检查后打开目录对账</button>
          <button type="button" className="button button--primary" data-recover-ui ref={action} onClick={() => retry(false)}>
            <RefreshCw size={16} />重新载入工作区
          </button>
        </div>
      </section>
    </main>
  );
}

/** Recreate the complete startup flow, including active write and recovery gates. */
export class WorkspaceBoundary extends Component<{ children: (safe: boolean) => ReactNode }, State> {
  state: State = { fault: null, safe: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    const title = error instanceof Error ? `${error.name} · ${error.message.slice(0, 500)}` : '未知显示错误';
    return { fault: { title, where: new Date().toLocaleString('zh-CN') + ' · ' + locationOf(error) } };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    report('render', error, info.componentStack?.match(/\bat ([\w.-]+)/)?.[1]);
  }

  render() {
    return this.state.fault
      ? <RetryScreen fault={this.state.fault} retry={safe => this.setState({ fault: null, safe })} />
      : this.props.children(this.state.safe);
  }
}
