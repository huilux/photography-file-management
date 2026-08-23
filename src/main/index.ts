import path from 'node:path';
import os from 'node:os';
import { app, BrowserWindow, session } from 'electron';
import { registerIpcHandlers } from './ipc';
import { ClassificationService } from './services/classification';
import { FileOperationLock } from './services/file-operation-lock';
import { ImportService } from './services/import-service';
import { PreferencesStore } from './services/preferences';
import { createThumbnailCache } from './services/thumbnail-cache';
import { createThumbnailQueue } from './services/thumbnail-queue';
import { createThumbnailService } from './services/thumbnail';

app.enableSandbox();

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#101418',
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
  registerIpcHandlers(
    () => mainWindow,
    {
      preferences: new PreferencesStore(storageDirectory),
      classification: new ClassificationService(storageDirectory, fileOperationLock),
      importer: new ImportService(storageDirectory, fileOperationLock),
      thumbnail: createThumbnailService({ cache: thumbnailCache, queue: thumbnailQueue }),
    },
  );
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
