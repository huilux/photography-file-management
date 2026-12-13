import { ArrowLeft, Folder, FolderOpen, FolderTree, HardDrive, Home, Images, Server, ShieldCheck } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { AppPreferences } from '../../../shared/contracts';
import { useBrowserPanels } from '../../lib/use-browser-panels';
import { modifiedShortcut, ownsPreviewKeys } from '../../lib/preview-shortcuts';
import { BrowserDirectoryTree } from '../BrowserDirectoryTree';
import { BrowserPanelDivider } from '../BrowserPanelDivider';
import { MediaPanelTools } from '../MediaTools';
import { PathDetails } from '../PathDetails';
import { Button, IconButton } from '../Ui';
import { DirectoryLoupe } from './DirectoryLoupe';
import { folderName, withinDirectory } from '../../lib/directory-request';
import { useDirectoryPreview, type DirectoryPreview, type FolderTarget } from './use-directory-preview';

const placeIcons = { home: Home, pictures: Images, filesystem: HardDrive, mounts: Server };

function FolderRail({ preview, targets, preferences, includeHidden }: {
  preview: DirectoryPreview;
  targets: FolderTarget[];
  preferences: AppPreferences;
  includeHidden: boolean;
}) {
  const { root, path, open, listing, places, opened, choosing } = preview;
  const marks = new Map<string, string>();
  for (const target of targets) {
    if (target.path) marks.set(target.path, [marks.get(target.path), target.mark].filter(Boolean).join(' / '));
  }
  const shortcuts = new Set([...marks.keys(), ...opened, preferences.browser.currentDirectory, preferences.browser.root]);
  const others = [...shortcuts].filter((item): item is string => Boolean(item && !(root && withinDirectory(item, root))
    && !places.some(place => place.path === item)));
  const location = (directory: string, name: string, Icon = Folder) => (
    <button key={directory} type="button" className="entry-place" title={directory}
      aria-label={`预览位置 ${directory}`} aria-current={directory === path ? 'location' : undefined}
      onClick={() => open(directory)}>
      <Icon size={16} /><span className="end-ellipsis"><bdi dir="ltr">{name}</bdi></span>
      {marks.has(directory) && <span className="folder-mark">{marks.get(directory)}</span>}
    </button>
  );

  const available = places.filter(place => place.path !== root);
  const shortcutsView = <div className="entry-places">
    {others.length > 0 && <section aria-label="其他位置">
      <h3 className="entry-places-label">{root ? '其他位置' : '已选和最近打开'}</h3>
      {others.map(directory => location(directory, folderName(directory)))}
    </section>}
    {available.length > 0 && <section aria-label="可用位置">
      <h3 className="entry-places-label">可用位置</h3>
      {available.map(place => location(place.path, place.name, placeIcons[place.kind]))}
    </section>}
  </div>;
  return <div className="entry-folders" id="entry-folders">
    {root ? <BrowserDirectoryTree root={root} listing={listing ?? null}
      sidecarExtensions={preferences.sidecarExtensions} onNavigate={open}
      picker={{ includeHidden, marks, places: shortcutsView }} />
      : <><h2 className="entry-heading">文件夹</h2>{shortcutsView}</>}
    {root && <Button className="entry-open" tone="quiet" disabled={choosing} onClick={() => void preview.pick()}>
      <FolderOpen size={16}/>打开其他目录
    </Button>}
  </div>;
}

type Slot = ReactNode | ((directory?: string) => ReactNode);

interface WorkbenchProps {
  preferences: AppPreferences;
  title: string;
  description: string;
  targets?: FolderTarget[];
  initialDirectory?: string;
  includeHidden?: boolean;
  active?: boolean;
  tools?: ReactNode;
  children: Slot;
  footer: Slot;
  className?: string;
}

/** Keep scope controls mounted in place during scans and on the results page.
 * This preserves extension observations and their original cancellation scope. */
