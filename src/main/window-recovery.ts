import { dialog, type BrowserWindow } from 'electron';

const RETRY_DELAY = 260;
const RETRY_WINDOW = 30_000;

/** A new renderer goes through the ordinary startup gates. Never replay an IPC write. */
export function installWindowRecovery(window: BrowserWindow) {
  const contents = window.webContents;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastReload = -Infinity;
  let generation = 0;
  const invalidate = () => {
    ++generation;
    clearTimeout(retry);
  };
  window.once('closed', invalidate);
  contents.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
    if (mainFrame && !sameDocument) invalidate();
  });
  contents.on('console-message', ({ message }) => {
    // Only forward bounded diagnostics emitted by our UI. No clipboard contents,
    // file paths, or raw exception messages are sent to the main process log.
    if (/^\[photo-ui\] (render|error|rejection) [\w.-]{1,72} [\w.-]{1,72} \d{1,8}:\d{1,8}$/.test(message)) {
      console.error(new Date().toISOString(), message);
    }
  });
  contents.on('render-process-gone', (_event, { reason, exitCode }) => {
    invalidate();
    if (reason === 'clean-exit') return;
    console.error(new Date().toISOString(), '[photo-ui] renderer exited', reason, exitCode);
    const current = generation;
    const live = () => current === generation && !window.isDestroyed() && !contents.isDestroyed();
    const reload = () => {
      if (!live()) return;
      lastReload = Date.now();
      contents.reload();
    };
    // A user-initiated reload or a window close always supersedes our retry.
    retry = setTimeout(() => {
      if (!live()) return;
      if (Date.now() - lastReload >= RETRY_WINDOW) {
        reload();
        return;
      }
      void dialog.showMessageBox(window, {
        type: 'warning', title: '界面恢复', message: '工作区连续意外退出',
        detail: '已暂停自动重试。重新载入会检查正在运行的任务和恢复记录，不会重复执行文件操作。',
        buttons: ['重新载入', '暂不重试'], defaultId: 0, cancelId: 1,
      }).then(({ response }) => { if (response === 0) reload(); }).catch(() => undefined);
    }, RETRY_DELAY);
  });
}
