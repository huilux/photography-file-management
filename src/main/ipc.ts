import { registerDuplicateScan } from './duplicate-scan-ipc';
import { registerImportScan } from './import-scan-ipc';
import { registerBrowserTrash } from './browser-trash-ipc';
import type { BrowserTrashService } from './services/browser-trash';
import { FileTask } from './file-task';
import { createCleanupTasks } from './cleanup-ipc';
import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { unlink } from 'node:fs/promises';
import { z } from 'zod';
import { createPreparationTasks } from './preparation-ipc';
import { IPC } from '../shared/ipc-channels';
import type { ClassificationExecutionResult, PreferencesPatch } from '../shared/contracts';
import { listDirectory } from './services/browser';
import { directoryPlaces } from './services/directory-places';
import { ClassificationService } from './services/classification';
import { ImportService } from './services/import-service';
import { DuplicateService } from './services/duplicate-service';
import { detectExtensions, scanSourceFolders } from './services/scan';
import { createMetadataService, type MetadataService } from './services/metadata-service';
import { PreferencesStore } from './services/preferences';
import { ReconcileService } from './services/reconcile';
import { DesktopApplications } from './services/open-with';
import { extensionOf } from '../shared/media-formats';
import type { ThumbnailService } from './services/thumbnail';
import type { ThumbnailCache } from './services/thumbnail-cache';
import { getEnvironmentDiagnostics } from './services/environment-diagnostics';
import type { TaskReportStore } from './services/task-reports';
import {
  browserListSchema,
  classificationPlanRequestSchema,
  detectExtensionsSchema,
  directoryChoiceSchema,
  duplicateTrashSchema,
  importPlanRequestSchema,
  importPlanIdSchema,
  metadataRequestSchema,
  parseOrThrow,
  preferencesPatchSchema,
  reconcileDeleteRequestSchema,
  reconcileRequestSchema,
  scanSourceFoldersSchema,
  systemPathSchema,
  openWithSchema,
  thumbnailRequestSchema,
} from './validation';

export interface IpcServices {
  preferences: PreferencesStore;
  classification: ClassificationService;
  importer: ImportService;
  reconcile: ReconcileService;
  duplicates: DuplicateService;
  thumbnail: ThumbnailService;
  thumbnailCache: ThumbnailCache;
  taskReports: TaskReportStore;
  browserTrash: BrowserTrashService;
  metadata?: MetadataService;
}

