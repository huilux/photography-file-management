import { Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileDescriptor } from '../../shared/contracts';
import { fileReadKey } from '../lib/metadata-file-info';
import { errorMessage } from '../lib/format';
import { applyVideoSettings, rememberVideoSettings } from '../lib/video-settings';
import { Thumbnail } from './Thumbnail';
import { Button, Spinner } from './Ui';

function release(url: string) { void window.photography.releaseVideo(url).catch(() => undefined); }

/** A poster until explicitly requested; native controls own playback and keyboard seeking. */
export function VideoPreview({ file }: { file: FileDescriptor }) {
  const [requested, setRequested] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState('');
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState<'loading' | 'buffering' | null>(null);
  const [showLoading, setShowLoading] = useState(false);
  const returnFocus = useRef(false);
  const loadingRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const attachVideo = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video;
    if (video) applyVideoSettings(video);
  }, []);
  const retryRef = useRef<HTMLDivElement | null>(null);
  const revision = fileReadKey(file);
  useEffect(() => {
    if (!requested) return;
    let active = true;
    let acquired = '';
    setUrl(''); setFailure(''); setLoading('loading');
    void window.photography.openVideo({ path: file.path, identity: file.identity, ctimeMs: file.ctimeMs }).then((value) => {
      if (!active) { release(value); return; }
      acquired = value; setUrl(value);
    }).catch((error) => { if (active) setFailure(`无法读取视频：${errorMessage(error)}`); });
    return () => { active = false; if (acquired) release(acquired); };
  }, [requested, revision, attempt]);
  const playingUrl = failure ? '' : url;
  const busy = requested && !failure && (!url || loading !== null);
  useEffect(() => {
    if (!busy) { setShowLoading(false); return; }
    const timer = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(timer);
  }, [busy]);
  useEffect(() => {
    const video = videoRef.current;
    video?.focus();
    return () => { if (video) { video.pause(); video.removeAttribute('src'); video.load(); } };
  }, [playingUrl]);
  useEffect(() => {
    if (failure || (!requested && returnFocus.current)) {
      retryRef.current?.querySelector('button')?.focus();
      returnFocus.current = false;
    }
  }, [failure, requested]);
  const stop = () => {
    returnFocus.current = true;
    setRequested(false); setUrl(''); setFailure(''); setLoading(null);
  };
  const finishLoading = () => {
    if (loadingRef.current?.contains(document.activeElement)) videoRef.current?.focus();
    setLoading(null);
  };
  const returnButton = <Button tone="quiet" aria-label="返回视频海报" onClick={stop}>返回海报</Button>;

  return <div className="video-preview" aria-busy={busy} onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
    {playingUrl ? <video ref={attachVideo} src={playingUrl} controls autoPlay playsInline preload="metadata" aria-label={`视频播放器：${file.name}`} tabIndex={0}
      onLoadedMetadata={(event) => applyVideoSettings(event.currentTarget)}
      onVolumeChange={(event) => rememberVideoSettings(event.currentTarget)}
      onRateChange={(event) => rememberVideoSettings(event.currentTarget)}
      onCanPlay={finishLoading}
      onPlaying={finishLoading}
      onPause={finishLoading}
      onEnded={finishLoading}
      onWaiting={() => setLoading('buffering')}
      onStalled={(event) => { if (event.currentTarget.readyState < 3) setLoading('buffering'); }}
      onSeeking={(event) => { if (event.currentTarget.readyState < 3) setLoading('buffering'); }}
      onSeeked={(event) => { if (event.currentTarget.readyState >= 2) finishLoading(); }}
      onPlay={(event) => { for (const other of document.querySelectorAll('video')) if (other !== event.currentTarget) other.pause(); }}
      onError={(event) => {
        const code = event.currentTarget.error?.code;
        setFailure(code === 3 || code === 4 ? '应用无法解码此视频，请使用系统播放器打开。' : '视频读取或播放失败，文件可能已变化或不可用。可重试或使用系统播放器打开。');
        release(url);
      }} /> : <>
      <Thumbnail path={file.path} kind="video" identity={file.identity} ctimeMs={file.ctimeMs} size={2048} alt={file.name} retryable />
      <div ref={retryRef} className="video-preview__prompt">
        {failure ? <p role="alert">{failure}</p> : null}
        <Button tone="primary" disabled={requested && !failure} aria-label={failure ? '重试播放视频' : '播放视频'}
          onClick={() => { setRequested(true); if (failure) setAttempt((value) => value + 1); }}>
          {failure ? <RotateCcw size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}{failure ? '重试播放' : requested ? '正在加载视频…' : '播放视频'}
        </Button>
        {requested && !failure ? returnButton : null}
        <small>{failure ? '工具栏可用默认应用或指定播放器打开' : '点击后播放 · 支持暂停、进度拖动、音量和全屏'}</small>
      </div>
    </>}
    {playingUrl && busy && showLoading ? <div ref={loadingRef} className="video-preview__loading">
      <Spinner label={loading === 'buffering' ? '正在缓冲视频…' : '正在加载视频…'} />{returnButton}
    </div> : null}
  </div>;
}
