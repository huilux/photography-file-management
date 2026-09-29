/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { DirectoryExtensions } from '../src/renderer/components/DirectoryExtensions';
import type { PhotographyApi } from '../src/shared/contracts';

test('上次使用的对账目录不存在时显示可操作的提示并清除旧后缀', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = {
    detectExtensions: vi.fn().mockResolvedValue({
      extensions: [],
      warnings: [{ path: '/missing', reason: 'ENOENT: no such file or directory, lstat /missing' }],
    }),
  } as unknown as PhotographyApi;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const onChange = vi.fn();
  try {
    await act(async () => root.render(
      <DirectoryExtensions directory="/missing" side="A" value="JPG" sidecarExtensions={['XMP']}
        onChange={onChange} onBusy={vi.fn()} />,
    ));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('目录不存在或存储设备未连接，请重新选择目录');
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain('ENOENT');
    expect(onChange).toHaveBeenCalledWith('');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
