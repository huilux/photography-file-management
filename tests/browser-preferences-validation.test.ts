import { expect, test } from 'vitest';
import { preferencesPatchSchema } from '../src/main/validation';

test('浏览位置通过首选项校验并保留，拒绝相对路径', () => {
  const patch = preferencesPatchSchema.parse({ browser: { currentDirectory: '/photos/2026' } });
  expect(patch.browser?.currentDirectory).toBe('/photos/2026');
  expect(preferencesPatchSchema.safeParse({ browser: { currentDirectory: '../outside' } }).success).toBe(false);
});
