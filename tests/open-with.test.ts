import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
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

test.each(['file', 'symlink'])('应用列表跳过超大桌面配置 %s，其他正常应用继续可用', async kind => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-apps-')); temporaryDirectories.push(directory);
  await fs.writeFile(path.join(directory, 'normal.desktop'), '[Desktop Entry]\nType=Application\nName=Normal\nExec=normal\n');
  const oversized = path.join(directory, 'oversized.desktop');
  await fs.writeFile(oversized, '[Desktop Entry]\nType=Application\nName=Oversized\nExec=oversized\n');
  await fs.truncate(oversized, 1024 * 1024 + 1);
  if (kind === 'symlink') {
    const target = path.join(directory, 'oversized-data');
    await fs.rename(oversized, target); await fs.symlink(target, oversized);
  }
  expect((await new DesktopApplications([directory]).list()).map(app => app.name)).toEqual(['Normal']);
});

test.runIf(process.platform === 'linux').each(['fifo', 'symlink-fifo'])('应用列表跳过 %s 且不把它作为启动候选', async kind => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-apps-')); temporaryDirectories.push(directory);
  const apps = path.join(directory, 'applications'); await fs.mkdir(apps);
  await fs.writeFile(path.join(apps, 'normal.desktop'), '[Desktop Entry]\nType=Application\nName=Normal\nExec=normal\n');
  const broken = path.join(apps, 'broken.desktop');
  if (kind === 'fifo') execFileSync('mkfifo', [broken]);
  else { const target = path.join(directory, 'pipe'); execFileSync('mkfifo', [target]); await fs.symlink(target, broken); }
  const launch = vi.fn(), service = new DesktopApplications([apps], launch);
  expect((await service.list()).map(app => app.name)).toEqual(['Normal']);
  const photo = path.join(directory, 'photo.jpg'); await fs.writeFile(photo, 'photo');
  await expect(service.open(photo, broken)).rejects.toThrow('所选应用已不可用');
  expect(launch).not.toHaveBeenCalled();
});

test('普通桌面配置的符号链接仍可枚举并通过原应用标识启动', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-apps-')); temporaryDirectories.push(directory);
  const apps = path.join(directory, 'applications'); await fs.mkdir(apps);
  const target = path.join(directory, 'viewer.desktop');
  await fs.writeFile(target, '[Desktop Entry]\nType=Application\nName=Linked Viewer\nExec=viewer %f\n');
  const entry = path.join(apps, 'viewer.desktop'); await fs.symlink(target, entry);
  const photo = path.join(directory, 'photo.jpg'); await fs.writeFile(photo, 'photo');
  const launch = vi.fn().mockResolvedValue(undefined), service = new DesktopApplications([apps], launch);
  expect(await service.list()).toMatchObject([{ id: entry, name: 'Linked Viewer' }]);
  await service.open(photo, entry);
  expect(launch).toHaveBeenCalledWith('/usr/bin/gio', ['launch', entry, photo]);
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
