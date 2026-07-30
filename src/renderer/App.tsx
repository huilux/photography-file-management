import {
  ArchiveRestore,
  Files,
  FolderInput,
  Images,
  PanelsTopLeft,
  Settings,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  AppPreferences,
  RecoverySummary,
  WorkspaceId,
} from '../shared/contracts';
import { BrowserWorkspace } from './screens/BrowserWorkspace';
import { ClassificationWorkspace } from './screens/ClassificationWorkspace';
import { DuplicatesWorkspace } from './screens/DuplicatesWorkspace';
import { ReconcileWorkspace } from './screens/ReconcileWorkspace';
import { RecoveryWorkspace } from './screens/RecoveryWorkspace';
import { SettingsWorkspace } from './screens/SettingsWorkspace';
import { errorMessage } from './lib/format';
import { Spinner } from './components/Ui';

const navigation: Array<{
  id: WorkspaceId;
  label: string;
  hint: string;
  icon: typeof PanelsTopLeft;
}> = [
  { id: 'reconcile', label: '目录对账', hint: '双栏配对', icon: PanelsTopLeft },
  { id: 'browser', label: '素材浏览', hint: '预览与元数据', icon: Images },
  { id: 'classify', label: '导入归类', hint: '按后缀移动', icon: FolderInput },
  { id: 'duplicates', label: '重复检查', hint: '逐字节复核', icon: Files },
  { id: 'settings', label: '设置', hint: '附属文件', icon: Settings },
];

export function App() {
  const [preferences, setPreferences] = useState<AppPreferences | null>(null);
  const [recovery, setRecovery] = useState<RecoverySummary | null>(null);
  const [startupError, setStartupError] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.photography.getPreferences(),
      window.photography.getRecoverySummary(),
    ])
      .then(([nextPreferences, nextRecovery]) => {
        if (!active) return;
        setPreferences(nextPreferences);
        setRecovery(nextRecovery);
      })
      .catch((error) => {
        if (active) setStartupError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, []);

  const activeWorkspace = preferences?.lastWorkspace ?? 'reconcile';
  const activeNavigation = useMemo(
    () => navigation.find((item) => item.id === activeWorkspace) ?? navigation[0],
    [activeWorkspace],
  );

  async function switchWorkspace(workspace: WorkspaceId) {
    if (!preferences || workspace === preferences.lastWorkspace) return;
    const optimistic = { ...preferences, lastWorkspace: workspace };
    setPreferences(optimistic);
    try {
      const saved = await window.photography.updatePreferences({
        lastWorkspace: workspace,
      });
      setPreferences(saved);
    } catch {
      setPreferences(preferences);
    }
  }

  if (startupError) {
    return (
      <main className="startup-state">
        <ArchiveRestore size={34} />
        <h1>无法启动素材工作区</h1>
        <p>{startupError}</p>
      </main>
    );
  }

  if (!preferences || !recovery) {
    return (
      <main className="startup-state">
        <Spinner label="正在读取本地设置" />
      </main>
    );
  }

  if (recovery.required) {
    return (
      <RecoveryWorkspace
        summary={recovery}
        onRecovered={() => setRecovery({ required: false })}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand__aperture" aria-hidden="true">
            <span />
          </div>
          <div>
            <strong>素材台</strong>
            <span>FRAME / FILE</span>
          </div>
        </div>

        <nav className="sidebar__nav" aria-label="主要工作区">
          {navigation.map((item, index) => {
            const Icon = item.icon;
            const active = item.id === activeWorkspace;
            return (
              <button
                key={item.id}
                className={`nav-item ${active ? 'is-active' : ''} ${
                  item.id === 'settings' ? 'nav-item--settings' : ''
                }`}
                onClick={() => void switchWorkspace(item.id)}
                aria-current={active ? 'page' : undefined}
              >
                <span className="nav-item__index">{String(index + 1).padStart(2, '0')}</span>
                <Icon size={19} strokeWidth={1.7} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar__footer">
          <span className="read-only-dot" />
          本地工作 · Linux
        </div>
      </aside>

      <main className="workspace-shell">
        <header className="workspace-heading">
          <div>
            <span className="eyebrow">工作区 / {activeNavigation.hint}</span>
            <h1>{activeNavigation.label}</h1>
          </div>
          <div className="workspace-heading__safety">
            {activeWorkspace === 'classify' ? (
              <>
                <FolderInput size={16} />
                此工作区会移动文件
              </>
            ) : activeWorkspace === 'settings' ? (
              <>
                <Settings size={16} />
                只保存应用设置
              </>
            ) : (
              <>
                <span className="read-only-dot" />
                只读检查
              </>
            )}
          </div>
        </header>

        <section className={`workspace workspace--${activeWorkspace}`}>
          {activeWorkspace === 'reconcile' ? (
            <ReconcileWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
          {activeWorkspace === 'browser' ? (
            <BrowserWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
          {activeWorkspace === 'classify' ? (
            <ClassificationWorkspace preferences={preferences} />
          ) : null}
          {activeWorkspace === 'duplicates' ? (
            <DuplicatesWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
          {activeWorkspace === 'settings' ? (
            <SettingsWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
        </section>
      </main>
    </div>
  );
}

