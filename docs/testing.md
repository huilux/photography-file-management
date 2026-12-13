# 测试与验收依据

本文将现行行为约定与回归入口对应，供修改代码时选择验证范围。契约来自[功能规格](functional-specification.md)，机制见[架构说明](architecture.md)与[文件操作及恢复设计](file-operations.md)。表格表示测试的适用范围，不把过去一次运行记录当作当前已通过证明；具体断言以链接的测试源码为准。

## 基本验证

```bash
npm run typecheck
npm test
```

可在实现过程中运行单个行为文件，例如 `npm test -- tests/classification-start-stop.test.ts`；完成修改后运行全量检查。打包或原生依赖变化另运行 `npm run package`。不为文档变更增加镜像实现的测试，但需要检查链接、命令及源码描述。

文件服务测试使用临时目录；界面测试多数使用 jsdom 和受控 IPC。断言应覆盖故障或边界带来的实际行为，不能仅检查内部函数被调用。修改恢复格式、文件身份或操作后端时，同时检查兼容路径及相邻流程。

发行包另有[跨格式检查](../tests/electron/check-linux-packages.sh)和[启动检查](../tests/electron/check-package.py)。GitHub Actions 在 Ubuntu 上安装 DEB 并检查真实缩略图，其他格式核对包内容。操作步骤与证明范围见[构建与分发](build.md)。

## 媒体操作与恢复

