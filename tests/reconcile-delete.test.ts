import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ReconcileService } from '../src/main/services/reconcile';
import { FileOperationLock } from '../src/main/services/file-operation-lock';
import { readDirectFiles } from '../src/main/services/filesystem';

const temporaryDirectories: string[] = [];

async function makeTemporaryDirectory(label: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `photography-reconcile-delete-${label}-`));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeFixture(
  directory: string,
  fileName: string,
  contents = fileName,
): Promise<string> {
  const filePath = path.join(directory, fileName);
  await fs.writeFile(filePath, contents);
  return filePath;
}

async function createTrashSpy() {
  const trashed: string[] = [];
  return {
    trashed,
    trashFile: async (filePath: string) => {
      trashed.push(filePath);
      await fs.rm(filePath);
    },
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('ReconcileService deletion plans', () => {
  test('publishes display copies of companion paths without authorizing them as new subjects', async () => {
    const directoryA = await makeTemporaryDirectory('review-a');
    const directoryB = await makeTemporaryDirectory('review-b');
    const first = await writeFixture(directoryA, 'one.JPG');
    const companion = await writeFixture(directoryA, 'one.JPG.xmp', '12345');
    const second = await writeFixture(directoryA, 'two.JPG');
    await writeFixture(directoryA, 'two.JPEG');
    const ambiguous = await writeFixture(directoryA, 'two.xmp');
    const service = new ReconcileService();
    const result = await service.reconcile({ directoryA, directoryB, extensionsA: ['JPG', 'JPEG'], extensionsB: ['RW2'], sidecarExtensions: ['XMP'] });
    expect(result.cleanupCompanions?.[first]).toEqual({ attached: [{ path: companion, size: 5 }], ambiguous: [] });
    expect(result.cleanupCompanions?.[second]).toEqual({ attached: [], ambiguous: [ambiguous] });
    const trash = vi.fn();
    const rejected = await service.delete({ planId: result.planId, paths: [companion, ambiguous] }, trash);
    expect(rejected.failures.map(item => item.path)).toEqual([companion, ambiguous]);
    expect(trash).not.toHaveBeenCalled();
  });

  test.each(['RAW 接管', '新增歧义', '新增附属', '附属消失'])('清理前发现%s时保留整个素材组', async change => {
    const directoryA = await makeTemporaryDirectory('ownership-a');
    const directoryB = await makeTemporaryDirectory('ownership-b');
    const media = await writeFixture(directoryA, 'SHOOT.JPG');
    const sidecar = await writeFixture(directoryA, 'SHOOT.xmp', 'editing metadata');
    const service = new ReconcileService();
    const plan = await service.reconcile({ directoryA, directoryB, extensionsA: ['JPG'], extensionsB: ['RW2'], sidecarExtensions: ['XMP'] });
    if (change === 'RAW 接管') await writeFixture(directoryA, 'SHOOT.RW2');
    if (change === '新增歧义') await writeFixture(directoryA, 'SHOOT.JPEG');
    if (change === '新增附属') await writeFixture(directoryA, 'SHOOT.JPG.xmp');
    if (change === '附属消失') await fs.rm(sidecar);
    const spy = await createTrashSpy();
    const result = await service.delete({ planId: plan.planId, paths: [media], mode: 'permanent' }, spy.trashFile);
    expect(result).toEqual({ deletedPaths: [], failures: [{ path: media, reason: expect.stringContaining('归属') }] });
    expect(spy.trashed).toEqual([]);
    expect(await fs.readFile(media, 'utf8')).toBe('SHOOT.JPG');
    if (change !== '附属消失') expect(await fs.readFile(sidecar, 'utf8')).toBe('editing metadata');
  });

  test('清理前目录读取不完整时保留主体与附属，其他目录仍可清理', async () => {
    const directoryA = await makeTemporaryDirectory('unreadable-a');
    const directoryB = await makeTemporaryDirectory('unreadable-b');
    const media = await writeFixture(directoryA, 'SHOOT.JPG');
    const sidecar = await writeFixture(directoryA, 'SHOOT.xmp');
    const other = await writeFixture(directoryB, 'OTHER.RW2');
    let incomplete = false;
    const service = new ReconcileService(new FileOperationLock(), async (directory, extensions) => {
      const scan = await readDirectFiles(directory, extensions);
      return incomplete && directory === directoryA ? { ...scan, warnings: [{ path: sidecar, reason: 'unreadable' }] } : scan;
    });
    const plan = await service.reconcile({ directoryA, directoryB, extensionsA: ['JPG'], extensionsB: ['RW2'], sidecarExtensions: ['XMP'] });
    incomplete = true;
    const spy = await createTrashSpy();
    const result = await service.delete({ planId: plan.planId, paths: [media, other] }, spy.trashFile);
    expect(result.deletedPaths).toEqual([other]);
    expect(result.failures).toEqual([{ path: media, reason: expect.stringContaining('不完整') }]);
    expect(await fs.readFile(sidecar, 'utf8')).toBe('SHOOT.xmp');
    expect(await fs.readFile(media, 'utf8')).toBe('SHOOT.JPG');
  });

  test('批次内先固定归属，不因删除其他候选而接管原本有歧义的附属文件', async () => {
    const directoryA = await makeTemporaryDirectory('batch-a');
    const directoryB = await makeTemporaryDirectory('batch-b');
    const jpg = await writeFixture(directoryA, 'SHOOT.JPG');
    const jpeg = await writeFixture(directoryA, 'SHOOT.JPEG');
    const sidecar = await writeFixture(directoryA, 'SHOOT.xmp');
    const service = new ReconcileService();
    const plan = await service.reconcile({ directoryA, directoryB, extensionsA: ['JPG', 'JPEG'], extensionsB: ['RW2'], sidecarExtensions: ['XMP'] });
    const spy = await createTrashSpy();
    const result = await service.delete({ planId: plan.planId, paths: [jpg, jpeg] }, spy.trashFile);
    expect(result).toEqual({ deletedPaths: [jpg, jpeg], failures: [] });
    expect(await fs.readFile(sidecar, 'utf8')).toBe('SHOOT.xmp');
  });

  test('目录扫描不完整时不签发可执行的删除计划', async () => {
    const directoryA = await makeTemporaryDirectory('warning-a');
    const directoryB = await makeTemporaryDirectory('warning-b');
    const service = new ReconcileService(
      new FileOperationLock(),
      async (directory) => ({
        files: [],
        warnings: directory === directoryA
          ? [{ path: path.join(directoryA, 'BROKEN.xmp'), reason: 'permission denied' }]
          : [],
      }),
    );

    await expect(service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    })).rejects.toThrow(/目录扫描不完整/u);
  });

  test('删除媒体文件时把唯一归属的附属文件一并移入回收站', async () => {
    const directoryA = await makeTemporaryDirectory('sidecars-a');
    const directoryB = await makeTemporaryDirectory('sidecars-b');
    const media = await writeFixture(directoryA, 'PANA2392.JPG');
    const exactSidecar = await writeFixture(directoryA, 'PANA2392.JPG.xmp');
    const stemSidecar = await writeFixture(directoryA, 'PANA2392.xmp');
    const keptB = await writeFixture(directoryB, 'PANA2393.RW2');
    const spy = await createTrashSpy();
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [media] },
      spy.trashFile,
    );

    expect(deletion.failures).toEqual([]);
    expect(deletion.deletedPaths).toEqual([media, exactSidecar, stemSidecar]);
    await expect(fs.access(keptB)).resolves.toBeUndefined();
  });

  test('同一批次内的重复计划路径只处理一次', async () => {
    const directoryA = await makeTemporaryDirectory('dedupe-a');
    const directoryB = await makeTemporaryDirectory('dedupe-b');
    const media = await writeFixture(directoryA, 'IMG_001.JPG');
    const spy = await createTrashSpy();
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: [],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [media, media] },
      spy.trashFile,
    );

    expect(deletion).toEqual({ deletedPaths: [media], failures: [] });
    expect(spy.trashed).toEqual([media]);
  });

  test('主体名附属文件属于同名 RAW 时不随 JPG 删除', async () => {
    const directoryA = await makeTemporaryDirectory('ambiguous-owner-a');
    const directoryB = await makeTemporaryDirectory('ambiguous-owner-b');
    const jpeg = await writeFixture(directoryA, 'PANA4001.JPG');
    const raw = await writeFixture(directoryA, 'PANA4001.RW2');
    const rawSidecar = await writeFixture(directoryA, 'PANA4001.xmp');
    const spy = await createTrashSpy();
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [jpeg] },
      spy.trashFile,
    );

    expect(deletion).toEqual({ deletedPaths: [jpeg], failures: [] });
    await expect(fs.access(raw)).resolves.toBeUndefined();
    await expect(fs.access(rawSidecar)).resolves.toBeUndefined();
  });

  test('Darktable 版本化附属文件随对应 RAW 删除', async () => {
    const directoryA = await makeTemporaryDirectory('darktable-sidecar-a');
    const directoryB = await makeTemporaryDirectory('darktable-sidecar-b');
    const raw = await writeFixture(directoryA, 'PANA4100.RW2');
    const sidecar = await writeFixture(directoryA, 'PANA4100_01.RW2.xmp');
    const spy = await createTrashSpy();
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['RW2'],
      extensionsB: ['JPG'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [raw] },
      spy.trashFile,
    );

    expect(deletion).toEqual({ deletedPaths: [raw, sidecar], failures: [] });
  });

  test('拒绝删除未出现在主进程对账计划中的路径', async () => {
    const directoryA = await makeTemporaryDirectory('plan-scope-a');
    const directoryB = await makeTemporaryDirectory('plan-scope-b');
    const elsewhere = await makeTemporaryDirectory('plan-scope-outside');
    await writeFixture(directoryA, 'ONLY_A.JPG');
    const outside = await writeFixture(elsewhere, 'OUTSIDE.JPG');
    const trashed: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [outside] },
      async (filePath) => {
        trashed.push(filePath);
      },
    );

    expect(trashed).toEqual([]);
    expect(deletion.deletedPaths).toEqual([]);
    expect(deletion.failures).toEqual([
      { path: outside, reason: expect.stringContaining('对账计划') },
    ]);
  });

  test('已匹配行的文件不进入主进程删除授权计划', async () => {
    const directoryA = await makeTemporaryDirectory('matched-plan-a');
    const directoryB = await makeTemporaryDirectory('matched-plan-b');
    const matchedJpeg = await writeFixture(directoryA, 'MATCHED.JPG');
    await writeFixture(directoryB, 'MATCHED.RW2');
    const trashed: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: [],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [matchedJpeg] },
      async (filePath) => {
        trashed.push(filePath);
      },
    );

    expect(trashed).toEqual([]);
    expect(deletion.deletedPaths).toEqual([]);
    expect(deletion.failures).toEqual([
      { path: matchedJpeg, reason: expect.stringContaining('对账计划') },
    ]);
    await expect(fs.access(matchedJpeg)).resolves.toBeUndefined();
  });

  test('文件在扫描后发生变化时拒绝删除当前路径内容', async () => {
    const directoryA = await makeTemporaryDirectory('changed-identity-a');
    const directoryB = await makeTemporaryDirectory('changed-identity-b');
    const media = await writeFixture(directoryA, 'CHANGED.JPG', 'before');
    const trashed: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });
    await fs.writeFile(media, 'after with different size');

    const deletion = await service.delete(
      { planId: result.planId, paths: [media] },
      async (filePath) => {
        trashed.push(filePath);
      },
    );

    expect(trashed).toEqual([]);
    expect(deletion.deletedPaths).toEqual([]);
    expect(deletion.failures).toEqual([
      { path: media, reason: expect.stringContaining('发生变化') },
    ]);
    await expect(fs.readFile(media, 'utf8')).resolves.toBe('after with different size');
  });

  test.each([
    ['缺失', async (media: string) => fs.rm(media)],
    [
      '目录',
      async (media: string) => {
        await fs.rm(media);
        await fs.mkdir(media);
      },
    ],
    [
      '符号链接',
      async (media: string) => {
        await fs.rm(media);
        const replacement = `${media}.replacement`;
        await fs.writeFile(replacement, 'replacement');
        await fs.symlink(replacement, media);
      },
    ],
  ])('扫描后目标变为%s时拒绝调用回收站', async (_label, mutate) => {
    const directoryA = await makeTemporaryDirectory('unsafe-target-a');
    const directoryB = await makeTemporaryDirectory('unsafe-target-b');
    const media = await writeFixture(directoryA, 'UNSAFE.JPG');
    const trashed: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: [],
    });
    await mutate(media);

    const deletion = await service.delete(
      { planId: result.planId, paths: [media] },
      async (filePath) => {
        trashed.push(filePath);
      },
    );

    expect(trashed).toEqual([]);
    expect(deletion.deletedPaths).toEqual([]);
    expect(deletion.failures).toEqual([
      { path: media, reason: expect.any(String) },
    ]);
  });

  test('其他文件写操作持有全局锁时拒绝开始删除', async () => {
    const directoryA = await makeTemporaryDirectory('locked-delete-a');
    const directoryB = await makeTemporaryDirectory('locked-delete-b');
    const media = await writeFixture(directoryA, 'LOCKED.JPG');
    const lock = new FileOperationLock();
    const service = new ReconcileService(lock);
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });
    const release = lock.acquire('classification');

    await expect(
      service.delete({ planId: result.planId, paths: [media] }, async () => undefined),
    ).rejects.toThrow(/已有文件操作/u);
    await expect(fs.access(media)).resolves.toBeUndefined();
    release?.();
  });

  test('回收站单文件失败时继续其余目标并在批次后释放锁', async () => {
    const directoryA = await makeTemporaryDirectory('partial-trash-a');
    const directoryB = await makeTemporaryDirectory('partial-trash-b');
    const failed = await writeFixture(directoryA, 'FAILED.JPG');
    const completed = await writeFixture(directoryB, 'COMPLETED.RW2');
    const lock = new FileOperationLock();
    const service = new ReconcileService(lock);
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [failed, completed] },
      async (filePath) => {
        if (filePath === failed) throw new Error('trash unavailable');
        await fs.rm(filePath);
      },
    );

    expect(deletion.deletedPaths).toEqual([completed]);
    expect(deletion.failures).toEqual([
      { path: failed, reason: 'trash unavailable' },
    ]);
    await expect(fs.access(failed)).resolves.toBeUndefined();
    await expect(fs.access(completed)).rejects.toThrow();
    expect(lock.currentOwner).toBeNull();
  });

  test('主体文件回收失败时保留其附属文件并继续其他素材', async () => {
    const directoryA = await makeTemporaryDirectory('media-failure-a');
    const directoryB = await makeTemporaryDirectory('media-failure-b');
    const failedMedia = await writeFixture(directoryA, 'FAILED_WITH_SIDECAR.JPG');
    const keptSidecar = await writeFixture(directoryA, 'FAILED_WITH_SIDECAR.JPG.xmp');
    const completed = await writeFixture(directoryB, 'COMPLETED_WITH_FAILURE.RW2');
    const attempted: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });

    const deletion = await service.delete(
      { planId: result.planId, paths: [failedMedia, completed] },
      async (filePath) => {
        attempted.push(filePath);
        if (filePath === failedMedia) throw new Error('media trash failed');
        await fs.rm(filePath);
      },
    );

    expect(attempted).toEqual([failedMedia, completed]);
    expect(deletion.deletedPaths).toEqual([completed]);
    expect(deletion.failures).toEqual([
      { path: failedMedia, reason: 'media trash failed' },
    ]);
    await expect(fs.access(failedMedia)).resolves.toBeUndefined();
    await expect(fs.access(keptSidecar)).resolves.toBeUndefined();
  });

  test('附属文件在扫描后发生变化时保留新内容并报告失败', async () => {
    const directoryA = await makeTemporaryDirectory('changed-sidecar-a');
    const directoryB = await makeTemporaryDirectory('changed-sidecar-b');
    const media = await writeFixture(directoryA, 'SIDECAR.JPG', 'image');
    const sidecar = await writeFixture(directoryA, 'SIDECAR.JPG.xmp', 'before');
    const trashed: string[] = [];
    const service = new ReconcileService(new FileOperationLock());
    const result = await service.reconcile({
      directoryA,
      directoryB,
      extensionsA: ['JPG'],
      extensionsB: ['RW2'],
      sidecarExtensions: ['XMP'],
    });
    await fs.writeFile(sidecar, 'after with different size');

    const deletion = await service.delete(
      { planId: result.planId, paths: [media] },
      async (filePath) => {
        trashed.push(filePath);
        await fs.rm(filePath);
      },
    );

    expect(trashed).toEqual([media]);
    expect(deletion.deletedPaths).toEqual([media]);
    expect(deletion.failures).toEqual([
      { path: sidecar, reason: expect.stringContaining('发生变化') },
    ]);
    await expect(fs.readFile(sidecar, 'utf8')).resolves.toBe('after with different size');
  });
});

