import type { ClassificationDraft } from './lib/classification-draft';
import type { CaptureTime } from '../shared/capture-time';
import {
  ArchiveRestore,
  Aperture,
  Files,
  FolderDown,
  FolderInput,
  Images,
  Moon,
  PanelsTopLeft,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppPreferences,
  AppTheme,
  FileTaskSnapshot,
  ImportRecoverySummary,
  PreferencesRecoverySummary,
  RecoverySummary,
  WorkspaceId,
} from '../shared/contracts';
import { BrowserWorkspace } from './screens/BrowserWorkspace';
import { ClassificationWorkspace } from './screens/ClassificationWorkspace';
import { DuplicatesWorkspace } from './screens/DuplicatesWorkspace';
import { ReconcileWorkspace } from './screens/ReconcileWorkspace';
import { RecoveryWorkspace } from './screens/RecoveryWorkspace';
import { SettingsWorkspace, type SettingsDraft } from './screens/SettingsWorkspace';
import { ImportWorkspace } from './screens/ImportWorkspace';
import { ImportRecoveryWorkspace } from './screens/ImportRecoveryWorkspace';
import { ActiveTaskWorkspace } from './screens/ActiveTaskWorkspace';
import { errorMessage } from './lib/format';
import { Button, Notice, Spinner } from './components/Ui';

const navigation: Array<{
  id: WorkspaceId;
  label: string;
  hint: string;
  description: string;
  shortcut: string;
  icon: typeof PanelsTopLeft;
}> = [
  {
    id: 'reconcile',
    label: '目录对账',
    hint: '双栏配对',
    description: '对齐两处目录，集中检查缺失项与命名冲突。',
    shortcut: 'Alt 1',
    icon: PanelsTopLeft,
  },
  {
    id: 'browser',
    label: '素材浏览',
    hint: '预览与元数据',
    description: '按文件夹浏览素材，并在同一视图完成预览与参数检查。',
    shortcut: 'Alt 2',
    icon: Images,
  },
  {
    id: 'import',
    label: '素材导入',
    hint: '从介质安全复制',
    description: '扫描已挂载来源，挑选文件，并在确认后安全复制到电脑。',
    shortcut: 'Alt 3',
    icon: FolderDown,
  },
  {
    id: 'classify',
    label: '导入归类',
    hint: '移动前先检查',
    description: '先生成移动计划，确认无冲突后再整理新导入的素材。',
    shortcut: 'Alt 4',
    icon: FolderInput,
  },
  {
    id: 'duplicates',
    label: '重复文件扫描',
    hint: '内容指纹比对',
    description: '递归检查内容重复的文件，手动选择副本后可移入回收站。',
    shortcut: 'Alt 5',
    icon: Files,
  },
  {
    id: 'settings',
    label: '设置',
    hint: '规则、缓存与诊断',
    description: '配置归类与附属规则，管理预览缓存、诊断媒体工具并查看任务报告。',
    shortcut: 'Alt 6',
    icon: Settings,
  },
];