| 范围 | 回归约束 | 测试入口 |
| --- | --- | --- |
| 查重字节进度 | 完整哈希并发累计、中途可见、比较包含差异块且不虚报未读尾部、取消后不发布、100 ms 限频、停顿时延迟发送最后一次更新和取消丢弃、UUID/路径透传、字节进度条及阶段切换清除。 | [duplicates-scan](../tests/duplicates-scan.test.ts)、[duplicates-ipc](../tests/duplicates-ipc.test.ts)、[duplicates-workspace](../tests/duplicates-workspace.test.tsx) |
| 目录读取与扫描归属 | 批次取消不返回部分列表、退出/导航收尾与新任务重试、子框架拒绝；来源扫描准备中取消、完成计划失效、旧 UUID/迟到事件隔离，确认执行的复制继续；界面卸载取消且不启动迟到根目录回退。 | [browser-read-cancellation](../tests/browser-read-cancellation.test.ts)、[import-scan-ipc](../tests/import-scan-ipc.test.ts)、[browser-navigation](../tests/browser-navigation.test.tsx)、[browser-directory-tree](../tests/browser-directory-tree.test.tsx) |
| 附属文件索引 | 万项匹配只读取一次主体名/主体名干、完整名/版本名冲突、RAW 优先和特殊字符、同目录隔离；归类手动指定与保持原位。 | [sidecars](../tests/sidecars.test.ts)、[services](../tests/services.test.ts)、[classification-purpose](../tests/classification-purpose.test.ts) |
| 清理任务报告 | 永久删除/回收站、主体与附属、真实失败及停止后的未处理项、重启历史与排他导出、报告保存失败保留文件结果、问题分页及筛选。 | [cleanup-reports](../tests/cleanup-reports.test.ts)、[task-reports-ui](../tests/task-reports-ui.test.tsx) |
| 恢复进度与长列表 | 导入检查/清理及归类回滚阶段和完成数量、原片保留；一万条异常路径只渲染视口附近的条目、跳转末行、更新后重置、恢复期间操作门禁。 | [recovery-progress-ui](../tests/recovery-progress-ui.test.tsx)、[import-recovery](../tests/import-recovery.test.ts)、[classification-recovery](../tests/classification-recovery.test.ts) |
| 界面异常与窗口重试 | 渲染异常后焦点、重建、从对账进入、恢复优先级、主窗口菜单隐藏、进程退出及连续失败、关闭和新导航取消重试。 | [renderer-recovery](../tests/renderer-recovery.test.tsx)、[window-recovery](../tests/window-recovery.test.ts)、[single-instance](../tests/single-instance.test.ts) |
| 界面重建接回任务 | 运行中快照、待启动停止、单份轻量终态、旧 UUID/子框架拒绝、进度投递失败不影响任务、查询失败门禁和结束后重读恢复。 | [file-task](../tests/file-task.test.ts)、[file-task-ipc](../tests/file-task-ipc.test.ts)、[app-startup-recovery](../tests/app-startup-recovery.test.tsx) |
| 单实例启动 | 后续进程退出且不初始化存储/IPC/窗口；重复启动恢复、显示、聚焦已有窗口，已销毁窗口安全忽略。 | [single-instance](../tests/single-instance.test.ts) |
| 全局互斥与门禁 | 取锁后检查恢复；归类恢复先于导入；拒绝并发写和越过恢复页的 IPC。 | [file-operation-lock](../tests/file-operation-lock.test.ts)、[recovery-write-gate](../tests/recovery-write-gate.test.ts)、[import-ipc-gate](../tests/import-ipc-gate.test.ts) |
| 导入扫描与句柄 | 普通文件、隐藏与符号链接、动态后缀、扫描取消；仅完整且当前的快照可生成计划，旧扫描与计划回包失效。 | [import-scanner](../tests/import-scanner.test.ts)、[import-contracts](../tests/import-contracts.test.ts)、[import-service](../tests/import-service.test.ts) |
| 导入切换与复核 | 已选单端和双端、未扫描、首次加载与重建、StrictMode 订阅、复核取消及失败、同名替换、ctime 变化、旧事件与计划、勾选和完整校验恢复。 | [import-session](../tests/import-session.test.tsx)、[原生工作流](../tests/electron/check-workflows.py) |
| 归类目录预览 | 独立父级、深层同名节点、相同去向的合计与逐规则编辑。父子连线、长目录名和窄栏换行另在实际窗口中检查。 | [directory-sketch](../tests/directory-sketch.test.tsx) |
| 导入选择与图库 | 格式/子树/单文件独立三态、同主体不联动、网格、单图与列表切换，目录折叠与换片返回不重复跳转，筛选外保留、按文件名及相对路径定位、跨目录方向键、分组虚拟行及预览不改变勾选，Shift 跨目录连选或取消，收起目录保留状态、紧凑路径与编辑区互斥及焦点恢复。 | [import-workspace](../tests/import-workspace.test.tsx)、[import-selection](../tests/import-selection.test.ts)、[import-gallery](../tests/import-gallery.test.tsx) |
| 准备任务进度与取消 | 归属/主框架导航/退出、失败后中止并行读取、目录批次停止、大文件比较按字节取消、取消计划不授权、取消重试及迟到进度/结果过滤。 | [preparation-tasks](../tests/preparation-tasks.test.ts)、[preparation-cancellation](../tests/preparation-cancellation.test.ts)、[preparation-ui](../tests/preparation-ui.test.tsx) |
| 导入路径与计划 | 绝对路径、双向包含、路径逃逸、身份变化、空间/硬链接失败；仅同路径同大小目标哈希，冲突阻止全计划。 | [import-path-step](../tests/import-path-step.test.tsx)、[import-plan](../tests/import-plan.test.ts) |
| 复制执行 | 字节与 mtime、来源不变、排他发布；执行前停止（含全跳过计划）、外部目标抢占、分块停止、写入及同步失败；完整校验空文件/多块读取、同大小损坏、来源保留 mtime 的修改、校验中停止。 | [import-executor](../tests/import-executor.test.ts) |
| 导入恢复 | 半成品、已发布硬链接、丢失/替换目标、根或父目录变化、日志损坏；只清理有依据对象，成功副本保留，来源可离线。 | [import-recovery](../tests/import-recovery.test.ts) |
| 导入交互 | 过期计划失效、确认/停止错误恢复、结果分类、窗口内焦点、偏好保存晚到、只预填目录的归类交接；完整校验选项锁定、确认展示、可停止的独立校验进度、过滤冲突时只预览原件以及完成后返回路径选择。 | [import-workspace](../tests/import-workspace.test.tsx) |
| 归类浏览与计划 | 目录查看、勾选与用途分离，类型过滤、搜索、方向键与 Vim 键位、网格/单图/列表切换、检查器及大图返回、面板恢复、底栏用途、延时组收起与恢复、输入法和重复按键边界、规则跳转、可见原片序列和全计划确认。 | [classification-viewport](../tests/classification-viewport.test.tsx)、[classification-workspace](../tests/classification-workspace.test.tsx)、[virtual-media-grid-viewport](../tests/virtual-media-grid-viewport.test.tsx) |
| 归类用途与编号 | 手动文件/目录/代理优先级、全局排除、延时跨目录、独立后缀序列、显式来源顺序、附属改名、跨重启撤销及原字节/mtime/权限不变。 | [classification-purpose](../tests/classification-purpose.test.ts)、[classification-purpose-ui](../tests/classification-purpose-ui.test.tsx) |
| 归类路径和外部改动 | 多层目标、空目录清理及重建、旧记录兼容、重复目标；全量检查后目标抢占、未移动文件被编辑、路径替换均不继承旧授权。 | [classification-nested](../tests/classification-nested.test.ts)、[classification-live-changes](../tests/classification-live-changes.test.ts) |
| 归类恢复与完成边界 | rename 后未记完成、回滚后未记返回、移动意图、损坏/矛盾记录；committed 前失败回滚，之后只补齐撤销与安全收尾。 | [classification-recovery](../tests/classification-recovery.test.ts)、[classification-finalization](../tests/classification-finalization.test.ts) |
| 归类增量日志 | 旧格式兼容、移动意图与重建服务后恢复、回滚已返回项排除、确认前缀/损坏/代次校验、检查点发布前后失败、目录意图撤回、链接/特殊文件/大小限制；2,000 项计划与目录变化只写一次计划、检查点有界、总序列化写量受限。 | [classification-journal](../tests/classification-journal.test.ts) |
| 执行前停止 | 等待 IPC 只读检查时立即取消，迟到成功/拒绝均不启动；撤销准备阻止并发替换，停止不建目录或安全记录，后续新任务可用。 | [classification-start-stop](../tests/classification-start-stop.test.ts) |
| 归类页面和排序 | 来源/计划乱序失效、确认键盘、旧撤销摘要重读/替换提示/加载取消/失败重试与迟到隔离、失败停止可重试、来源视口与主要操作；本层定位及连续滚动、Shift 按当前顺序连续选择、失败时间单独重试及 ctime 失效。 | [classification-workspace](../tests/classification-workspace.test.tsx)、[classification-viewport](../tests/classification-viewport.test.tsx)、[classification-capture-time](../tests/classification-capture-time.test.tsx) |
| 对账与清理 | 大小写无关主体、命名冲突与差异；主进程计划授权、已配对禁删、扫描不完整不授权、附属跟随、执行前归属变化/新增/缺失/读取不完整、批次歧义保留、部分失败、全局互斥及删除方式校验。 | [services](../tests/services.test.ts)、[reconcile-ipc](../tests/reconcile-ipc.test.ts)、[reconcile-delete](../tests/reconcile-delete.test.ts) |
| 对账交互与不可用目录 | 主扫描进度/取消/重试、过期任务不重新发布主进程授权，旧扫描不恢复旧清理入口，统计/筛选/选择一致；无效目录清除后缀；虚拟列表、对比当前侧刷新、确认层 radio/summary 焦点及提交后不可关闭。 | [reconcile-workspace](../tests/reconcile-workspace.test.tsx)、[directory-extensions](../tests/directory-extensions.test.tsx)、[reconcile-unavailable-path](../tests/reconcile-unavailable-path.test.tsx) |
| 重复扫描与清理 | 前缀非相同证明、两文件字节比较/多文件全哈希、阶段进度与取消；主框架归属、重载/退出/销毁取消、完成授权失效、等待旧读取与跳过被取代请求、清理不得复活旧授权；至少保留一份、清理重比、附属归属变化阻止主体移动。 | [duplicates-scan](../tests/duplicates-scan.test.ts)、[duplicate-service](../tests/duplicate-service.test.ts)、[duplicates-ipc](../tests/duplicates-ipc.test.ts) |
| 重复结果交互 | 停止丢弃迟到结果、范围变化不沿用旧后缀、保留规则只改选择、未知附属不自动勾选、确认焦点及保存失败保留结果；每页 100 个文件、超大组拆页、跨页选择与保留、排序归首页和清理后页码有效。 | [duplicates-workspace](../tests/duplicates-workspace.test.tsx) |
| 任务报告 | 导入完整校验与停止结果、归类路径/回滚状态、跨重启、保留数量、损坏/链接记录与根目录、只读来源别名、原生导出授权/取消、互斥/恢复/卸载保护、保存失败保留成功副本、连续报告搜索与清理分页、筛选、导出反馈与焦点。 | [task-reports](../tests/task-reports.test.ts)、[报告 IPC](../tests/task-reports-ipc.test.ts)、[报告 UI](../tests/task-reports-ui.test.tsx)、[卸载保护](../tests/preload-unload-guard.test.ts) |
| 缓存维护 | 缓存用量、成组容量淘汰、遗留临时文件、并发写入后清理、链接根拒绝与未知文件保留；扫描失败等待在途观测结束；维护 IPC 主框架与无参数边界、设置按需加载、错误重试及草稿保留。 | [thumbnail-cache](../tests/thumbnail-cache.test.ts)、[thumbnail-ipc](../tests/thumbnail-ipc.test.ts)、[maintenance-settings](../tests/maintenance-settings.test.tsx) |
| 环境诊断 | 固定工具版本查询、缺失/权限/空输出/超时独立结果；IPC 主框架与无参数边界、在途合并及成功/失败后释放；设置诊断重试与迟到结果丢弃。 | [environment-diagnostics](../tests/environment-diagnostics.test.ts)、[environment-diagnostics-ipc](../tests/environment-diagnostics-ipc.test.ts)、[maintenance-settings](../tests/maintenance-settings.test.tsx) |
| 设置与启动 | 损坏设置按字节备份，拒绝有效/链接/特殊/过大文件；备份或替换失败、身份变化、并发重置、成功后计划失效；完成/放弃素材恢复后重读全部状态，等待或失败继续锁定、重试与优先顺序，导入路径保存失败和新偏好合并。 | [preferences-recovery](../tests/preferences-recovery.test.ts)、[preferences-ipc](../tests/preferences-ipc.test.ts)、[app-startup-recovery](../tests/app-startup-recovery.test.tsx) |
| 恢复界面 | 普通恢复/安全收尾分别呈现，损坏记录显示位置；重试、直接放弃仅删记录，标题焦点和长路径可键盘滚动。 | [recovery-workspace](../tests/recovery-workspace.test.tsx)、[recovery-workspace-ui](../tests/recovery-workspace-ui.test.tsx) |
| 批量用途与统计 | 文件/目录单层/最近文件夹/首个代理祖先的优先级、根目录及边界、编辑版本隔离、两万项线性索引读取、一万项界面统计与按视口挂载有界。 | [classification-purpose-index](../tests/classification-purpose-index.test.ts)、[classification-purpose-ui](../tests/classification-purpose-ui.test.tsx) |
| 会话草稿 | 设置原始输入/模块跨工作区保留、卸载后保存成功/失败；归类勾选/用途/规则/组恢复、当前路径核对及四项并发、正常跳过与真实/未知读取警告分级、不完整读取保留草稿、取消/StrictMode 和旧计划迟到隔离。 | [workspace-drafts](../tests/workspace-drafts.test.tsx)、[classification-draft](../tests/classification-draft.test.ts)、[scan-warning-levels](../tests/scan-warning-levels.test.ts) |
| 偏好和导航 | F1 速查和焦点恢复、Ctrl+S 仅保存当前可用模块，报告按任务和关键词筛选。仅合并所属字段，旧导航/主题响应不撤销新选择；保存失败保留当前界面、保存期间锁定表单、模态与执行时键盘门禁。 | [app-navigation](../tests/app-navigation.test.tsx)、[settings-preferences](../tests/settings-preferences.test.tsx) |
| 键位方式 | 旧设置默认与持久保存、IPC 枚举校验、键位保存不影响计划、保存锁定和失败草稿；hjkl、gg/G、半页、模式切换、焦点/超时前缀清除、输入法与输入控件保护、搜索返回、最上层关闭与全屏边界。 | [keyboard-preferences](../tests/keyboard-preferences.test.ts)、[settings-preferences](../tests/settings-preferences.test.tsx)、[preferences-ipc](../tests/preferences-ipc.test.ts)、[virtual-media-grid-viewport](../tests/virtual-media-grid-viewport.test.tsx)、[browser-directory-tree](../tests/browser-directory-tree.test.tsx)、[browser-filter-controls](../tests/browser-filter-controls.test.tsx)、[vim-preview](../tests/vim-preview.test.tsx)、[photo-comparison](../tests/photo-comparison.test.tsx) |
| 窗口保护 | 待完成写请求与主进程锁均阻止正常卸载，未知响应拒绝、失败释放计数、只读不占用；提示不抢焦点、重复尝试更新时间；原生关闭先确认并等待停止。 | [preload-unload-guard](../tests/preload-unload-guard.test.ts)、[window-unload-guard](../tests/window-unload-guard.test.ts)、[window-operation-notice](../tests/window-operation-notice.test.tsx)、[classification-close-guard](../tests/classification-close-guard.test.ts) |

