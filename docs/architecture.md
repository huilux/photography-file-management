# 架构说明

应用使用 Electron、React、TypeScript 和 CSS。正式支持 Linux；读取磁盘当前状态，不维护持久素材数据库。领域名称见[术语表](glossary.md)，行为约束见[功能规格](functional-specification.md)。

## 进程与信任边界

| 层 | 职责 | 入口 |
| --- | --- | --- |
| 主进程 | 窗口、路径校验、文件服务、系统程序和操作互斥 | [src/main/index.ts](../src/main/index.ts)、[IPC](../src/main/ipc.ts) |
| 预加载 | 向渲染器暴露类型化的有限 IPC 能力，跟踪未完成写请求 | [src/preload/index.ts](../src/preload/index.ts) |
| 渲染器 | 六工作区、列表虚拟化、预览与交互状态 | [src/renderer/App.tsx](../src/renderer/App.tsx) |
| 共享定义 | 领域类型、IPC 合约及格式规则 | [src/shared/](../src/shared/) |

渲染器启用沙箱、上下文隔离和 Web 安全，关闭 Node.js 集成，窗口拒绝任意导航和新窗口。渲染器请求不是文件授权：主进程重新解析路径，检查普通文件、符号链接、文件身份、目标范围和计划有效性。

## 服务划分

服务位于 [src/main/services/](../src/main/services/)。

| 能力 | 模块 | 约束 |
| --- | --- | --- |
| 浏览和扫描 | `browser.ts`、`scan.ts`、`filesystem.ts` | 即时读取；不跟随符号链接 |
| 目录对账 | `reconcile.ts` | 只对当前计划授权的单侧或冲突文件提供清理 |
| 素材导入 | `import-service.ts`、`import-scanner.ts`、`import-plan.ts`、`import-executor.ts`、`import-recovery.ts` | 只读来源、无覆盖复制；中断保留成功副本 |
| 导入归类 | `classification.ts`、`classification-recovery.ts`、`sidecars.ts` | 同盘移动，日志、回滚和最近一次撤销 |
| 重复文件 | `duplicate-service.ts`、`duplicates.ts` | 分阶段内容比较；清理前与保留副本重新逐块比较 |
| 元数据和缩略图 | `metadata.ts`、`thumbnail*.ts` | 外部工具读取、有限并发、按文件观察失效的可重建缓存 |
| 原图和视频 | `original-image.ts`、`video-playback.ts`、`read-only-media.ts` | 按需签发只读临时地址，关闭查看后释放 |
| 延时体检 | `timelapse-audit.ts`、`timelapse-analysis.ts` | 只读检查与可取消任务；报告不授予写权限 |
| 设置与外部打开 | `preferences.ts`、`open-with.ts` | 应用偏好；受控系统操作 |

主进程入口在应用就绪前取得 Electron 单实例锁，同一用户数据目录只允许一个实例初始化存储与 IPC。后续启动立即退出，并通知主实例恢复、显示和聚焦现有窗口；不将启动参数作为文件操作授权。实例锁不协调外部文件管理器或其他程序。

素材导入与归类拥有不同的计划、执行和恢复状态机。它们只共享无副作用的基础能力及 [file-operation-lock.ts](../src/main/services/file-operation-lock.ts) 的全局互斥。媒体执行、对账清理、重复清理、撤销和对应恢复经过该锁；待恢复状态在主进程阻止新媒体写操作，不能靠切换界面绕过。设置重置使用独立的偏好更新队列，窗口卸载保护还会跟踪预加载待完成写请求，不能将这两种机制都称为媒体操作锁。

导入校验方式锁定在计划中；可选 SHA-256 模式在新副本发布前重新读取来源和副本，使用固定缓冲、文件描述符身份与 ctime 核对，并响应停止。旧恢复记录缺少方式字段仍按原有大小校验处理。

计划授权、导入空文件能力探测、复制发布顺序、归类完成标记及故障恢复判定详见[文件操作与恢复设计](file-operations.md)。

原图与视频协议只接受主进程签发的随机令牌，不将路径拼入公开地址。授权请求校验主窗口来源；读取使用不跟随末级符号链接的文件描述符，核对预期身份和 ctime。视频支持 GET/HEAD 和单段 Range。窗口重载、关闭或渲染器退出会释放资源。这些检查不是对并发原地写入的原子快照。

