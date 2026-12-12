import { Paperclip } from 'lucide-react';
import type { BrowserFile } from '../../shared/contracts';

/** Variable-length companion names belong below the metadata, so that their
 * presence never shifts the exposure readout or the field tabs on a file change. */
export function InspectorSidecars({ file }: { file: BrowserFile }) {
  const incomplete = file.sidecarStatus === 'incomplete';
  const confirmed = file.sidecars ?? [];
  const candidates = file.possibleSidecars ?? [];
  if (!incomplete && !confirmed.length && !candidates.length) return null;

  const filename = (path: string) => <small key={path} title={path}>{path.split('/').at(-1)}</small>;
  return <div className="sidecar-list" role="group" aria-label="附属文件归属">
    <span><Paperclip size={14} />附属文件</span>
    {incomplete && <small>当前目录读取不完整，归属尚未确认。请重新读取目录后核对。</small>}
    {!incomplete && confirmed.length > 0 && <>
      <strong>唯一归属 · {confirmed.length} 个</strong>
      {confirmed.map(filename)}
    </>}
    {candidates.length > 0 && <>
      <strong>{incomplete ? '待核对候选' : '归属待确认'} · {candidates.length} 个</strong>
      <small>{incomplete ? '以下仅为已读路径中的候选，不能据此确认归属。' : '同目录存在多个可能主体，这些附属文件尚未唯一归属。'}</small>
      {candidates.map(filename)}
    </>}
  </div>;
}