## 确认弹窗键位

[confirmation-shortcuts](../tests/confirmation-shortcuts.test.tsx) 验证默认取消焦点、必要勾选/核对/按钮禁用、单选不变、输入/组合键/合成/重复/执行中保护和最上层归属；各工作区交互测试另验证导入冲突阻断、归类旧撤销核对、撤销、对账删除方式、重复清理选择和应用搜索/记住选项，浏览清理沿用原有单文件与批量回归。

## 浏览、预览与只读分析

| 范围 | 回归约束 | 测试入口 |
| --- | --- | --- |
| 浏览清理 | Vim dd→y 的单文件/批量/预览确认、n/Esc 取消、默认取消焦点、未就绪按键不排队、执行中/重复/修饰键/编辑/合成/其他弹层保护；当前目录多选、Ctrl/Cmd/Shift 与键盘范围、隐藏选择、全选/清空、刷新失效及未处理保留；同目录批次、全批冻结不认领新孤立附属、组边界停止、失败继续与物理文件分页；一次性主框架授权、取消/重载/崩溃、目录/身份/ctime/归属/规则/撤销影响变化阻断；主体与附属失败、安全停止、回收站结果报告、卸载保护、浏览专属能力、快捷键保护、连续选片与筛选缓存、删除保留锚点。 | [browser-trash](../tests/browser-trash.test.ts)、[browser-trash-ipc](../tests/browser-trash-ipc.test.ts)、[browser-trash-ui](../tests/browser-trash-ui.test.tsx)、[virtual-media-grid-viewport](../tests/virtual-media-grid-viewport.test.tsx)、[preload-unload-guard](../tests/preload-unload-guard.test.ts) |
| 浏览附属归属 | 完整名、RAW 优先、版本化 XMP、歧义不冒充唯一归属、属性读取失败降级、链接替换与取消、卡片/检查器分级及刷新替换。 | [browser-sidecars](../tests/browser-sidecars.test.ts)、[browser-sidecars-ui](../tests/browser-sidecars-ui.test.tsx) |
| 浏览与目录树 | 路径层级、复制和 Alt+↑ 的根目录边界、F9 面板还原、分隔条调宽、网格和单图切换的选片焦点、历史和刷新选择回退、空状态、请求乱序、绝对位置偏好；本层文件夹/文件双计数、素材/附属组成、零/未知/读取中/失败/不完整及长数字、最多两项后台读取；整行单击导航保留展开状态、双击切换展开、箭头事件独立、迟到导航不撤销收起、键盘与 StrictMode、刷新优先。 | [browser-layout](../tests/browser-layout.test.tsx)、[browser-navigation](../tests/browser-navigation.test.tsx)、[browser-preferences-validation](../tests/browser-preferences-validation.test.ts)、[browser-directory-tree](../tests/browser-directory-tree.test.tsx)、[browser-sidecars](../tests/browser-sidecars.test.ts) |
| 目录筛选 | 只匹配当前目录概要，批量完成统一提交、最多四项并发、查询变更停止后续派发、失败不冒充完整、清除保持焦点。 | [browser-metadata-filter](../tests/browser-metadata-filter.test.tsx) |
| 元数据观察与显示 | 工具前后身份/ctime 核对，替换/移走/链接/工具失败；显示属性与图像观察一致，不修改原文件描述或计划、不引发重复读取。 | [metadata-file-observation](../tests/metadata-file-observation.test.ts)、[metadata-file-view](../tests/metadata-file-view.test.tsx)、[metadata-summary](../tests/metadata-summary.test.ts) |
| 元数据统一调度 | 四项活跃读取、共享消费者与最后取消、排队取消不启动工具、显式刷新不复用旧任务、身份变化隔离、主框架取消和退出，以及浏览检查器/筛选消费者互不误取消。 | [metadata-service](../tests/metadata-service.test.ts)、[metadata-ipc](../tests/metadata-ipc.test.ts)、[metadata-retry](../tests/metadata-retry.test.tsx) |
| 元数据刷新与字段 UI | 成功刷新和失败重试、拍摄时间失败与缺失区分、仅重试失败文件、并发/取消/迟到读取和新观察覆盖；保留同文件旧字段但不当作新匹配、成功完全替换；大图结果同步且旧消费者不覆盖新值；长字段搜索/空结果/失败入口、曝光参数缺失及视频切换。 | [metadata-retry](../tests/metadata-retry.test.tsx)、[metadata-inspector](../tests/metadata-inspector.test.tsx) |
| 通用查看与多图 | 鼠标锚点、行/页滚轮单位、边界稳定、丢失捕获停止拖动；修饰键/编辑/媒体让出事件、当前路径保持、胶片条；2～4 图同步/独立、当前图旋转与快速按键焦点。 | [media-preview](../tests/media-preview.test.tsx)、[photo-comparison](../tests/photo-comparison.test.tsx) |
| 原图与视频协议 | 原始字节、无路径令牌、GET/HEAD/Range、身份/ctime、符号链接与特殊文件、释放和上限；当前主框架授权，框架变化后迟到授权释放，浏览器权限默认拒绝。 | [original-image](../tests/original-image.test.ts)、[original-image-ipc](../tests/original-image-ipc.test.ts)、[video-playback](../tests/video-playback.test.ts)、[video-playback-ipc](../tests/video-playback-ipc.test.ts)、[viewer-permissions](../tests/viewer-permissions.test.ts) |
| 原图恢复 | 普通照片实际尺寸、RAW 标签、解码失败不冒充原图、返回适应、迟到令牌释放、重复失败及焦点不抢占。 | [original-image-preview](../tests/original-image-preview.test.tsx) |
| 连续换片 | 检查器及标签保留、单一开关、同一观察的画面和参数、快速折返、迟到响应、取消与解码失败、换片中清理及 Vim 前缀保护。 | [preview-continuity](../tests/preview-continuity.test.tsx)、[preview-frame](../tests/preview-frame.test.tsx)、[原生预览](../tests/electron/check-viewer.py) |
| 视频交互 | 海报按需启动、释放/卸载/暂停其他视频、原生控件和快捷键、播放前恢复偏好；非预设速度和原生循环同步、存储异常、300ms 加载提示、所有阶段返回海报。 | [video-preview](../tests/video-preview.test.tsx)、[video-loading](../tests/video-loading.test.tsx) |
| 缩略图缓存与调度 | 档位向上取整、较大图缩小、身份/ctime/渲染版本与失败 TTL、损坏缓存；索引/失败记录/JPEG 的链接与 FIFO 拒绝、空图像和大小上限及后续重建；有界并发、失败释放槽位、大图超越未开始小图、同档合并和重建串行。 | [thumbnail-cache](../tests/thumbnail-cache.test.ts)、[thumbnail-queue](../tests/thumbnail-queue.test.ts)、[thumbnail-service](../tests/thumbnail-service.test.ts) |
| 缩略图取消与共享 | 队列等待/入队微任务取消、已启动任务继续；跨消费者保留、最后一个取消、立即重试、等待重建取消、视口离开/重进、重建共享键与迟到缓存、主框架归属及共享生命周期监听。 | [thumbnail-queue](../tests/thumbnail-queue.test.ts)、[thumbnail-service](../tests/thumbnail-service.test.ts)、[thumbnail-component](../tests/thumbnail-component.test.tsx)、[thumbnail-ipc](../tests/thumbnail-ipc.test.ts)、[preparation-tasks](../tests/preparation-tasks.test.ts) |
| 缩略图方向和组件 | EXIF 1～8 含镜像、RAW 方向回退与避免多余进程、临时目录清理；懒加载滚动根、IPC 前去重、缓存数量/字节淘汰、解码失败、重试不触发选择/拖动；IPC 布尔重建标记。 | [thumbnail-render](../tests/thumbnail-render.test.ts)、[thumbnail-raw-orientation](../tests/thumbnail-raw-orientation.test.ts)、[thumbnail-component](../tests/thumbnail-component.test.tsx)、[thumbnail-ipc](../tests/thumbnail-ipc.test.ts) |
| 拍摄时间解析与排序 | 严格日期、独立子秒/时区、未知时区分组、旧图片字段与视频创建时间回退；浏览、归类和体检共享解析，体检保持仅原始 EXIF 的边界。 | [capture-time](../tests/capture-time.test.ts)、[browser-performance](../tests/browser-performance.test.tsx)、[classification-capture-time](../tests/classification-capture-time.test.tsx)、[metadata-file-observation](../tests/metadata-file-observation.test.ts) |
| 只读延时体检 | 目录顺序与相机回绕、frame_ 不豁免、JPG/RAW 一帧、EXIF 子秒/时区/精度、参数等值和矛盾、可选内容候选；任务/框架归属、取消、文件变化、报告上限及相关照片返回。 | [timelapse-analysis](../tests/timelapse-analysis.test.ts)、[timelapse-audit](../tests/timelapse-audit.test.ts)、[timelapse-audit-ipc](../tests/timelapse-audit-ipc.test.ts)、[timelapse-audit-dialog](../tests/timelapse-audit-dialog.test.tsx) |
| 路径与外部应用 | 完整路径/明确对象/复制反馈及焦点；应用枚举的大小上限、FIFO 拒绝及普通配置链接、参数数组启动、拒绝未枚举应用、按后缀关联、失败原位重读、底层隔离和旧窗口打开结果不影响新窗口。 | [path-picker](../tests/path-picker.test.tsx)、[open-with](../tests/open-with.test.ts)、[open-with-dialog](../tests/open-with-dialog.test.tsx) |
| 清理停止与进度 | 主框架任务归属、取消/导航/退出保留完成前缀和释放监听；目录检查/字节比较中停止、主体清理后附属完成、后续组保留与可重试、停止同时系统失败仍报告、停止请求失败可重试及未处理勾选保留。 | [cleanup-tasks](../tests/cleanup-tasks.test.ts)、[reconcile-delete](../tests/reconcile-delete.test.ts)、[duplicate-service](../tests/duplicate-service.test.ts)、[reconcile-ipc](../tests/reconcile-ipc.test.ts)、[reconcile-workspace](../tests/reconcile-workspace.test.tsx)、[duplicates-workspace](../tests/duplicates-workspace.test.tsx) |
| 连续计划与清理确认分页 | 万项导入/归类计划挂载有界、问题、来源和原位列表连续定位、筛选和数据变化重置、未挂载冲突仍阻止、确认全范围及取消初始焦点。 | [列表几何](../tests/list-geometry.test.ts)、[计划与清理列表](../tests/plan-pagination.test.tsx)、[classification-workspace](../tests/classification-workspace.test.tsx)、[reconcile-workspace](../tests/reconcile-workspace.test.tsx)、[duplicates-workspace](../tests/duplicates-workspace.test.tsx) |
| 大目录与重排 | 万张网格和胶片条挂载有界、排序有界派发；密度/窗口/面板改变保持顶部锚点，结果集合变化重置；网格方向键/翻页/首尾跨虚拟行时保持焦点和挂载有界；合成两万项导入索引/批次/虚拟行与固定流缓冲。 | [browser-performance](../tests/browser-performance.test.tsx)、[virtual-media-grid-viewport](../tests/virtual-media-grid-viewport.test.tsx)、[import-performance](../tests/import-performance.test.ts) |
| 浏览筛选与面板 | 组合条件下格式计数、零结果仍可切换、隐藏元数据输入仍显示活动条件、分别/全部清除及焦点，列表多选、面板收起保留树和照片，大图关闭回到打开按钮或最后查看的素材。清理末项后即使动画帧未运行，焦点也落在前一张照片。 | [browser-filter-controls](../tests/browser-filter-controls.test.tsx)、[browser-layout](../tests/browser-layout.test.tsx)、[清理后焦点](../tests/browser-trash-ui.test.tsx)、[browser-metadata-filter](../tests/browser-metadata-filter.test.tsx) |