[read-only-media.ts](../src/main/services/read-only-media.ts) 是原图与视频的共同只读流基础，分别最多保留 8、16 个地址；流绑定文件描述符，释放地址会销毁活动流。IPC 校验主框架，授权完成时再次检查框架仍是原请求者；窗口已替换的迟到授权立即释放。地址必须精确匹配，不接受拼接路径、查询参数或通用文件读取请求。

[CSP](../index.html) 分别在 img-src 与 media-src 允许原图/视频协议；注册 secure、standard、stream 不等于跳过 CSP。[权限策略](../src/main/viewer-permissions.ts) 只允许当前主窗口主框架的全屏请求，拒绝相机、麦克风及其他浏览器权限。改播放器时不能放宽通用 IPC、设备权限或任意导航。

## 缩略图调度与缓存

采用 sharp 统一普通图片、RAW 内嵌预览和视频海报的方向、缩放与编码，避免依赖平台缩略图服务。使用应用私有缓存，不共享系统文件管理器的缩略图缓存，不启动预生成整盘素材的后台索引。以下约束用于保持大目录滚动与原图查看的响应速度，修改预览管线时应一并检查。

- [thumbnail.ts](../src/main/services/thumbnail.ts) 按路径和尺寸档位合并在途请求；不同档位独立排队，使大图不必等待同一路径的小图。队列优先处理 2048 档，其次 1024 档，再处理网格小图；已开始的任务不被抢占。并发上限由主进程根据 CPU 数量限制在 2～8。
- 同路径同档位的显式重新生成，必须排在已有普通读取之后，后续消费者共享重建请求；普通或失败缓存不能满足显式重试。这种串行关系不能扩大为同路径全部尺寸串行，否则大图会重新被小图队列阻塞。
- [thumbnail-cache.ts](../src/main/services/thumbnail-cache.ts) 使用 256、512、1024、2048 档位，成功、失败与较大档位命中均校验文件身份、ctime 及渲染版本。较大缓存可以缩小生成目标档位，小图不能放大冒充高清图。修改方向或像素生成规则时更新渲染版本，避免旧图和旧失败记录遮挡修复。
- [thumbnail-render.ts](../src/main/services/thumbnail-render.ts) 使用 sharp 在缩放前处理 EXIF 方向，输出不放大、不裁切的 JPEG。RAW 优先使用内嵌图方向，仅缺失时调用父文件方向读取；临时提取目录在 finally 中清理。缓存写入失败不应阻止已经生成的图像显示。
- [Thumbnail.tsx](../src/renderer/components/Thumbnail.tsx) 的成功内存缓存同时限制数量与字节估算，当前为 128 项、24 MiB；无图失败不进入成功缓存，解码失败移除对应缓存。文件切换使旧响应失效，错误及重试层不随图片变换，不将重试按钮嵌套进素材选择按钮。

档位向上归一化并封顶，例如 520 会落在 1024，而非 512；网格请求控制在 512 以内，检查器和大图使用较大档位。失败记录当前七天过期，但显式重新生成必须立即绕过它。缓存索引损坏或 JPEG 缺失按未命中处理；浏览器解码失败由组件移除成功缓存并提供重建。较大 JPEG 再缩小会产生二次有损编码，不能用缓存尺寸推断原图细节。

128 项和 24 MiB 只限制模块持有的 data URL 数量及字符串字节估算，不包含当前画面引用、原图解码或 Chromium GPU 内存，不能据此声称整个应用内存固定。按需原图及二至四图上限同样用于控制解码压力。

当前提交到主进程的缩略图任务没有随滚动取消的接口；可见区域加载与优先级减少积压，但不能承诺取消后台解码。

磁盘缓存由 `thumbnail-cache.ts` 管理，固定上限 1 GiB，首次访问扫描既有缓存并建立文件大小索引；后续写入增量更新，不为每张新预览重扫整个目录。缓存读取、写入、容量淘汰和清理通过独立队列串行；目录观测批次失败时，也需等待已派发观测结束再释放队列。按路径及尺寸档位成组淘汰，运行时命中更新最近使用次序，重启后以缓存修改时间初始化。设置页显式刷新用量时重新扫描并保留当前会话的使用观察。管理只接受内部文件名格式的普通文件，跳过链接、目录和未知项；拒绝链接根目录，不递归删除应用数据。缓存失败仍可显示已生成的图像，当前界面内存与后续生成不会因清理磁盘缓存而禁用。

