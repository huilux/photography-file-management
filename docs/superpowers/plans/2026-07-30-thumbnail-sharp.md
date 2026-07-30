# 缩略图 sharp 迁移 + 磁盘缓存 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把缩略图生成从 Linux 不可用的 `nativeImage.createThumbnailFromPath` 迁移到 sharp，并加上档位归一化的自有磁盘缓存 + 并发限流 + per-path 串行 + 渲染端懒加载，使单目录上千张图片在 Linux 上流畅预览。

**Architecture:** 主进程拆为 `thumbnail-queue`（并发信号量）、`thumbnail-cache`（磁盘缓存 + mtime 校验 + fail 记录）、`thumbnail`（service：编排 + per-path 串行 + sharp 生成）三层，经依赖注入组装到 ipc。渲染端 `Thumbnail` 用 IntersectionObserver 懒加载（root 指向 `.media-grid`）。

**Tech Stack:** Electron 42.8.0（主进程 Node-API）、sharp、vitest 2.1.9、React 19、TypeScript 7。

## Global Constraints

- **Linux-first**（ADR 0003）；外部二进制固定路径 `/usr/bin/ffmpeg`、`/usr/bin/exiv2`（沿用 metadata.ts 既有约定）。
- **不破坏 `ThumbnailResult` 字段**（`src/shared/contracts.ts:83-89`），仅在 `source` 联合追加 `'cache'`。
- 测试用 vitest（`npm test` = `vitest run`），类型用 `npm run typecheck` = `tsc --noEmit`。
- 现有代码用相对路径导入、无路径别名；新代码沿用。
- 提交信息沿用项目风格：中文 + `类型：描述`（如 `功能：…`、`完善：…`）。
- 每个任务结束 `npm run typecheck && npm test` 必须通过后再 commit。

## File Structure

- **Create** `src/main/services/thumbnail-queue.ts` — 并发信号量工厂。
- **Create** `src/main/services/thumbnail-cache.ts` — 磁盘缓存（档位、mtime 校验、fail、原子写）。
- **Create** `src/main/services/thumbnail-render.ts` — sharp 生成（统一收口 image/raw/video 来源）。
- **Modify** `src/main/services/thumbnail.ts` — 改为 service（编排 + per-path 串行），移除 `nativeImage`。
- **Modify** `src/shared/contracts.ts:87` — `ThumbnailSource` 追加 `'cache'`。
- **Modify** `src/main/ipc.ts` — `IpcServices` 增 `thumbnail`，handler 调用 service。
- **Modify** `src/main/index.ts` — 组装 cache/queue/service。
- **Modify** `vite.main.config.ts` — `external` 追加 `'sharp'`。
- **Modify** `forge.config.ts` — `asar` 改为 `{ unpack: 'node_modules/sharp/**' }`。
- **Modify** `src/renderer/components/Thumbnail.tsx` — 懒加载（`lazy` + `root`）。
- **Modify** `src/renderer/screens/BrowserWorkspace.tsx` — 传 `root` ref 给网格 Thumbnail。
- **Create** `tests/thumbnail-queue.test.ts`、`tests/thumbnail-cache.test.ts`、`tests/thumbnail-render.test.ts`、`tests/thumbnail-service.test.ts`、`tests/thumbnail-component.test.tsx`。
- **Modify** `package.json` — 加 `sharp` 依赖、`jsdom` devDep。

---

## Task 1: 契约扩展 ThumbnailSource

**Files:**
- Modify: `src/shared/contracts.ts:83-89`

**Interfaces:**
- Produces: `ThumbnailResult.source` 联合类型新增 `'cache'`，供后续 service 返回缓存命中时使用。

- [ ] **Step 1: 修改 `source` 联合**

把 `src/shared/contracts.ts:87` 改为：

```ts
  source: 'native' | 'embedded-preview' | 'video-poster' | 'cache' | 'unavailable';
```

- [ ] **Step 2: 验证类型与测试**

Run: `npm run typecheck && npm test`
Expected: 两条命令均通过（纯类型追加，不改运行时行为）。

- [ ] **Step 3: Commit**

```bash
git add src/shared/contracts.ts
git commit -m "完善：缩略图 source 联合追加 cache 命中态"
```

---

## Task 2: thumbnail-queue（并发信号量）

**Files:**
- Create: `src/main/services/thumbnail-queue.ts`
- Test: `tests/thumbnail-queue.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ThumbnailQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
}
export function createThumbnailQueue(concurrency: number): ThumbnailQueue;
```

`run` 满载时排队，空槽释放后执行 task；task 抛错时错误透传且释放槽位。

- [ ] **Step 1: 写失败测试 `tests/thumbnail-queue.test.ts`**

```ts
import { describe, expect, test } from 'vitest';
import { createThumbnailQueue } from '../src/main/services/thumbnail-queue';

describe('thumbnail-queue', () => {
  test('limits concurrency and releases slots', async () => {
    const queue = createThumbnailQueue(2);
    let active = 0;
    let peak = 0;
    const task = async (label: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return label;
    };

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((label) => queue.run(() => task(label))),
    );

    expect(results).toEqual([1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });

  test('releases the slot when a task rejects', async () => {
    const queue = createThumbnailQueue(1);
    await expect(queue.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run tests/thumbnail-queue.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 写最小实现 `src/main/services/thumbnail-queue.ts`**

```ts
export interface ThumbnailQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export function createThumbnailQueue(concurrency: number): ThumbnailQueue {
  let active = 0;
  const waiters: Array<() => void> = [];

