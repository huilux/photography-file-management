# 缩略图预览修复设计：迁移到 sharp + 自有磁盘缓存

- 日期：2026-07-30
- 状态：历史设计，核心功能已实施；原文中的待办和代码示例不作为当前实现依据。特别是“网格尚未虚拟化”的记录已过时，现有实现使用 `VirtualMediaGrid` 与 `VirtualFilmstrip`。现状以 [V1 功能规格](../../v1-functional-specification.md)、源码与测试为准。
- 相关代码：`src/main/services/thumbnail.ts`、`src/renderer/components/Thumbnail.tsx`、`src/main/index.ts`、`vite.main.config.ts`、`forge.config.ts`

## 1. 背景与根因

当前图片无法预览。根因在 `src/main/services/thumbnail.ts`：

- 普通图片（`kind === 'image'`）依赖 `nativeImage.createThumbnailFromPath(filePath, {width, height})` 生成缩略图。
- RAW 内嵌预览路径（`embeddedRawPreview`）最终也调用同一个 `nativeThumbnail`。
- 而 Electron 官方文档对 `nativeImage.createThumbnailFromPath` 的平台标注为 **macOS Windows**，Linux 上未实现，调用会 reject（社区 Issue #45102 报为 `... is not a function`）。
- `nativeThumbnail` 的 `try/catch` 吞掉该错误返回 `null`，于是 image/raw 分支一路 fall through 到函数末尾，返回 `source: 'unavailable'`，前端 `Thumbnail.tsx` 因 `dataUrl` 为 null 渲染“无预览”占位。

这与项目定位冲突：`docs/adr/0003-linux-first.md` 明确“第一版仅正式支持 Linux”。

佐证现象：视频路径走 `ffmpeg` 出图 + `nativeImage.createFromBuffer`（Linux 可用），视频缩略图反而能显示；只有静态图片与 RAW 不行——与根因完全吻合。

## 2. 目标

- 在 Linux 上恢复 image / RAW / video 三类缩略图预览。
- 单目录上千张图片时浏览流畅：滚动按需加载、并发受限、二次进入目录命中磁盘缓存秒开。
- 不破坏现有 `ThumbnailResult` 契约与 IPC 接口。
- 保持 ADR 0003 的 Linux-first 约束。

## 3. 非目标

- 不做跨会话与 Dolphin/Nautilus 共享的 freedesktop 缩略图缓存（`~/.cache/thumbnails/`）。本期使用自有缓存目录。
- 不做缩略图预生成 / 后台扫描；仍为按需生成。
- 不引入新的视频/RAW 解码器，沿用 `ffmpeg` / `exiv2`。
- 不改 Windows/macOS 的优先支持策略（仍以 Linux 为准）。

## 4. 总体架构

把缩略图链路改为四层管道：

```
[渲染] Thumbnail 组件
   │  ① 滚动懒加载（IntersectionObserver）：仅可见卡片请求
   │  ② 模块内存 cache（已有，保留）：会话内命中直接返回
   ▼  IPC: mediaThumbnail(path, size)
[主进程] thumbnail.ts  getThumbnail()
   │  ③ 并发队列（信号量，上限 N）：超出排队
   ▼
[主进程] thumbnail-cache.ts  查/写磁盘缓存
   │  key = md5(归一化绝对路径) + size 档位
   │  命中且 mtime+size 校验通过 → 返回 dataURL
   │  未命中 ↓
   ▼
[主进程] sharp 生成（image / raw 内嵌 / video 海报 统一走 sharp）
   │  → jpeg buffer → base64 dataURL → 回写缓存
```

替换点：`nativeImage.createThumbnailFromPath` 整体移除；三条 kind 路径的缩放收口到 sharp。

新增三个主进程模块，职责单一、便于独立测试：

| 模块 | 职责 |
|---|---|
| `services/thumbnail.ts`（改造） | 编排：校验 → 入队 → 查缓存 → 生成 → 回写 |
| `services/thumbnail-cache.ts`（新增） | 磁盘缓存读写、mtime/size 校验、fail 记录 |
| `services/thumbnail-queue.ts`（新增） | 并发信号量 |

## 5. 模块详设

### 5.1 `thumbnail-cache.ts`

- **缓存目录**：`app.getPath('userData')/thumbnail-cache/`。目录在首次访问时懒创建（`fs.mkdir({ recursive: true })`）。
- **归一化路径**：缓存键基于 `path.resolve(filePath)` 的 MD5（前端经 `absolutePathSchema` 已 resolve，主进程再 resolve 一次以保稳妥）。
- **size 档位归一化**：`bucketFor(size)` 向上取整到 `{256, 512, 1024, 2048}`；`size > 2048` 归 2048。
  - 160、184 → 256；520 → 512；760 → 1024；1800 → 2048。
  - 命中策略：该档位缓存存在且校验通过即返回，浏览器端再缩放到显示尺寸。
