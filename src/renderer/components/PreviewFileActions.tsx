import { AppWindow, Check, Copy, FolderSearch, MoreHorizontal, SquareArrowOutUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/format';

export function PreviewFileActions({
  path,
  onError,
  onChooseApplication,
}: {
  path: string;
  onError: (message: string) => void;
  onChooseApplication: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setCopiedPath('');
    setOpen(false);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.repeat) {
        const modal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1);
        if (modal && !modal.contains(rootRef.current)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="compare-preview__actions preview-actions-wrap"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        event.stopPropagation();
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setOpen(true);
        requestAnimationFrame(() => {
          const items = [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
          if (!items.length) return;
          const index = items.findIndex(item => item === document.activeElement);
          items[index < 0 ? (direction > 0 ? 0 : items.length - 1) : (index + direction + items.length) % items.length]?.focus();
        });
      }}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-button"
        aria-label="更多操作"
        title="更多文件操作"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open ? (
        <div className="preview-actions-menu" role="menu" aria-label="文件操作">
          <button
            type="button"
            role="menuitem"
            aria-label="在文件管理器中显示"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
              onError('');
              void window.photography.showInFolder(path).catch((error) => onError(`无法定位文件：${errorMessage(error)}`));
            }}
          >
            <FolderSearch size={15} aria-hidden="true" />
            <span>在文件管理器中显示</span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label={copiedPath === path ? '已复制路径' : '复制路径'}
            onClick={() => {
              onError('');
              setCopiedPath('');
              void window.photography.copyPath(path)
                .then(() => setCopiedPath(path))
                .catch((error) => onError(`复制路径失败：${errorMessage(error)}`));
            }}
          >
            {copiedPath === path ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copiedPath === path ? '已复制路径' : '复制路径'}</span>
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            aria-label="用默认应用打开"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
              onError('');
              void window.photography.openPath(path).then((error) => {
                if (error) onError(error);
              }).catch((error) => onError(errorMessage(error)));
            }}
          >
            <SquareArrowOutUpRight size={15} aria-hidden="true" />
            <span>用默认应用打开</span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label="选择打开应用"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
              onChooseApplication();
            }}
          >
            <AppWindow size={15} aria-hidden="true" />
            <span>选择打开应用…</span>
          </button>
        </div>
      ) : null}
      <span className="visually-hidden" role="status">{copiedPath === path ? '文件路径已复制' : ''}</span>
    </div>
  );
}
