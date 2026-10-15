import { contextBridge, ipcRenderer } from 'electron';
import type {
  ClassificationProgress,
  DuplicateScanProgress,
  ImportProgress,
  ImportScanEvent,
  PhotographyApi,
} from '../shared/contracts';
import { IPC } from '../shared/ipc-channels';

const api: PhotographyApi = {
  getPreferences: () => ipcRenderer.invoke(IPC.preferencesGet),
  getPreferencesRecoverySummary: () => ipcRenderer.invoke(IPC.preferencesRecoverySummary),
  resetCorruptedPreferences: () => ipcRenderer.invoke(IPC.preferencesResetCorrupted),
  updatePreferences: (patch) => ipcRenderer.invoke(IPC.preferencesUpdate, patch),
  chooseDirectory: (title, defaultPath) =>
    ipcRenderer.invoke(IPC.directoryChoose, { title, defaultPath }),
  reconcile: (request) => ipcRenderer.invoke(IPC.reconcileRun, request),
  reconcileDelete: (request) => ipcRenderer.invoke(IPC.reconcileDelete, request),
  listDirectory: (directory, sidecarExtensions) =>
    ipcRenderer.invoke(IPC.browserList, { directory, sidecarExtensions }),
  getThumbnail: (path, size = 480, regenerate = false) =>
    ipcRenderer.invoke(IPC.mediaThumbnail, { path, size, regenerate }),
  getMetadata: (path) => ipcRenderer.invoke(IPC.mediaMetadata, { path }),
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
  trashDuplicates: (request) => ipcRenderer.invoke(IPC.duplicatesTrash, request),
  startImportScan: (request) => ipcRenderer.invoke(IPC.importScanStart, request),
  cancelImportScan: (scanId) => ipcRenderer.invoke(IPC.importScanCancel, scanId),
  invalidateImportPlan: () => ipcRenderer.invoke(IPC.importPlanInvalidate),
  createImportPlan: (request) => ipcRenderer.invoke(IPC.importPlan, request),
  executeImport: (planId) => ipcRenderer.invoke(IPC.importExecute, planId),
  stopImport: () => ipcRenderer.invoke(IPC.importStop),
  getImportRecoverySummary: () => ipcRenderer.invoke(IPC.importRecoverySummary),
  recoverImport: () => ipcRenderer.invoke(IPC.importRecoveryCleanup),
  discardImportRecovery: () => ipcRenderer.invoke(IPC.importRecoveryDiscard),
  createClassificationPlan: (request) =>
    ipcRenderer.invoke(IPC.classificationPlan, request),
  executeClassification: (planId) =>
    ipcRenderer.invoke(IPC.classificationExecute, planId),
  stopClassification: () => ipcRenderer.invoke(IPC.classificationStop),
  getUndoSummary: () => ipcRenderer.invoke(IPC.undoSummary),
  undoLastClassification: () => ipcRenderer.invoke(IPC.undoExecute),
  discardUndo: () => ipcRenderer.invoke(IPC.undoDiscard),
  getRecoverySummary: () => ipcRenderer.invoke(IPC.recoverySummary),
  rollbackRecovery: () => ipcRenderer.invoke(IPC.recoveryRollback),
  discardRecovery: () => ipcRenderer.invoke(IPC.recoveryDiscard),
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

contextBridge.exposeInMainWorld('photography', Object.freeze(api));