test.each(['invalidate', 'supersede'])('%s aborts an in-flight reconciliation before it can publish cleanup authorization', async change => {
  const a = await makeTemporaryDirectory('late-a'), b = await makeTemporaryDirectory('late-b');
  const photo = await writeFixture(a, 'ONLY.JPG');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  const service = new ReconcileService(new FileOperationLock(), async (...args) => {
    if (++reads <= 2) await gate;
    return readDirectFiles(...args);
  });
  const request = { directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] };
  const pending = service.reconcile(request);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  if (change === 'invalidate') service.clearPreparedPlans();
  const current = change === 'supersede' ? await service.reconcile(request) : null;
  release(); await rejected;
  if (current) {
    const calls: string[] = [];
    await service.delete({ planId: current.planId, paths: [photo] }, async p => { calls.push(p); });
    expect(calls).toEqual([photo]);
  }
  expect(await fs.readFile(photo, 'utf8')).toBe('ONLY.JPG');
});

test('reconciliation reports bounded directory progress and cancellation returns no partial plan', async () => {
  const a = await makeTemporaryDirectory('cancel-a'), b = await makeTemporaryDirectory('cancel-b');
  await Promise.all(Array.from({ length: 100 }, (_, index) => writeFixture(a, `${index}.JPG`)));
  const service = new ReconcileService();
  const request = { directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] };
  const previous = await service.reconcile(request);
  const controller = new AbortController(); let completed = 0;
  await expect(service.reconcile(request, { signal: controller.signal, report: progress => {
    if (progress.stage === 'checking' && progress.completed > 0) { completed = progress.completed; controller.abort(); }
  } })).rejects.toMatchObject({ name: 'AbortError' });
  expect(completed).toBeGreaterThan(0); expect(completed).toBeLessThanOrEqual(32);
  await expect(service.delete({ planId: previous.planId, paths: [path.join(a, '0.JPG')] }, async () => { throw new Error('must not delete'); })).rejects.toThrow('失效');
  expect((await fs.readdir(a)).length).toBe(100);
  expect((await service.reconcile(request)).summary.onlyA).toBe(100);
});