### 界面重排和范围核对

- [位置列表](../tests/directory-places.test.ts)、[位置 IPC](../tests/directory-places-ipc.test.ts) 和 [目录导航](../tests/folder-workbench.test.tsx) 检查已知路径、主框架与参数、延迟读取、快速切换、恢复与取消、隐藏项、键盘及一万张胶片条的挂载上限。原生流程另验证先看再选、后缀与目录分离、F9、预览无清理、导入范围重叠和来源预览保留。

- [主题对比度](../tests/theme-contrast.test.ts) 按渲染入口的实际导入顺序读取样式，对基础和最终令牌分别检查文本、风险色以及叠在黑白画面上的角标。实际控件仍需在原生窗口复核。
- [浏览网格](../tests/virtual-media-grid-viewport.test.tsx)、[浏览导航](../tests/browser-navigation.test.tsx) 和 [导入图库](../tests/import-workspace.test.tsx) 复核行几何、锚点、卡片与复选框焦点、路径弹层和输入法边界。
- [计划长列表](../tests/plan-pagination.test.tsx)、[归类工作区](../tests/classification-workspace.test.tsx) 和 [原生工作流](../tests/electron/check-workflows.py) 核对深滚动后首尾定位、路径搜索、明细展开、未挂载冲突及最终确认总数。[对账服务](../tests/reconcile-delete.test.ts) 与 [对账工作区](../tests/reconcile-workspace.test.tsx) 分别验证附属摘要和显示范围，执行仍只提交授权主体。
- [原生停止检查](../tests/electron/check-stop-boundaries.py) 在合成文件首次成功写入后检查重载与关闭保护，核对停止后保留的副本、移动回滚和任务报告。关闭提示可选原生或受控响应，两者的证据范围见[原生检查说明](../tests/electron/README.md)。