  const next = (): void => {
    if (active >= concurrency || waiters.length === 0) return;
    const resolve = waiters.shift()!;
    active += 1;
    resolve();
  };

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const acquire = active < concurrency;
      if (acquire) active += 1;
      const wait = acquire ? Promise.resolve() : new Promise<void>((resolve) => waiters.push(resolve));
      return wait.then(() =>
        task().finally(() => {
          active -= 1;
          next();
        }),
      );
    },
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run tests/thumbnail-queue.test.ts`
Expected: PASS（2 passed）。

- [ ] **Step 5: typecheck + 全量测试 + commit**

```bash
npm run typecheck && npm test
git add src/main/services/thumbnail-queue.ts tests/thumbnail-queue.test.ts
git commit -m "功能：新增缩略图并发限流队列"
```

---

## Task 3: thumbnail-cache（磁盘缓存）

**Files:**
- Create: `src/main/services/thumbnail-cache.ts`
- Test: `tests/thumbnail-cache.test.ts`

**Interfaces:**
- Produces（被 Task 5 service 消费）：

```ts
export const THUMBNAIL_BUCKETS = [256, 512, 1024, 2048] as const;
export type ThumbnailBucket = (typeof THUMBNAIL_BUCKETS)[number];
export function bucketFor(size: number): ThumbnailBucket;

export type CacheLookup =
  | { kind: 'hit'; dataUrl: string; width: number; height: number }
  | { kind: 'upscale-source'; buffer: Buffer; width: number; height: number }
  | { kind: 'fail' }
  | { kind: 'miss' };

export interface ThumbnailCache {
  read(filePath: string, bucket: ThumbnailBucket, stats: { mtimeMs: number; size: number }): Promise<CacheLookup>;
  write(filePath: string, bucket: ThumbnailBucket, data: { buffer: Buffer; width: number; height: number }, stats: { mtimeMs: number; size: number }): Promise<void>;
  writeFail(filePath: string, bucket: ThumbnailBucket, reason: string, stats: { mtimeMs: number }): Promise<void>;
}
export function createThumbnailCache(cacheDirectory: string): ThumbnailCache;
```

行为：所有命中分支先校验 `record.mtimeMs === stats.mtimeMs`，不符按 miss 并删除旧条目；`.json` 非法或 `.jpg` 缺失按 miss 自愈；写用 temp + `rename` 原子落盘；写失败 swallow（service 拿到生成结果仍可返回）。`upscale-source` 取“大于目标档的最小已存在档”。

- [ ] **Step 1: 写失败测试 `tests/thumbnail-cache.test.ts`**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createThumbnailCache, bucketFor } from '../src/main/services/thumbnail-cache';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-cache-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const stats = (mtimeMs: number) => ({ mtimeMs, size: 1234 });

describe('bucketFor', () => {
  test('rounds up to nearest bucket, clamps to max', () => {
    expect(bucketFor(96)).toBe(256);
    expect(bucketFor(184)).toBe(256);
    expect(bucketFor(256)).toBe(256);
    expect(bucketFor(520)).toBe(1024);
    expect(bucketFor(1800)).toBe(2048);
    expect(bucketFor(9999)).toBe(2048);
  });
});

describe('thumbnail-cache', () => {
  test('miss then hit on second read', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';

    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
    await cache.write(file, 256, { buffer: Buffer.from('jpg-bytes'), width: 256, height: 200 }, stats(1000));

    const hit = await cache.read(file, 256, stats(1000));
    expect(hit.kind).toBe('hit');
    if (hit.kind === 'hit') {
      expect(hit.width).toBe(256);
      expect(hit.dataUrl).toContain('base64');
    }
  });

  test('mtime change invalidates a hit into miss', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 256, { buffer: Buffer.from('x'), width: 1, height: 1 }, stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('hit');
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });

  test('returns upscale-source when only a larger bucket exists', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 1024, { buffer: Buffer.from('big'), width: 1024, height: 800 }, stats(1000));

    const result = await cache.read(file, 256, stats(1000));
    expect(result.kind).toBe('upscale-source');
    if (result.kind === 'upscale-source') {
      expect(result.buffer.toString()).toBe('big');
      expect(result.width).toBe(1024);
    }
  });

  test('upscale respects mtime', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/photo.jpg';
    await cache.write(file, 1024, { buffer: Buffer.from('big'), width: 1024, height: 800 }, stats(1000));
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });

  test('corrupt index self-heals into miss', async () => {
    const dir = await tmp();
    const cache = createThumbnailCache(dir);
    const file = '/tmp/photo.jpg';
    await cache.write(file, 256, { buffer: Buffer.from('x'), width: 1, height: 1 }, stats(1000));
    // corrupt the index by finding the json file and overwriting it
    const entries = await fs.readdir(dir);
    const jsonFile = entries.find((e) => e.endsWith('.json'))!;
    await fs.writeFile(path.join(dir, jsonFile), '{ not valid json');
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('miss');
  });

  test('fail record is honored while fresh, retried when mtime changes', async () => {
    const cache = createThumbnailCache(await tmp());
    const file = '/tmp/bad.jpg';
    await cache.writeFail(file, 256, 'decode error', stats(1000));
    expect((await cache.read(file, 256, stats(1000))).kind).toBe('fail');
    expect((await cache.read(file, 256, stats(2000))).kind).toBe('miss');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run tests/thumbnail-cache.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 写实现 `src/main/services/thumbnail-cache.ts`**

```ts
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';

