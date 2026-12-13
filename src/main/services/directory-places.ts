import { lstat } from 'node:fs/promises';
import type { DirectoryPlace } from '../../shared/contracts';

/** Only inspect known starting points. Listing children and reading media
 * require an explicit navigation through the normal directory reader. */
export async function directoryPlaces(home: string, pictures: string): Promise<DirectoryPlace[]> {
  const candidates: DirectoryPlace[] = [
    { path: home, name: '主目录', kind: 'home' },
    { path: pictures, name: '图片', kind: 'pictures' },
    { path: '/mnt', name: '挂载目录', kind: 'mounts' },
    { path: '/media', name: '外接设备', kind: 'mounts' },
    { path: '/run/media', name: '可移动设备', kind: 'mounts' },
    { path: '/', name: '文件系统', kind: 'filesystem' },
  ];
  const unique = candidates.filter(({ path }, index) => candidates.findIndex(place => place.path === path) === index);
  const available = await Promise.all(unique.map(async ({ path }) => {
    try { return (await lstat(path)).isDirectory(); }
    catch { return false; }
  }));
  return unique.filter((_, index) => available[index]);
}
