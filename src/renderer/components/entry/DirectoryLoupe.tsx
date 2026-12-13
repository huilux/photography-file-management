import {
  AlertTriangle, ArrowUp, Check, ChevronLeft, ChevronRight, CornerDownRight,
  Folder, FolderOpen, FolderTree, ImageOff, Maximize2, Play, RefreshCw, X,
} from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BrowserFile, DirectoryListing } from '../../../shared/contracts';
import { useNavigationKey } from '../../lib/keyboard-mode';
import { descriptorMetadata } from '../../lib/metadata-file-info';
import { usePreviewFrame } from '../../lib/use-preview-frame';
import { ContinuousList } from '../ContinuousList';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { PathDetails } from '../PathDetails';
import { Thumbnail } from '../Thumbnail';
import { VirtualFilmstrip } from '../VirtualFilmstrip';
import { Button, IconButton, Notice, Spinner } from '../Ui';
import { folderName } from '../../lib/directory-request';
import type { DirectoryPreview, FolderTarget } from './use-directory-preview';

/** Read only the visible preview and the virtual filmstrip. Full metadata,
 * original pixels and playback remain in the existing full-window viewer. */
function MediaLoupe({ files, tools }: { files: BrowserFile[]; tools: ReactNode }) {
  const [cursor, setCursor] = useState('');
  const positions = useMemo(() => new Map(files.map((file, i) => [file.path, i])), [files]);
  const index = positions.get(cursor) ?? 0;
  const [dialog, setDialog] = useState(false);
  const keyFor = useNavigationKey();
  const surface = useRef<HTMLDivElement>(null);
  const item = files[index];
  const { frame, waiting, showProgress } = usePreviewFrame({
    file: item, metadata: descriptorMetadata(item), index,
  }, dialog ? null : 2048, files);
  const file = frame.file;

  function move(delta: number) {
    if (!dialog && document.activeElement?.closest('.entry-arrow, .entry-play, .entry-caption')) {
      surface.current?.focus({ preventScroll: true });
    }
    // Several key presses may arrive before React paints the next preview.
    setCursor(path => {
      const next = (positions.get(path) ?? 0) + delta;
      return files[Math.max(0, Math.min(files.length - 1, next))].path;
    });
  }
  function open() {
    if (!waiting) setDialog(true);
  }

  return <>
    <div className="entry-loupe" ref={surface} tabIndex={0} role="group" aria-label="目录中的素材预览"
      onKeyDown={event => {
        if (dialog || (event.shiftKey && event.key !== 'G')) return;
        const key = keyFor(event);
        if (key === 'ArrowLeft' || key === 'ArrowUp') move(-1);
        else if (key === 'ArrowRight' || key === 'ArrowDown') move(1);
        else if (key === 'Home') move(-files.length);
        else if (key === 'End') move(files.length);
        else if ((key === 'Enter' || key === ' ') && !event.repeat
          && event.target === surface.current) open();
        else return;
        event.preventDefault();
      }}>
      <div className="entry-canvas" aria-busy={waiting}
        onDoubleClick={event => { if (!(event.target as Element).closest('button')) open(); }}
        onClick={event => {
          if (event.target instanceof Element && !event.target.closest('button')) surface.current?.focus({ preventScroll: true });
        }}>
        <Thumbnail path={file.path} kind={file.kind} identity={file.identity} ctimeMs={file.ctimeMs}
          size={2048} alt={file.name} progressive retryable />
        {file.kind === 'video' && <IconButton className="entry-play" label="打开视频预览" disabled={waiting} onClick={open}>
          <Play size={22} />
        </IconButton>}
        {files.length > 1 && <>
          <IconButton label="上一张预览" className="entry-arrow previous" disabled={index === 0}
            onClick={() => move(-1)}><ChevronLeft size={21} /></IconButton>
          <IconButton label="下一张预览" className="entry-arrow next" disabled={index === files.length - 1}
            onClick={() => move(1)}><ChevronRight size={21} /></IconButton>
        </>}
      </div>
      <div className="entry-caption">
        <strong className="end-ellipsis" title={file.path}><bdi dir="ltr">{file.name}</bdi></strong>
        {file.kind === 'raw' && <span>RAW 内嵌预览</span>}
        <span className="entry-position" aria-live="polite">{showProgress ? '正在切换…' : `${frame.index + 1} / ${files.length}`}</span>
        <IconButton label="全窗口预览" disabled={waiting} onClick={open}><Maximize2 size={16} /></IconButton>
      </div>
      <VirtualFilmstrip files={files} index={index} onSelect={i => setCursor(files[i].path)} />
    </div>
    {tools}
    {dialog && <FilePreviewDialog file={item} index={index} total={files.length}
      onClose={() => setDialog(false)} onMove={move} />}
  </>;
}

