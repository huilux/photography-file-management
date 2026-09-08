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
  expect(apps).toMatchObject([{ id: path.join(directory, 'viewer.desktop'), name: '看图' }]);
  const file = path.join(directory, 'photo $(test).jpg');
  await fs.writeFile(file, 'fixture');
  await service.open(file, apps[0].id);
  expect(launch).toHaveBeenCalledWith('/usr/bin/gio', ['launch', apps[0].id, file]);
  await expect(service.open(file, '/tmp/not-an-app.desktop')).rejects.toThrow('应用');
  expect(launch).toHaveBeenCalledTimes(1);
});

test('应用分类和英文名可用于筛选', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-apps-'));
  temporaryDirectories.push(directory);
  await fs.writeFile(path.join(directory, 'viewer.desktop'), '[Desktop Entry]\nType=Application\nName=Viewer\nName[zh_CN]=看图\nExec=viewer %f\nCategories=Graphics;Photography;\n');
  expect((await new DesktopApplications([directory]).list())[0]).toMatchObject({ categories: ['Graphics', 'Photography'], searchNames: ['Viewer', '看图'] });
});

test('启动器退出后立即返回，不等待继承输出流的应用退出', async () => {
  const { launchDesktopApplication } = await import('../src/main/services/open-with');
  const start = Date.now();
  await launchDesktopApplication(process.execPath, ['-e', 'require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 1800)"], { stdio: "inherit", detached: true }).unref()']);
  expect(Date.now() - start).toBeLessThan(1000);
});

test('启动失败反馈错误', async () => {
  const { launchDesktopApplication } = await import('../src/main/services/open-with');
  await expect(launchDesktopApplication('/nonexistent/photography-launcher', [])).rejects.toThrow();
  await expect(launchDesktopApplication(process.execPath, ['-e', 'process.exit(3)'])).rejects.toThrow();
});
