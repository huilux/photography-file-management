import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { DesktopApplications } from '../src/main/services/open-with';

const temporaryDirectories: string[] = [];
afterEach(async () => { await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))); });

test('枚举桌面应用并通过参数数组启动，拒绝未枚举的应用', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-apps-'));
  temporaryDirectories.push(directory);
  await fs.writeFile(path.join(directory, 'viewer.desktop'), '[Desktop Entry]\nType=Application\nName=Viewer\nName[zh_CN]=看图\nExec=viewer %f\n');
  await fs.writeFile(path.join(directory, 'hidden.desktop'), '[Desktop Entry]\nType=Application\nName=Hidden\nHidden=true\nExec=hidden\n');
  const launch = vi.fn(async () => undefined);
  const service = new DesktopApplications([directory], launch);
  const apps = await service.list();
  expect(apps).toEqual([{ id: path.join(directory, 'viewer.desktop'), name: '看图' }]);
  const file = path.join(directory, 'photo $(test).jpg');
  await fs.writeFile(file, 'fixture');
  await service.open(file, apps[0].id);
  expect(launch).toHaveBeenCalledWith('/usr/bin/gio', ['launch', apps[0].id, file]);
  await expect(service.open(file, '/tmp/not-an-app.desktop')).rejects.toThrow('应用');
  expect(launch).toHaveBeenCalledTimes(1);
});