function FolderContents({ listing, onOpen, tools }: {
  listing: DirectoryListing;
  onOpen: (directory: string) => void;
  tools: ReactNode;
}) {
  const files = useMemo(() => listing.files.filter(file =>
    file.kind === 'image' || file.kind === 'raw' || file.kind === 'video'), [listing]);
  if (files.length) return <MediaLoupe files={files} tools={tools} />;

  const folders = listing.directories;
  return <>
    <div className="entry-placeholder" tabIndex={-1}>
      {folders.length ? <FolderTree size={38} /> : <ImageOff size={34} />}
      <h2>本层没有可预览的照片或视频</h2>
      {folders.length > 0 && <span>可打开子目录查看，任务范围不会随之改变。</span>}
      {folders.length > 0 && <ContinuousList items={folders} itemKey={folder => folder.path}
        label="本层子目录" estimate={38} className="entry-children">
        {folder => <button type="button" title={folder.path} onClick={() => onOpen(folder.path)}>
          <Folder size={16}/><span className="end-ellipsis"><bdi dir="ltr">{folder.name}</bdi></span><ChevronRight size={15} />
        </button>}
      </ContinuousList>}
    </div>
    {tools}
  </>;
}

export function DirectoryLoupe({ preview, targets, description, panelTools }: {
  preview: DirectoryPreview;
  targets: FolderTarget[];
  description: string;
  panelTools: ReactNode;
}) {
  const { listing, path, open, refresh } = preview;
  const surface = useRef<HTMLElement>(null);
  const focusPreview = () => {
    const view = surface.current;
    (view?.querySelector<HTMLElement>('.entry-loupe, .entry-children button')
      ?? view?.querySelector<HTMLElement>('.entry-placeholder'))?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    // Native selection can remove the original Open button. Never take
    // focus away from the tree, the task form or a dialog still in use.
    if (listing && document.activeElement === document.body && !document.querySelector('[aria-modal=true]')) focusPreview();
  }, [listing]);
  const controls = listing && targets.length > 0 && <div className="entry-assign">
    <span>当前目录 <strong className="end-ellipsis" title={path}><bdi dir="ltr">{folderName(path)}</bdi></strong></span>
    {targets.map(target => {
      const assigned = target.path === path;
      return <Button key={target.label} tone={assigned ? 'quiet' : 'secondary'}
        title={assigned ? `当前目录已用作${target.label}` : `将 ${path} 设为${target.label}`}
        disabled={assigned} onClick={() => {
          target.assign(path);
          focusPreview();
        }}>
        {assigned ? <Check size={15} /> : <CornerDownRight size={15} />}
        {assigned ? '已设为' : '设为'}{target.label}
      </Button>;
    })}
  </div>;

  return <section ref={surface} className="entry-view" aria-label="浏览目录">
    <header className="entry-location">
      {path ? <>
        {listing?.parent ? <IconButton label="预览上级目录" onClick={() => open(listing.parent!)}>
          <ArrowUp size={16} /></IconButton> : <FolderOpen size={17} />}
        <PathDetails label="当前预览目录" path={path} />
        <IconButton label="刷新预览目录" disabled={preview.loading} onClick={refresh}><RefreshCw size={15} /></IconButton>
        <IconButton label="关闭目录预览" onClick={preview.close}><X size={16} /></IconButton>
      </> : <span>目录预览</span>}
      {panelTools}
    </header>
    {preview.choiceError && <Notice tone="danger" title="无法打开目录">{preview.choiceError}</Notice>}
    {listing?.warnings.length ? <details className="entry-warnings">
      <summary><AlertTriangle size={15} />{listing.warnings.length} 项未能读取</summary>
      {listing.warnings.slice(0, 10).map(item => <p key={item.path}>{item.path} · {item.reason}</p>)}
    </details> : null}
    {!path ? <div className="entry-placeholder">
      <FolderTree size={48} />
      <h2>从一个目录开始</h2>
      <p>{description}</p>
      <Button tone="primary" disabled={preview.choosing} onClick={() => void preview.pick()}>
        <FolderOpen size={17} />打开目录
      </Button>
    </div> : preview.error ? <div className="entry-placeholder">
      <AlertTriangle size={36} />
      <h2>无法预览此目录</h2>
      <p role="alert">{preview.error}</p>
      <Button onClick={refresh}><RefreshCw size={16}/>重新读取</Button>
    </div> : listing ? <FolderContents key={path} listing={listing} onOpen={open} tools={controls}/>
      : <div className="entry-placeholder"><Spinner label="正在读取目录" />
          <Button onClick={preview.close}>取消读取</Button></div>}
  </section>;
}
