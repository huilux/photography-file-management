import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DesktopApplication } from '../../shared/contracts';
import { assertRealFile } from './filesystem';
import { readFileBuffer } from './file-content';

const MAX_DESKTOP_ENTRY_BYTES = 1024 * 1024;

/** GIO is a short-lived launcher. Its children must not keep IPC pending via pipes. */
export function launchDesktopApplication(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('启动应用超时，请重试或选择其他应用'));
    }, 15_000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`无法启动所选应用（退出状态 ${code ?? '已终止'}），请检查应用是否可用`));
    });
    child.unref();
  });
}

function applicationDirectories(): string[] {
  return [
    path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'applications'),
    ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean).map((directory) => path.join(directory, 'applications')),
  ];
}

/** Delegate Desktop Entry argument expansion to GIO; never execute an Exec string in a shell. */
export class DesktopApplications {
  constructor(
    private readonly directories = applicationDirectories(),
    private readonly launch: (command: string, args: string[]) => Promise<unknown> =
      launchDesktopApplication,
  ) {}

  async list(): Promise<DesktopApplication[]> {
    const applications: DesktopApplication[] = [];
    const seen = new Set<string>();
    for (const directory of this.directories) {
      let names: string[];
      try { names = await fs.readdir(directory); } catch { continue; }
      for (const name of names) {
        if (!name.endsWith('.desktop') || seen.has(name)) continue;
        seen.add(name);
        try {
          const id = path.join(directory, name);
          const resolved = await fs.realpath(id);
          const content = (await readFileBuffer(resolved, MAX_DESKTOP_ENTRY_BYTES)).toString('utf8');
          const values = new Map<string, string>();
          let inEntry = false;
          for (const line of content.split(/\r?\n/u)) {
            if (line.startsWith('[')) { inEntry = line.trim() === '[Desktop Entry]'; continue; }
            if (!inEntry || line.startsWith('#')) continue;
            const separator = line.indexOf('=');
            if (separator > 0) values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
          }
          if (values.get('Type') !== 'Application' || values.get('Hidden') === 'true' || values.get('NoDisplay') === 'true' || !values.has('Exec')) continue;
          const label = values.get('Name[zh_CN]') || values.get('Name[zh]') || values.get('Name');
          if (label) applications.push({ id, name: label, categories: (values.get('Categories') || '').split(';').filter(Boolean), searchNames: [...new Set([values.get('Name'), label].filter((value): value is string => Boolean(value)))] });
        } catch { /* A removed or unreadable desktop entry is not a launch candidate. */ }
      }
    }
    return applications.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  }

  async open(filePath: string, applicationId: string): Promise<void> {
    await assertRealFile(filePath);
    if (!(await this.list()).some((application) => application.id === applicationId)) {
      throw new Error('所选应用已不可用，请重新选择打开应用');
    }
    await this.launch('/usr/bin/gio', ['launch', applicationId, filePath]);
  }
}