- **每条缓存两个文件**：
  - `<md5(path)>_<bucket>.jpg` —— JPEG 数据
  - `<md5(path)>_<bucket>.json` —— 索引：`{ mtimeMs, size, width, height }`
- **fail 记录**：`<md5(path)>_<bucket>.fail`，JSON `{ createdAt: ISO, mtimeMs, reason? }`，**7 天过期**。读取时同时校验 `mtimeMs === stats.mtimeMs`——若文件已被修改/替换（mtime 变了），视为 fail 失效并删除、重新尝试。否则会出现"坏文件被用户修复后永远不重试"的真 bug。
- **统一的 mtime 校验**：所有命中分支（hit / upscale-source / fail）一律先校验记录里的 `mtimeMs === stats.mtimeMs`，确保缓存/失败结论对应的仍是同一份文件内容。校验失败一律按 miss 处理（自愈删除旧条目）。
- **避免重复解码原图（关键优化）**：未命中本档时，先向上查更大档位缓存（依次 stat `{1024,2048}` 等更大档的 `.json`，至多 3 次元数据读）。若存在有效更大档缓存，返回其 `.jpg` buffer 与源档位，由生成器用 `sharp(largerBuffer).resize(targetBucket)` 缩小产出——**不再读原图、不再重跑 exiv2/ffmpeg**。一次解码，多档复用。对 RAW（每次未命中都要重跑 exiv2 提取）和视频（重跑 ffmpeg）收益最大。
- **复用文件 stat**：`read/write` 接口接收调用方已取得的 `Stats`（来自 `assertRealFile` 的 `lstat`），避免缓存校验时二次 stat。
- **公开接口**（草案）：
  - `read(path, bucket, stats): Promise<{ kind:'hit'; dataUrl; width; height } | { kind:'upscale-source'; buffer; width; height } | { kind:'fail' } | { kind:'miss' }>`
    - `hit` = 本档命中且校验通过
    - `upscale-source` = 本档未命中但存在有效更大档缓存，返回该 buffer 供 sharp 缩小
    - `fail` = 命中未过期 fail 记录
    - `miss` = 全未命中（含索引损坏自愈、fail 过期已自删除）
  - `write(path, bucket, data: { buffer; mtimeMs; size; width; height }, stats): Promise<void>`
  - `writeFail(path, bucket, reason?): Promise<void>`

### 5.2 `thumbnail-queue.ts`

- Promise 信号量，上限 `Math.max(2, Math.min(8, os.cpus().length - 1))`。
- `run<T>(task: () => Promise<T>): Promise<T>`：满则排队，空槽释放后执行。
- 外层限流；sharp 内部 libvips 自带线程池。两层共同把上千张涌入压成稳定流。

### 5.3 `thumbnail.ts`（改造）

- `assertRealFile` 沿用，其返回的 `Stats` 一路传入缓存层复用，避免二次 stat。
- `getThumbnail(filePath, size)`：
  1. `stats = await assertRealFile(filePath)`；计算 `bucket = bucketFor(size)`。
  2. **per-path 串行**：以 `md5(path)` 为 key 接入互斥链（见 5.3.1）。同一文件的所有请求顺序执行，使后到的请求能命中先到的写入。
  3. 进入并发队列。
  4. `cache.read(path, bucket, stats)`：
     - `hit` → 直接返回（`source:'cache'`，见契约）。
     - `fail` → 返回 `source:'unavailable'`，不调 sharp。
     - `upscale-source` → **用返回的更大档 buffer 生成**：`sharp(buffer).resize({ width:bucket, height:bucket, fit:'inside', withoutEnlargement:true }).jpeg(...)`，跳过读原图 / 重跑 exiv2 / ffmpeg。
     - `miss` → 按 kind 从原始来源生成（见下）。
  5. 原始来源生成（仅 `miss`）：
     - image：`sharp(filePath).resize({ width: bucket, height: bucket, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true })`，`toBuffer({ resolveWithObject: true })` 拿 `{ data, info }`。
     - raw：沿用 `embeddedRawPreview` 中 exiv2 提取内嵌预览的逻辑，把提取出的预览文件交给 sharp 缩放（替换原 `nativeThumbnail`）。
     - video：沿用 `ffmpegPoster` 出 PNG buffer，交给 sharp 缩放（替换 `nativeImage.createFromBuffer`）。
  6. 生成成功 → `cache.write(...)`，返回 dataURL；`width/height` 取自 sharp `info`。
  7. 生成失败 → `cache.writeFail(...)`，返回 `source:'unavailable'`。