## 故障注入与证据边界

内容读取安全回归见 [content-read-safety](../tests/content-read-safety.test.ts)：真实符号链接与 FIFO、扫描后同内容文件替换、读取中路径替换、非对称短读、取消后的并发句柄释放，以及导入执行前/复制前来源被替换后的阻止与锁释放。所有文件均为临时合成夹具；这不模拟介质固件阻塞、断电或消除路径操作的跨进程竞态。

| 场景 | 可重复的自动化依据 | 仍需注意 |
| --- | --- | --- |
| 停止发生在异步检查或最终单项校验期间 | 控制 Promise 完成次序，断言零移动、旧撤销记录不变、不创建目录，放行迟到结果后仍不启动 | 不等于能打断内核中正在执行的 rename |
| 发布前目标被抢占，来源/祖先被替换 | 临时真实文件与注入的执行边界，确认外部对象保留、完成项处理正确 | 不能证明已消除最终路径调用的跨进程竞态 |
| 写入、同步、检查点和安全收尾失败 | 注入 ENOSPC、持久化/清理错误，分别断言完成标记前回滚、标记后只收尾 | 模拟异常不能代替真实文件系统断电测试 |
| 恢复记录只有半成品、硬链接双名、缺字段或矛盾计数 | 按每种记录状态构造临时目录，验证保留/清理对象及门禁 | 不依赖只有某个文件名或大小相同的猜测 |
| 同一路径同大小同 mtime 被修改或替换 | 检查 dev/inode/ctime 观察和迟到回包，不复用旧媒体字段或旧图 | 只读观测不是原子快照；移动身份与查看缓存身份职责不同 |
| 偏好或恢复状态读取失败 | 各读取独立成功/失败与重试，检查优先顺序及未知状态锁定 | 不把“没读到”解释成“没有恢复记录” |
| 大量文件与缓慢元数据 | 合成万张/两万项列表、延迟读取与有界派发，验证 DOM、取消和统一提交 | 不代表真实磁盘或所有媒体格式的耗时 |