export function App() {
  const [preferences, setPreferences] = useState<AppPreferences | null>(null);
  const [classificationDraft, setClassificationDraft] = useState<ClassificationDraft | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null);
  const classificationCaptureTimeCache = useRef(new Map<string, CaptureTime | null>());
  const [recovery, setRecovery] = useState<RecoverySummary | null>(null);
  const [importRecovery, setImportRecovery] = useState<ImportRecoverySummary | null>(null);
  const [fileTask, setFileTask] = useState<FileTaskSnapshot | null>(null);
  const [startupError, setStartupError] = useState('');
  const [startupLoading, setStartupLoading] = useState(true);
  const [preferencesRecovery, setPreferencesRecovery] = useState<PreferencesRecoverySummary | null>(null);
  const [resettingPreferences, setResettingPreferences] = useState(false);
  const [preferencesBackup, setPreferencesBackup] = useState('');
  const startupGeneration = useRef(0);
  const [preferenceError, setPreferenceError] = useState('');
  const [importExecuting, setImportExecuting] = useState(false);
  const [classificationExecuting, setClassificationExecuting] = useState(false);
  const fileOperationExecuting = importExecuting || classificationExecuting;
  const workspaceChangeGeneration = useRef(0);
  const themeChangeGeneration = useRef(0);
  const [classificationHandoff, setClassificationHandoff] = useState<{
    token: string;
    root: string;
  }>();

  const loadStartup = useCallback(async () => {
    const generation = ++startupGeneration.current;
    setStartupLoading(true);
    setStartupError('');
    try {
      const [nextTask, nextPreferences, nextRecovery, nextImportRecovery] = await Promise.allSettled([
        window.photography.getFileTask(),
        window.photography.getPreferences(),
        window.photography.getRecoverySummary(),
        window.photography.getImportRecoverySummary(),
      ]);
      let settingsRecovery: PreferencesRecoverySummary | null = null;
      const errors: string[] = [];
      if (nextTask.status === 'rejected') errors.push(`活动任务状态读取失败：${errorMessage(nextTask.reason)}`);
      if (nextPreferences.status === 'rejected') {
        try {
          settingsRecovery = await window.photography.getPreferencesRecoverySummary();
          errors.push(settingsRecovery.reason || errorMessage(nextPreferences.reason));
        } catch (error) {
          errors.push(`设置状态读取失败：${errorMessage(error)}`);
        }
      }
      if (nextRecovery.status === 'rejected') errors.push(`归类恢复状态读取失败：${errorMessage(nextRecovery.reason)}`);
      if (nextImportRecovery.status === 'rejected') errors.push(`导入恢复状态读取失败：${errorMessage(nextImportRecovery.reason)}`);
      if (generation !== startupGeneration.current) return;
      setFileTask(nextTask.status === 'fulfilled' ? nextTask.value : null);
      setPreferences(nextPreferences.status === 'fulfilled' ? nextPreferences.value : null);
      setRecovery(nextRecovery.status === 'fulfilled' ? nextRecovery.value : null);
      setImportRecovery(nextImportRecovery.status === 'fulfilled' ? nextImportRecovery.value : null);
      setPreferencesRecovery(settingsRecovery);
      setStartupError(errors.join('\n'));
    } catch (error) {
      if (generation === startupGeneration.current) setStartupError(errorMessage(error));
    } finally {
      if (generation === startupGeneration.current) setStartupLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStartup();
    return () => { startupGeneration.current += 1; };
  }, [loadStartup]);

  const resetPreferences = useCallback(async () => {
    setResettingPreferences(true);
    try {
      const result = await window.photography.resetCorruptedPreferences();
      setPreferencesBackup(result.backupPath);
      setSettingsDraft(null); setClassificationDraft(null);
      await loadStartup();
    } catch (error) {
      setStartupError(`恢复默认设置失败：${errorMessage(error)}`);
    } finally {
      setResettingPreferences(false);
    }
  }, [loadStartup]);

  const activeWorkspace = preferences?.lastWorkspace ?? 'reconcile';
  const activeNavigation = useMemo(
    () => navigation.find((item) => item.id === activeWorkspace) ?? navigation[0],
    [activeWorkspace],
  );
  const ActiveWorkspaceIcon = activeNavigation.icon;

  const switchWorkspace = useCallback(async (workspace: WorkspaceId) => {
    if (!preferences || fileTask || startupLoading || startupError || !recovery || recovery.required
      || !importRecovery || importRecovery.required || fileOperationExecuting || workspace === preferences.lastWorkspace) return;
    const generation = ++workspaceChangeGeneration.current;
    setPreferenceError('');
    setPreferences((current) => current ? { ...current, lastWorkspace: workspace } : current);
    try {
      const saved = await window.photography.updatePreferences({
        lastWorkspace: workspace,
      });
      if (generation === workspaceChangeGeneration.current) {
        setPreferences((current) => current ? { ...current, lastWorkspace: saved.lastWorkspace } : saved);
      }
    } catch (caught) {
      if (generation === workspaceChangeGeneration.current) {
        setPreferenceError(`工作区选择未能保存：${errorMessage(caught)}`);
      }
    }
  }, [fileTask, fileOperationExecuting, importRecovery, preferences, recovery, startupError, startupLoading]);

  useEffect(() => {
    document.documentElement.dataset.theme = preferences?.theme ?? 'dark';
  }, [preferences?.theme]);

  const toggleTheme = useCallback(async () => {
    if (!preferences || fileOperationExecuting) return;
    const theme: AppTheme = preferences.theme === 'dark' ? 'light' : 'dark';
    const generation = ++themeChangeGeneration.current;
    setPreferenceError('');
    setPreferences((current) => current ? { ...current, theme } : current);
    try {
      const saved = await window.photography.updatePreferences({ theme });
      if (generation === themeChangeGeneration.current) {
        setPreferences((current) => current ? { ...current, theme: saved.theme } : saved);
      }
    } catch (caught) {
      if (generation === themeChangeGeneration.current) {
        setPreferenceError(`主题设置未能保存：${errorMessage(caught)}`);
      }
    }
  }, [fileOperationExecuting, preferences]);

  const openClassification = useCallback((destinationRoot: string) => {
    setClassificationHandoff({ token: crypto.randomUUID(), root: destinationRoot });
    void switchWorkspace('classify');
  }, [switchWorkspace]);

  const consumeClassificationHandoff = useCallback((token: string) => {
    setClassificationHandoff((current) => (
      current?.token === token ? undefined : current
    ));
  }, []);

  const finishImportRecovery = useCallback(async (summary: ImportRecoverySummary) => {
    if (!preferences) {
      setImportRecovery({ required: false });
      return;
    }
    const importer = {
      ...preferences.importer,
      sourceRoot: summary.sourceRoot ?? preferences.importer.sourceRoot,
      destinationParent:
        summary.destinationRoot ?? preferences.importer.destinationParent,
    };
    const optimistic = { ...preferences, lastWorkspace: 'import' as const, importer };
    const applyImportPreferences = (current: AppPreferences | null, fallback: AppPreferences): AppPreferences => current
      ? {
          ...current,
          lastWorkspace: 'import',
          importer: { ...current.importer, sourceRoot: importer.sourceRoot, destinationParent: importer.destinationParent },
        }
      : fallback;
    try {
      const saved = await window.photography.updatePreferences({
        lastWorkspace: 'import',
        importer: {
          sourceRoot: importer.sourceRoot,
          destinationParent: importer.destinationParent,
        },
      });
      setPreferences((current) => applyImportPreferences(current, saved));
    } catch {
      setPreferences((current) => applyImportPreferences(current, optimistic));
    }
    setImportRecovery({ required: false });
  }, [preferences]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented
        || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const index = Number(event.key) - 1;
      const target = navigation[index];
      if (!target) return;
      event.preventDefault();
      void switchWorkspace(target.id);
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [switchWorkspace]);

  if (startupLoading) {
    return (
      <main className="startup-state">
        <Spinner label="正在读取本地状态" />
      </main>
    );
  }

  if (fileTask) return <ActiveTaskWorkspace key={fileTask.id} initial={fileTask} onFinished={() => void loadStartup()} />;

  if (recovery?.required) {
    return (
      <RecoveryWorkspace
        summary={recovery}
        onRecovered={() => setRecovery({ required: false })}
      />
    );
  }

  if (recovery && importRecovery?.required) {
    return (
      <ImportRecoveryWorkspace
        summary={importRecovery}
        onRecovered={finishImportRecovery}
      />
    );
  }

  if (startupError || !preferences || !recovery || !importRecovery) {
    return (
      <main className="startup-state">
        <ArchiveRestore size={34} />
        <h1>{preferencesRecovery?.required ? '本地设置需要处理' : '无法启动素材工作区'}</h1>
        <p role="alert">{startupError || '本地状态尚未完整读取，请重试。'}</p>
        {preferencesRecovery?.path ? <code className="startup-state__path">{preferencesRecovery.path}</code> : null}
        {preferencesRecovery?.canReset ? <p className="startup-state__explanation">恢复默认值会重置归类规则、排除后缀、附属文件后缀、应用关联、目录选择及外观偏好。操作会先保存一份原设置备份，成功后显示备份位置。</p> : null}
        {preferencesBackup ? <Notice tone="success">原设置已备份至：{preferencesBackup}</Notice> : null}
        <div className="startup-state__actions">
          <Button disabled={resettingPreferences} onClick={() => void loadStartup()}>重新读取本地状态</Button>
          {preferencesRecovery?.canReset ? <Button tone="primary" disabled={resettingPreferences} onClick={() => void resetPreferences()}>
            {resettingPreferences ? '正在备份并恢复设置…' : '备份原设置并恢复默认值'}
          </Button> : null}
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand__aperture" aria-hidden="true"><Aperture size={27} strokeWidth={1.6} /></div>
          <div>
            <strong>摄影素材台</strong>
            <span>FRAME / FILE</span>
          </div>
        </div>

        <nav className="sidebar__nav" aria-label="主要工作区">
          <span className="sidebar__label">工作区</span>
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
                disabled={fileOperationExecuting}
                title={`${item.label} · ${item.description} (${item.shortcut})`}
                aria-current={active ? 'page' : undefined}
                aria-keyshortcuts={`Alt+${index + 1}`}
              >
                <span className="nav-item__icon">
                  <Icon size={18} strokeWidth={1.8} />
                </span>
                <span className="nav-item__copy">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                <kbd>{item.shortcut}</kbd>
              </button>
            );
          })}
        </nav>

        <div className="sidebar__footer">
          <button
            className="theme-toggle"
            onClick={() => void toggleTheme()}
            disabled={fileOperationExecuting}
            title="切换浅色 / 深色主题"
            aria-label="切换主题"
          >
            <span className="theme-toggle__icon" aria-hidden="true">
              {preferences.theme === 'dark' ? (
                <Sun size={15} strokeWidth={1.8} />
              ) : (
                <Moon size={15} strokeWidth={1.8} />
              )}
            </span>
            <span className="theme-toggle__copy">
              <strong>{preferences.theme === 'dark' ? '浅色主题' : '深色主题'}</strong>
              <small>点击切换外观</small>
            </span>
          </button>
          <div className="sidebar__status">
            <span className="read-only-dot" />
            <span>
              <strong>本地工作</strong>
              <small>素材不离开此设备</small>
            </span>
          </div>
        </div>
      </aside>

      <main className={`workspace-shell workspace-shell--${activeWorkspace}`}>
        <header className={`workspace-heading workspace-heading--${activeWorkspace}`}>
          <div className="workspace-heading__identity">
            <span className="workspace-heading__mark" aria-hidden="true">
              <ActiveWorkspaceIcon size={20} strokeWidth={1.7} />
            </span>
            <div>
              <span className="eyebrow">{activeNavigation.hint}</span>
              <div className="workspace-heading__title">
                <h1>{activeNavigation.label}</h1>
                <p>{activeNavigation.description}</p>
              </div>
            </div>
          </div>
          <div
            className={`workspace-heading__safety workspace-heading__safety--${
              activeWorkspace === 'classify' ||
              activeWorkspace === 'import' ||
              activeWorkspace === 'reconcile' ||
              activeWorkspace === 'duplicates'
                ? 'write'
                : 'safe'
            }`}
          >
            {activeWorkspace === 'import' ? (
              <>
                <FolderDown size={16} />
                <span><small>来源只读</small><strong>确认后复制到电脑</strong></span>
              </>
            ) : activeWorkspace === 'classify' ? (
              <>
                <FolderInput size={16} />
                <span><small>操作模式</small><strong>确认后移动文件</strong></span>
              </>
            ) : activeWorkspace === 'reconcile' ? (
              <>
                <Trash2 size={16} />
                <span><small>安全清理</small><strong>选择删除方式后确认</strong></span>
              </>
            ) : activeWorkspace === 'duplicates' ? (
              <>
                <Trash2 size={16} />
                <span><small>手动清理</small><strong>确认后移入回收站</strong></span>
              </>
            ) : activeWorkspace === 'settings' ? (
              <>
                <Settings size={16} />
                <span><small>操作范围</small><strong>设置、缓存与任务报告</strong></span>
              </>
            ) : (
              <>
                <span className="read-only-dot" />
                <span><small>操作模式</small><strong>只读检查</strong></span>
              </>
            )}
          </div>
          {activeWorkspace === 'browser' ? <div id="browser-heading-tools" className="workspace-heading__tools" /> : null}
        </header>

        <section className={`workspace workspace--${activeWorkspace}`}>
          {preferencesBackup ? <div className="app-preference-error" role="status"><Notice tone="success">已恢复默认设置。原设置备份：{preferencesBackup}</Notice></div> : null}
          {preferenceError ? <div className="app-preference-error" role="alert"><Notice tone="warning">{preferenceError}</Notice></div> : null}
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
          {activeWorkspace === 'import' ? (
            <ImportWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
              onOpenClassification={openClassification}
              onExecutionStateChange={setImportExecuting}
              onImportRecoveryChange={setImportRecovery}
            />
          ) : null}
          {activeWorkspace === 'classify' ? (
            <ClassificationWorkspace
              session={{ value: classificationDraft, set: setClassificationDraft }}
              preferences={preferences}
              onRecoveryChange={setRecovery}
              onExecutionStateChange={setClassificationExecuting}
              setPreferences={setPreferences}
              captureTimeCache={classificationCaptureTimeCache.current}
              initialRoot={classificationHandoff?.root}
              onInitialRootConsumed={classificationHandoff
                ? () => consumeClassificationHandoff(classificationHandoff.token)
                : undefined}
            />
          ) : null}
          {activeWorkspace === 'duplicates' ? (
            <DuplicatesWorkspace
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
          {activeWorkspace === 'settings' ? (
            <SettingsWorkspace
              session={{ value: settingsDraft, set: setSettingsDraft }}
              preferences={preferences}
              setPreferences={setPreferences}
            />
          ) : null}
        </section>
      </main>
    </div>
  );
}
