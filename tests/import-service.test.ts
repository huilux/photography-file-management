import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImportPlanRequest, ImportScanEvent } from '../src/shared/contracts';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { ImportExecutor } from '../src/main/services/import-executor';
import { buildImportPlan } from '../src/main/services/import-plan';
import { ImportService } from '../src/main/services/import-service';
import type { ImportSourceSnapshot } from '../src/main/services/import-scanner';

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

  it('keeps the newer prepared plan when an older request finishes later', async () => {
    const { storage, source, destination } = await makeFixture();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let buildCount = 0;
    const service = new ImportService(storage, new FileOperationLock(), {
      buildPlan: async (
        snapshot: ImportSourceSnapshot,
        request: ImportPlanRequest,
      ) => {
        buildCount += 1;
        if (buildCount === 2) await firstGate;
        return buildImportPlan(snapshot, request);
      },
    });
    const scanId = crypto.randomUUID();
    service.startScan({ scanId, sourceRoot: source, includeHidden: false });
    await service.waitForScanForTests(scanId);
    const request = {
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    };

    const initial = await service.createPlan(request);
    expect(Reflect.get(service, 'plan')).toBe(initial);
    const older = service.createPlan(request);
    expect(Reflect.get(service, 'plan')).toBeNull();
    const newer = await service.createPlan(request);
    releaseFirst();

    await expect(older).rejects.toThrow(/过期/u);
    expect(Reflect.get(service, 'plan')).toBe(newer);
  });

  it('invalidates an in-flight plan request when the current scan is cancelled', async () => {
    const { storage, source, destination } = await makeFixture();
    let releasePlan!: () => void;
    const planGate = new Promise<void>((resolve) => {
      releasePlan = resolve;
    });
    const service = new ImportService(storage, new FileOperationLock(), {
      buildPlan: async (snapshot, request) => {
        await planGate;
        return buildImportPlan(snapshot, request);
      },
    });
    const scanId = crypto.randomUUID();
    service.startScan({ scanId, sourceRoot: source, includeHidden: false });
    await service.waitForScanForTests(scanId);

    const planning = service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    });
    service.cancelScan(scanId);
    releasePlan();

    await expect(planning).rejects.toThrow(/过期/u);
    expect(Reflect.get(service, 'plan')).toBeNull();
  });

  it('executes only its current prepared plan and clears that scan after completion', async () => {
    const { storage, source, destination } = await makeFixture();
    const service = new ImportService(storage, new FileOperationLock());
    const scanId = crypto.randomUUID();
    service.startScan({ scanId, sourceRoot: source, includeHidden: false });
    await service.waitForScanForTests(scanId);
    const plan = await service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/photo.JPG'],
    });

    const result = await service.executePlan(plan.id);

    expect(result).toMatchObject({ status: 'completed', copied: 1 });
    await expect(fs.readFile(path.join(destination, 'A', 'photo.JPG'), 'utf8'))
      .resolves.toBe('image');
    expect(Reflect.get(service, 'plan')).toBeNull();
    expect(Reflect.get(service, 'snapshot')).toBeNull();
    await expect(service.executePlan(plan.id)).resolves.toMatchObject({
      status: 'blocked',
      copied: 0,
    });
  });

  it('delegates stop to the active executor and clears prepared state after cleanup', async () => {
    const { storage, source, destination } = await makeFixture();
    const largePath = path.join(source, 'A', 'large.BIN');
    await fs.writeFile(largePath, Buffer.alloc(1024 * 1024 + 64, 3));
    const lock = new FileOperationLock();
    let service!: ImportService;
    const executor = new ImportExecutor(storage, lock, {
      afterChunk: async (entry) => {
        if (entry.relativePath === 'A/large.BIN') service.requestStop();
      },
    });
    service = new ImportService(storage, lock, { buildPlan: buildImportPlan, executor });
    const scanId = crypto.randomUUID();
    service.startScan({ scanId, sourceRoot: source, includeHidden: false });
    await service.waitForScanForTests(scanId);
    const plan = await service.createPlan({
      scanId,
      destinationRoot: destination,
      selectedFileIds: ['A/large.BIN'],
    });

    const result = await service.executePlan(plan.id);

    expect(result).toMatchObject({ status: 'stopped', copied: 0 });
    expect(service.isRunning).toBe(false);
    expect(Reflect.get(service, 'plan')).toBeNull();
    await expect(fs.stat(path.join(destination, 'A', 'large.BIN')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });
});