读取前后可比较 SHA-256、路径、dev/inode、大小、mtime、ctime、mode；归类本来会更新 ctime，按其契约验证字节、mtime、权限与可撤销性。读取可能更新 atime，不将其作为素材被改写的证据。测试准备步骤对样例的外部修改需要先重新记录基线，不能把测试自己的写入算作应用读取副作用。

## 性能依据

- 通用属性扫描的批次边界由 services 测试验证，递归层级不能使并发相乘。目录结果需要完整收集才能配对或授权，不能用截断隐藏失败。
- 浏览性能测试用 10,000 项验证网格、胶片条和 IPC 请求有界，重排测试验证锚点不漂移；jsdom 不能证明真实 CSS 像素几何。
- 导入性能测试使用合成 20,000 项、总大小字段为 200 GB 的目录模型，验证最多 250 项批次、事件循环让出、选择索引和虚拟行；另用重复缓冲计数验证 512 MiB 流一次仅一个在途块及进度节流。它没有实际复制 200 GB，也不能据此给出真实吞吐或进程总内存上限。
- 耗时断言只是测试环境的回归阈值；实际速度取决于介质、解码工具及文件系统。已提交缩略图任务仍不随滚动取消；磁盘缓存有 1 GiB 上限，重复结果按 100 个文件分页，但完整扫描结果和清理确认数据仍随规模增长；计划列表按视口挂载，清理确认仍按每页 100 项展示，不能据此声称进程总内存有固定上限。

