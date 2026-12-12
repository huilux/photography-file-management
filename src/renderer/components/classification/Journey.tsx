import { ChevronRight, FolderInput, FolderOpen, FolderTree, Images, ListChecks, Settings2 } from 'lucide-react';
import { PathDetails } from '../PathDetails';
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

export function ClassificationStart({ retry, choose, timeLapseTarget, proxyTarget }: {
  retry?: () => void;
  choose: () => void;
  timeLapseTarget: string;
  proxyTarget: string;
}) {
  return <section className="class-start" aria-label="选择本地批次">
    <div className="class-start-copy">
      <FolderInput aria-hidden="true" size={34} strokeWidth={1.5} />
      <h2>{retry ? '归类草稿尚未完成目录核对' : '选择需要归类的素材目录'}</h2>
      <p>选取电脑上的拍摄批次。先查看照片和视频，再决定哪些素材参加归类、分别放到哪里。</p>
      <div>
        {retry && <Button tone="primary" onClick={retry}>重新核对草稿目录</Button>}
        <Button tone={retry ? 'secondary' : 'primary'} onClick={choose}>
          <FolderOpen size={17} />选择素材目录
        </Button>
      </div>
      <small>确认前只读取目录。归类在同一文件系统内移动，不生成备份。</small>
    </div>
    <div className="class-start-guide">
      <h3><FolderTree size={17} />本次归类会用到的目录</h3>
      <dl>
        <div><dt><Images size={16} />普通素材</dt><dd>按文件后缀指定</dd></div>
        <div><dt><Settings2 size={16} />延时摄影</dt><dd><code>{timeLapseTarget}</code></dd></div>
        <div><dt><FolderOpen size={16} />代理视频</dt><dd><code>{proxyTarget}</code></dd></div>
      </dl>
      <p><ListChecks size={16} />移动前逐项核对原路径与目标。遇到冲突会暂停，不覆盖文件。</p>
    </div>
  </section>;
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
