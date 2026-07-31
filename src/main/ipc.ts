import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import path from 'node:path';
import { z } from 'zod';
import { IPC } from '../shared/ipc-channels';
import type { PreferencesPatch } from '../shared/contracts';
import { listDirectory } from './services/browser';
import { ClassificationService } from './services/classification';
import { scanDuplicates } from './services/duplicates';
import { detectExtensions } from './services/scan';
import { getMediaMetadata } from './services/metadata';
import { PreferencesStore } from './services/preferences';
import { reconcileDirectories } from './services/reconcile';
import { createThumbnailCache } from './services/thumbnail-cache';
import { createThumbnailQueue } from './services/thumbnail-queue';
import { createThumbnailService, type ThumbnailService } from './services/thumbnail';
import {
  browserListSchema,
  classificationPlanRequestSchema,
  detectExtensionsSchema,
  directoryChoiceSchema,
  duplicateScanSchema,
  metadataRequestSchema,
  parseOrThrow,
  preferencesPatchSchema,
  reconcileRequestSchema,
  systemPathSchema,
  thumbnailRequestSchema,
} from './validation';

export interface IpcServices {
  preferences: PreferencesStore;
  classification: ClassificationService;
}

// TODO(task-6): wire createThumbnailService through IpcServices properly.
let thumbnailService: ThumbnailService | null = null;
function getThumbnailService(): ThumbnailService {
  if (!thumbnailService) {
    thumbnailService = createThumbnailService({
      cache: createThumbnailCache(path.join(app.getPath('userData'), 'thumbnails')),
      queue: createThumbnailQueue(2),
    });
  }
  return thumbnailService;
}

export function registerIpcHandlers(
  getWindow: () => BrowserWindow | null,
  services: IpcServices,
): void {
  services.classification.setProgressListener((progress) => {
    const window = getWindow();
    if (window && !window.isDestroyed()) {
      window.webContents.send(IPC.classificationProgress, progress);
    }
  });

  ipcMain.handle(IPC.preferencesGet, async () => services.preferences.get());
  ipcMain.handle(IPC.preferencesUpdate, async (_event, raw: unknown) => {
    const patch = parseOrThrow(preferencesPatchSchema, raw) as PreferencesPatch;
    if (patch.sidecarExtensions) {
      services.classification.clearPreparedPlans();
    }
    return services.preferences.update(patch);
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

  ipcMain.handle(IPC.reconcileRun, async (_event, raw: unknown) =>
    reconcileDirectories(parseOrThrow(reconcileRequestSchema, raw)),
  );
  ipcMain.handle(IPC.browserList, async (_event, raw: unknown) => {
    const request = parseOrThrow(browserListSchema, raw);
    return listDirectory(request.directory, request.sidecarExtensions);
  });
  ipcMain.handle(IPC.mediaThumbnail, async (_event, raw: unknown) => {
    const request = parseOrThrow(thumbnailRequestSchema, raw);
    return getThumbnailService().getThumbnail(request.path, request.size);
  });
  ipcMain.handle(IPC.mediaMetadata, async (_event, raw: unknown) => {
    const request = parseOrThrow(metadataRequestSchema, raw);
    return getMediaMetadata(request.path);
  });
  ipcMain.handle(IPC.extensionsDetect, async (_event, raw: unknown) =>
    detectExtensions(parseOrThrow(detectExtensionsSchema, raw)),
  );
  ipcMain.handle(IPC.duplicatesScan, async (_event, raw: unknown) =>
    scanDuplicates(parseOrThrow(duplicateScanSchema, raw)),
  );
  ipcMain.handle(IPC.classificationPlan, async (_event, raw: unknown) =>
    services.classification.createPlan(
      parseOrThrow(classificationPlanRequestSchema, raw),
    ),
  );
  ipcMain.handle(IPC.classificationExecute, async (_event, raw: unknown) =>
    services.classification.executePlan(parseOrThrow(z.string().uuid(), raw)),
  );
  ipcMain.handle(IPC.classificationStop, async () => {
    services.classification.requestStop();
  });
  ipcMain.handle(IPC.undoSummary, async () => services.classification.getUndoSummary());
  ipcMain.handle(IPC.undoExecute, async () => services.classification.undoLast());
  ipcMain.handle(IPC.undoDiscard, async () => services.classification.discardUndo());
  ipcMain.handle(IPC.recoverySummary, async () =>
    services.classification.getRecoverySummary(),
  );
  ipcMain.handle(IPC.recoveryRollback, async () =>
    services.classification.rollbackRecovery(),
  );
  ipcMain.handle(IPC.recoveryDiscard, async () =>
    services.classification.discardRecovery(),
  );

  ipcMain.handle(IPC.systemOpenPath, async (_event, raw: unknown) => {
    const request = parseOrThrow(systemPathSchema, raw);
    return shell.openPath(request.path);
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
