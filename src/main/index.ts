import path from 'node:path';
import os from 'node:os';
import { app, BrowserWindow, dialog, session } from 'electron';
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

app.enableSandbox();

let mainWindow: BrowserWindow | null = null;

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

function createWindow(importService: ImportService): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#010102',
    title: '摄影素材管理',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  installImportCloseGuard(mainWindow, importService);

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  const storageDirectory = app.getPath('userData');
  const fileOperationLock = new FileOperationLock();
  const thumbnailQueue = createThumbnailQueue(
    Math.max(2, Math.min(8, os.cpus().length - 1)),
  );
  const thumbnailCache = createThumbnailCache(
    path.join(storageDirectory, 'thumbnail-cache'),
  );
  const importService = new ImportService(storageDirectory, fileOperationLock);
  registerIpcHandlers(
    () => mainWindow,
    {
      preferences: new PreferencesStore(storageDirectory),
      classification: new ClassificationService(storageDirectory, fileOperationLock),
      importer: importService,
      reconcile: new ReconcileService(fileOperationLock),
      duplicates: new DuplicateService(fileOperationLock),
      thumbnail: createThumbnailService({ cache: thumbnailCache, queue: thumbnailQueue }),
    },
  );
  createWindow(importService);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(importService);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
