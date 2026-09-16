import { Columns2, Copy, FolderSearch, SquareArrowOutUpRight } from 'lucide-react';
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
  return <div className="compare-preview__actions">
    <IconButton label="在文件管理器中显示" onClick={() => void window.photography.showInFolder(path)}>
      <FolderSearch size={17} />
    </IconButton>
    <IconButton label="复制路径" onClick={() => void window.photography.copyPath(path)}>
      <Copy size={17} />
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
    <IconButton label="选择打开应用" onClick={onChooseApplication}><Columns2 size={17} /></IconButton>
  </div>;
}
