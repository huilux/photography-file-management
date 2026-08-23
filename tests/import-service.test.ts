import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImportScanEvent } from '../src/shared/contracts';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { ImportService } from '../src/main/services/import-service';

const temporaryDirectories: string[] = [];

async function makeFixture(): Promise<{
  storage: string;
  source: string;
  destination: string;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'photography-import-service-'));
  temporaryDirectories.push(root);
  const storage = path.join(root, 'storage');
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await fs.mkdir(storage);
  await fs.mkdir(path.join(source, 'A'), { recursive: true });
  await fs.mkdir(destination);
  await fs.writeFile(path.join(source, 'A', 'photo.JPG'), 'image');
  return { storage, source, destination };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('ImportService', () => {
  it('builds a plan only from the completed active scan snapshot', async () => {
    const { storage, source, destination } = await makeFixture();
    const service = new ImportService(storage, new FileOperationLock());
    const events: ImportScanEvent[] = [];
    service.setScanListener((event) => events.push(event));
    const scanId = crypto.randomUUID();

    const started = service.startScan({ scanId, sourceRoot: source, includeHidden: false });

    expect(started).toEqual({ scanId, sourceRoot: path.resolve(source) });
    await expect(service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    })).rejects.toThrow(/扫描.*完成/u);
    await service.waitForScanForTests(scanId);
    expect(events.at(-1)).toMatchObject({ type: 'complete', scanId });

    const plan = await service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    });

    expect(plan.scanId).toBe(scanId);
    expect(plan.summary.copy).toBe(1);
  });

  it('invalidates the first snapshot when a second scan starts', async () => {
    const { storage, source, destination } = await makeFixture();
    const secondSource = path.join(path.dirname(source), 'second-source');
    await fs.mkdir(secondSource);
    await fs.writeFile(path.join(secondSource, 'second.JPG'), 'second');
    const service = new ImportService(storage, new FileOperationLock());
    const firstScanId = crypto.randomUUID();
    service.startScan({ scanId: firstScanId, sourceRoot: source, includeHidden: false });
    await service.waitForScanForTests(firstScanId);
    const secondScanId = crypto.randomUUID();

    service.startScan({
      scanId: secondScanId,
      sourceRoot: secondSource,
      includeHidden: false,
    });

    await expect(service.createPlan({
      scanId: firstScanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    })).rejects.toThrow(/过期/u);
    await service.waitForScanForTests(secondScanId);
  });

  it('emits cancellation and does not retain a cancelled snapshot', async () => {
    const { storage, source, destination } = await makeFixture();
    const service = new ImportService(storage, new FileOperationLock());
    const events: ImportScanEvent[] = [];
    service.setScanListener((event) => events.push(event));
    const scanId = crypto.randomUUID();
    service.startScan({ scanId, sourceRoot: source, includeHidden: false });

    service.cancelScan(scanId);
    await service.waitForScanForTests(scanId);

    expect(events).toContainEqual({ type: 'cancelled', scanId });
    expect(events.some((event) => event.type === 'complete')).toBe(false);
    await expect(service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    })).rejects.toThrow(/完成/u);
  });
});
