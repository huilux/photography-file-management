/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { ImportPathStep } from '../src/renderer/components/import/ImportPathStep';
import { DEFAULT_PREFERENCES } from '../src/main/services/preferences';
import type { PhotographyApi } from '../src/shared/contracts';

test('导入路径选择框失败时说明原因并保留已选路径', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.photography = {
    chooseDirectory: vi.fn().mockRejectedValueOnce(new Error('来源设备已断开'))
      .mockRejectedValueOnce(new Error('目标目录不可用')),
  } as unknown as PhotographyApi;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const onSourceChange = vi.fn();
  const onDestinationChange = vi.fn();
  try {
    await act(async () => root.render(<ImportPathStep
      preferences={DEFAULT_PREFERENCES}
      sourceRoot="/source" destinationRoot="/destination"
      includeHidden={false} phase="paths" scannedBefore={false}
      onSourceChange={onSourceChange} onDestinationChange={onDestinationChange}
      onHiddenChange={vi.fn()} onScan={vi.fn()} onCancel={vi.fn()}
    />));
    const buttons = document.querySelectorAll<HTMLButtonElement>('.import-path-step__bench button');
    await act(async () => buttons[0].click());
    expect(document.body.textContent).toContain('选择素材来源失败：来源设备已断开');
    await act(async () => buttons[1].click());
    expect(document.body.textContent).toContain('选择拍摄批次目录失败：目标目录不可用');
    expect(document.body.textContent).not.toContain('来源设备已断开');
    expect(document.body.textContent).toContain('/source');
    expect(document.body.textContent).toContain('/destination');
    expect(onSourceChange).not.toHaveBeenCalled();
    expect(onDestinationChange).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  }
});
