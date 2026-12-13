import path from 'node:path';
import os from 'node:os';
import { app, BrowserWindow, dialog, protocol, session } from 'electron';
import { registerIpcHandlers } from './ipc';
import { ClassificationService } from './services/classification';
import { FileOperationLock } from './services/file-operation-lock';
import { DuplicateService } from './services/duplicate-service';
import { ImportService } from './services/import-service';
import { ReconcileService } from './services/reconcile';
import { PreferencesStore } from './services/preferences';
import { createThumbnailCache } from './services/thumbnail-cache';
import { createThumbnailQueue } from './services/thumbnail-queue';
import { createThumbnailService } from './services/thumbnail';
import { TaskReportStore } from './services/task-reports';
import { BrowserTrashService } from './services/browser-trash';
import { installWindowRecovery } from './window-recovery';
import { registerWindowUnloadGuard } from './window-unload-guard';
import { VIDEO_SCHEME, VideoPlaybackService } from './services/video-playback';
import { registerVideoPlayback, registerOriginalImage } from './video-playback-ipc';
import { installViewerPermissions } from './viewer-permissions';
import { ORIGINAL_SCHEME, OriginalImageService } from './services/original-image';
import { createMetadataService } from './services/metadata-service';
import { TimelapseAuditService } from './services/timelapse-audit';
import { registerTimelapseAudit } from './timelapse-audit-ipc';

app.enableSandbox();
protocol.registerSchemesAsPrivileged([VIDEO_SCHEME, ORIGINAL_SCHEME].map((scheme) => ({ scheme, privileges: { standard: true, secure: true, stream: true } })));

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

let mainWindow: BrowserWindow | null = null;
const videoPlayback = new VideoPlaybackService();
const originalImages = new OriginalImageService();
const metadata = createMetadataService();
const timelapseAudit = new TimelapseAuditService((file, signal) => metadata.get(file, signal));
function clearViewerResources() { timelapseAudit.clear(); videoPlayback.clear(); originalImages.clear(); }

export function installImportCloseGuard(
  window: BrowserWindow,
  importService: Pick<ImportService, 'isRunning' | 'requestStop'>,
): void {
  let confirmationOpen = false;
  window.on('close', (event) => {
    if (!importService.isRunning) return;
    event.preventDefault();
    if (confirmationOpen) return;
    confirmationOpen = true;
    void dialog.showMessageBox(window, {
      type: 'warning',
      title: '素材仍在复制',
      message: '关闭窗口前需要先停止当前素材导入。',
      detail: '继续导入会保持窗口打开；停止导入会清理当前半成品并保留已完成文件。',
      buttons: ['继续导入', '停止导入'],
      defaultId: 0,
      cancelId: 0,
    }).then((result) => {
      if (result.response === 1) importService.requestStop();
    }).catch(() => undefined).finally(() => {
      confirmationOpen = false;
    });
  });
}

export function installClassificationCloseGuard(
  window: BrowserWindow,
  classification: Pick<ClassificationService, 'isRunning' | 'requestStop'>,
): void {
  let confirmationOpen = false;
  window.on('close', (event) => {
    if (!classification.isRunning) return;
    event.preventDefault();
    if (confirmationOpen) return;
    confirmationOpen = true;
    void dialog.showMessageBox(window, {
      type: 'warning', title: '素材仍在归类或恢复',
      message: '关闭窗口前需要先完成当前文件移动。',
      detail: '继续操作会保持窗口打开；停止并回滚会将当前归类或撤销中的文件放回本次操作前的位置。正在回滚或安全收尾时，请等待处理完成。',
      buttons: ['继续操作', '停止并回滚'], defaultId: 0, cancelId: 0,
    }).then((result) => {
      if (result.response === 1 && classification.isRunning) classification.requestStop();
    }).catch(() => undefined).finally(() => { confirmationOpen = false; });
  });
}

function createWindow(importService: ImportService, classification: ClassificationService): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#202122',
    title: '摄影素材管理',
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Keep the native menu accelerators without reserving a visible menu row.
  if (process.platform !== 'darwin') mainWindow.setMenuBarVisibility(false);
  installWindowRecovery(mainWindow);
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) clearViewerResources();
  });
  mainWindow.webContents.on('render-process-gone', () => clearViewerResources());
  installImportCloseGuard(mainWindow, importService);
  installClassificationCloseGuard(mainWindow, classification);

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  mainWindow.on('closed', () => {
    clearViewerResources();
    mainWindow = null;
  });
}

if (primaryInstance) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    installViewerPermissions(session.defaultSession, () => mainWindow);

    const storageDirectory = app.getPath('userData');
    const fileOperationLock = new FileOperationLock({
      classification: () => classificationService.assertNoPendingRecovery(),
      importer: () => importService.assertNoPendingRecovery(),
    });
    registerWindowUnloadGuard(fileOperationLock);
    registerVideoPlayback(() => mainWindow, videoPlayback);
    registerOriginalImage(() => mainWindow, originalImages);
    registerTimelapseAudit(() => mainWindow, timelapseAudit);
    const thumbnailQueue = createThumbnailQueue(
      Math.max(2, Math.min(8, os.cpus().length - 1)),
    );
    const thumbnailCache = createThumbnailCache(
      path.join(storageDirectory, 'thumbnail-cache'),
    );
    const taskReports = new TaskReportStore(storageDirectory, fileOperationLock);
    const importService = new ImportService(storageDirectory, fileOperationLock, undefined, taskReports);
    const classificationService = new ClassificationService(storageDirectory, fileOperationLock, taskReports);
    const preferences = new PreferencesStore(storageDirectory);
    const reconcile = new ReconcileService(fileOperationLock, undefined, taskReports);
    const duplicates = new DuplicateService(fileOperationLock, taskReports);
    const browserTrash = new BrowserTrashService(fileOperationLock, taskReports, {
      preferences: () => preferences.get(), undoImpact: paths => classificationService.getUndoImpact(paths),
      beforeRemove: paths => { originalImages.revokePaths(paths); videoPlayback.revokePaths(paths); },
      removed: () => { classificationService.clearPreparedPlans(); reconcile.clearPreparedPlans(); duplicates.invalidate(); importService.invalidatePlan(); },
    });
    registerIpcHandlers(
      () => mainWindow,
      {
        preferences,
        classification: classificationService,
        importer: importService,
        reconcile, duplicates, browserTrash,
        thumbnail: createThumbnailService({ cache: thumbnailCache, queue: thumbnailQueue }),
        thumbnailCache,
        taskReports,
        metadata,
      },
    );
    createWindow(importService, classificationService);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(importService, classificationService);
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