## 原生窗口与人工验收

复现步骤和隔离夹具见[原生 Electron 检查](../tests/electron/README.md)。使用生产构建资源、独立设置和合成素材；记录测试了哪些实际服务、哪些使用受控响应。截图及 JSON 输出写入仓库外或忽略目录，不作为永久验收清单提交。

- 检查 1440×900、1280×800，兼顾 1080×680 最小窗口；深浅主题、125%/150% 界面缩放、减少动态效果模式、中文长名及路径。连续改变窗口、密度与面板，随后滚动再重复，核对锚点、虚拟挂载和主操作可达。
- 六工作区覆盖首次、正常内容、选中、加载、无结果、不完整、错误与重试、计划、执行和结果；恢复页另覆盖损坏归类记录、导入记录及设置。设置草稿/保存状态、归类用途及来源范围分别核对。
- 查看器覆盖单图、RAW 内嵌图、损坏/未知格式、视频实际解码、原图加载取消与失败、二/三/四图及同名来源辨识。检查滚轮锚点时使用实际 WheelEvent 坐标，旋转后也验证；构造事件的小数坐标可能取整。
- 键盘检查包含树的单一正常 Tab 入口、名称单击/双击真实事件序列、模态背景隔离、确认层 radio/summary、视频原生控制栏、Esc 的全屏优先级、取消后的焦点恢复。不能用合成按键未触发菜单来声称原生快捷键已验证；重载保护需分别调用 Electron reload、reloadIgnoringCache 和 close。
- 媒体执行可用可丢弃副本实测嵌套复制、同路径跳过、冲突、停止、归类与撤销，逐步核对来源和结果。确认及取消的界面检查不等于执行了回收站/永久删除，也不能替代真实断电、拔卡或设备支持矩阵。
- 自动 axe 的 `incomplete` 需人工处理；零明确违规不等于完整认证。实际文本、图像叠字、对比度、焦点顺序与缩放仍需人工复核。DOM 测量、截图和受控返回值分别说明依据，不能互相冒充。

beforeunload 对从未获得交互的页面可能不生效；用真实用户点击后的窗口路径验证，不把脚本自动启动任务的结果外推为保护保证。每次运行保存结果只说明该构建与环境，永久文档保留方法和契约。

报告摘要回归还覆盖冷启动列表不读取明细、保存新报告不重扫旧明细、缺失/损坏/链接/超大摘要回退、属性变化与完整报告损坏失效、摘要写失败保留结果，以及有界淘汰和孤立缓存清理，入口为 [task-reports](../tests/task-reports.test.ts)。