回归入口：[缩略图队列](../tests/thumbnail-queue.test.ts)、[服务优先级与重建](../tests/thumbnail-service.test.ts)、[缓存失效](../tests/thumbnail-cache.test.ts)、[RAW 方向](../tests/thumbnail-raw-orientation.test.ts)、[组件缓存与重试](../tests/thumbnail-component.test.tsx)。sharp 是原生依赖；修改依赖或打包时同时检查 [Vite external](../vite.main.config.ts) 与 [Forge ASAR 解包配置](../forge.config.ts)，并执行生产封装验证。

## 异步读取与视图状态

目录扫描、检查器、筛选和大图会同时读取同一路径。路径相同不代表结果仍适用于当前界面，作用域、文件观察及请求代次必须共同判断。

- [BrowserWorkspace.tsx](../src/renderer/screens/BrowserWorkspace.tsx) 按当前目录列表隔离元数据缓存和在途请求；检查器、拍摄时间排序与筛选复用读取。带警告结果不作为成功缓存，保留的旧字段只用于显示。大图刷新传回的是本次原始读取结果，不能把合并后的旧显示字段用于筛选。
- 显式刷新替代旧在途请求。尚未结束的旧消费者采用较新的请求或结果，不能在批量筛选提交时再次覆盖新值；替代结果只保留到相关旧消费者退出，不形成无界历史。拍摄时间排序先完成一轮读取再统一应用，不能让单项提前返回破坏批量提交。
- [use-file-metadata.ts](../src/renderer/lib/use-file-metadata.ts) 以原始路径、身份和 ctime 对应的 revision 读取；[metadata-file-info.ts](../src/renderer/lib/metadata-file-info.ts) 生成只读显示副本。显示观察不能反向改写操作计划身份，也不能因更新显示副本而循环触发读取；确认设备或 inode 已变化时不能沿用旧媒体字段。
- [BrowserDirectoryTree.tsx](../src/renderer/components/BrowserDirectoryTree.tsx) 只缓存目录层级、数量与警告，不缓存整棵树的媒体数组。可见行通过 IntersectionObserver 排队，最多两项后台读取；离开视口、卸载或旧观察器的待办跳过，错误不自动无限重试。父工作区当前列表优先于旧树观察，进入目录不额外发起重复读取。
- 导航、来源扫描、计划生成及偏好保存均遵守最后一次有效请求；切换范围时清除旧计划。App 的导航与主题响应只合并其负责字段；保存失败保留当前可用界面并显示失败，不能恢复旧工作区、目录或主题。
- 归类用途列表的拍摄时间读取最多四项并发，失败可单独重试；缓存只保存成功或正常缺失时间，当前上限 8,000 项。进度限频，停止或切换目录后不再提交剩余读取，也不接受旧回包。

浏览成功元数据缓存只保留最近 128 项；文件名/元数据清除恢复对应输入焦点。批量任务取消通常是停止派发及丢弃结果，不强行打断已提交的普通元数据请求；延时体检另有向外部子进程传递取消信号的路径。

[metadata.ts](../src/main/services/metadata.ts) 以 execFile 参数数组调用固定媒体工具，限制超时及输出，不通过 shell 拼接路径。可读字段过滤空值、过长值及二进制厂商/预览注释；“全部元数据”是经过筛选的可读字段，不是原始文件完整转储。缺少预览或媒体字段不影响按文件名对账、按后缀归类或按字节查重，不能将格式解码能力当作文件操作准入条件。

回归入口：[元数据刷新与乱序响应](../tests/metadata-retry.test.tsx)、[文件观察](../tests/metadata-file-observation.test.ts)、[目录导航](../tests/browser-navigation.test.tsx)、[文件树](../tests/browser-directory-tree.test.tsx)、[归类拍摄时间](../tests/classification-capture-time.test.tsx)。

## 界面维护

现行视觉令牌与工作台布局集中在 [workbench.css](../src/renderer/workbench.css)，由 [main.tsx](../src/renderer/main.tsx) 在基础样式之后加载。修改控件或面板时优先复用语义变量，深浅主题一起调整；危险、警告、成功与焦点有独立语义，不能只靠颜色表达状态。

默认采用目录树、接触表和可收起检查器，优先支持跨目录定位及一次扫描多张照片；逐张细节交给共用大图和对比。借鉴的是摄影软件的中性背景、工具位置稳定和面板可隐藏原则，不引入素材库、评分、编辑工具或它们的快捷键。默认单张大图审片布局属于另一个交互方案，不能在视觉调整中隐式替换网格默认行为。

