import { useEffect, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { fileReadKey } from '../lib/metadata-file-info';
import { Button, Spinner } from './Ui';

function release(url: string) { void window.photography.releaseOriginal(url).catch(() => undefined); }

export function OriginalImage({ file }: { file: FileDescriptor }) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let acquired = '';
    setUrl(''); setLoaded(false); setFailure('');
    // Promise boundary also handles a failed/disconnected preload bridge.
    void Promise.resolve().then(() => window.photography.openOriginal({ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs })).then((value) => {
      if (!active) { release(value); return; }
      acquired = value; setUrl(value);
    }).catch((error) => { if (active) setFailure(`无法读取原图：${errorMessage(error)}`); });
    return () => { active = false; if (acquired) release(acquired); };
  }, [fileReadKey(file), attempt]);
  if (failure) return <div className="thumbnail-placeholder" role="alert" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    <span>{failure}</span><Button tone="quiet" onClick={() => setAttempt((value) => value + 1)}>重试原图</Button>
    <small>可切回“适应窗口”，或用工具栏的系统应用打开。</small>
  </div>;
  return <>
    {url ? <img className="thumbnail-image" src={url} alt={file.name} draggable={false}
      onLoad={(event) => {
        const img = event.currentTarget;
        img.title = `原图 ${img.naturalWidth} × ${img.naturalHeight} 像素`;
        setLoaded(true);
      }}
      onError={() => { release(url); setFailure('无法解码此原图格式，或文件已变化。'); }} /> : null}
    {!loaded ? <div className="original-image-loading"><Spinner label="正在读取原图…" /></div> : null}
  </>;
}
