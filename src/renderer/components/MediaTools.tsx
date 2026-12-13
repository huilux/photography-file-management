import { Image as ImageIcon, LayoutGrid, List, Maximize, Minimize, PanelLeft, PanelRight } from 'lucide-react';
import { useEffect } from 'react';
import { useKeyboardMode, useNavigationKey } from '../lib/keyboard-mode';
import { modifiedShortcut, ownsPreviewKeys } from '../lib/preview-shortcuts';
import type { useBrowserPanels } from '../lib/use-browser-panels';
import { IconButton } from './Ui';

export type MediaView = 'grid' | 'single' | 'list';
type Panels = ReturnType<typeof useBrowserPanels>;
const labels = {
  entry: ['目录预览面板', '文件夹栏', 'entry-folders', 'entry-task'],
  browse: ['浏览面板', '文件夹栏', 'browser-folder-rail', 'browser-inspector'],
  import: ['导入面板', '文件夹', 'import-folder-tree', 'import-inspector'],
  classify: ['归类面板', '目录', 'classification-source-folders', 'classification-inspector'],
};

export function MediaPanelTools({ panels, workspace }: { panels: Panels; workspace: keyof typeof labels }) {
  const { showFolders, setShowFolders, showInspector, setShowInspector, togglePanels } = panels;
  const [label, folders, treeId, inspectorId] = labels[workspace];
  const left = (showFolders ? '收起' : '展开') + folders;
  const right = (showInspector ? '收起' : '展开') + (workspace === 'entry' ? '任务面板' : '检查器');
  const hidden = !showFolders && !showInspector;
  const both = hidden ? '还原面板' : '隐藏两侧面板';
  return <div className="browser-panel-tools" role="group" aria-label={label}>
    <IconButton label={left} aria-expanded={showFolders} aria-controls={treeId} onClick={() => setShowFolders(value => !value)}>
      <PanelLeft size={17} /><span className="visually-hidden">{left}</span>
    </IconButton>
    <IconButton label={right} aria-expanded={showInspector} aria-pressed={workspace === 'browse' ? showInspector : undefined}
      aria-controls={showInspector ? inspectorId : undefined} onClick={() => setShowInspector(value => !value)}>
      <PanelRight size={17} /><span className="visually-hidden">{right}</span>
    </IconButton>
    <IconButton label={both} aria-keyshortcuts="F9" title={both + ' (F9)'} onClick={togglePanels}>
      {hidden ? <Minimize size={16} /> : <Maximize size={16} />}
    </IconButton>
  </div>;
}

interface ViewProps {
  label: string;
  mode: MediaView;
  onChange: (mode: MediaView) => void;
  singleDisabled?: boolean;
}

export function MediaViewSwitch(props: ViewProps) {
  const keyboard = useKeyboardMode();
  return <div className="browser-view-mode" role="group" aria-label={props.label}>
    {([['grid', '网格视图', LayoutGrid, 'G'], ['single', '单图视图', ImageIcon, 'E'], ['list', '列表视图', List, '']] as const)
      .map(([value, label, Icon, key]) => {
        const disabled = value === 'single' && props.singleDisabled;
        return <button key={value} type="button" aria-label={label} aria-pressed={props.mode === value} disabled={disabled}
          title={disabled ? '结束挑选后可切换单图' : keyboard === 'standard' && key ? label + ' (' + key + ')' : label}
          onClick={() => props.onChange(value)}>
          <Icon size={15} aria-hidden="true" /><span>{label.slice(0, 2)}</span>
        </button>;
      })}
  </div>;
}

export function ThumbnailSize({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return <label className="thumbnail-size">
    <span>缩略图</span>
    <input type="range" aria-label="缩略图大小" min="132" max="260" value={value}
      onChange={event => onChange(Number(event.target.value))} />
  </label>;
}

/** Arrow keys move focus between folder names. Only Enter or a click
 * changes the displayed folder, and only its checkbox changes the scope. */
export function useFolderNavigation() {
  const navigationKey = useNavigationKey();
  return (event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.hasAttribute('data-folder-open')) return;
    const key = navigationKey(event);
    if (!key || !['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const current = target.closest('li')!;
    const toggle = current.querySelector<HTMLButtonElement>(':scope > div > .source-folder-toggle');
    const expanded = toggle?.getAttribute('aria-expanded') === 'true';
    if (key === 'ArrowRight') {
      if (expanded) current.querySelector<HTMLButtonElement>(':scope > ul [data-folder-open]')?.focus();
      else toggle?.click();
    } else if (key === 'ArrowLeft') {
      if (expanded) toggle?.click();
      else current.parentElement?.closest('li')?.querySelector<HTMLButtonElement>('[data-folder-open]')?.focus();
    } else {
      const names = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-folder-open]')]
        .filter(button => !button.closest('[hidden]'));
      const index = key === 'Home' ? 0 : key === 'End' ? names.length - 1 : names.indexOf(target) + (key === 'ArrowUp' ? -1 : 1);
      names[index]?.focus();
    }
  };
}

/** Shortcuts for read-only selection surfaces. Browsing also owns search,
 * comparison and trash shortcuts, so it keeps its own key handler. */
export function useSelectionShortcuts(active: boolean, panels: Panels, setMode: (next: MediaView) => void) {
  const keyboard = useKeyboardMode();
  const { layoutRef, togglePanels } = panels;
  useEffect(() => {
    if (!active) return;
    function onKey(event: KeyboardEvent) {
      if (modifiedShortcut(event) || event.repeat || event.shiftKey || document.querySelector('[aria-modal=true]')) return;
      const marker = event.target instanceof HTMLInputElement && event.target.matches('.thumbnail-check input');
      if (!marker && ownsPreviewKeys(event.target)) return;
      if (event.key === 'F9') {
        event.preventDefault();
        togglePanels();
        if (event.target instanceof Element && event.target.closest('.folder-rail, .media-inspector, [role="separator"]')) {
          const layout = layoutRef.current;
          const focus = layout?.querySelector<HTMLElement>('.browser-single-view, .media-card.is-selected')
            ?? layout?.querySelector<HTMLElement>('.media-grid') ?? layout;
          focus?.focus({ preventScroll: true });
        }
        return;
      }
      if (keyboard !== 'standard') return;
      const key = event.key.toLowerCase();
      if (key !== 'e' && key !== 'g') return;
      event.preventDefault();
      setMode(key === 'e' ? 'single' : 'grid');
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyboard, active, layoutRef, togglePanels, setMode]);
}
