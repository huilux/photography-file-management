import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installWindowRecovery } from '../src/main/window-recovery';

const showMessageBox = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ dialog: { showMessageBox } }));

function setup() {
  const contents = Object.assign(new EventEmitter(), { reload: vi.fn(), isDestroyed: (): boolean => false });
  const window = Object.assign(new EventEmitter(), { webContents: contents, isDestroyed: (): boolean => false });
  installWindowRecovery(window as never);
  return { window, contents, crash: (reason = 'crashed') => contents.emit('render-process-gone', {}, { reason, exitCode: 7 }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  showMessageBox.mockReset().mockResolvedValue({ response: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test.each(['crashed', 'oom', 'killed', 'abnormal-exit'])('界面进程 %s 退出后重新装入一次，连续失败需明确选择', async reason => {
  const { contents, crash } = setup();
  crash(reason);
  await vi.advanceTimersByTimeAsync(800);
  expect(contents.reload).toHaveBeenCalledOnce();
  expect(showMessageBox).not.toHaveBeenCalled();
  crash(reason);
  await vi.advanceTimersByTimeAsync(800);
  expect(showMessageBox).toHaveBeenCalledOnce();
  expect(contents.reload).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  crash(reason);
  await vi.advanceTimersByTimeAsync(800);
  expect(contents.reload).toHaveBeenCalledTimes(2);
});

test.each(['clean', 'navigation', 'closed', 'destroyed'])('正常关闭、切换和已销毁的窗口没有额外重载 %s', async trigger => {
  const { contents, window, crash } = setup();
  crash(trigger === 'clean' ? 'clean-exit' : 'crashed');
  if (trigger === 'closed') window.emit('closed');
  if (trigger === 'navigation') contents.emit('did-start-navigation', {}, 'file://retry', false, true);
  if (trigger === 'destroyed') contents.isDestroyed = () => true;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(contents.reload).not.toHaveBeenCalled();
  expect(showMessageBox).not.toHaveBeenCalled();
});

test('短时间内再次退出时可以明确重试，已开始的导航优先于迟到的弹窗响应', async () => {
  const { contents, crash } = setup();
  crash();
  await vi.advanceTimersByTimeAsync(1_000);
  showMessageBox.mockResolvedValueOnce({ response: 0 });
  crash();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(contents.reload).toHaveBeenCalledTimes(2);
  let resolve!: (answer: { response: number }) => void;
  showMessageBox.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  crash();
  await vi.advanceTimersByTimeAsync(1_000);
  contents.emit('did-start-navigation', {}, 'file://retry', false, true);
  resolve({ response: 0 });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(contents.reload).toHaveBeenCalledTimes(2);
});
