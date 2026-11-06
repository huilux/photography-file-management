import { expect, test, vi } from 'vitest';
import { getEnvironmentDiagnostics } from '../src/main/services/environment-diagnostics';

test('diagnostics probe only the three fixed media tools and return bounded version lines', async () => {
  const probe = vi.fn(async () => `\n${'version '.repeat(50)}\nconfiguration and other details`);
  const result = await getEnvironmentDiagnostics(probe);
  expect(probe.mock.calls).toEqual([
    ['/usr/bin/exiv2', ['--version']], ['/usr/bin/ffmpeg', ['-version']], ['/usr/bin/ffprobe', ['-version']],
  ]);
  expect(result.tools.map(tool => tool.status)).toEqual(['available', 'available', 'available']);
  expect(result.tools.every(tool => tool.version?.length === 200)).toBe(true);
  expect(Number.isNaN(Date.parse(result.checkedAt))).toBe(false);
});

test('a missing or broken tool does not hide the independent results of the others', async () => {
  const result = await getEnvironmentDiagnostics(async file => {
    if (file.endsWith('/exiv2')) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    if (file.endsWith('/ffmpeg')) throw Object.assign(new Error('permission'), { code: 'EACCES' });
    return 'ffprobe version 7.1\nmore output';
  });
  expect(result.tools.map(tool => tool.status)).toEqual(['missing', 'error', 'available']);
  expect(result.tools[0].message).toContain('安装');
  expect(result.tools[1].message).toContain('权限');
  expect(result.tools[2].version).toBe('ffprobe version 7.1');
});

test('empty output and timeouts are errors rather than installed and usable', async () => {
  const result = await getEnvironmentDiagnostics(async file => {
    if (file.endsWith('/exiv2')) return ' \n';
    throw Object.assign(new Error('timeout'), { killed: true });
  });
  expect(result.tools.every(tool => tool.status === 'error')).toBe(true);
  expect(result.tools[0].message).toContain('版本');
  expect(result.tools[1].message).toContain('超时');
});
