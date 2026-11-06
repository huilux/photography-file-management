/** @vitest-environment jsdom */
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { useClassificationViewport } from '../src/renderer/lib/useClassificationViewport';

test('focuses once, responds to usable viewport changes, and does not pull users back from the overview', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let height = 680; let width = 960; let resize = () => {};
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() {} });
  const host = document.body.appendChild(document.createElement('div')); host.className = 'workspace';
  Object.defineProperty(host, 'clientHeight', { get: () => height });
  host.getBoundingClientRect = () => ({ top: 80 } as DOMRect);
  const reactRoot = createRoot(host);
  function Harness({ active }: { active: boolean }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useClassificationViewport(ref, active);
    return <div ref={(element) => { ref.current = element; if (element) element.getBoundingClientRect = () => ({ top: 80 + 240 - host.scrollTop, width } as DOMRect); }} />;
  }
  try {
    await act(async () => reactRoot.render(<Harness active={false} />));
    expect(host.scrollTop).toBe(0);
    await act(async () => reactRoot.render(<Harness active />));
    const panel = host.firstElementChild as HTMLElement;
    expect(host.scrollTop).toBe(228);
    expect(panel.style.getPropertyValue('--classification-viewport-height')).toBe('656px');
    expect(panel.dataset.stacked).toBe('false');
    height = 430; width = 640; await act(async () => resize());
    expect(panel.style.getPropertyValue('--classification-viewport-height')).toBe('406px');
    expect(panel.dataset.stacked).toBe('true');
    host.scrollTop = 900; height = 500; await act(async () => resize());
    expect(host.scrollTop).toBe(900);
    expect(panel.style.getPropertyValue('--classification-viewport-height')).toBe('476px');
  } finally { await act(async () => reactRoot.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

test('来源工作台为常驻目录栏和下一步预留高度', async () => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  vi.stubGlobal('ResizeObserver',class {observe(){}disconnect(){}});
  const host=document.body.appendChild(document.createElement('div'));host.className='workspace';
  Object.defineProperty(host,'clientHeight',{value:752});host.getBoundingClientRect=()=>({top:48}) as DOMRect;
  const root=createRoot(host);
  function Harness(){
    const ref=useRef<HTMLDivElement|null>(null);useClassificationViewport(ref,true);
    return <div className="classification-source">
      <div className="path-picker" ref={e=>{if(e)e.getBoundingClientRect=()=>({height:56}) as DOMRect;}} />
      <div ref={e=>{ref.current=e;if(e)e.getBoundingClientRect=()=>({top:200-host.scrollTop,width:960}) as DOMRect;}} />
      <div className="stage-actions" ref={e=>{if(e)e.getBoundingClientRect=()=>({height:48}) as DOMRect;}} />
    </div>;
  }
  try {
    await act(async()=>root.render(<Harness />));
    expect(host.querySelector('.classification-source')?.children[1].getAttribute('style')).toContain('--classification-viewport-height: 604px');
    expect(host.scrollTop).toBe(76);
  } finally {await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
