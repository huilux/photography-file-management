import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EnvironmentDiagnostics, MediaToolDiagnostic } from '../../shared/contracts';

const execFileAsync = promisify(execFile);
const tools = [
  { name: 'exiv2', path: '/usr/bin/exiv2', args: ['--version'] },
  { name: 'ffmpeg', path: '/usr/bin/ffmpeg', args: ['-version'] },
  { name: 'ffprobe', path: '/usr/bin/ffprobe', args: ['-version'] },
] as const;

async function probeTool(file: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(file, args, {
    encoding: 'utf8', timeout: 3000, maxBuffer: 64 * 1024, killSignal: 'SIGKILL',
  });
  return stdout;
}

export async function getEnvironmentDiagnostics(
  probe = probeTool,
): Promise<EnvironmentDiagnostics> {
  const results = await Promise.all(tools.map(async (tool): Promise<MediaToolDiagnostic> => {
    const { name, path } = tool;
    try {
      const output = await probe(path, [...tool.args]);
      const version = output.split(/\r?\n/u).find(line => line.trim())?.trim().slice(0, 200);
      if (!version) return { name, path, status: 'error', message: '程序没有返回版本信息，请检查安装。' };
      return { name, path, status: 'available', version };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return {
        name, path, status: code === 'ENOENT' ? 'missing' : 'error',
        message: code === 'ENOENT' ? '未找到程序，请通过系统包管理器安装。'
          : code === 'EACCES' ? '程序没有执行权限，请检查安装与权限。'
            : '版本检查失败或超时，请检查程序能否正常运行。',
      };
    }
  }));
  return { tools: results, checkedAt: new Date().toISOString() };
}