- dataURL 构造：`data:image/jpeg;base64,${buffer.toString('base64')}`。
- 移除 `nativeImage` 的 import（除非其他地方仍需）。

### 5.3.1 per-path 串行化（避免重复读原图）

`thumbnail.ts` 模块级维护 `chains = new Map<string, Promise<unknown>>()`，key = `md5(path)`。
- 进入 `getThumbnail` 时，取当前链尾 `prev = chains.get(key) ?? Promise.resolve()`，把执行体接在它后面：`const next = prev.then(() => runQueue(task)); chains.set(key, next);`，最后 `await next`，并在 settle 后若 `chains.get(key) === next` 则 `delete`。
- 执行体内完成“查缓存 → 生成 → 写缓存”全过程。
- 目的：同一文件的不同档位 / 重复请求**顺序执行**，后到请求能看到先到刚写入的缓存（hit 或 upscale-source）：
  - 同 `(path, bucket)` 重复请求（组件重渲染、React StrictMode 双调 effect、多卡片同档）→ 第二次直接 hit，不重复生成。
  - 同 path 不同 bucket 并发 → 不会两个 bucket 同时 miss 各自读原图；先生成的大档可被后续小档 upscale 复用。
- 与并发队列正交：**不同 path 之间仍并行**（受队列槽限制），仅同一 path 内部串行。
- 已知 inherent 代价：若同文件的请求按“小档 → 大档”顺序到达（如先 512 后 1024），大档只能读原图生成（已有的更小档无法 upscale）。这等价于“要更清晰的图就得读一次原图”，不可彻底避免——除非预生成最大档（对上千张网格代价过高，不做）。真实链路下原图读取 ≈ 该文件被主动查看的高清档数（1–2 次）。

### 5.4 契约

`ThumbnailResult`（`src/shared/contracts.ts`）保持现有字段不变：
```ts
{ dataUrl: string | null; width: number | null; height: number | null; source: ThumbnailSource; message?: string }
```
`source` 复用现有联合；如已有 `'native' | 'embedded-preview' | 'video-poster' | 'unavailable'`，则：
- 命中缓存 → 返回 `source` 记为 `'cache'`（若联合未含，则追加该字面量；实现时以现有契约为准，避免破坏类型）。
- 生成成功沿用对应语义 source（`'embedded-preview'`、`'video-poster'` 等）。

> 实现时先读 `contracts.ts` 确认 `ThumbnailSource` 联合，按最小改动决定是否新增 `'cache'`。

### 5.5 `Thumbnail.tsx`（渲染端）

- 保留模块级 `cache = new Map()`。
- **懒加载仅对网格卡片启用**（上千张场景才需要）。inspector（单张选中）、lightbox canvas（单张大图）、filmstrip（用户已聚焦的小条）走 `lazy={false}` 即时加载——它们本就是用户主动关注的少数图。
- **IntersectionObserver.root 必须指向 `.media-grid`**（`styles.css:1495`，`overflow:auto`）。注意外层 `.media-grid-wrap` 是 `overflow:hidden` 不滚动；**若误用 `root:null`（浏览器视口），因网格容器本身占满视口、卡片相对视口恒为可见，懒加载会静默失效**——全部卡片仍会立即请求。这是必测项。
- 实现：`BrowserWorkspace` 用 ref 持有 `.media-grid` 元素，经 prop（如 `lazy` + `root`）或 React context 下发给网格内的 `Thumbnail`；进入视口（`threshold: 0.1`）才发 IPC。
- placeholder 先渲染以维持卡片布局与网格尺寸；加载完成后保留 `<img>`（内存 cache 命中不重复请求）；组件卸载时 `disconnect` observer。
- **已知瓶颈（本期不解决）**：网格本身是全量渲染（`visibleFiles.map`），未做列表虚拟化。上千张时 DOM 节点数本身会带来布局/内存开销。本期靠图片懒加载 + 缓存消除图片解码卡顿；DOM 虚拟化作为独立后续工作。

## 6. 错误处理与降级

