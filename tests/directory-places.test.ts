import { afterEach, expect, test, vi } from 'vitest';
import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { directoryPlaces } from '../src/main/services/directory-places';

vi.mock('node:fs/promises', () => ({ lstat: vi.fn() }));
afterEach(() => vi.resetAllMocks());

test('位置只检查约定的目录自身，跳过链接、缺失项和重复路径，不列举存储设备', async () => {
  vi.mocked(lstat).mockImplementation(async path => {
    if (path === '/media') throw new Error('unmounted');
    return { isDirectory: () => path !== '/run/media' } as Stats;
  });
  const places = await directoryPlaces('/home/photo', '/home/photo');
  expect(places).toEqual([
    { name: '主目录', path: '/home/photo', kind: 'home' },
    { name: '挂载目录', path: '/mnt', kind: 'mounts' },
    { name: '文件系统', path: '/', kind: 'filesystem' },
  ]);
  expect(new Set(vi.mocked(lstat).mock.calls.map(([path]) => path)))
    .toEqual(new Set(['/home/photo', '/mnt', '/media', '/run/media', '/']));
});

test('独立的图片目录可用时按系统路径显示，不假设目录叫 Pictures', async () => {
  vi.mocked(lstat).mockResolvedValue({ isDirectory: () => true } as Stats);
  expect((await directoryPlaces('/home/test', '/media/图片集'))[1]).toEqual({
    name: '图片', path: '/media/图片集', kind: 'pictures',
  });
});
