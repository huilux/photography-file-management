import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

async function notes(tag: string) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'photography-notes-'));
  try {
    await writeFile(path.join(cwd, 'CHANGELOG.md'), [
      '# 更新日志', '## v0.1.10', '较新版本', '## v0.1.1', '### 变更', '- 照片对比',
      '## v0.1.0', '初始版本', '## v0.0.9', '  ',
    ].join('\n'));
    return spawnSync('bash', [path.resolve('packaging/release-notes.sh'), tag], { cwd, encoding: 'utf8' });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

test('release notes select an exact version and retain its subheadings', async () => {
  const result = await notes('v0.1.1');
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe('### 变更\n- 照片对比');
});

test.each(['v0.1.2', 'v0.0.9'])('missing or empty notes block a draft for %s', async tag => {
  const result = await notes(tag);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(tag);
});
