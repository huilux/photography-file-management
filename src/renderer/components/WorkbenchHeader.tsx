import { useEffect, useState } from 'react';
import {
  Files, FolderDown, FolderInput, Images, Keyboard, Moon,
  PanelsTopLeft, Settings, ShieldCheck, Sun,
} from 'lucide-react';
import appIcon from '../../../assets/icon.svg';
import type { AppTheme, WorkspaceId } from '../../shared/contracts';
import { useKeyboardMode } from '../lib/keyboard-mode';
import { modifiedShortcut } from '../lib/preview-shortcuts';
import { SettingsKeyboardGuide } from './SettingsKeyboardGuide';
import { IconButton } from './Ui';
import { ViewerDialog } from './ViewerDialog';

// Display order is also the established Alt+1 … Alt+6 mapping.
const workspaces = [
  { id: 'reconcile', label: '目录对账', icon: PanelsTopLeft, hint: '按文件名配对，检查差异和冲突', safety: '选择删除方式后确认' },
  { id: 'browser', label: '素材浏览', icon: Images, hint: '浏览、对比照片，检查拍摄参数', safety: '本地浏览与清理' },
  { id: 'import', label: '素材导入', icon: FolderDown, hint: '从已挂载的设备或文件夹复制素材', safety: '来源只读，确认后复制到电脑' },
  { id: 'classify', label: '导入归类', icon: FolderInput, hint: '按用途和后缀整理本地素材', safety: '确认后移动文件' },
  { id: 'duplicates', label: '重复文件扫描', icon: Files, hint: '查找字节内容相同的文件', safety: '确认后移入回收站' },
  { id: 'settings', label: '设置', icon: Settings, hint: '规则、键位、缓存、诊断和任务报告', safety: '本地设置与任务报告' },
] as const;

type Props = {
  workspace: WorkspaceId;
  theme: AppTheme;
  locked: boolean;
  onNavigate: (id: WorkspaceId) => void;
  onToggleTheme: () => void;
};

export function WorkbenchHeader({ workspace, theme, locked, onNavigate, onToggleTheme }: Props) {
  const current = workspaces.find(item => item.id === workspace) ?? workspaces[0];
  const keyboardMode = useKeyboardMode();
  const [showKeys, setShowKeys] = useState(false);

  useEffect(() => {
    if (locked) return;
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || event.isComposing || event.repeat
        || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === 'F1' && !modifiedShortcut(event)) {
        event.preventDefault();
        setShowKeys(true);
        return;
      }
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      const target = workspaces[Number(event.key) - 1];
      if (!target) return;
      event.preventDefault();
      onNavigate(target.id);
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [locked, onNavigate]);

  return (
    <>
      <header className="sidebar workspace-heading">
        <div className="brand" title="摄影素材台 · 素材保留在本机">
          <img src={appIcon} alt="" width={23} height={23} draggable={false} />
          <strong>摄影素材台</strong>
        </div>
        <h1 className="visually-hidden">{current.label}</h1>
        <nav className="sidebar__nav" aria-label="主要工作区">
          {workspaces.map(({ id, label, hint, icon: Icon }, index) => (
            <button key={id} className="nav-item" disabled={locked}
              onClick={() => onNavigate(id)}
              title={`${label} · ${hint} (Alt+${index + 1})`}
              aria-current={id === workspace ? 'page' : undefined}
              aria-keyshortcuts={`Alt+${index + 1}`}>
              <Icon size={17} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <div className={`workspace-heading__safety ${locked ? 'is-busy' : ''}`} title={current.safety}>
          <ShieldCheck size={15} aria-hidden="true" />
          <span>{locked ? '文件操作中 · 暂停切换' : current.safety}</span>
        </div>
        <div className="workbench-utilities">
          <IconButton className="shortcuts-toggle" label="快捷键速查" title="快捷键速查 (F1)" aria-keyshortcuts="F1"
            aria-haspopup="dialog" disabled={locked} onClick={() => setShowKeys(true)}>
            <Keyboard size={18} /><span aria-hidden="true">F1</span>
          </IconButton>
          <IconButton label="切换主题" className="theme-toggle" disabled={locked}
            onClick={onToggleTheme} title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </IconButton>
        </div>
      </header>
      {showKeys && (
        <ViewerDialog title="快捷键速查" className="shortcut-dialog" onClose={() => setShowKeys(false)}
          toolbar={<span>当前键位 · {keyboardMode === 'vim' ? 'Vim' : '标准'}</span>}>
          <div className="shortcut-dialog__body" tabIndex={0} role="region" aria-label="快捷键列表">
            <h2>切换工作区</h2>
            <ul>{workspaces.map(({ id, label }, index) => (
              <li key={id}>{label}<kbd>Alt+{index + 1}</kbd></li>
            ))}</ul>
            <SettingsKeyboardGuide />
          </div>
        </ViewerDialog>
      )}
    </>
  );
}
