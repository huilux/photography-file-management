import { ArrowDown, ArrowUp, ChevronRight, FolderOpen, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { TimeLapseGroup } from '../../../shared/contracts';
import type { PurposeEditorDraft } from '../ClassificationPurposeEditor';
import { Button, IconButton, Notice } from '../Ui';

interface Props {
  form: PurposeEditorDraft;
  target: string;
  scope: string;
  error: string;
  allowed: boolean;
  root: string;
  onChange: (next: Partial<PurposeEditorDraft>) => void;
  onLayout: (next: TimeLapseGroup['layout']) => void;
  onMoveSource: (index: number, amount: number) => void;
  onSave: () => void;
  onCancel: () => void;
  onMinimize: (restoreFocus: boolean) => void;
}

/** An editor for the current draft. The navigation and underlying selection
 * remain usable, and leaving the workspace does not commit any assignments. */
export function GroupPopover({ children, title, scope, onClose, closeLabel }: {
  children: ReactNode;
  title: string;
  scope?: string;
  onClose: (restoreFocus: boolean) => void;
  closeLabel: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const control = event.target;
      if (!(control instanceof Element) || box.current?.contains(control)
        || control.closest('.group-browser,.group-pending,.theme-toggle,.path-details-popover,[aria-modal=true]')) return;
      onClose(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [onClose]);

  return <div ref={box} className="group-popover" role="dialog" aria-label={title} aria-modal="false"
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'Escape' || event.target instanceof HTMLOptionElement) return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }}>
    <header>
      <h3>{title}</h3>
      {scope && <span className="group-recipient end-ellipsis" title={scope}><bdi dir="ltr">{scope}</bdi></span>}
      <IconButton label={closeLabel} onClick={() => onClose(true)}><X size={16} /></IconButton>
    </header>
    {children}
  </div>;
}

export function TimeLapseEditor({
  form, target, scope, error, allowed, root, onChange, onLayout, onMoveSource, onSave, onCancel, onMinimize,
}: Props) {
  const { editingGroup, name, splitFormats, sequenceNaming, layout, sourceOrder } = form;
  const [expanded, setExpanded] = useState(sequenceNaming);
  const input = useRef<HTMLInputElement>(null);
  const options = useRef<HTMLDetailsElement>(null);
  const output = target + '/' + (name.trim() || '组名');
  useLayoutEffect(() => {
    if (error) input.current?.focus();
  }, [error]);
  useLayoutEffect(() => {
    // When the disclosure makes the sheet taller than a zoomed window,
    // bring the new fields into view without moving the grid underneath.
    if (expanded) options.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, sequenceNaming]);
  const preserve = layout === 'preserve';
  const structure = preserve ? '保留子目录' : '合并目录';
  const naming = sequenceNaming ? '连续编号' : '保留原名';

  return <GroupPopover title={editingGroup ? '编辑延时组' : '新建延时组'} scope={editingGroup ? undefined : scope}
    closeLabel="收起延时设置" onClose={onMinimize}>
    <div className="group-editor-body">
      <label className="group-name">
        <span>组名</span>
        <input ref={input} aria-label="延时拍摄名称" aria-invalid={Boolean(error)} value={name}
          autoFocus placeholder="例如“湖畔日出”" onChange={event => onChange({ name: event.target.value })}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.repeat || event.defaultPrevented
              || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
            event.preventDefault();
            if (editingGroup || allowed) onSave();
          }} />
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="group-path">
        <FolderOpen size={16} aria-hidden="true" />
        <code title={output}>{output}</code>
      </div>
      <details ref={options} className="group-options" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>
          <ChevronRight size={15} />
          <strong>存放与命名</strong>
          <span>{structure} · {naming}</span>
        </summary>
        <div>
          <label className="group-option">
            <span>文件夹</span>
            <select aria-label="延时组内结构" value={layout} onChange={event => onLayout(event.target.value as TimeLapseGroup['layout'])}>
              <option value="preserve" disabled={sequenceNaming}>保留子目录</option>
              <option value="flat">合并到组目录</option>
            </select>
          </label>
          <div className="group-toggles">
            <label className="group-toggle">
              <input type="checkbox" checked={splitFormats} onChange={event => onChange({ splitFormats: event.target.checked })} />
              分开存放 JPG 和 RAW
            </label>
            <label className="group-toggle">
              <input type="checkbox" aria-label="连续编号用于视频" checked={sequenceNaming} onChange={event => {
                const enabled = event.target.checked;
                onChange(enabled ? { sequenceNaming: true, layout: 'flat' } : { sequenceNaming: false });
              }} />
              给照片连续编号
            </label>
          </div>
          {sequenceNaming && <p className="group-rename-note">
            将合并目录并改名，各格式分别从 <code>frame_000001</code> 开始。
          </p>}
          {sequenceNaming && editingGroup && sourceOrder.length > 0 && <section className="timelapse-source-order">
            <strong>编号顺序</strong>
            {sourceOrder.map((folder, index) => <div key={folder}>
              <code title={folder}>{folder.slice(root.length + 1) || '素材目录第一层'}</code>
              <IconButton label="上移" disabled={index === 0} onClick={() => onMoveSource(index, -1)}><ArrowUp size={15} /><span className="visually-hidden">上移</span></IconButton>
              <IconButton label="下移" disabled={index === sourceOrder.length - 1} onClick={() => onMoveSource(index, 1)}><ArrowDown size={15} /><span className="visually-hidden">下移</span></IconButton>
            </div>)}
          </section>}
        </div>
      </details>
    </div>
    <footer>
      <small>同名文件不会被覆盖</small>
      <Button tone="quiet" aria-label="取消编辑延时组" onClick={onCancel}>取消</Button>
      <Button tone="primary" disabled={!editingGroup && !allowed} onClick={onSave}>
        {editingGroup ? '保存组设置' : '创建并加入'}
      </Button>
    </footer>
  </GroupPopover>;
}
