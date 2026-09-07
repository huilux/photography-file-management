import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DesktopApplication } from '../../shared/contracts';
import { assertRealFile } from './filesystem';

const execute = promisify(execFile);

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
      (command, args) => execute(command, args, { timeout: 15_000 }),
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
          const content = await fs.readFile(id, 'utf8');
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
          if (label) applications.push({ id, name: label });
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
