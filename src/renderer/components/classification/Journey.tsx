import { ChevronRight, FolderInput, FolderOpen, FolderTree } from 'lucide-react';
import { PathDetails } from '../PathDetails';
import type { AppPreferences } from '../../../shared/contracts';
import { SingleFolderStart } from '../entry/FolderWorkbench';
import { Button } from '../Ui';

export function ClassificationLocation({ root, onChoose, children }: {
  children?: React.ReactNode;
  root: string;
  onChoose?: () => void;
}) {
  if (!root && !onChoose) return null;
  return <header className="classification-journey">
    <div className="path-picker">
      <FolderOpen size={18} aria-hidden="true" />
      <div className="journey-path">
        <small className="visually-hidden">素材目录</small>
        {root ? <PathDetails path={root} label="素材目录" /> : <span>正在读取目录…</span>}
      </div>
      {onChoose && <Button tone="quiet" aria-label="更换素材目录" onClick={onChoose}>更换</Button>}
    </div>
    {children}
  </header>;
}

export function ClassificationStart({ retry, choose, enter, preferences, timeLapseTarget, proxyTarget, initialDirectory, onBack }: {
  initialDirectory?: string;
  onBack?: () => void;
  preferences: AppPreferences;
  enter: (directory: string) => void;
  retry?: () => void;
  choose: () => void;
  timeLapseTarget: string;
  proxyTarget: string;
}) {
  return <SingleFolderStart className="class-start" preferences={preferences} initialDirectory={initialDirectory} onBack={onBack}
    title={retry ? '归类草稿尚未完成目录核对' : '本地批次'}
    description="预览本地拍摄批次，再选择参与归类的目录与用途。"
    hint="仅同盘移动，不生成备份。确认前不移动文件。"
    choose={choose} enter={enter} label="选择素材目录" action="用当前目录归类"
    retry={retry && <Button tone="primary" onClick={retry}>重新核对草稿目录</Button>}>
    <dl className="scope-reference">
      <div><dt>普通素材</dt><dd>按文件后缀指定</dd></div>
      <div><dt>延时摄影</dt><dd><code>{timeLapseTarget}</code></dd></div>
      <div><dt>代理视频</dt><dd><code>{proxyTarget}</code></dd></div>
    </dl>
  </SingleFolderStart>;
}

export function ScopeFolders({ folders, onInspect }: {
  folders: { path: string; name: string; fileCount: number }[];
  onInspect: (path: string) => void;
}) {
  return <div className="scope-folders">
    <FolderTree size={22} />
    <h3>本层没有主体文件</h3>
    <p>可进入下列目录看图。查看目录不会自动勾选。</p>
    <div>{folders.map(folder => <button type="button" key={folder.path} onClick={() => onInspect(folder.path)}>
      <FolderOpen size={17} />
      <strong className="end-ellipsis" title={folder.path}><bdi dir="ltr">{folder.name}</bdi></strong>
      <small>本层 {folder.fileCount} 个文件</small>
      <ChevronRight size={15} />
    </button>)}</div>
  </div>;
}