test('cancellation at the final publication boundary prevents reconciliation authorization', async () => {
  const a = await makeTemporaryDirectory('publish-a'), b = await makeTemporaryDirectory('publish-b');
  await writeFixture(a, 'ONLY.JPG');
  const controller = new AbortController();
  await expect(new ReconcileService().reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] }, {
    signal: controller.signal, report: progress => { if (progress.stage === 'finalizing' && progress.completed === progress.total) controller.abort(); },
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(await fs.readdir(a)).toEqual(['ONLY.JPG']);
});

test.each(['checking', 'cleaning'])('stopping reconciliation cleanup during %s preserves every unstarted file', async stage => {
  const a = await makeTemporaryDirectory('stop-a'), b = await makeTemporaryDirectory('stop-b');
  const media = await writeFixture(a, 'ONLY.JPG'); const service = new ReconcileService();
  const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] });
  const controller = new AbortController(); const removed: string[] = [];
  const result = await service.delete({ planId: plan.planId, paths: [media] }, async p => { removed.push(p); }, {
    signal: controller.signal, report: progress => { if (progress.stage === stage) controller.abort(); },
  });
  expect(result).toEqual({ stopped: true, deletedPaths: [], failures: [] }); expect(removed).toEqual([]);
  expect(await fs.readFile(media, 'utf8')).toBe('ONLY.JPG');
  expect((await service.delete({ planId: plan.planId, paths: [media] }, async p => { removed.push(p); })).deletedPaths).toEqual([media]);
});