| 情况 | 行为 |
|---|---|
| sharp 解码失败 | 写 `.fail` → 返回 `source:'unavailable'` |
| 缓存目录不可写 / 磁盘满 | 降级：跳过持久化，仍返回生成结果 |
| 写入中途崩溃 / 残缺文件 | 写缓存用 temp 文件 + `rename` 原子落盘；下次读到残缺（`.jpg` 缺失或 `.json` 非法 JSON）按 miss 处理并删除自愈 |
| 索引 `.json` 损坏 | 当未命中，删除 `.json`/`.jpg`，重新生成 |
| 缓存命中但 `.jpg` 解不开 | 删除该条，重新生成 |
| 缓存 mtimeMs 与当前文件不一致 | hit/upscale/fail 一律视为失效，删除条目按 miss 重生成（文件被改写） |
| 文件不存在 / 符号链接 | `assertRealFile` 抛错 → 前端 catch 显示占位 |
| `.fail` 未过期且 mtime 一致 | 返回 unavailable，不调 sharp |
| `.fail` 已过期（>7 天）或 mtime 不一致 | 删除，重新尝试 |

原则：缓存层任何异常都不能让缩略图整体不可用——生成成功就用，持久化失败就降级为内存。

## 7. 测试

沿用 `tests/services.test.ts` 风格，新增：

- `thumbnail-cache`：
  - 命中 / 未命中
  - mtime 变化判失效（hit / upscale / fail 三种记录 mtime 不符均失效删除）
  - size 档位路由正确
  - **本档未命中但更大档存在 → 返回 `upscale-source` buffer**，且生成器不读原图
  - 索引损坏自愈（删除并视为未命中）
  - 残缺缓存（`.jpg` 缺失 / `.json` 非法）按 miss 自愈
  - fail 记录写入、未过期命中、过期重试、mtime 变化后重试
- `thumbnail-queue`：并发数不超上限、超额排队、任务完成释放槽位
- `thumbnail`：image / raw / video 三路径生成（fixtures 小图），断言返回 dataURL 且 width/height 合理；失败路径返回 unavailable
- `thumbnail` per-path 串行：同一 path 的多个并发请求（同 bucket / 跨 bucket），不出现两次 miss 同时读原图；同 bucket 重复请求第二次必命中缓存（mock 生成函数断言调用次数）
- `Thumbnail.tsx` 懒加载：`lazy` 且未进入 root 视口时不发 IPC；进入后发一次；`lazy={false}` 立即发（mock IntersectionObserver）

## 8. 打包与依赖

### 8.1 新增依赖

- `sharp`（最新稳定版）。

### 8.2 打包配置改动（关键风险）

1. **`vite.main.config.ts`**：`external` 数组追加 `'sharp'`，避免 Vite 尝试 bundle 原生模块。
2. **`forge.config.ts`**：`packagerConfig.asar` 由 `true` 改为
   ```ts
   asar: { unpack: 'node_modules/sharp/**' }
   ```
   原因：sharp 的 `.node` 原生二进制困在 asar 内无法被 Node 加载，必须 unpack。

### 8.3 原生模块假设（实现时优先验证）

- sharp ≥0.30 基于 Node-API，ABI 稳定，Electron 主进程可直接 `require`，**通常无需 electron-rebuild**。
- 实现第一步：在 Electron 主进程跑通 `require('sharp')` 并对一张样图生成缩略图，验证该假设后再铺开功能。

## 9. 开放问题 / 验证清单

- [ ] `contracts.ts` 中 `ThumbnailSource` 是否含 `'cache'`，按最小改动决定是否新增。
- [x] IntersectionObserver 的 `root`：已确认滚动容器是 `.media-grid`（`styles.css:1495`，`overflow:auto`）；外层 `.media-grid-wrap` 是 `overflow:hidden` 不可作 root，`root:null` 会使懒加载失效。
- [ ] sharp `mozjpeg` 需运行时 libvips 支持；若预编译包不含，退回普通 `jpeg`。
- [ ] 打包后验证 unpack 出来的 sharp 能在 asar + OnlyLoadApp fuse 下正常加载。
- [ ] `upscale-source` 档位选择：取"大于目标档的最小已存在档"（例：目标 256 时优先用 512 而非 2048，减少缩放跨度与解码大图开销）。实现时确认遍历顺序为从小到大。
- [ ] upscale 路径是二次 JPEG 压缩（源 jpg 解码再压 jpeg），小档有轻微代际损失；可接受，大档（lightbox 2048）恒走 miss 直出原图无此问题。
- [ ] 缓存目录无回收上限；长期使用会无限增长。本期不做 LRU，记录为后续工作项。
- [ ] 网格未做列表虚拟化；上千张 DOM 节点本身是瓶颈。本期不解决，记录为后续工作项。