常规侧栏宽 112px，窄窗口 96px，工作区标题高 48px；浏览路径行 40px、工具行 44px、面板标题 36px、状态栏 28px。正文采用中文无衬线字体、13px 与 1.5 行高，常规控件最小高度 30px。具体响应式覆盖以样式源码为准；确认等关键操作使用更大的点击区域。

- [VirtualMediaGrid.tsx](../src/renderer/components/VirtualMediaGrid.tsx) 的行高计算与 3:2 照片框、卡片文字和间距耦合。修改 CSS 时同步核对计算及顶部照片锚点，避免虚拟项重叠、跳动或滚动后无法访问。
- [PreviewPanel.tsx](../src/renderer/components/PreviewPanel.tsx) 管理画布，[ExposureSummary.tsx](../src/renderer/components/ExposureSummary.tsx) 复用已有参数，[MetadataFields.tsx](../src/renderer/components/MetadataFields.tsx) 管理概要/全部字段。拍摄参数条不增加读取，不遮挡画面；错误与加载不继承旋转和缩放。
- [ConfirmationModal.tsx](../src/renderer/components/ConfirmationModal.tsx) 处理确认层的焦点限制、Esc 与关闭返回；[ViewerDialog.tsx](../src/renderer/components/ViewerDialog.tsx) 处理查看弹层，媒体控件保留自己的方向键和 Tab。不要用工作区全局查询恢复其他查看器的焦点。
- 导入计划内容独立滚动，底部主要操作保持可达；路径浮层、设置保存栏及恢复入口也需在长中文内容下检查。视觉修改不能改变确认、停止、恢复或主进程文件授权。

4px 间距基线、字重、分隔线和表面层级共同组织信息；使用系统中文字体，无需联网字体。常规面板不加装饰渐变、重阴影或持续动画，悬停不改变布局；选中与键盘焦点独立，保留 prefers-reduced-motion 的降级覆盖。正文与次要信息的设计对比度目标均为至少 4.5:1，照片叠字、透明表面及深浅主题需按实际背景复核，不能仅以令牌色对比或自动检查无明确违规作为全部通过的证明。

回归入口：[浏览布局](../tests/browser-layout.test.tsx)、[网格锚点](../tests/virtual-media-grid-viewport.test.tsx)、[共享预览](../tests/media-preview.test.tsx)、[对比](../tests/photo-comparison.test.tsx)，以及[原生窗口检查](../tests/electron/README.md)。人工检查尺寸、主题和状态的统一要求见[贡献指南](../CONTRIBUTING.md)。

系统应用由 [open-with.ts](../src/main/services/open-with.ts) 枚举 Desktop Entry，使用 GIO 参数数组启动，拒绝未枚举应用；不能直接执行桌面文件里的 Exec 字符串。启动器采用分离进程和忽略标准流，等待短期启动器结果，不等待外部应用关闭。共用查看器仅在用户明确选择“记住”时按后缀保存关联；沿用 `reconcile.defaultApplications` 字段不代表能力只属于对账，恢复系统默认只清除当前后缀。

## 只读体检与性能边界

[timelapse-analysis.ts](../src/main/services/timelapse-analysis.ts) 是不依赖渲染器的分析模块；[timelapse-audit.ts](../src/main/services/timelapse-audit.ts) 管理扫描、取消、最多四项读取和最终状态复核。内容哈希使用 256 KiB 缓冲，元数据只保留分析字段；报告按路径建立局部映射，避免每个问题项重复遍历全部素材。任务 ID、主框架归属、停止后等待退出及旧进度过滤都必须保留。报告不是归类或清理授权。

通用目录属性读取每批最多 32 项，递归子目录逐个处理，避免并发量随层级相乘。导入扫描每批最多发送 250 项并让出事件循环；完整快照、计划和选择索引仍随文件数增长，固定的是复制缓冲，不是整个任务内存。不能用截断扫描结果换取速度后继续签发清理或复制授权。