test('stop after removing a reconciliation subject finishes its sidecars and preserves later groups', async () => {
  const a = await makeTemporaryDirectory('stop-group-a'), b = await makeTemporaryDirectory('stop-group-b');
  const first = await writeFixture(a, 'FIRST.JPG'), sidecar = await writeFixture(a, 'FIRST.JPG.xmp'), second = await writeFixture(a, 'SECOND.JPG');
  const lock = new FileOperationLock(), service = new ReconcileService(lock);
  const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: ['XMP'] });
  const controller = new AbortController();
  const result = await service.delete({ planId: plan.planId, paths: [first, second] }, async p => {
    expect(lock.currentOwner).toBe('reconcile'); await fs.rm(p); if (p === first) controller.abort();
  }, { signal: controller.signal, report() {} });
  expect(result).toEqual({ stopped: true, deletedPaths: [first, sidecar], failures: [] });
  expect(await fs.readdir(a)).toEqual(['SECOND.JPG']); expect(lock.currentOwner).toBeNull();
});


test('reconciliation stop after the final file stat prevents the first destructive call', async () => {
  const a = await makeTemporaryDirectory('final-stat-a'), b = await makeTemporaryDirectory('final-stat-b');
  const media = await writeFixture(a, 'ONLY.JPG'); const service = new ReconcileService();
  const plan = await service.reconcile({ directoryA: a, directoryB: b, extensionsA: ['JPG'], extensionsB: ['RAW'], sidecarExtensions: [] });
  const controller = new AbortController(); let cleaning = false;
  const original = fs.lstat.bind(fs);
  const stat = vi.spyOn(fs, 'lstat').mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
    const value = await original(...args);
    if (cleaning && args[0] === media) controller.abort();
    return value;
  }) as typeof fs.lstat);
  const removed: string[] = [];
  try {
    const result = await service.delete({ planId: plan.planId, paths: [media] }, async p => { removed.push(p); }, {
      signal: controller.signal, report: progress => { if (progress.stage === 'cleaning') cleaning = true; },
    });
    expect(result.stopped).toBe(true); expect(removed).toEqual([]); expect(result.failures).toEqual([]);
  } finally { stat.mockRestore(); }
});