export const THUMBNAIL_BUCKETS = [256, 512, 1024, 2048] as const;
export type ThumbnailBucket = (typeof THUMBNAIL_BUCKETS)[number];

const FAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function bucketFor(size: number): ThumbnailBucket {
  for (const bucket of THUMBNAIL_BUCKETS) {
    if (size <= bucket) return bucket;
  }
  return THUMBNAIL_BUCKETS[THUMBNAIL_BUCKETS.length - 1];
}

export type CacheLookup =
  | { kind: 'hit'; dataUrl: string; width: number; height: number }
  | { kind: 'upscale-source'; buffer: Buffer; width: number; height: number }
  | { kind: 'fail' }
  | { kind: 'miss' };

interface IndexRecord {
  mtimeMs: number;
  size: number;
  width: number;
  height: number;
}

interface FailRecord {
  createdAt: string;
  mtimeMs: number;
  reason: string;
}

export interface ThumbnailCache {
  read(filePath: string, bucket: ThumbnailBucket, stats: { mtimeMs: number; size: number }): Promise<CacheLookup>;
  write(filePath: string, bucket: ThumbnailBucket, data: { buffer: Buffer; width: number; height: number }, stats: { mtimeMs: number; size: number }): Promise<void>;
  writeFail(filePath: string, bucket: ThumbnailBucket, reason: string, stats: { mtimeMs: number }): Promise<void>;
}

const SWALLOW = (): void => {};

function keyOf(filePath: string): string {
  return crypto.createHash('md5').update(path.resolve(filePath)).digest('hex');
}

function largerBuckets(bucket: ThumbnailBucket): ThumbnailBucket[] {
  return THUMBNAIL_BUCKETS.filter((value) => value > bucket);
}

export function createThumbnailCache(cacheDirectory: string): ThumbnailCache {
  const ensureDir = async (): Promise<void> => {
    await fs.mkdir(cacheDirectory, { recursive: true }).catch(SWALLOW);
  };

  const dataPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.jpg`);
  const indexPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.json`);
  const failPath = (key: string, bucket: ThumbnailBucket): string =>
    path.join(cacheDirectory, `${key}_${bucket}.fail`);

  async function readJson<T>(file: string): Promise<T | null> {
    try {
      const raw = await fs.readFile(file, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async function atomicWrite(file: string, data: Buffer | string): Promise<void> {
    await ensureDir();
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }

  async function removeStale(key: string, bucket: ThumbnailBucket): Promise<void> {
    await Promise.all([
      fs.unlink(dataPath(key, bucket)).catch(SWALLOW),
      fs.unlink(indexPath(key, bucket)).catch(SWALLOW),
      fs.unlink(failPath(key, bucket)).catch(SWALLOW),
    ]);
  }

  return {
    async read(filePath, bucket, stats) {
      await ensureDir();
      const key = keyOf(filePath);

      // 1. fail record
      const fail = await readJson<FailRecord>(failPath(key, bucket));
      if (fail) {
        const fresh = Date.now() - new Date(fail.createdAt).getTime() < FAIL_TTL_MS;
        const sameFile = fail.mtimeMs === stats.mtimeMs;
        if (fresh && sameFile) return { kind: 'fail' };
        await fs.unlink(failPath(key, bucket)).catch(SWALLOW);
      }

      // 2. exact bucket hit
      const index = await readJson<IndexRecord>(indexPath(key, bucket));
      if (index && index.mtimeMs === stats.mtimeMs) {
        try {
          const buffer = await fs.readFile(dataPath(key, bucket));
          return {
            kind: 'hit',
            dataUrl: `data:image/jpeg;base64,${buffer.toString('base64')}`,
            width: index.width,
            height: index.height,
          };
        } catch {
          await removeStale(key, bucket);
        }
      } else if (index) {
        await removeStale(key, bucket);
      }

      // 3. upscale-source: smallest larger bucket that is fresh
      for (const larger of largerBuckets(bucket)) {
        const largerIndex = await readJson<IndexRecord>(indexPath(key, larger));
        if (!largerIndex || largerIndex.mtimeMs !== stats.mtimeMs) continue;
        try {
          const buffer = await fs.readFile(dataPath(key, larger));
          return { kind: 'upscale-source', buffer, width: largerIndex.width, height: largerIndex.height };
        } catch {
          await removeStale(key, larger);
        }
      }

      return { kind: 'miss' };
    },

    async write(filePath, bucket, data, stats) {
      const key = keyOf(filePath);
      const record: IndexRecord = {
        mtimeMs: stats.mtimeMs,
        size: stats.size,
        width: data.width,
        height: data.height,
      };
      try {
        await atomicWrite(dataPath(key, bucket), data.buffer);
        await atomicWrite(indexPath(key, bucket), JSON.stringify(record));
        await fs.unlink(failPath(key, bucket)).catch(SWALLOW);
      } catch {
        // persistence is best-effort; caller still has the generated bytes
      }
    },

    async writeFail(filePath, bucket, reason, stats) {
      const key = keyOf(filePath);
      const record: FailRecord = {
        createdAt: new Date().toISOString(),
        mtimeMs: stats.mtimeMs,
        reason,
      };
      try {
        await atomicWrite(failPath(key, bucket), JSON.stringify(record));
      } catch {
        SWALLOW();
      }
    },
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run tests/thumbnail-cache.test.ts`
Expected: PASS（全部用例）。

- [ ] **Step 5: typecheck + 全量测试 + commit**

```bash
npm run typecheck && npm test
git add src/main/services/thumbnail-cache.ts tests/thumbnail-cache.test.ts
git commit -m "功能：新增缩略图磁盘缓存与档位归一化"
```

---

## Task 4: sharp 依赖 + renderThumbnail

**Files:**
- Modify: `package.json`（加 `sharp`）
- Modify: `vite.main.config.ts`
- Modify: `forge.config.ts`
- Create: `src/main/services/thumbnail-render.ts`
- Test: `tests/thumbnail-render.test.ts`

**Interfaces:**
- Produces（被 Task 5 service 消费）：

```ts
export interface RenderedThumbnail { buffer: Buffer; width: number; height: number; }
export async function renderThumbnail(source: string | Buffer, bucket: number): Promise<RenderedThumbnail>;
```

`source` 是 sharp 接受的输入：image 传文件路径，raw 内嵌预览传临时文件路径，video 海报传 PNG buffer。输出 JPEG（quality 80，mozjpeg 优先，失败回退普通 jpeg）。

- [ ] **Step 1: 安装 sharp**

Run: `npm install sharp`
Expected: `package.json` 的 `dependencies` 出现 `sharp`，`node_modules/sharp` 存在。

- [ ] **Step 2: 写失败测试 `tests/thumbnail-render.test.ts`**

```ts
import { describe, expect, test } from 'vitest';
import sharp from 'sharp';
import { renderThumbnail } from '../src/main/services/thumbnail-render';

async function syntheticImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 50, b: 50 } },
  })
    .png()
    .toBuffer();
}

