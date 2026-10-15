import fs from 'node:fs/promises';
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ClassificationService } from '../src/main/services/classification';

let base: string;
let root: string;
let service: ClassificationService;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'classification-live-'));
  root = path.join(base, 'media');
  await fs.mkdir(root);
  service = new ClassificationService(path.join(base, 'state'));
});
afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });

async function prepare(count: number) {
  for (let index = 1; index <= count; index += 1) await fs.writeFile(path.join(root, `shot${index}.JPG`), `photo-${index}`);
  return service.createPlan({ root, rules: [{ id: 'jpg', folderName: 'JPG', extensions: ['JPG'] }], sidecarExtensions: [] });
}

test('a destination occupied after batch validation is preserved and earlier moves are rolled back', async () => {
  const plan = await prepare(2);
  const second = plan.moves[1];
  service.setProgressListener((progress) => {
    if (progress.phase === 'moving' && progress.completed === 1) writeFileSync(second.target, 'incoming file');
  });
  const result = await service.executePlan(plan.id);
  expect(result.status).toBe('rolled-back');
  expect(await fs.readFile(second.target, 'utf8')).toBe('incoming file');
  expect(await fs.readFile(second.source, 'utf8')).toBe('photo-2');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('photo-1');
  await expect(fs.lstat(plan.moves[0].target)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await service.getRecoverySummary()).toEqual({ required: false });
});

test('a not-yet-moved source edited during the batch stays in place while completed moves return', async () => {
  const plan = await prepare(2);
  const second = plan.moves[1];
  service.setProgressListener((progress) => {
    if (progress.phase === 'moving' && progress.completed === 1) appendFileSync(second.source, '-edited');
  });
  expect((await service.executePlan(plan.id)).status).toBe('rolled-back');
  expect(await fs.readFile(second.source, 'utf8')).toBe('photo-2-edited');
  expect(await fs.readFile(plan.moves[0].source, 'utf8')).toBe('photo-1');
  await expect(fs.lstat(second.target)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await service.getUndoSummary()).toEqual({ available: false });
});

test('a replacement at the source path cannot inherit the original authorization', async () => {
  const plan = await prepare(1);
  const move = plan.moves[0];
  service.setProgressListener((progress) => {
    if (progress.phase === 'moving') {
      renameSync(move.source, path.join(base, 'kept-original'));
      writeFileSync(move.source, 'replacement');
    }
  });
  expect((await service.executePlan(plan.id)).status).toBe('rolled-back');
  expect(await fs.readFile(move.source, 'utf8')).toBe('replacement');
  expect(await fs.readFile(path.join(base, 'kept-original'), 'utf8')).toBe('photo-1');
  await expect(fs.lstat(move.target)).rejects.toMatchObject({ code: 'ENOENT' });
});
