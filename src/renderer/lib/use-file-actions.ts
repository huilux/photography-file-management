import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from './format';

const errors = {
  copyPath: '复制路径失败',
  showInFolder: '无法定位文件',
  openPath: '无法打开文件',
};

/** External actions already dispatched cannot be undone. Only show feedback for
 * the latest operation in the current selection, even on a fast A→B→A return. */
export function useFileActions(scope: unknown, selection: unknown, onError?: (message: string) => void) {
  const [copiedPath, setCopiedPath] = useState('');
  const [actionError, setActionError] = useState('');
  const reportError = onError ?? setActionError;
  const generation = useRef(0);
  useLayoutEffect(() => {
    setCopiedPath('');
    reportError('');
    return () => { generation.current += 1; };
  }, [scope, selection, reportError]);

  useEffect(() => {
    if (!copiedPath) return;
    const timer = window.setTimeout(() => setCopiedPath(''), 4000);
    return () => window.clearTimeout(timer);
  }, [copiedPath]);

  const run = useCallback(async (action: keyof typeof errors, path: string) => {
    const request = ++generation.current;
    if (action === 'copyPath') setCopiedPath('');
    reportError('');
    try {
      const message = await window.photography[action](path);
      if (request !== generation.current) return;
      if (action === 'copyPath') setCopiedPath(path);
      else if (message) reportError(`${errors[action]}：${message}`);
    } catch (error) {
      if (request === generation.current) reportError(`${errors[action]}：${errorMessage(error)}`);
    }
  }, [reportError]);

  const copyPath = useCallback((path: string) => run('copyPath', path), [run]);
  const showInFolder = useCallback((path: string) => run('showInFolder', path), [run]);
  const openPath = useCallback((path: string) => run('openPath', path), [run]);
  return { copiedPath, actionError, copyPath, showInFolder, openPath };
}
