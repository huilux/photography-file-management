import { AppWindow, Check, Copy, FolderSearch, SquareArrowOutUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/format';
import { IconButton } from './Ui';

export function PreviewFileActions({
  path,
  onError,
  onChooseApplication,
}: {
  path: string;
  onError: (message: string) => void;
  onChooseApplication: () => void;
}) {
  const [copiedPath, setCopiedPath] = useState('');
  useEffect(() => setCopiedPath(''), [path]);
  return <div className="compare-preview__actions">
    <IconButton label="在文件管理器中显示" onClick={() => {
      onError('');
      void window.photography.showInFolder(path).catch((error) => onError(`无法定位文件：${errorMessage(error)}`));
    }}>
      <FolderSearch size={17} />
    </IconButton>
    <IconButton label={copiedPath === path ? '已复制路径' : '复制路径'} onClick={() => {
      onError('');
      setCopiedPath('');
      void window.photography.copyPath(path)
        .then(() => setCopiedPath(path))
        .catch((error) => onError(`复制路径失败：${errorMessage(error)}`));
    }}>
      {copiedPath === path ? <Check size={17} /> : <Copy size={17} />}
    </IconButton>
    <span className="compare-preview__action-divider" aria-hidden="true" />
    <IconButton label="用默认应用打开" onClick={() => {
      onError('');
      void window.photography.openPath(path).then((error) => {
        if (error) onError(error);
      }).catch((error) => onError(errorMessage(error)));
    }}>
      <SquareArrowOutUpRight size={17} />
    </IconButton>
    <IconButton label="选择打开应用" onClick={onChooseApplication}><AppWindow size={17} /></IconButton>
    <span className="visually-hidden" role="status">{copiedPath === path ? '文件路径已复制' : ''}</span>
  </div>;
}