export function registerIpcHandlers(
  getWindow: () => BrowserWindow | null,
  services: IpcServices,
): void {
  const preparations = createPreparationTasks(getWindow);
  const metadata = services.metadata ?? createMetadataService();
  const cleanups = createCleanupTasks(getWindow);
  const browserTrash = registerBrowserTrash(getWindow, services.browserTrash, preparations, cleanups, path => shell.trashItem(path));
  const fileTask = new FileTask();
  const sendFileProgress = (channel: string, progress: unknown) => {
    const window = getWindow();
    if (window && !window.isDestroyed()) {
      try { window.webContents.send(channel, progress); }
      catch { /* A renderer crash must not interrupt the file task; its snapshot remains available. */ }
    }
  };
  ipcMain.handle(IPC.cleanupCancel, (event, raw: unknown) => cleanups.cancel(event, parseOrThrow(z.string().uuid(), raw)));
  ipcMain.handle(IPC.preparationCancel, (event, raw: unknown) => preparations.cancel(event, parseOrThrow(z.string().uuid(), raw)));
  const desktopApplications = new DesktopApplications();
  const assertMaintenanceRequest = (event: Electron.IpcMainInvokeEvent, raw: unknown) => {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) throw new Error('仅主窗口可访问维护功能');
    parseOrThrow(z.undefined(), raw);
  };
  ipcMain.handle(IPC.thumbnailCacheSummary, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    return services.thumbnailCache.getSummary();
  });
  ipcMain.handle(IPC.taskReportsList, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    return services.taskReports.list();
  });
  ipcMain.handle(IPC.taskReportGet, (event, raw: unknown) => {
    assertMaintenanceRequest(event, undefined);
    return services.taskReports.get(parseOrThrow(z.string().uuid(), raw));
  });
  ipcMain.handle(IPC.taskReportExport, async (event, raw: unknown) => {
    assertMaintenanceRequest(event, undefined);
    const id = parseOrThrow(z.string().uuid(), raw);
    const report = await services.taskReports.get(id);
    const parent = getWindow()!;
    const response = await dialog.showSaveDialog(parent, {
      title: '导出任务报告', defaultPath: `摄影素材任务-${report.kind}-${report.finishedAt.slice(0, 10)}-${id.slice(0, 8)}.json`,
      filters: [{ name: 'JSON 任务报告', extensions: ['json'] }],
    });
    if (response.canceled || !response.filePath) return null;
    assertMaintenanceRequest(event, undefined);
    return services.taskReports.export(id, response.filePath);
  });
  ipcMain.handle(IPC.thumbnailCacheClear, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    return services.thumbnailCache.clear();
  });
  let diagnosticTask: ReturnType<typeof getEnvironmentDiagnostics> | null = null;
  ipcMain.handle(IPC.environmentDiagnostics, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    diagnosticTask ??= getEnvironmentDiagnostics().finally(() => { diagnosticTask = null; });
    return diagnosticTask;
  });
  const pendingClassificationStarts = new Set<() => void>();
  const afterClassificationPreflight = async (
    start: () => Promise<ClassificationExecutionResult>,
    label: '归类' | '撤销',
  ): Promise<ClassificationExecutionResult> => {
    let stopped = false;
    let cancel!: () => void;
    const cancelled = new Promise<false>((resolve) => {
      cancel = () => { stopped = true; resolve(false); };
    });
    pendingClassificationStarts.add(cancel);
    try {
      const ready = await Promise.race([
        services.importer.assertClassificationWritesAllowed().then(() => true),
        cancelled,
      ]);
      if (!ready || stopped) return { status: 'rolled-back', moved: 0, issues: [], message: `${label}已在开始前停止，未移动任何文件` };
      pendingClassificationStarts.delete(cancel);
      return await start();
    } finally {
      pendingClassificationStarts.delete(cancel);
    }
  };
  services.classification.setProgressListener((progress) => {
    fileTask.progress(progress);
    sendFileProgress(IPC.classificationProgress, progress);
  });
  registerImportScan(getWindow, services.importer);
  services.importer.setProgressListener((progress) => {
    fileTask.progress(progress);
    sendFileProgress(IPC.importProgress, progress);
  });

  ipcMain.handle(IPC.preferencesGet, async () => services.preferences.get());
  ipcMain.handle(IPC.preferencesRecoverySummary, () => services.preferences.getRecoverySummary());
  let classificationSettingsRevision = 0;
  let classificationSettingsSaves = 0;
  ipcMain.handle(IPC.preferencesResetCorrupted, async () => {
    const finish = browserTrash.beginSettingsChange();
    try {
      const result = await services.preferences.resetCorrupted();
      classificationSettingsRevision += 1;
      services.classification.clearPreparedPlans();
      services.reconcile.clearPreparedPlans();
      services.importer.invalidatePlan();
      return result;
    } finally { finish(); }
  });
  ipcMain.handle(IPC.preferencesUpdate, async (_event, raw: unknown) => {
    const patch = parseOrThrow(preferencesPatchSchema, raw) as PreferencesPatch;
    const finishBrowserSettings = patch.sidecarExtensions || patch.browser?.root !== undefined ? browserTrash.beginSettingsChange() : undefined;
    const affectsClassification = Boolean(patch.sidecarExtensions || patch.classification && ('defaultRules' in patch.classification
      || 'keepEmptySourceFolders' in patch.classification
      || 'excludedExtensions' in patch.classification
      || 'purposeConfig' in patch.classification));
    if (affectsClassification) {
      classificationSettingsRevision += 1;
      classificationSettingsSaves += 1;
    }
    try {
      if (affectsClassification) services.classification.clearPreparedPlans();
      if (patch.sidecarExtensions) services.reconcile.clearPreparedPlans();
      return await services.preferences.update(patch);
    }
    finally { if (affectsClassification) classificationSettingsSaves -= 1; finishBrowserSettings?.(); }
  });

  ipcMain.handle(IPC.directoryPlaces, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    return directoryPlaces(app.getPath('home'), app.getPath('pictures'));
  });

  ipcMain.handle(IPC.directoryChoose, async (_event, raw: unknown) => {
    const request = parseOrThrow(directoryChoiceSchema, raw);
    const options: Electron.OpenDialogOptions = {
      title: request.title,
      defaultPath: request.defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    };
    const parent = getWindow();
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const selectedPath = result.filePaths[0];
    return {
      path: selectedPath,
      name: selectedPath.split(/[\\/]/u).filter(Boolean).at(-1) ?? selectedPath,
    };
  });

  ipcMain.handle(IPC.reconcileRun, (event, raw: unknown) => {
    const request = parseOrThrow(reconcileRequestSchema, raw);
    return preparations.run(event, request.taskId, task => task ? services.reconcile.reconcile(request, task) : services.reconcile.reconcile(request));
  });
  ipcMain.handle(IPC.reconcileInvalidate, (event, raw: unknown) => {
    assertMaintenanceRequest(event, raw);
    services.reconcile.clearPreparedPlans();
  });
  ipcMain.handle(IPC.reconcileDelete, async (event, raw: unknown) => {
    const request = parseOrThrow(reconcileDeleteRequestSchema, raw);
    const remove = async (filePath: string) => {
      try {
        if (request.mode === 'permanent') {
          await unlink(filePath);
        } else {
          await shell.trashItem(filePath);
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const code = (error as NodeJS.ErrnoException | null)?.code;
        const hint = code === 'EROFS'
          ? '磁盘为只读，无法删除文件'
          : code === 'EACCES' || code === 'EPERM'
            ? '无删除权限，请检查文件和所在目录的权限'
            : request.mode !== 'permanent'
              ? '移入回收站失败，请检查磁盘写入权限及回收站支持情况'
              : '永久删除失败';
        throw new Error(`${hint}：${reason}`);
      }
    };
    return cleanups.run(event, request.taskId, task => task ? services.reconcile.delete(request, remove, task) : services.reconcile.delete(request, remove));
  });

  ipcMain.handle(IPC.browserList, async (event, raw: unknown) => {
    const request = parseOrThrow(browserListSchema, raw);
    return preparations.read(event, request.requestId, task => listDirectory(request.directory, request.sidecarExtensions, task!.signal));
  });
  ipcMain.handle(IPC.mediaThumbnail, async (event, raw: unknown) => {
    const request = parseOrThrow(thumbnailRequestSchema, raw);
    return preparations.read(event, request.requestId, task => task
      ? services.thumbnail.getThumbnail(request.path, request.size, request.regenerate, task.signal)
      : services.thumbnail.getThumbnail(request.path, request.size, request.regenerate));
  });
  ipcMain.handle(IPC.mediaThumbnailCancel, (event, raw: unknown) => preparations.cancel(event, parseOrThrow(z.string().uuid(), raw)));
  ipcMain.handle(IPC.mediaMetadata, (event, raw: unknown) => {
    assertMaintenanceRequest(event, undefined);
    const request = parseOrThrow(metadataRequestSchema, raw);
    return preparations.read(event, request.requestId, task => metadata.get(request.path, task?.signal, request.refresh));
  });
  ipcMain.handle(IPC.mediaMetadataCancel, (event, raw: unknown) => preparations.cancel(event, parseOrThrow(z.string().uuid(), raw)));
  ipcMain.handle(IPC.extensionsDetect, (event, raw: unknown) => {
    const request = parseOrThrow(detectExtensionsSchema, raw);
    return preparations.run(event, request.taskId, task => detectExtensions(request, task));
  });
  ipcMain.handle(IPC.classificationScanSourceFolders, (event, raw: unknown) => {
    const request = parseOrThrow(scanSourceFoldersSchema, raw);
    return preparations.run(event, request.taskId, task => scanSourceFolders(request, task));
  });
  registerDuplicateScan(getWindow, services.duplicates);
  ipcMain.handle(IPC.duplicatesTrash, async (event, raw: unknown) => {
    const request = parseOrThrow(duplicateTrashSchema, raw);
    const move = async (filePath: string) => {
      try {
        await shell.trashItem(filePath);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const code = (error as NodeJS.ErrnoException | null)?.code;
        const hint = code === 'EROFS'
          ? '磁盘为只读，无法移动文件'
          : code === 'EACCES' || code === 'EPERM'
            ? '无操作权限，请检查文件和所在目录的权限'
            : '移入回收站失败，请检查磁盘写入权限及回收站支持情况';
        throw new Error(`${hint}：${reason}`);
      }
    };
    return cleanups.run(event, request.taskId, task => task ? services.duplicates.trash(request, move, task) : services.duplicates.trash(request, move));
  });

  ipcMain.handle(IPC.importPlanInvalidate, async () => {
    services.importer.invalidatePlan();
  });
  ipcMain.handle(IPC.importPlan, (event, raw: unknown) => {
    const request = parseOrThrow(importPlanRequestSchema, raw);
    return preparations.run(event, request.taskId, task => task ? services.importer.createPlan(request, task) : services.importer.createPlan(request));
  });
  ipcMain.handle(IPC.importExecute, async (_event, raw: unknown) => {
    const planId = parseOrThrow(importPlanIdSchema, raw);
    return fileTask.run('import', () => services.importer.executePlan(planId));
  });
  ipcMain.handle(IPC.importStop, async () => {
    fileTask.stopping();
    services.importer.requestStop();
  });
  ipcMain.handle(IPC.importRecoverySummary, async () =>
    services.importer.getRecoverySummary(),
  );
  ipcMain.handle(IPC.importRecoveryCleanup, async () => fileTask.run('import-recovery', () => services.importer.recover(progress => fileTask.progress(progress))));
  ipcMain.handle(IPC.importRecoveryDiscard, async () => services.importer.discardRecovery());
  ipcMain.handle(IPC.classificationPlan, (event, raw: unknown) => {
    const request = parseOrThrow(classificationPlanRequestSchema, raw);
    return preparations.run(event, request.taskId, async task => {
      const revision = classificationSettingsRevision;
      if (classificationSettingsSaves) throw new Error('归类设置正在保存，请保存完成后重新检查计划');
      const preferences = await services.preferences.get();
      task?.signal.throwIfAborted();
      if (revision !== classificationSettingsRevision || classificationSettingsSaves) throw new Error('归类设置已变化，请重新检查计划');
      const excluded = preferences.classification?.excludedExtensions ?? [];
      const checked = { ...request,
        exclusions: excluded.length ? [{ path: request.root, extensions: excluded }] : [],
      };
      return task ? services.classification.createPlan(checked, task) : services.classification.createPlan(checked);
    });
  });
  ipcMain.handle(IPC.classificationExecute, async (_event, raw: unknown) => {
    const planId = parseOrThrow(z.string().uuid(), raw);
    return fileTask.run('classification', () => afterClassificationPreflight(() => services.classification.executePlan(planId), '归类'));
  });
  const stopClassification = () => {
    fileTask.stopping();
    for (const cancel of pendingClassificationStarts) cancel();
    services.classification.requestStop();
  };
  ipcMain.handle(IPC.classificationStop, stopClassification);
  ipcMain.handle(IPC.fileTaskGet, (event, raw: unknown) => {
    assertMaintenanceRequest(event, undefined);
    return fileTask.get(parseOrThrow(z.string().uuid().optional(), raw));
  });
  ipcMain.handle(IPC.fileTaskStop, (event, raw: unknown) => {
    assertMaintenanceRequest(event, undefined);
    const task = fileTask.get(parseOrThrow(z.string().uuid(), raw));
    if (!task?.running || task.kind.endsWith('-recovery')) throw new Error('该任务已结束或不能停止');
    if (task.kind === 'import') { fileTask.stopping(); services.importer.requestStop(); }
    else stopClassification();
  });
  ipcMain.handle(IPC.undoSummary, async () => services.classification.getUndoSummary());
  ipcMain.handle(IPC.undoExecute, async () => fileTask.run('undo', () => afterClassificationPreflight(() => services.classification.undoLast(), '撤销')));
  ipcMain.handle(IPC.undoDiscard, async () => services.classification.discardUndo());
  ipcMain.handle(IPC.recoverySummary, async () =>
    services.classification.getRecoverySummary(),
  );
  ipcMain.handle(IPC.recoveryRollback, async () =>
    fileTask.run('classification-recovery', () => services.classification.rollbackRecovery(progress => fileTask.progress(progress))),
  );
  ipcMain.handle(IPC.recoveryDiscard, async () =>
    services.classification.discardRecovery(),
  );

  ipcMain.handle(IPC.systemOpenPath, async (_event, raw: unknown) => {
    const request = parseOrThrow(systemPathSchema, raw);
    const preferences = await services.preferences.get();
    const applicationId = preferences.reconcile.defaultApplications?.[extensionOf(request.path)];
    if (applicationId) {
      await desktopApplications.open(request.path, applicationId);
      return '';
    }
    return shell.openPath(request.path);
  });
  ipcMain.handle(IPC.systemListOpenApplications, async (_event, raw: unknown) => {
    const request = parseOrThrow(systemPathSchema, raw);
    const preferences = await services.preferences.get();
    return {
      applications: await desktopApplications.list(),
      defaultApplicationId: preferences.reconcile.defaultApplications?.[extensionOf(request.path)] ?? null,
    };
  });
  ipcMain.handle(IPC.systemOpenWith, async (_event, raw: unknown) => {
    const request = parseOrThrow(openWithSchema, raw);
    if (request.applicationId) await desktopApplications.open(request.path, request.applicationId);
    else {
      const error = await shell.openPath(request.path);
      if (error) throw new Error(error);
    }
    if (request.remember) {
      const preferences = await services.preferences.get();
      const defaultApplications = { ...preferences.reconcile.defaultApplications };
      const extension = extensionOf(request.path);
      if (request.applicationId) defaultApplications[extension] = request.applicationId;
      else delete defaultApplications[extension];
      await services.preferences.update({ reconcile: { defaultApplications } });
    }
  });
  ipcMain.handle(IPC.systemShowInFolder, async (_event, raw: unknown) => {
    const request = parseOrThrow(systemPathSchema, raw);
    shell.showItemInFolder(request.path);
  });
  ipcMain.handle(IPC.systemCopyPath, async (_event, raw: unknown) => {
    const request = parseOrThrow(systemPathSchema, raw);
    clipboard.writeText(request.path);
  });
}
