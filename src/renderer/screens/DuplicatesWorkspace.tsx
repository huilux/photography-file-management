import {
  AlertTriangle,
  Copy,
  Files,
  Maximize2,
  FolderOpen,
  FolderSearch,
  HardDrive,
  ScanSearch,
  SquareArrowOutUpRight,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AppPreferences,
  DuplicateScanResult,
  FileDescriptor,
  ExtensionCount,
} from '../../shared/contracts';
import { Thumbnail } from '../components/Thumbnail';
import { MediaPreview } from '../components/MediaPreview';
import { Button, EmptyState, IconButton, Notice, PathPicker, Spinner } from '../components/Ui';
import { errorMessage, formatBytes, naturalCollator } from '../lib/format';

type DuplicateSort = 'waste' | 'count' | 'name';

export function DuplicatesWorkspace({
  preferences,
  setPreferences,
}: {
  preferences: AppPreferences;
  setPreferences: Dispatch<SetStateAction<AppPreferences | null>>;
}) {
  const [root, setRoot] = useState(preferences.duplicates.root ?? '');
  const [available, setAvailable] = useState<ExtensionCount[]>([]);
  const [selectedExtensions, setSelectedExtensions] = useState(
    preferences.duplicates.extensions,
  );
  const [includeHidden, setIncludeHidden] = useState(
    preferences.duplicates.includeHidden,
  );
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [sort, setSort] = useState<DuplicateSort>('waste');
  const [detecting, setDetecting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ files: FileDescriptor[]; path: string } | null>(null);

  async function detect(directory: string, hidden = includeHidden) {
    setDetecting(true);
    setError('');
    try {
      const detection = await window.photography.detectExtensions({
        root: directory,
        recursive: true,
        includeHidden: hidden,
      });
      setAvailable(detection.extensions.filter((item) => item.extension !== '（无后缀）'));
      const availableSet = new Set(detection.extensions.map((item) => item.extension));
      const remembered = preferences.duplicates.extensions.filter((extension) =>
        availableSet.has(extension),
      );
      setSelectedExtensions(
        remembered.length > 0
          ? remembered
          : detection.extensions
              .filter((item) => item.extension !== '（无后缀）')
              .map((item) => item.extension),
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDetecting(false);
    }
  }

  async function chooseRoot() {
    const choice = await window.photography.chooseDirectory('选择重复文件扫描根目录', root || undefined);
    if (!choice) return;
    setRoot(choice.path);
    setResult(null);
    await detect(choice.path);
  }

  function toggleExtension(extension: string) {
    setSelectedExtensions((current) =>
      current.includes(extension)
        ? current.filter((item) => item !== extension)
        : [...current, extension],
    );
    setResult(null);
  }

  async function toggleHidden(next: boolean) {
    setIncludeHidden(next);
    setResult(null);
    if (root) await detect(root, next);
  }

  async function scan() {
    if (!root || selectedExtensions.length === 0) {
      setError('请选择扫描目录和至少一种文件后缀');
      return;
    }
    setScanning(true);
    setError('');
    try {
      const [nextResult, saved] = await Promise.all([
        window.photography.scanDuplicates({
          root,
          extensions: selectedExtensions,
          includeHidden,
        }),
        window.photography.updatePreferences({
          duplicates: { root, extensions: selectedExtensions, includeHidden },
        }),
      ]);
      setResult(nextResult);
      setPreferences(saved);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    if (root) {
      void detect(root);
    }
    // The remembered root is detected once; later changes are handled by the picker and toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = useMemo(() => {
    if (!result) return [];
    return [...result.groups].sort((left, right) => {
      if (sort === 'count') {
        return right.files.length - left.files.length || right.wastedBytes - left.wastedBytes;
      }
      if (sort === 'name') {
        return naturalCollator.compare(left.files[0].name, right.files[0].name);
      }
      return right.wastedBytes - left.wastedBytes || right.files.length - left.files.length;
    });
  }, [result, sort]);

  const wasted = result?.groups.reduce((total, group) => total + group.wastedBytes, 0) ?? 0;
  const involved = result?.groups.reduce((total, group) => total + group.files.length, 0) ?? 0;

  return (
    <>
      <div className="duplicates-setup">
        <PathPicker label="递归扫描根目录" path={root} onChoose={() => void chooseRoot()} />
        <div className="duplicates-options">
          <div>
            <span className="field-label">参与后缀</span>
            {detecting ? (
              <Spinner label="统计后缀" />
            ) : available.length > 0 ? (
              <div className="extension-checks">
                {available.map((item) => (
                  <label key={item.extension} className={selectedExtensions.includes(item.extension) ? 'is-selected' : ''}>
                    <input
                      type="checkbox"
                      checked={selectedExtensions.includes(item.extension)}
                      onChange={() => toggleExtension(item.extension)}
                    />
                    <strong>{item.extension}</strong>
                    <span>{item.count}</span>
                  </label>
                ))}
              </div>
            ) : (
              <span className="muted-copy">选择目录后显示检测到的后缀</span>
            )}
          </div>
          <label className="switch-control">
            <input type="checkbox" checked={includeHidden} onChange={(event) => void toggleHidden(event.target.checked)} />
            <span />
            包含隐藏项目
          </label>
          <Button tone="primary" disabled={scanning || !root || selectedExtensions.length === 0} onClick={() => void scan()}>
            {scanning ? <Spinner label="正在逐字节检查" /> : <><ScanSearch size={17} />开始扫描</>}
          </Button>
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {!result ? (
        <EmptyState
          icon={<Files />}
          title="查找内容完全相同的副本"
        >
          在上方确认扫描目录和参与后缀后开始扫描。相同大小和哈希只用于缩小范围，最终仍会逐字节复核；结果页不提供删除操作。
        </EmptyState>
      ) : (
        <div className="duplicates-results">
          <div className="duplicate-summary">
            <div><span>重复组</span><strong>{result.groups.length}</strong></div>
            <div><span>涉及文件</span><strong>{involved}</strong></div>
            <div><span>重复副本占用</span><strong>{formatBytes(wasted)}</strong></div>
            <div><span>已扫描文件</span><strong>{result.scannedFiles}</strong></div>
            <label>
              排序
              <select value={sort} onChange={(event) => setSort(event.target.value as DuplicateSort)}>
                <option value="waste">重复占用空间</option>
                <option value="count">组内文件数</option>
                <option value="name">文件名</option>
              </select>
            </label>
          </div>

          {result.warnings.length > 0 ? (
            <Notice tone="warning" title="扫描不完整">
              {result.warnings.length} 个路径无法读取或被安全跳过，下面结果只覆盖成功读取的文件。
            </Notice>
          ) : null}

          {groups.length === 0 ? (
            <div className="duplicate-clean">
              <HardDrive size={27} />
              <strong>没有发现字节完全相同的文件</strong>
              <span>本次扫描了 {result.scannedFiles} 个参与文件。</span>
            </div>
          ) : (
            <div className="duplicate-groups">
              {groups.map((group, index) => {
                const exemplar = group.files[0];
                return (
                  <article className="duplicate-group" key={group.id}>
                    <div className="duplicate-group__visual" onDoubleClick={() => setPreview({ files: group.files, path: exemplar.path })}>
                      <Thumbnail path={exemplar.path} kind={exemplar.kind} size={512} alt={exemplar.name} lazy />
                      <span className="duplicate-group__number">{String(index + 1).padStart(2, '0')}</span>
                    </div>
                    <div className="duplicate-group__content">
                      <header>
                        <div>
                          <span className="eyebrow">内容完全相同</span>
                          <strong>{group.files.length} 个文件</strong>
                        </div>
                        <div>
                          <span>单文件 {formatBytes(group.size)}</span>
                          <strong>重复占用 {formatBytes(group.wastedBytes)}</strong>
                        </div>
                      </header>
                      <div className="duplicate-paths">
                        {group.files.map((file) => (
                          <div key={file.path}>
                            <FolderOpen size={15} />
                            <span title={file.path} onDoubleClick={() => setPreview({ files: group.files, path: file.path })}>{file.path}</span>
                            <IconButton label="预览文件" onClick={() => setPreview({ files: group.files, path: file.path })}><Maximize2 size={15} /></IconButton>
                            <small>{file.extension || 'FILE'}</small>
                            <IconButton label="复制路径" onClick={() => void window.photography.copyPath(file.path)}><Copy size={15} /></IconButton>
                            <IconButton label="在文件管理器中显示" onClick={() => void window.photography.showInFolder(file.path)}><FolderSearch size={15} /></IconButton>
                            <IconButton label="用默认应用打开" onClick={() => void window.photography.openPath(file.path)}><SquareArrowOutUpRight size={15} /></IconButton>
                          </div>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {result.warnings.length > 0 ? (
            <details className="warning-details">
              <summary><AlertTriangle size={16} />查看跳过的路径</summary>
              {result.warnings.map((warning) => (
                <div key={`${warning.path}:${warning.reason}`}>
                  <code>{warning.path}</code>
                  <span>{warning.reason}</span>
                </div>
              ))}
            </details>
          ) : null}
        </div>
      )}
      {preview ? <MediaPreview files={preview.files} initialPath={preview.path} onClose={() => setPreview(null)} /> : null}
    </>
  );
}
