import { contextBridge, ipcRenderer } from 'electron';
import type {
  ClassificationProgress,
  CleanupProgress,
  PreparationProgress,
  DuplicateScanProgress,
  ImportProgress,
  ImportScanEvent,
  PhotographyApi,
  TimelapseAuditProgress,
} from '../shared/contracts';
import { IPC } from '../shared/ipc-channels';

async function invokeRead(channel: typeof IPC.browserList | typeof IPC.mediaMetadata | typeof IPC.mediaThumbnail, payload: unknown) {
  const result = await ipcRenderer.invoke(channel, payload);
  if (result?.readCancelled === true) throw new DOMException('This operation was aborted', 'AbortError');
  return result;
}

let pendingFileOperations = 0;

function invokeFileOperation(channel: string, ...args: unknown[]): ReturnType<typeof ipcRenderer.invoke> {
  pendingFileOperations += 1;
  try {
    return ipcRenderer.invoke(channel, ...args).finally(() => { pendingFileOperations -= 1; });
  } catch (error) {
    pendingFileOperations -= 1;
    return Promise.reject(error);
  }
}

const api: PhotographyApi = {
  getFileTask: (id) => ipcRenderer.invoke(IPC.fileTaskGet, id),
  stopFileTask: (id) => ipcRenderer.invoke(IPC.fileTaskStop, id),
  onWindowUnloadBlocked: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.windowUnloadBlocked, handler);
    return () => ipcRenderer.removeListener(IPC.windowUnloadBlocked, handler);
  },
  getPreferences: () => ipcRenderer.invoke(IPC.preferencesGet),
  getPreferencesRecoverySummary: () => ipcRenderer.invoke(IPC.preferencesRecoverySummary),
  resetCorruptedPreferences: () => invokeFileOperation(IPC.preferencesResetCorrupted),
  updatePreferences: (patch) => ipcRenderer.invoke(IPC.preferencesUpdate, patch),
  chooseDirectory: (title, defaultPath) =>
    ipcRenderer.invoke(IPC.directoryChoose, { title, defaultPath }),
  getDirectoryPlaces: () => ipcRenderer.invoke(IPC.directoryPlaces),
  reconcile: (request) => ipcRenderer.invoke(IPC.reconcileRun, request),
  invalidateReconcile: () => ipcRenderer.invoke(IPC.reconcileInvalidate),
  cancelCleanup: (taskId) => ipcRenderer.invoke(IPC.cleanupCancel, taskId),
  onCleanupProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: CleanupProgress) => listener(progress);
    ipcRenderer.on(IPC.cleanupProgress, handler);
    return () => ipcRenderer.removeListener(IPC.cleanupProgress, handler);
  },
  reconcileDelete: (request) => invokeFileOperation(IPC.reconcileDelete, request),
  listDirectory: (directory, sidecarExtensions, requestId = crypto.randomUUID()) =>
    invokeRead(IPC.browserList, { directory, sidecarExtensions, requestId }),
  prepareBrowserTrash: (request) => ipcRenderer.invoke(IPC.browserTrashPlan, request),
  executeBrowserTrash: (request) => invokeFileOperation(IPC.browserTrashExecute, request),
  invalidateBrowserTrash: () => ipcRenderer.invoke(IPC.browserTrashInvalidate),
  getThumbnail: (path, size = 480, regenerate = false, requestId) =>
    invokeRead(IPC.mediaThumbnail, { path, size, regenerate, requestId }),
  cancelThumbnail: (requestId) => ipcRenderer.invoke(IPC.mediaThumbnailCancel, requestId),
  getThumbnailCacheSummary: () => ipcRenderer.invoke(IPC.thumbnailCacheSummary),
  clearThumbnailCache: () => ipcRenderer.invoke(IPC.thumbnailCacheClear),
  getEnvironmentDiagnostics: () => ipcRenderer.invoke(IPC.environmentDiagnostics),
  listTaskReports: () => ipcRenderer.invoke(IPC.taskReportsList),
  getTaskReport: (id) => ipcRenderer.invoke(IPC.taskReportGet, id),
  exportTaskReport: (id) => invokeFileOperation(IPC.taskReportExport, id),
  getMetadata: (path, requestId, refresh) => invokeRead(IPC.mediaMetadata, { path, requestId, refresh }),
  cancelMetadata: (requestId) => ipcRenderer.invoke(IPC.mediaMetadataCancel, requestId),
  auditTimelapse: (request) => ipcRenderer.invoke(IPC.timelapseAudit, request),
  cancelTimelapseAudit: (id) => ipcRenderer.invoke(IPC.timelapseCancel, id),
  onTimelapseAuditProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: TimelapseAuditProgress) => listener(progress);
    ipcRenderer.on(IPC.timelapseProgress, handler);
    return () => ipcRenderer.removeListener(IPC.timelapseProgress, handler);
  },
  openOriginal: (request) => ipcRenderer.invoke(IPC.originalOpen, request),
  releaseOriginal: (url) => ipcRenderer.invoke(IPC.originalRelease, url),
  openVideo: (request) => ipcRenderer.invoke(IPC.videoOpen, request),
  releaseVideo: (url) => ipcRenderer.invoke(IPC.videoRelease, url),
  cancelPreparation: (taskId) => ipcRenderer.invoke(IPC.preparationCancel, taskId),
  onPreparationProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: PreparationProgress) => listener(progress);
    ipcRenderer.on(IPC.preparationProgress, handler);
    return () => ipcRenderer.removeListener(IPC.preparationProgress, handler);
  },
  detectExtensions: (request) => ipcRenderer.invoke(IPC.extensionsDetect, request),
  scanSourceFolders: (request) =>
    ipcRenderer.invoke(IPC.classificationScanSourceFolders, request),
  scanDuplicates: (request) => ipcRenderer.invoke(IPC.duplicatesScan, request),
  cancelDuplicateScan: (scanId) => ipcRenderer.invoke(IPC.duplicatesScanCancel, scanId),
  onDuplicateScanProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: DuplicateScanProgress) => {
      listener(progress);
    };
    ipcRenderer.on(IPC.duplicatesScanProgress, handler);
    return () => ipcRenderer.removeListener(IPC.duplicatesScanProgress, handler);
  },
  trashDuplicates: (request) => invokeFileOperation(IPC.duplicatesTrash, request),
  startImportScan: (request) => ipcRenderer.invoke(IPC.importScanStart, request),
  cancelImportScan: (scanId) => ipcRenderer.invoke(IPC.importScanCancel, scanId),
  invalidateImportPlan: () => ipcRenderer.invoke(IPC.importPlanInvalidate),
  createImportPlan: (request) => ipcRenderer.invoke(IPC.importPlan, request),
  executeImport: (planId) => invokeFileOperation(IPC.importExecute, planId),
  stopImport: () => ipcRenderer.invoke(IPC.importStop),
  getImportRecoverySummary: () => ipcRenderer.invoke(IPC.importRecoverySummary),
  recoverImport: () => invokeFileOperation(IPC.importRecoveryCleanup),
  discardImportRecovery: () => invokeFileOperation(IPC.importRecoveryDiscard),
  createClassificationPlan: (request) =>
    ipcRenderer.invoke(IPC.classificationPlan, request),
  executeClassification: (planId) =>
    invokeFileOperation(IPC.classificationExecute, planId),
  stopClassification: () => ipcRenderer.invoke(IPC.classificationStop),
  getUndoSummary: () => ipcRenderer.invoke(IPC.undoSummary),
  undoLastClassification: () => invokeFileOperation(IPC.undoExecute),
  discardUndo: () => invokeFileOperation(IPC.undoDiscard),
  getRecoverySummary: () => ipcRenderer.invoke(IPC.recoverySummary),
  rollbackRecovery: () => invokeFileOperation(IPC.recoveryRollback),
  discardRecovery: () => invokeFileOperation(IPC.recoveryDiscard),
  openPath: (path) => ipcRenderer.invoke(IPC.systemOpenPath, { path }),
  listOpenApplications: (path) => ipcRenderer.invoke(IPC.systemListOpenApplications, { path }),
  openWith: (request) => ipcRenderer.invoke(IPC.systemOpenWith, request),
  showInFolder: (path) => ipcRenderer.invoke(IPC.systemShowInFolder, { path }),
  copyPath: (path) => ipcRenderer.invoke(IPC.systemCopyPath, { path }),
  onImportScanEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, scanEvent: ImportScanEvent) => {
      listener(scanEvent);
    };
    ipcRenderer.on(IPC.importScanEvent, handler);
    return () => ipcRenderer.removeListener(IPC.importScanEvent, handler);
  },
  onImportProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ImportProgress) => {
      listener(progress);
    };
    ipcRenderer.on(IPC.importProgress, handler);
    return () => ipcRenderer.removeListener(IPC.importProgress, handler);
  },
  onClassificationProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: ClassificationProgress) => {
      listener(progress);
    };
    ipcRenderer.on(IPC.classificationProgress, handler);
    return () => ipcRenderer.removeListener(IPC.classificationProgress, handler);
  },
};

window.addEventListener('beforeunload', (event) => {
  let allowed = false;
  try { allowed = ipcRenderer.sendSync(IPC.windowCanUnload, pendingFileOperations > 0) === true; } catch { /* Preserve the task if the bridge is unavailable. */ }
  if (allowed) return;
  event.preventDefault();
  event.returnValue = false;
});

contextBridge.exposeInMainWorld('photography', Object.freeze(api));