浏览网格、胶片条、导入分组图库和对账列表按视口渲染；对账还需处理不同高度的冲突行。重复结果每页最多挂载 100 个文件，同一组可以跨页；选择、保留判断和清理确认仍使用完整组。组内已选数量每个可见组计算一次，避免为每行重复遍历超大组；扫描结果和清理确认路径仍随完整结果规模增长。重复扫描先用大小与 64 KiB 前缀排除候选，两项直接逐块比较，更多项用完整 SHA-256；确认清理时的重新逐块比较属于额外安全 I/O，不应计为扫描性能回退。

环境诊断位于 `environment-diagnostics.ts`，只以参数数组运行固定路径的版本查询，限制超时与输出。新维护 IPC 校验当前主窗口主框架且拒绝参数，在途诊断合并。设置模块按需挂载，离开后丢弃迟到结果；诊断不安装软件，不触及素材或恢复状态。

性能回归使用合成目录、可控响应和流验证并发、派发、虚拟化及进度限频。它们不能证明真实 200 GB 复制吞吐、所有 RAW/视频解码、实际拔卡或断电行为；验证方式及适用范围见[测试与验收依据](testing.md)。

## 任务报告

`task-reports.ts` 只保存导入/归类服务返回的结果快照，不与两种执行器共享传输或恢复状态机。主进程注入同一个报告存储对象，串行原子保存与保留最近 10 份记录；正常操作结果不因报告写入失败而回滚。历史读取通过普通文件描述符、UUID、格式及大小限制校验，损坏记录单独警告。完整报告和过滤结果仍随文件数增长，分页只限制界面挂载。

报告导出由原生文件选择器授权，使用排他新建、文件和目录同步；经过全局 `report` 操作锁、恢复门禁及预加载待完成写计数。导入来源及其别名禁止写入，失败仅清理身份仍一致的本次新建导出文件。报告始终不是执行授权或当前磁盘状态索引。

## 计划检查与预扫描

`preparation-ipc.ts` 按 UUID 管理主窗口主框架发起的准备任务，提供限频进度、取消及导航/退出收尾。`PreparationContext` 将 AbortSignal 和阶段进度送入目录批次、复制计划哈希及归类计划构建；取消后不发布计划。任务结束或失败时释放监听并中止剩余读取。

渲染器 `usePreparationTask` 在更换任务、范围或卸载时取消旧请求，按 ID 接收进度并丢弃迟到结果。准备任务不占用媒体执行锁，不替代执行前重新校验；复制计划的硬链接能力探测仍有目标端临时写入与 finally 清理。取舍见 [ADR-0013](adr/0013-cancellable-preparation-tasks.md)。

## 本地存储

应用使用 Electron 的 `app.getPath('userData')`，具体路径随系统和运行环境而异。

| 文件或目录 | 内容 | 性质 |
| --- | --- | --- |
| `preferences.json` | 用户规则、路径及工作区偏好 | 持久设置；损坏时先备份再恢复默认值 |
| `task-reports/` | 最近 10 份导入与归类结果快照 | 可查看/导出的历史报告，非恢复依据 |
| `thumbnail-cache/` | 版本化的图片、RAW 内嵌图及视频海报缓存 | 可重建技术缓存 |
| `classification-recovery.json` | 归类/撤销恢复检查点（兼容旧单文件记录） | 待恢复时必须保留 |
| `classification-journal/` | 检查点引用的计划快照与追加状态日志 | 与归类恢复检查点一并保留 |
| `classification-undo.json` | 最近一次成功归类的撤销依据 | 不构成长期操作历史 |
| `import-recovery-plan.json`、`import-recovery-checkpoint.json`、`import-recovery-folders.jsonl` | 未完成复制的计划、检查点和目录依据 | 用于确认并清理本任务半成品 |

部分查看偏好保存在渲染器本地存储中；视频不保存播放位置。缓存、设置和恢复记录的作用不同，不能通过删除整个应用数据目录解决预览或启动问题。排查时使用界面的重新生成、重试或恢复入口；共享记录前先脱敏。

## 验证入口

测试集中在 [tests/](../tests/)，以临时文件系统夹具验证无覆盖、来源只读、取消、回滚、文件替换及恢复门禁，React 测试覆盖查看器和工作区状态。行为与测试的对应关系见[测试与验收依据](testing.md)。真实 Electron 窗口检查单独维护在 [tests/electron/](../tests/electron/README.md)。

基于路径的系统移动、删除和回收站调用仍存在最后一次校验后的竞态窗口。缩小窗口和记录恢复依据不能等同于操作系统级隔离；更换该边界需重新评估执行及恢复契约。