export function FolderWorkbench({
  preferences, title, description, active = true, targets = [], includeHidden = false,
  tools, children, footer, className = '', initialDirectory,
}: WorkbenchProps) {
  const preview = useDirectoryPreview(active, targets, preferences.sidecarExtensions, includeHidden, initialDirectory);
  const panels = useBrowserPanels(preview.root, active, { inspectorWidth: 328 });
  const { layoutRef, tree, inspector, showFolders, showInspector, togglePanels } = panels;
  const current = preview.listing?.directory;

  useEffect(() => {
    if (!active) return;
    function toggle(event: KeyboardEvent) {
      if (event.key !== 'F9' || event.repeat || event.shiftKey || modifiedShortcut(event)
        || ownsPreviewKeys(event.target) || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      if (event.target instanceof Element && event.target.closest('.entry-folders, .entry-task, [role="separator"]')) {
        const layout = layoutRef.current;
        (layout?.querySelector<HTMLElement>('.entry-loupe, .entry-placeholder .button')
          ?? layout?.querySelector<HTMLElement>('.entry-location button'))?.focus({ preventScroll: true });
      }
      togglePanels();
    }
    window.addEventListener('keydown', toggle);
    return () => window.removeEventListener('keydown', toggle);
  }, [active, layoutRef, togglePanels]);

  return <div ref={layoutRef} className={active ? `folder-workbench browser-layout ${className}` : 'entry-inactive'}
    style={active ? { '--browser-tree-width': `${tree.width}px`, '--browser-inspector-width': `${inspector.width}px` } as CSSProperties : undefined}
    data-folders={showFolders} data-task={showInspector}>
    {active && <FolderRail preview={preview} targets={targets} preferences={preferences} includeHidden={includeHidden}/>}
    {active && showFolders && <BrowserPanelDivider side="left" controls="entry-folders" {...tree} />}
    {active && <DirectoryLoupe preview={preview} targets={targets}
      description={description} panelTools={<MediaPanelTools workspace="entry" panels={panels}/>} />}
    {active && showInspector && <BrowserPanelDivider side="right" label="调整任务面板宽度" controls="entry-task" {...inspector} />}
    <div className="entry-task" id="entry-task">
      {active && <header className="entry-heading"><h2>{title}</h2>{tools}</header>}
      <div className={active ? 'entry-options' : 'entry-contents'}>
        {typeof children === 'function' ? children(current) : children}
      </div>
      {active && <footer className="entry-footer">
        {typeof footer === 'function' ? footer(current) : footer}
      </footer>}
    </div>
  </div>;
}

/** Hide the current workbench, keeping its tree expansion, grid and edits
 * intact until the photographer explicitly selects a replacement. */
export function useFolderSwitcher() {
  const [visible, setVisible] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!visible && opener.current) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || modifiedShortcut(event) || event.repeat || ownsPreviewKeys(event.target)
        || document.querySelector('[aria-modal="true"],.path-details-popover')) return;
      event.preventDefault();
      setVisible(false);
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [visible]);
  return {
    visible, close: () => setVisible(false),
    button: <IconButton className="folder-switch" label="打开目录导航" title="预览目录后再更换" onClick={event => {
      opener.current = event.currentTarget;
      event.currentTarget.closest('.workspace')?.querySelectorAll('video').forEach(video => video.pause());
      setVisible(true);
    }}><FolderTree size={16}/></IconButton>,
  };
}

/** Direct native selection remains a one-step path into a single-root task. */
export function SingleFolderStart({ preferences, title, description, hint, label, action, choose, enter, children,
  className, busy, retry, includeHidden = false, initialDirectory, onBack }: {
  preferences: AppPreferences;
  title: string;
  description: string;
  hint: string;
  label: string;
  action: string;
  choose: () => void;
  enter: (directory: string) => void;
  children: ReactNode;
  className?: string;
  busy?: boolean;
  retry?: ReactNode;
  includeHidden?: boolean;
  initialDirectory?: string;
  onBack?: () => void;
}) {
  return <FolderWorkbench preferences={preferences} title={title} description={description}
    includeHidden={includeHidden} className={className} initialDirectory={initialDirectory}
    tools={onBack && <Button autoFocus tone="quiet" onClick={onBack} title="返回原工作区 (Esc)"><ArrowLeft size={15}/>返回</Button>}
    footer={path => <>
      <span className="entry-hint"><ShieldCheck size={16}/>{hint}</span>
      {path && <Button tone="primary" disabled={busy} onClick={() => enter(path)}><FolderOpen size={16}/>{action}</Button>}
    </>}>
    {path => <>
      <section className="entry-direct">
        {path && <><strong className="end-ellipsis" title={path}><bdi dir="ltr">{folderName(path)}</bdi></strong>
          <PathDetails label="候选目录" path={path} /></>}
        <Button tone="quiet" className={path ? '' : 'entry-direct-pick'} disabled={busy} onClick={choose}>
          <FolderOpen size={16} />{label}
        </Button>
        {retry}
      </section>
      {children}
    </>}
  </FolderWorkbench>;
}