describe('renderThumbnail', () => {
  test('downscales to bucket while preserving aspect ratio', async () => {
    const source = await syntheticImage(1000, 800);
    const result = await renderThumbnail(source, 256);
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.width).toBeLessThanOrEqual(256);
    expect(result.height).toBeLessThanOrEqual(256);
    // aspect ratio 1000:800 = 1.25 → width touches the bucket
    expect(result.width).toBe(256);
    expect(result.height).toBeLessThan(256);
  });

  test('does not enlarge small sources beyond original size', async () => {
    const source = await syntheticImage(120, 90);
    const result = await renderThumbnail(source, 512);
    expect(result.width).toBe(120);
    expect(result.height).toBe(90);
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `npx vitest run tests/thumbnail-render.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 4: 写实现 `src/main/services/thumbnail-render.ts`**

```ts
import sharp from 'sharp';

export interface RenderedThumbnail {
  buffer: Buffer;
  width: number;
  height: number;
}

const JPEG_OPTIONS = { quality: 80, mozjpeg: true } as const;
const JPEG_OPTIONS_FALLBACK = { quality: 80 } as const;

export async function renderThumbnail(
  source: string | Buffer,
  bucket: number,
): Promise<RenderedThumbnail> {
  const pipeline = sharp(source, { failOn: 'none' }).resize({
    width: bucket,
    height: bucket,
    fit: 'inside',
    withoutEnlargement: true,
  });

  let info: sharp.OutputInfo;
  let data: Buffer;
  try {
    ({ data, info } = await pipeline.jpeg(JPEG_OPTIONS).toBuffer({ resolveWithObject: true }));
  } catch {
    ({ data, info } = await pipeline.jpeg(JPEG_OPTIONS_FALLBACK).toBuffer({ resolveWithObject: true }));
  }

  return { buffer: data, width: info.width, height: info.height };
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run tests/thumbnail-render.test.ts`
Expected: PASS（2 passed）。

- [ ] **Step 6: 打包配置 — vite external**

修改 `vite.main.config.ts`，把 `external` 数组改为：

```ts
      external: ['electron', 'sharp', ...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
```

- [ ] **Step 7: 打包配置 — forge asar unpack**

修改 `forge.config.ts:11-12`，把：

```ts
    asar: true,
    executableName: 'photography-file-management',
```

改为：

```ts
    asar: { unpack: 'node_modules/sharp/**' },
    executableName: 'photography-file-management',
```

- [ ] **Step 8: typecheck + 全量测试 + commit**

```bash
npm run typecheck && npm test
git add package.json package-lock.json vite.main.config.ts forge.config.ts \
        src/main/services/thumbnail-render.ts tests/thumbnail-render.test.ts
git commit -m "功能：引入 sharp 渲染缩略图并配置打包"
```

> **手动验证（不在自动化内，建议在 Task 6 接入后做一次）：** `npm start` 启动应用，确认主进程无 `sharp` 加载报错（N-API 假设：sharp ≥0.30 无需 electron-rebuild）。

---

## Task 5: thumbnail service（编排 + per-path 串行）

**Files:**
- Modify: `src/main/services/thumbnail.ts`（整体重写，保留 `embeddedRawPreview`/`ffmpegPoster` 来源提取）
- Test: `tests/thumbnail-service.test.ts`

**Interfaces:**
- Consumes: `ThumbnailCache`（Task 3）、`ThumbnailQueue`（Task 2）、`renderThumbnail`（Task 4）。
- Produces（被 Task 6 ipc 消费）：

```ts
export interface ThumbnailDeps {
  cache: ThumbnailCache;
  queue: ThumbnailQueue;
  render?: typeof renderThumbnail; // 可注入，便于测试
}
export interface ThumbnailService {
  getThumbnail(filePath: string, size: number): Promise<ThumbnailResult>;
}
export function createThumbnailService(deps: ThumbnailDeps): ThumbnailService;
```

行为（见 spec §5.3 + 5.3.1）：assertRealFile → 计算 bucket → per-path 链串行 → 入队 → cache.read（hit/fail/upscale/miss）→ 生成（miss 读原来源；upscale 用返回 buffer）→ cache.write → 返回。

- [ ] **Step 1: 写失败测试 `tests/thumbnail-service.test.ts`**

```ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, mock, test } from 'vitest';
import sharp from 'sharp';
import { createThumbnailCache } from '../src/main/services/thumbnail-cache';
import { createThumbnailQueue } from '../src/main/services/thumbnail-queue';
import { createThumbnailService } from '../src/main/services/thumbnail';
import { renderThumbnail } from '../src/main/services/thumbnail-render';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-svc-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function writeImage(dir: string, name: string): Promise<string> {
  const file = path.join(dir, name);
  const buffer = await sharp({
    create: { width: 900, height: 600, channels: 3, background: { r: 10, g: 100, b: 200 } },
  })
    .png()
    .toBuffer();
  await fs.writeFile(file, buffer);
  return file;
}

function service(dir: string, render = renderThumbnail) {
  return createThumbnailService({
    cache: createThumbnailCache(path.join(dir, 'cache')),
    queue: createThumbnailQueue(2),
    render,
  });
}

describe('thumbnail service', () => {
  test('image renders and second call hits cache (render called once)', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'a.png');
    const render = mock.fn(renderThumbnail);
    const svc = service(dir, render);

    const first = await svc.getThumbnail(file, 520);
    const second = await svc.getThumbnail(file, 520);

    expect(first.dataUrl).toContain('base64');
    expect(first.source).toBe('cache');
    expect(second.source).toBe('cache');
    expect(render.mock.callCount).toBe(1);
  });

  test('per-path serialization: concurrent same-bucket requests render once', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'b.png');
    const render = mock.fn(renderThumbnail);
    const svc = service(dir, render);

    const [a, b] = await Promise.all([
      svc.getThumbnail(file, 520),
      svc.getThumbnail(file, 520),
    ]);

    // Serializing same-path requests means the second hits the cache the
    // first wrote — render runs exactly once. Without serialization both
    // would miss concurrently and render twice.
    expect(a.dataUrl).toEqual(b.dataUrl);
    expect(render.mock.callCount).toBe(1);
  });

  test('upscale from larger bucket avoids re-reading original', async () => {
    const dir = await tmp();
    const file = await writeImage(dir, 'c.png');
    const render = mock.fn(renderThumbnail);
    const svc = service(dir, render);

    await svc.getThumbnail(file, 1800); // writes bucket 2048
    const small = await svc.getThumbnail(file, 184); // bucket 256 → upscale-source

    expect(small.dataUrl).toContain('base64');
    expect(render.mock.callCount).toBe(1); // 256 came from the 2048 buffer, not original
  });

  test('missing file rejects', async () => {
    const dir = await tmp();
    const svc = service(dir);
    await expect(svc.getThumbnail(path.join(dir, 'nope.png'), 256)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run tests/thumbnail-service.test.ts`
Expected: FAIL（`createThumbnailService` 不存在 / 旧 `getThumbnail` 签名不匹配）。

- [ ] **Step 3: 重写 `src/main/services/thumbnail.ts`**

```ts
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ThumbnailResult } from '../../shared/contracts';
import { extensionOf, mediaKindForExtension } from '../../shared/media-formats';
import { assertRealFile } from './filesystem';
import {
  bucketFor,
  type ThumbnailBucket,
  type ThumbnailCache,
} from './thumbnail-cache';
import type { ThumbnailQueue } from './thumbnail-queue';
import { renderThumbnail, type RenderedThumbnail } from './thumbnail-render';

const execFileAsync = promisify(execFile);

export interface ThumbnailDeps {
  cache: ThumbnailCache;
  queue: ThumbnailQueue;
  render?: (source: string | Buffer, bucket: number) => Promise<RenderedThumbnail>;
}

export interface ThumbnailService {
  getThumbnail(filePath: string, size: number): Promise<ThumbnailResult>;
}

const UNAVAILABLE: ThumbnailResult = {
  dataUrl: null,
  width: null,
  height: null,
  source: 'unavailable',
  message: '此格式没有可用的缩略图',
};

function ffmpegPoster(filePath: string, size: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/ffmpeg',
      [
        '-v', 'error', '-ss', '0', '-i', filePath, '-frames:v', '1',
        '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease`,
        '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 30_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

async function embeddedRawPreview(filePath: string): Promise<string | null> {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-manager-preview-'));
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        '/usr/bin/exiv2',
        ['-ep', '-l', temporaryDirectory, filePath],
        { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const entries = await fs.readdir(temporaryDirectory);
    const previews = await Promise.all(
      entries.map(async (name) => {
        const previewPath = path.join(temporaryDirectory, name);
        return { path: previewPath, stats: await fs.stat(previewPath) };
      }),
    );
    previews.sort((a, b) => b.stats.size - a.stats.size);
    if (previews.length === 0) return null;
    return previews[0].path;
  } catch {
    return null;
  }
}

export function createThumbnailService(deps: ThumbnailDeps): ThumbnailService {
  const { cache, queue } = deps;
  const render = deps.render ?? renderThumbnail;
  const chains = new Map<string, Promise<unknown>>();

  async function produce(
    filePath: string,
    bucket: ThumbnailBucket,
    stats: { mtimeMs: number; size: number },
  ): Promise<ThumbnailResult> {
    const lookup = await cache.read(filePath, bucket, stats);

    if (lookup.kind === 'fail') return UNAVAILABLE;

    if (lookup.kind === 'hit') {
      return {
        dataUrl: lookup.dataUrl,
        width: lookup.width,
        height: lookup.height,
        source: 'cache',
      };
    }

    // miss or upscale-source: generate
    let source: string | Buffer | null = null;
    let semanticSource: ThumbnailResult['source'] = 'cache';
    const ext = extensionOf(path.basename(filePath));
    const kind = mediaKindForExtension(ext);

    if (lookup.kind === 'upscale-source') {
      source = lookup.buffer;
    } else if (kind === 'image') {
      source = filePath;
    } else if (kind === 'raw') {
      source = await embeddedRawPreview(filePath);
      semanticSource = 'embedded-preview';
    } else if (kind === 'video') {
      try {
        source = await ffmpegPoster(filePath, bucket);
        semanticSource = 'video-poster';
      } catch {
        source = null;
      }
    }

    if (!source) {
      await cache.writeFail(filePath, bucket, 'no source', stats);
      return UNAVAILABLE;
    }

    try {
      const rendered = await render(source, bucket);
      await cache.write(filePath, bucket, rendered, stats);
      return {
        dataUrl: `data:image/jpeg;base64,${rendered.buffer.toString('base64')}`,
        width: rendered.width,
        height: rendered.height,
        source: semanticSource,
      };
    } catch (error) {
      await cache.writeFail(
        filePath,
        bucket,
        error instanceof Error ? error.message : String(error),
        stats,
      );
      return UNAVAILABLE;
    }
  }

  return {
    getThumbnail(filePath, size) {
      const key = path.resolve(filePath);
      const prev = chains.get(key) ?? Promise.resolve();
      // A previous rejection (e.g. missing file) must NOT cascade into the next
      // request for the same path — swallow the prior rejection before chaining.
      const next = prev
        .catch(() => undefined)
        .then(() =>
          queue.run(async () => {
            const stats = await assertRealFile(filePath);
            const bucket = bucketFor(size);
            return produce(filePath, bucket, stats);
          }),
        );
      const settled = next.finally(() => {
        if (chains.get(key) === settled) chains.delete(key);
      });
      chains.set(key, settled);
      return settled;
    },
  };
}
```

> 注：per-path 链用 `path.resolve(filePath)` 作 key；`assertRealFile` 在链内执行，文件不存在时 reject 冒泡到 ipc（前端 catch），不污染链（settled 后清除）。`source` 对 image 命中用 `'cache'`，生成成功用语义 source（image 无独立语义，沿用 `'cache'`）。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run tests/thumbnail-service.test.ts`
Expected: PASS（4 passed）。

- [ ] **Step 5: typecheck + 全量测试 + commit**

```bash
npm run typecheck && npm test
git add src/main/services/thumbnail.ts tests/thumbnail-service.test.ts
git commit -m "功能：重写缩略图服务为 sharp + 缓存 + per-path 串行"
```

---

## Task 6: 接入 ipc 与主进程组装

**Files:**
- Modify: `src/main/ipc.ts`
- Modify: `src/main/index.ts`
- Delete old behavior: thumbnail.ts 不再默认导出 `getThumbnail`（已在 Task 5 替换）。

**Interfaces:**
- Consumes: `createThumbnailService`（Task 5）、`createThumbnailCache`（Task 3）、`createThumbnailQueue`（Task 2）。
- Produces: ipc `mediaThumbnail` handler 改走 service。

- [ ] **Step 1: 改 `src/main/ipc.ts`**

在 import 区把：

```ts
import { getThumbnail } from './services/thumbnail';
```

改为：

```ts
import type { ThumbnailService } from './services/thumbnail';
```

把 `IpcServices` 接口改为：

```ts
export interface IpcServices {
  preferences: PreferencesStore;
  classification: ClassificationService;
  thumbnail: ThumbnailService;
}
```

把 mediaThumbnail handler：

```ts
  ipcMain.handle(IPC.mediaThumbnail, async (_event, raw: unknown) => {
    const request = parseOrThrow(thumbnailRequestSchema, raw);
    return getThumbnail(request.path, request.size);
  });
```

改为：

```ts
  ipcMain.handle(IPC.mediaThumbnail, async (_event, raw: unknown) => {
    const request = parseOrThrow(thumbnailRequestSchema, raw);
    return services.thumbnail.getThumbnail(request.path, request.size);
  });
```

- [ ] **Step 2: 改 `src/main/index.ts`**

在 import 区追加：

```ts
import path from 'node:path';
import os from 'node:os';
import { createThumbnailCache } from './services/thumbnail-cache';
import { createThumbnailQueue } from './services/thumbnail-queue';
import { createThumbnailService } from './services/thumbnail';
```

（`path` 已 import；若 `os` 未 import 则追加。检查文件顶部，`path` 已在 line 1，`os` 需新增。）

把 `app.whenReady().then(...)` 内的 `registerIpcHandlers` 调用改为：

```ts
  const storageDirectory = app.getPath('userData');
  const thumbnailQueue = createThumbnailQueue(
    Math.max(2, Math.min(8, os.cpus().length - 1)),
  );
  const thumbnailCache = createThumbnailCache(path.join(storageDirectory, 'thumbnail-cache'));
  registerIpcHandlers(
    () => mainWindow,
    {
      preferences: new PreferencesStore(storageDirectory),
      classification: new ClassificationService(storageDirectory),
      thumbnail: createThumbnailService({ cache: thumbnailCache, queue: thumbnailQueue }),
    },
  );
```

- [ ] **Step 3: typecheck + 全量测试**

Run: `npm run typecheck && npm test`
Expected: 通过（无遗留对旧 `getThumbnail` 的引用；`nativeImage` 已从 thumbnail.ts 移除）。

- [ ] **Step 4: 手动冒烟（建议）**

Run: `npm start`
Expected: 应用启动，选择一个含图片的目录，网格显示真实缩略图（不再是“无预览”占位）；打开 lightbox 显示大图；视频显示海报。

- [ ] **Step 5: Commit**

```bash
git add src/main/ipc.ts src/main/index.ts
git commit -m "功能：将缩略图服务接入 IPC 与主进程组装"
```

---

## Task 7: 渲染端懒加载

**Files:**
- Modify: `package.json`（加 `jsdom` devDep）
- Create: `vitest.config.ts`
- Modify: `src/renderer/components/Thumbnail.tsx`
- Modify: `src/renderer/screens/BrowserWorkspace.tsx`
- Test: `tests/thumbnail-component.test.tsx`

**Interfaces:**
- Produces: `Thumbnail` 新增可选 props `{ lazy?: boolean; root?: React.RefObject<Element> | null }`。`lazy` 默认 `false`（保持 inspector/lightbox/filmstrip 即时加载）。网格卡片传 `lazy root={gridRef}`。

- [ ] **Step 1: 安装 jsdom**

Run: `npm install -D jsdom`
Expected: `package.json` 的 `devDependencies` 出现 `jsdom`。

- [ ] **Step 2: 创建 `vitest.config.ts`（默认 node 环境，保留现有服务测试）**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
```

组件测试文件用文件级 `// @vitest-environment jsdom` 注释切到 jsdom。

- [ ] **Step 3: 写失败测试 `tests/thumbnail-component.test.tsx`**

```ts
/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, mock, test } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Thumbnail } from '../src/renderer/components/Thumbnail';

let observerCbs: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];

beforeEach(() => {
  observerCbs = [];
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      observerCbs.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  (window as unknown as { photography: unknown }).photography = {
    getThumbnail: mock.fn(async () => ({
      dataUrl: 'data:image/jpeg;base64,AAAA',
      width: 256,
      height: 200,
      source: 'cache',
    })),
  };
});

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(node: React.ReactNode): Promise<void> {
  return new Promise((resolve) => {
    act(() => {
      createRoot(document.body.appendChild(document.createElement('div'))).render(node);
    });
    resolve();
  });
}

describe('Thumbnail lazy loading', () => {
  test('lazy=true does not request until intersecting', async () => {
    const api = (window as unknown as { photography: { getThumbnail: { mock: { callCount: number } } } })
      .photography;
    await mount(<Thumbnail path="/x/a.png" kind="image" size={256} lazy />);
    expect(api.getThumbnail.mock.callCount).toBe(0);

    await act(async () => {
      for (const cb of observerCbs) cb([{ isIntersecting: true }]);
    });
    expect(api.getThumbnail.mock.callCount).toBe(1);
  });

  test('lazy=false requests immediately', async () => {
    const api = (window as unknown as { photography: { getThumbnail: { mock: { callCount: number } } } })
      .photography;
    await mount(<Thumbnail path="/x/b.png" kind="image" size={256} />);
    expect(api.getThumbnail.mock.callCount).toBe(1);
  });
});
```

> 若 `react-dom/test-utils` 的 `act` 在 React 19 报 deprecated 警告但仍可用；如不可用，改用 `react-dom/client` 配合 `await Promise.resolve()` 刷新微任务。

- [ ] **Step 4: 运行测试确认失败**

Run: `npx vitest run tests/thumbnail-component.test.tsx`
Expected: FAIL（`lazy` prop 不生效 / `photography` 未调用按预期）。

- [ ] **Step 5: 改 `src/renderer/components/Thumbnail.tsx`**

在 import 后、组件内加入可见性 hook，并接收新 props。完整文件：

```tsx
import { File, FileImage, Film, ImageOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MediaKind, ThumbnailResult } from '../../shared/contracts';

const cache = new Map<string, ThumbnailResult>();

interface ThumbnailProps {
  path: string;
  kind: MediaKind;
  size?: number;
  alt?: string;
  className?: string;
  lazy?: boolean;
  root?: React.RefObject<Element | null> | null;
}

function useInView(
  enabled: boolean,
  root: React.RefObject<Element | null> | null,
): { ref: React.RefObject<HTMLDivElement | null>; inView: boolean } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(!enabled);

  useEffect(() => {
    if (!enabled || inView || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { root: root?.current ?? null, threshold: 0.1 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, inView, root]);

  return { ref, inView };
}

export function Thumbnail({
  path,
  kind,
  size = 480,
  alt = '',
  className = '',
  lazy = false,
  root = null,
}: ThumbnailProps) {
  const key = `${path}:${size}`;
  const [result, setResult] = useState<ThumbnailResult | null>(() => cache.get(key) ?? null);
  const [loading, setLoading] = useState(!cache.has(key));
  const { ref: placeholderRef, inView } = useInView(lazy, root);
  const shouldLoad = !lazy || inView;

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    const cached = cache.get(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    void window.photography
      .getThumbnail(path, size)
      .then((thumbnail) => {
        cache.set(key, thumbnail);
        if (active) setResult(thumbnail);
      })
      .catch(() => {
        if (active) {
          setResult({ dataUrl: null, width: null, height: null, source: 'unavailable' });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [key, path, size, shouldLoad]);

  if (result?.dataUrl) {
    return (
      <img
        className={`thumbnail-image ${className}`}
        src={result.dataUrl}
        alt={alt}
        draggable={false}
      />
    );
  }

  const Icon = kind === 'video' ? Film : kind === 'image' || kind === 'raw' ? FileImage : File;
  return (
    <div
      ref={lazy ? placeholderRef : undefined}
      className={`thumbnail-placeholder ${className}`}
      aria-label={loading ? '正在生成缩略图' : '无预览'}
    >
      {loading ? <span className="thumbnail-loader" /> : result ? <Icon /> : <ImageOff />}
      <span>{loading ? '生成预览' : kind.toLocaleUpperCase('en-US')}</span>
    </div>
  );
}
```

> `useInView` 始终返回 `{ ref, inView }`：`inView` 决定是否发请求（`shouldLoad = !lazy || inView`），`ref` 仅在 `lazy` 时挂到 placeholder 上以被 observe。未可见 → 不发请求；进入视口 → `inView` 翻 true → effect 重跑发请求。

- [ ] **Step 6: 改 `src/renderer/screens/BrowserWorkspace.tsx`，网格卡片传 root**

在 `BrowserWorkspace` 组件内：
- 顶部 import 追加 `useRef`：

```ts
import { useEffect, useMemo, useRef, useState, ... } from 'react';
```

- 在 `const [error, setError] = useState('');` 附近增加：

```ts
  const gridRef = useRef<HTMLDivElement>(null);
```

- 把 `<div className="media-grid" style={...}>` 改为带 ref：

```tsx
            <div
              className="media-grid"
              ref={gridRef}
              style={{ '--thumb-size': `${thumbSize}px` } as React.CSSProperties}
            >
```

- 把网格内 `<Thumbnail path={file.path} kind={file.kind} size={520} alt={file.name} />` 改为：

```tsx
                    <Thumbnail path={file.path} kind={file.kind} size={520} alt={file.name} lazy root={gridRef} />
```

> inspector（`size={760}`）、lightbox（`size={1800}`）、filmstrip（`size={160}`）的 `<Thumbnail>` **保持不变**（`lazy` 默认 false，即时加载）。

- [ ] **Step 7: 运行组件测试确认通过**

Run: `npx vitest run tests/thumbnail-component.test.tsx`
Expected: PASS（2 passed）。

- [ ] **Step 8: typecheck + 全量测试 + commit**

```bash
npm run typecheck && npm test
git add package.json package-lock.json vitest.config.ts \
        src/renderer/components/Thumbnail.tsx src/renderer/screens/BrowserWorkspace.tsx \
        tests/thumbnail-component.test.tsx
git commit -m "功能：网格缩略图滚动懒加载"
```

---

## 验收清单

- [ ] `npm run typecheck && npm test` 全绿。
- [ ] `npm start`：图片目录显示真实缩略图；选中图片 inspector 有大图；双击 lightbox 全屏；视频有海报；RAW 有内嵌预览。
- [ ] 第二次进入同一目录：缩略图秒开（磁盘缓存命中）。
- [ ] 上千张目录滚动无明显卡顿（图片懒加载生效，仅可视区发请求）。
- [ ] 损坏图片显示“无预览”占位且不阻塞其他图片。
