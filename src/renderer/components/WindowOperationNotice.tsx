import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton, Notice } from './Ui';

export function WindowOperationNotice() {
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = window.photography.onWindowUnloadBlocked(() => {
      setVisible(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setVisible(false), 8_000);
    });
    return () => { unsubscribe(); window.clearTimeout(timer.current); };
  }, []);
  if (!visible) return null;
  return <div className="window-operation-notice" role="alert">
    <Notice tone="warning" title="已保留当前任务页面">本次窗口刷新或关闭已取消。文件操作完成或停止后可以再试。</Notice>
    <IconButton label="关闭窗口操作提示" onClick={() => setVisible(false)}><X size={16} /></IconButton>
  </div>;
}
