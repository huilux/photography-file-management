/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { RecoveryWorkspace } from '../src/renderer/screens/RecoveryWorkspace';

test('归类恢复沿用素材目录术语，聚焦标题并允许键盘检查长路径', async () => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);
  try {
    await act(async()=>root.render(<RecoveryWorkspace onRecovered={vi.fn()} summary={{required:true,needsAttention:true,root:'/照片/本地素材目录',paths:['/照片/很长的恢复记录路径/classification-recovery.json']}} />));
    expect(document.activeElement).toBe(host.querySelector('h1'));
    expect(host.querySelector('.recovery-facts dt')?.textContent).toBe('素材目录');
    expect(host.querySelector('.recovery-paths')?.getAttribute('tabindex')).toBe('0');
    const warning=host.querySelector('.recovery-warning')!,actions=host.querySelector('.recovery-actions')!;
    expect(warning.compareDocumentPosition(actions)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally {await act(async()=>root.unmount());host.remove();}
});
