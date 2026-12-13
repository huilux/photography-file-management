import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconButton, Notice } from './Ui';

export function WindowOperationNotice() {
  const [host, setHost] = useState<Element | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = window.photography.onWindowUnloadBlocked(() => {
      // A write confirmation may have made the entire application root inert.
      setHost([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) ?? document.body);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setHost(null), 8_000);
    });
    return () => { unsubscribe(); window.clearTimeout(timer.current); };
  }, []);
  if (!host) return null;
  return createPortal(<div className="window-operation-notice" role="alert">
    <Notice tone="warning" title="已保留当前任务页面">本次窗口刷新或关闭已取消。文件操作完成或停止后可以再试。</Notice>
    <IconButton label="关闭窗口操作提示" onClick={() => setHost(null)}><X size={16} /></IconButton>
  </div>, host);
}
