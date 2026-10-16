import { useEffect, useRef, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { errorMessage } from '../lib/format';
import { fileReadKey } from '../lib/metadata-file-info';
import { Button, Spinner } from './Ui';

function release(url: string) { void window.photography.releaseOriginal(url).catch(() => undefined); }

export function OriginalImage({ file, onReturnToFit }: { file: FileDescriptor; onReturnToFit?: () => void }) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const fail = (message: string, image?: HTMLImageElement) => {
    restoreFocus.current = Boolean(loadingRef.current?.contains(document.activeElement) || (image && document.activeElement === image));
    setFailure(message);
  };
  useEffect(() => {
    let active = true;
    let acquired = '';
    setUrl(''); setLoaded(false); setFailure('');
    // Promise boundary also handles a failed/disconnected preload bridge.
    void Promise.resolve().then(() => window.photography.openOriginal({ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs })).then((value) => {
      if (!active) { release(value); return; }
      acquired = value; setUrl(value);
    }).catch((error) => {
      if (active) fail(`无法读取原图：${errorMessage(error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')}`);
    });
    return () => { active = false; if (acquired) release(acquired); };
  }, [fileReadKey(file), attempt]);
  useEffect(() => {
    if (!restoreFocus.current) return;
    const control = (failure ? retryRef.current : loadingRef.current)?.querySelector<HTMLButtonElement>('button');
    if (control) { control.focus(); restoreFocus.current = false; }
  }, [failure, loaded, url]);
  if (failure) return <div ref={retryRef} className="thumbnail-placeholder" role="alert" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    <span>{failure}</span><Button tone="quiet" onClick={() => { restoreFocus.current = document.activeElement === retryRef.current?.querySelector('button'); setAttempt(value => value + 1); }}>重试原图</Button>
    <small>可切回“适应窗口”，或用工具栏的系统应用打开。</small>
  </div>;
  return <>
    {url ? <img className="thumbnail-image" src={url} alt={file.name} draggable={false} tabIndex={-1}
      onLoad={(event) => {
        const img = event.currentTarget;
        img.title = `原图 ${img.naturalWidth} × ${img.naturalHeight} 像素`;
        if (loadingRef.current?.contains(document.activeElement)) img.focus();
        setLoaded(true);
      }}
      onError={(event) => { release(url); fail('无法解码此原图格式，或文件已变化。', event.currentTarget); }} /> : null}
    {!loaded ? <div ref={loadingRef} className="original-image-loading" onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
      <Spinner label="正在读取原图…" />
      {onReturnToFit ? <Button tone="quiet" onClick={onReturnToFit}>返回适应预览</Button> : null}
    </div> : null}
  </>;
}
