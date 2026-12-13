import { requestMetadata } from '../../lib/metadata-request';
import { useEffect, useRef, useState, type RefObject } from 'react';

export function VideoDuration({
  path,
  lazy = false,
  root = null,
  labelled = false,
}: {
  path: string;
  lazy?: boolean;
  root?: RefObject<Element | null> | null;
  labelled?: boolean;
}) {
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(!lazy);
  const [duration, setDuration] = useState('');

  useEffect(() => {
    if (!lazy || visible || !markerRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { root: root?.current ?? null, threshold: 0.1 });
    observer.observe(markerRef.current);
    return () => observer.disconnect();
  }, [lazy, root, visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setDuration('');
    const request = requestMetadata(path);
    void request.promise
      .then((metadata) => {
        const field = metadata.summary.find((item) => (
          item.group === '视频' && item.label === '时长'
        ));
        if (active) setDuration(field?.value ?? '');
      })
      .catch(() => {
        if (active) setDuration('');
      });
    return () => {
      active = false; request.cancel();
    };
  }, [path, visible]);

  return (
    <span ref={markerRef} className="video-duration">
      {duration ? `${labelled ? '时长 ' : ''}${duration}` : ''}
    </span>
  );
}
