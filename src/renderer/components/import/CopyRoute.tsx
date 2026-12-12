import { ArrowRight } from 'lucide-react';
import { PathDetails } from '../PathDetails';

export function CopyRoute({ source, destination }: { source: string; destination: string }) {
  return <div className="copy-route" role="group" aria-label="复制路径">
    <div><span>只读来源</span><PathDetails label="只读来源" path={source} /></div>
    <ArrowRight size={17} aria-hidden="true" />
    <div><span>批次目录</span><PathDetails label="批次目录" path={destination} /></div>
  </div>;
}
