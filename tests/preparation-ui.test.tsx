/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DirectoryExtensions } from '../src/renderer/components/DirectoryExtensions';
import type { PhotographyApi, PreparationProgress } from '../src/shared/contracts';

test('pre-scan progress and cancel are scoped to the active request; late results cannot revive cancelled options', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let listener!: (value: PreparationProgress) => void;
  const pending: Array<{ id: string; resolve(value: unknown): void }> = [];
  const cancelPreparation = vi.fn().mockResolvedValue(undefined), onChange = vi.fn(), onBusy = vi.fn();
  window.photography = {
    onPreparationProgress: vi.fn(callback => { listener = callback; return vi.fn(); }), cancelPreparation,
    detectExtensions: vi.fn(request => new Promise(resolve => pending.push({ id: request.taskId!, resolve }))),
  } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  try {
    await act(async () => root.render(<DirectoryExtensions directory="/photos" side="A" value="JPG" sidecarExtensions={['XMP']} onChange={onChange} onBusy={onBusy} />));
    const old = pending[0];
    await act(async () => listener({ taskId: old.id, stage: 'listing', completed: 42, total: null, currentPath: '/photos/current.JPG' }));
    expect(host.textContent).toContain('42 个已发现文件');
    expect(host.querySelector('progress')?.getAttribute('aria-label')).toContain('预扫描');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent?.includes('取消预扫描'))!.click());
    expect(cancelPreparation).toHaveBeenCalledWith(old.id);
    expect(onBusy).toHaveBeenLastCalledWith(false); expect(onChange).toHaveBeenCalledWith('');
    await act(async () => old.resolve({ extensions: [{ extension: 'OLD', count: 42 }], warnings: [] }));
    expect(host.textContent).not.toContain('OLD');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent?.includes('刷新后缀'))!.click());
    const current = pending[1];
    await act(async () => {
      listener({ taskId: current.id, stage: 'listing', completed: 3, total: null });
      listener({ taskId: old.id, stage: 'listing', completed: 999, total: null });
    });
    expect(host.textContent).toContain('3 个已发现文件'); expect(host.textContent).not.toContain('999');
    await act(async () => root.unmount());
    expect(cancelPreparation).toHaveBeenCalledWith(current.id);
  } finally { if (host.querySelector('.directory-extensions')) await act(async () => root.unmount()); host.remove(); }
});
