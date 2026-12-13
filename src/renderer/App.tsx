import type { ImportDraft } from './lib/import-draft';
import type { ClassificationDraft } from './lib/classification-draft';
import { KeyboardModeContext } from './lib/keyboard-mode';
import type { CaptureTime } from '../shared/capture-time';
import { RecoveryFrame } from './components/RecoveryFrame';
import { WorkbenchHeader } from './components/WorkbenchHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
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

export function App({ startAtReconcile = false }: { startAtReconcile?: boolean }) {
  const [preferences, setPreferences] = useState<AppPreferences | null>(null);
  const importDraft = useRef<ImportDraft | null>(null);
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
  const [browserExecuting, setBrowserExecuting] = useState(false);
  const fileOperationExecuting = importExecuting || classificationExecuting || browserExecuting;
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
      setPreferences(nextPreferences.status === 'fulfilled'
        ? startAtReconcile ? { ...nextPreferences.value, lastWorkspace: 'reconcile' } : nextPreferences.value
        : null);
      setRecovery(nextRecovery.status === 'fulfilled' ? nextRecovery.value : null);
      setImportRecovery(nextImportRecovery.status === 'fulfilled' ? nextImportRecovery.value : null);
      setPreferencesRecovery(settingsRecovery);
      setStartupError(errors.join('\n'));
    } catch (error) {
      if (generation === startupGeneration.current) setStartupError(errorMessage(error));
    } finally {
      if (generation === startupGeneration.current) setStartupLoading(false);
    }
  }, [startAtReconcile]);

  useEffect(() => {
    void loadStartup();
    return () => { startupGeneration.current += 1; };
  }, [loadStartup]);

  const resetPreferences = useCallback(async () => {
    setResettingPreferences(true);
    try {
      const result = await window.photography.resetCorruptedPreferences();
      setPreferencesBackup(result.backupPath);
      importDraft.current = null;
      setSettingsDraft(null); setClassificationDraft(null);
      await loadStartup();
    } catch (error) {
      setStartupError(`恢复默认设置失败：${errorMessage(error)}`);
    } finally {
      setResettingPreferences(false);
    }
  }, [loadStartup]);

  const activeWorkspace = preferences?.lastWorkspace ?? 'reconcile';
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
      await loadStartup();
      return;
    }
    const importer = {
      ...(summary.sourceRoot !== undefined ? { sourceRoot: summary.sourceRoot } : {}),
      ...(summary.destinationRoot !== undefined ? { destinationParent: summary.destinationRoot } : {}),
    };
    try {
      setPreferenceError('');
      await window.photography.updatePreferences({
        lastWorkspace: 'import',
        importer,
      });
    } catch (caught) {
      setPreferenceError(`恢复后的导入路径未能保存：${errorMessage(caught)}`);
    }
    await loadStartup();
    setPreferences(current => current ? {
      ...current, lastWorkspace: 'import', importer: { ...current.importer, ...importer },
    } : current);
  }, [loadStartup, preferences]);

  if (startupLoading) {
    return (
      <main className="startup-state">
        <Spinner label="正在读取本地状态" />
        <small>检查活动任务、恢复记录与设置</small>
      </main>
    );
  }

  if (fileTask) return <ActiveTaskWorkspace key={fileTask.id} initial={fileTask} onFinished={() => void loadStartup()} />;

  if (recovery?.required) {
    return (
      <RecoveryWorkspace
        summary={recovery}
        onRecovered={() => void loadStartup()}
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
      <RecoveryFrame
        label="启动检查"
        title={preferencesRecovery?.required ? '本地设置需要处理' : '无法启动素材工作区'}
        lead="请先核对下列本地状态。重新读取成功后，应用会按检查结果继续。"
        warning={preferencesRecovery?.canReset
          ? '恢复默认值会重置归类规则、排除和附属后缀、应用关联、目录选择、键位与外观偏好。应用会先备份原设置，成功后显示备份位置。'
          : undefined}
        actions={<>
          <Button disabled={resettingPreferences} onClick={() => void loadStartup()}>重新读取本地状态</Button>
          {preferencesRecovery?.canReset && <Button tone="primary" disabled={resettingPreferences} onClick={() => void resetPreferences()}>
            {resettingPreferences ? '正在备份并恢复设置…' : '备份原设置并恢复默认值'}
          </Button>}
        </>}
      >
        <Notice tone="danger">{startupError || '本地状态尚未完整读取，请重试。'}</Notice>
        {preferencesRecovery?.path && <code className="startup-state__path">{preferencesRecovery.path}</code>}
        {preferencesBackup && <Notice tone="success">原设置已备份至：{preferencesBackup}</Notice>}
      </RecoveryFrame>
    );
  }

  return (
    <KeyboardModeContext.Provider value={preferences.keyboardMode}>
    <div className="app-shell">
      <WorkbenchHeader
        workspace={activeWorkspace}
        theme={preferences.theme}
        locked={fileOperationExecuting}
        onNavigate={switchWorkspace}
        onToggleTheme={toggleTheme}
      />
      <main className="workspace-shell">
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
              onExecutionStateChange={setBrowserExecuting}
            />
          ) : null}
          {activeWorkspace === 'import' ? (
            <ImportWorkspace
              session={importDraft}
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
    </KeyboardModeContext.Provider>
  );
}
