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
| 浏览清理 | `browser-trash.ts`、`browser-trash-ipc.ts` | 主框架一次性计划；确认后仅系统回收站，复用全局互斥与恢复门禁 |
| 目录对账 | `reconcile.ts` | 只对当前计划授权的单侧或冲突文件提供清理 |
| 素材导入 | `import-service.ts`、`import-scanner.ts`、`import-plan.ts`、`import-executor.ts`、`import-recovery.ts` | 只读来源、无覆盖复制；中断保留成功副本 |
| 导入归类 | `classification.ts`、`classification-recovery.ts`、`sidecars.ts` | 同盘移动，日志、回滚和最近一次撤销 |
| 重复文件 | `duplicate-service.ts`、`duplicates.ts` | 分阶段内容比较；清理前与保留副本重新逐块比较 |
| 元数据和缩略图 | `metadata.ts`、`thumbnail*.ts` | 外部工具读取、有限并发、按文件观察失效的可重建缓存 |
| 原图和视频 | `original-image.ts`、`video-playback.ts`、`read-only-media.ts` | 按需签发只读临时地址，关闭查看后释放 |
| 延时体检 | `timelapse-audit.ts`、`timelapse-analysis.ts` | 只读检查与可取消任务；报告不授予写权限 |
| 设置与外部打开 | `preferences.ts`、`open-with.ts` | 应用偏好；受控系统操作 |

主进程入口在应用就绪前取得 Electron 单实例锁，同一用户数据目录只允许一个实例初始化存储与 IPC。后续启动立即退出，并通知主实例恢复、显示和聚焦现有窗口；不将启动参数作为文件操作授权。实例锁不协调外部文件管理器或其他程序。

素材导入与归类拥有不同的计划、执行和恢复状态机。它们只共享无副作用的基础能力及 [file-operation-lock.ts](../src/main/services/file-operation-lock.ts) 的全局互斥。媒体执行、浏览清理、对账清理、重复清理、撤销和对应恢复经过该锁；待恢复状态在主进程阻止新媒体写操作，不能靠切换界面绕过。设置重置使用独立的偏好更新队列，窗口卸载保护还会跟踪预加载待完成写请求，不能将这两种机制都称为媒体操作锁。

导入校验方式锁定在计划中；可选 SHA-256 模式在新副本发布前重新读取来源和副本，使用固定缓冲、文件描述符身份与 ctime 核对，并响应停止。旧恢复记录缺少方式字段仍按原有大小校验处理。

计划授权、导入空文件能力探测、复制发布顺序、归类完成标记及故障恢复判定详见[文件操作与恢复设计](file-operations.md)。

原图与视频协议只接受主进程签发的随机令牌，不将路径拼入公开地址。授权请求校验主窗口来源；读取使用不跟随末级符号链接的文件描述符，核对预期身份和 ctime。视频支持 GET/HEAD 和单段 Range。窗口重载、关闭或渲染器退出会释放资源。这些检查不是对并发原地写入的原子快照。

[read-only-media.ts](../src/main/services/read-only-media.ts) 是原图与视频的共同只读流基础，分别最多保留 8、16 个地址；流绑定文件描述符，释放地址会销毁活动流。IPC 校验主框架，授权完成时再次检查框架仍是原请求者；窗口已替换的迟到授权立即释放。地址必须精确匹配，不接受拼接路径、查询参数或通用文件读取请求。

[CSP](../index.html) 分别在 img-src 与 media-src 允许原图/视频协议；注册 secure、standard、stream 不等于跳过 CSP。[权限策略](../src/main/viewer-permissions.ts) 只允许当前主窗口主框架的全屏请求，拒绝相机、麦克风及其他浏览器权限。改播放器时不能放宽通用 IPC、设备权限或任意导航。

批量清理在 `cleanup-ipc.ts` 按 UUID 和主框架范围发送限频进度并请求停止，`cleanup.ts` 将取消信号传递到服务。写任务停止保留实际完成结果，区别于准备任务的取消即丢弃；主体开始后完成本组附属清理，再退出后续队列。界面在等待组结束时保留确认层和窗口写保护，不能用停止请求提前结束执行状态。

查重扫描由 `duplicate-scan-ipc.ts` 绑定请求主框架，按原请求者发送进度并在导航、退出或销毁时取消，完成结果的授权继续绑定该窗口生命周期。新请求等已取消读取退出后再进入服务；中途再次取消的等待者不得启动读取。清理完成只更新尚未被失效的扫描结果，不能复活窗口退出时清除的授权。

## 缩略图调度与缓存

采用 sharp 统一普通图片、RAW 内嵌预览和视频海报的方向、缩放与编码，避免依赖平台缩略图服务。使用应用私有缓存，不共享系统文件管理器的缩略图缓存，不启动预生成整盘素材的后台索引。以下约束用于保持大目录滚动与原图查看的响应速度，修改预览管线时应一并检查。

- [thumbnail.ts](../src/main/services/thumbnail.ts) 按路径和尺寸档位合并在途请求；不同档位独立排队，使大图不必等待同一路径的小图。队列优先处理 2048 档，其次 1024 档，再处理网格小图；已开始的任务不被抢占。并发上限由主进程根据 CPU 数量限制在 2～8。
- 同路径同档位的显式重新生成，必须排在已有普通读取之后，后续消费者共享重建请求；普通或失败缓存不能满足显式重试。这种串行关系不能扩大为同路径全部尺寸串行，否则大图会重新被小图队列阻塞。
- [thumbnail-cache.ts](../src/main/services/thumbnail-cache.ts) 使用 256、512、1024、2048 档位，成功、失败与较大档位命中均校验文件身份、ctime 及渲染版本。较大缓存可以缩小生成目标档位，小图不能放大冒充高清图。修改方向或像素生成规则时更新渲染版本，避免旧图和旧失败记录遮挡修复。
- [thumbnail-render.ts](../src/main/services/thumbnail-render.ts) 使用 sharp 在缩放前处理 EXIF 方向，输出不放大、不裁切的 JPEG。RAW 优先使用内嵌图方向，仅缺失时调用父文件方向读取；临时提取目录在 finally 中清理。缓存写入失败不应阻止已经生成的图像显示。
- [Thumbnail.tsx](../src/renderer/components/Thumbnail.tsx) 经 [thumbnail-store.ts](../src/renderer/lib/thumbnail-store.ts) 复用缩略图，成功缓存同时限制数量与字节估算，当前为 128 项、24 MiB；无图失败不进入成功缓存，解码失败移除对应缓存。文件切换使旧响应失效，错误及重试层不随图片变换，不将重试按钮嵌套进素材选择按钮。

档位向上归一化并封顶，例如 520 会落在 1024，而非 512；网格请求控制在 512 以内，检查器和大图使用较大档位。失败记录当前七天过期，但显式重新生成必须立即绕过它。缓存读取复用 `file-content.ts` 的只读句柄检查和有界缓冲，JSON 限 64 KiB、JPEG 限 16 MiB；链接、特殊文件、空图像、越限、变化及缺失按未命中处理，异常项不能堵住缓存串行队列。浏览器解码失败由组件移除成功缓存并提供重建。较大 JPEG 再缩小会产生二次有损编码，不能用缓存尺寸推断原图细节。

128 项和 24 MiB 只限制模块持有的 data URL 数量及字符串字节估算，不包含当前画面引用、原图解码或 Chromium GPU 内存，不能据此声称整个应用内存固定。按需原图及二至四图上限同样用于控制解码压力。

缩略图组件持续观察滚动视口，离开视口、换文件或卸载时释放请求租约。网格在 132 至 260 px 密度下统一复用 512 px 档位。渲染器按相同请求共享消费者，主进程按路径和尺寸档位再共享任务；只有最后一个消费者释放后才取消未开始的队列项，重新进入可重新请求。已开始的任务继续完成并更新技术缓存，不强行中断解码或清理流程。取消不写失败缓存，也不允许迟到的弃用响应重填渲染器成功缓存。窗口的导航/退出监听由所有在途准备和预览请求共享，避免逐图片累积监听器。

磁盘缓存由 `thumbnail-cache.ts` 管理，固定上限 1 GiB，首次访问扫描既有缓存并建立文件大小索引；后续写入增量更新，不为每张新预览重扫整个目录。缓存读取、写入、容量淘汰和清理通过独立队列串行；目录观测批次失败时，也需等待已派发观测结束再释放队列。按路径及尺寸档位成组淘汰，运行时命中更新最近使用次序，重启后以缓存修改时间初始化。设置页显式刷新用量时重新扫描并保留当前会话的使用观察。管理只接受内部文件名格式的普通文件，跳过链接、目录和未知项；拒绝链接根目录，不递归删除应用数据。缓存失败仍可显示已生成的图像，当前界面内存与后续生成不会因清理磁盘缓存而禁用。

回归入口：[缩略图队列](../tests/thumbnail-queue.test.ts)、[服务优先级与重建](../tests/thumbnail-service.test.ts)、[缓存失效](../tests/thumbnail-cache.test.ts)、[RAW 方向](../tests/thumbnail-raw-orientation.test.ts)、[组件缓存与重试](../tests/thumbnail-component.test.tsx)。[Vite 主进程配置](../vite.main.config.ts) 将 sharp 作为外部依赖。[Forge 配置](../forge.config.ts) 保留 sharp 及其运行依赖，将 @img 下的原生绑定及 libvips 解包到 ASAR 之外。修改依赖或打包时核对文件范围，并运行[成品启动与缩略图检查](../tests/electron/README.md)。

## 异步读取与视图状态

目录扫描、检查器、筛选和大图会同时读取同一路径。路径相同不代表结果仍适用于当前界面，作用域、文件观察及请求代次必须共同判断。

- [BrowserWorkspace.tsx](../src/renderer/screens/BrowserWorkspace.tsx) 按当前目录列表隔离元数据缓存和在途请求；检查器、拍摄时间排序与筛选复用读取。带警告结果不作为成功缓存，保留的旧字段只用于显示。大图刷新传回的是本次原始读取结果，不能把合并后的旧显示字段用于筛选。
- 显式刷新替代旧在途请求。尚未结束的旧消费者采用较新的请求或结果，不能在批量筛选提交时再次覆盖新值；替代结果只保留到相关旧消费者退出，不形成无界历史。拍摄时间排序先完成一轮读取再统一应用，不能让单项提前返回破坏批量提交。
- [use-file-metadata.ts](../src/renderer/lib/use-file-metadata.ts) 以原始路径、身份和 ctime 对应的 revision 读取；[metadata-file-info.ts](../src/renderer/lib/metadata-file-info.ts) 生成只读显示副本。显示观察不能反向改写操作计划身份，也不能因更新显示副本而循环触发读取；确认设备或 inode 已变化时不能沿用旧媒体字段。
- [BrowserDirectoryTree.tsx](../src/renderer/components/BrowserDirectoryTree.tsx) 只缓存目录层级、数量与警告，不缓存整棵树的媒体数组。可见行通过 IntersectionObserver 排队，最多两项后台读取；离开视口、卸载或旧观察器的待办跳过，错误不自动无限重试。父工作区当前列表优先于旧树观察，进入目录不额外发起重复读取。
- 导航、来源扫描、计划生成及偏好保存均遵守最后一次有效请求；切换范围时清除旧计划。对账主扫描复用准备任务进度和取消，服务自身的扫描控制器也响应显式失效和新扫描，发布前复核取消，不能由迟到读取复活旧授权。App 的导航与主题响应只合并其负责字段；保存失败保留当前可用界面并显示失败，不能恢复旧工作区、目录或主题。
- 归类用途列表的拍摄时间读取最多四项并发，失败可单独重试；缓存只保存成功或正常缺失时间，当前上限 8,000 项。进度限频，停止或切换目录后不再提交剩余读取，也不接受旧回包。

`classification-purpose.ts` 为每份用途配置建立文件、目录单层、文件夹继承索引，按当前目录缓存继承与代理匹配结果；文件覆盖不进入目录缓存。计划与界面共用解析规则，界面按用途配置变化重建索引，并复用按目录及延时组分组的标记进行统计，避免逐文件或逐目录扫描全部标记。不改变用途优先级、来源选择、排除及新计划确认。

App 仅在当前会话内持有导入、设置与归类的编辑草稿，`workspace-draft.ts` 将字段更新交给 App，设置保存结束后即使原组件已卸载仍能更新草稿。工作区仍按导航卸载，取消读取和准备任务。归类草稿不保存目录快照、计划、归属冲突选择或执行状态；重新挂载后先扫描来源并通过 `classification-draft.ts` 核对当前路径，完整核对成功才替换草稿并允许下一步。相同路径的编辑意图不等于原文件身份保证，执行仍依赖新计划及主进程复核；不增加素材库或新的磁盘持久状态。

[导入草稿](../src/renderer/lib/import-draft.ts) 通过 App 的 ref 记录用户明确选取的路径、选项和上次完整挑选中的文件观察。工作区卸载仍取消扫描、撤销准备任务和废弃计划。重新进入时先订阅扫描事件，再按新 ID 只读重扫，用最终文件表与原勾选逐一核对。首次启动、设置恢复、扫描失败和复制结果均不能由偏好自动恢复执行。详见 [ADR-0023](adr/0023-import-session.md)。

浏览成功元数据缓存只保留最近 128 项；文件名/元数据清除恢复对应输入焦点。`metadata-service.ts` 为所有查看、筛选、排序、归类拍摄时间和延时体检提供四项并发预算；按路径和文件身份/ctime 观察共享在途读取，显式刷新绕过旧任务并优先排队。`shared-read.ts` 跟踪独立消费者，最后消费者离开时才取消排队或正在运行的读取，并把 AbortSignal 传给媒体工具。渲染器通过 UUID 释放请求，重载/退出也会释放；浏览检查器、排序与筛选分别持有共享请求的消费者，旧回包与旧刷新仍遵守现有代次规则。详见 [ADR-0015](adr/0015-shared-metadata-readers.md)。

[metadata.ts](../src/main/services/metadata.ts) 以 execFile 参数数组调用固定媒体工具，限制超时及输出，不通过 shell 拼接路径。可读字段过滤空值、过长值及二进制厂商/预览注释；“全部元数据”是经过筛选的可读字段，不是原始文件完整转储。缺少预览或媒体字段不影响按文件名对账、按后缀归类或按字节查重，不能将格式解码能力当作文件操作准入条件。

回归入口：[元数据刷新与乱序响应](../tests/metadata-retry.test.tsx)、[文件观察](../tests/metadata-file-observation.test.ts)、[目录导航](../tests/browser-navigation.test.tsx)、[文件树](../tests/browser-directory-tree.test.tsx)、[归类拍摄时间](../tests/classification-capture-time.test.tsx)。

## 界面维护

Linux 的菜单栏通过窗口可见性设置隐藏，保留原生菜单快捷键。`ConfirmationHeading` 将图标与两行标题分列居中。单选框的弹出选项使用 Chromium 的 `base-select` 和 `::picker(select)`，复用深浅主题颜色，保留原生键盘操作、禁用项和分组。Esc 优先收起已展开的选项。

应用内确认通过 `ConfirmationModal` / `useConfirmationKeys` 复用焦点、最上层归属和 Vim y/n/Escape 处理。确认键只点击明确标记的真实按钮，沿用其禁用状态与校验，不另建文件授权路径。确认、查看和应用选择弹层共用 [modal-focus.ts](../src/renderer/lib/modal-focus.ts)，逐层隔离背景，关闭时恢复原来的 `inert` 和 `aria-hidden`。Tab 边界跳过禁用、隐藏和收起详情中的控件，仍允许访问详情自身的标题。应用选择先聚焦搜索框，文件操作先聚焦取消或返回。

键位偏好由主进程验证并持久保存；渲染器通过 [keyboard-mode.ts](../src/renderer/lib/keyboard-mode.ts) 的上下文提供标准 / Vim 模式，在拥有焦点的导航区域解析按键并调用已有动作，不合成或转发 DOM 键盘事件。gg 前缀属于当前导航区域，失焦及模式变化后清除；预览沿用原有模态、输入控件和全屏边界，键位切换不参与文件计划授权。

[main.tsx](../src/renderer/main.tsx) 依次加载 [styles.css](../src/renderer/styles.css) 的主题、字体与基础控件，[shell.css](../src/renderer/shell.css) 的导航、弹层、操作区和恢复框架，[workbench.css](../src/renderer/workbench.css) 的选片布局，以及 [viewer.css](../src/renderer/viewer.css) 的查看器。其后依次加载 [matching.css](../src/renderer/matching.css)、[ingest.css](../src/renderer/ingest.css)、[selection.css](../src/renderer/selection.css)、[classification.css](../src/renderer/classification.css)、[plans.css](../src/renderer/plans.css)、[execution.css](../src/renderer/execution.css)、[entry.css](../src/renderer/entry.css) 和 [preferences.css](../src/renderer/preferences.css)。控件优先复用语义变量，深浅主题同时调整。危险、警告、成功与焦点各有文字或图形标识。

### 工作区布局约定

| 层级 | 共用界面 | 工作区保留的差异 |
| --- | --- | --- |
| 进入与选目录 | [FolderWorkbench](../src/renderer/components/entry/FolderWorkbench.tsx) 保持目录树、当前目录大图、右侧任务面板和固定开始操作，单目录用 SingleFolderStart | 对账独立指定两端，导入标明只读来源与复制方向，归类标明同盘移动，查重显示递归范围 |
| 选片 | 左侧目录、中间素材、右侧检查器。路径和面板开关在上，视图及密度在下，默认网格 | 浏览按本层查看和清理，导入逐文件独立挑选，归类先指定参与范围再应用用途 |
| 核对 | 整批统计在上，连续明细在左，问题与处理方式在右，固定操作区在下 | 复制以动作筛选，移动以用途筛选，冲突和授权各由对应计划判断 |
| 执行与结果 | 状态、真实进度、收尾说明、停止操作和报告在两条流程中位置一致 | 导入停止保留已发布副本，归类停止可回滚。只有真正可停止时提供相应操作 |
| 提交变更 | 对账、查重、导入、归类和设置使用同一 `stage-actions` 操作区，常规最小高度 54px，小窗口可压缩 | 对账区分 A/B，批处理显示完整范围，设置只保存当前模块。浏览使用轻量状态栏 |

视图切换、筛选、滚动和层级展开只影响查看。界面用不同标记区分当前位置、键盘焦点、勾选和比较序号。删除或清理入口由工作区决定，通用选片组件不推断写权限。

[WorkbenchHeader](../src/renderer/components/WorkbenchHeader.tsx) 将六个工作区、键位速查和主题开关放在同一行，工作区顺序对应 Alt+1 至 Alt+6。顶栏高 40px。浏览路径、搜索、体检和面板开关共用一行，高度由控件与间距决定。面板标题默认高 38px，网格密度、视图、挑选与范围共用底栏。单图的格式与排序移动到底栏。中栏按实际可用宽度调整视图切换、格式计数和单图参数的排列。正文使用 13px 中文无衬线字体和 1.5 倍行高，辅助文字为 12px，常规按钮最小高度 32px。

- [位置服务](../src/main/services/directory-places.ts) 只检查系统已知的目录入口，按路径去重。无参数 IPC 限主窗口主框架。[useDirectoryPreview](../src/renderer/components/entry/use-directory-preview.ts) 在导航、刷新和离开时负责目录观察的替换与取消，记录当前根、路径和最近打开位置，不写入偏好。只有工作区传入的赋值回调能把当前路径交给相应业务。见 [ADR-0024](adr/0024-folder-navigation.md)。
- [BrowserDirectoryTree](../src/renderer/components/BrowserDirectoryTree.tsx) 的目录选择模式保留键盘导航，用任务标记替代两列数量，并跳过可见子目录的后台计数。[DirectoryLoupe](../src/renderer/components/entry/DirectoryLoupe.tsx) 按目录隔离图片，复用 usePreviewFrame、VirtualFilmstrip 及 FilePreviewDialog。浏览与归类重新选择时暂时隐藏已有内容。返回恢复原工作区与触发按钮焦点。对账和查重在结果页保留原范围控件，卸载目录预览。
- [MediaTools](../src/renderer/components/MediaTools.tsx) 统一面板开关、网格、单图、列表和密度。浏览、导入和归类共享 [InspectorMedia](../src/renderer/components/InspectorMedia.tsx) 的当前画面及文件标题。[SelectionViewer](../src/renderer/components/SelectionViewer.tsx) 复用导入与归类的定位、单图、胶片条、元数据、只读大图与焦点返回。浏览另有目录历史、对比和清理，保留自己的操作状态。
- [useBrowserPanels](../src/renderer/lib/use-browser-panels.ts) 分开记录两侧面板的目标宽度和窗口可用宽度。F9 在当前工作区内恢复上次收起的面板组合。面板收起时保留目录树状态，宽度和显隐不写入偏好。
- [VirtualMediaGrid.tsx](../src/renderer/components/VirtualMediaGrid.tsx) 的 `mediaGridLayout` 根据实测宽度和期望密度计算列数，用 3:2 照片框、边框、两行文字和间隔推导行高。短窗口会按视口高度约束行高并保持完整构图。暂时隐藏的网格不使用零尺寸重算锚点。几何常量通过 CSS 自定义属性传入网格。键盘翻页、顶部照片锚点和可见区使用同一几何模型。[BrowserThumbnail](../src/renderer/components/BrowserThumbnail.tsx) 仅呈现已有选择和文件观察。
- [SubjectBrowser](../src/renderer/components/classification/SubjectBrowser.tsx) 在归类工作区复用面板分隔条、类型筛选、网格、单图、胶片条和元数据面板。当前文件用路径定位。用途勾选、范围、编辑草稿和排序由 [ClassificationPurposeEditor](../src/renderer/components/ClassificationPurposeEditor.tsx) 与归类工作区管理。预览层没有清理回调。检查器只读，作用范围与用途栏位于工作台底部。浏览和归类共用 [InspectorSidecars](../src/renderer/components/InspectorSidecars.tsx)，把长度可变的附属清单放在拍摄参数之后，归类用途保持单行，切换照片时不挤动参数和标签。[延时组编辑](../src/renderer/components/classification/TimeLapseEditor.tsx)独立滚动，保存区不覆盖输入控件。浮层收起不改变草稿或应用用途。操作反馈通过同一工作区内的 React Portal 放入路径栏。
- [ImportWorkspace](../src/renderer/screens/ImportWorkspace.tsx) 依据现有阶段渲染路径选择或只读路径摘要，切换时恢复对应的按钮焦点。两个工作区不依赖步骤条维护业务状态。导入和归类复用 [ThumbnailCheck](../src/renderer/components/ThumbnailCheck.tsx) 的点击范围、视觉反馈与 Shift 事件传递，各自维护勾选范围与锚点。
- [RulesStage](../src/renderer/components/classification/RulesStage.tsx) 以当前草稿提供归类去向。[DirectorySketch](../src/renderer/components/classification/DirectorySketch.tsx) 按精确路径段构建嵌套分支，排序独立于合并。连线沿父子关系绘制，最后一个兄弟节点处结束。每个目标汇总直接分配数，并保留各条规则的入口。
- [VirtualFolderGallery](../src/renderer/components/import/VirtualFolderGallery.tsx) 用分组行偏移定位视口，列宽变化时按文件 ID 或文件夹 ID 恢复顶部锚点。原焦点所在行重新挂载后，区分卡片与复选框恢复焦点。点击目录名发出的定位命令优先于尺寸重排。定位与键盘跳转使用现有分组行的索引，选择和预览使用同一排列。
- [PreviewPanel.tsx](../src/renderer/components/PreviewPanel.tsx) 管理画布，[ExposureSummary.tsx](../src/renderer/components/ExposureSummary.tsx) 复用已有参数，[MetadataFields.tsx](../src/renderer/components/MetadataFields.tsx) 管理概要/全部字段。拍摄参数条不增加读取，不遮挡画面；错误与加载不继承旋转和缩放。
- [SingleFilePreview](../src/renderer/components/SingleFilePreview.tsx) 复用标题、导航、查看区与检查器。文件切换只重置单图变换。[usePreviewFrame](../src/renderer/lib/use-preview-frame.ts) 按当前目录和文件观察协调画面、标题和元数据，等待期间限制旧画面的操作。[thumbnail-store](../src/renderer/lib/thumbnail-store.ts) 共享请求并按使用者释放。可复用同一次观察已有的其他尺寸预览，原图与播放器仍须单独主动请求。
- [ConfirmationModal.tsx](../src/renderer/components/ConfirmationModal.tsx) 处理确认层的焦点限制、Esc 与关闭返回；[ViewerDialog.tsx](../src/renderer/components/ViewerDialog.tsx) 处理查看弹层，媒体控件保留自己的方向键和 Tab。不要用工作区全局查询恢复其他查看器的焦点。
- [复制计划](../src/renderer/components/import/ImportPlanStep.tsx) 与 [移动计划](../src/renderer/components/ClassificationPlanReview.tsx) 通过 [PlanReview](../src/renderer/components/PlanReview.tsx) 展示各自的只读计划。预览只按当前已展开的可见结果顺序读取原件，不把未创建或已被占用的目标当作预览来源。[BatchStatus](../src/renderer/components/BatchStatus.tsx) 只负责执行和结果的界面组成。[PlanEntries](../src/renderer/components/PlanEntries.tsx) 负责搜索、目录分组与路径展开，[ContinuousList](../src/renderer/components/ContinuousList.tsx) 通过行高估计、实测偏移与二分定位，只挂载可见范围附近的列表项或表格行。统计、冲突、最终授权、执行与恢复均使用完整计划。详见 [ADR-0021](adr/0021-continuous-review-and-preview.md)。
- 对账结果的 `cleanupCompanions` 来自主进程扫描时已有的附属匹配，仅用于展示清理体积、随行和保留路径。执行请求仍只引用计划 ID、主体路径、方式和任务标识。主进程保留身份、归属与执行前复核。导入恢复摘要的 `reason` 仅解释需要核对的原因。
- [RecoveryFrame](../src/renderer/components/RecoveryFrame.tsx) 共用锁定提示、滚动正文、风险说明和底部操作区。任务接回、归类恢复、导入恢复与设置异常分别决定可用操作和重试路径。恢复顺序、停止边界及重新检查仍由原工作区与主进程控制。

4px 间距基线、字重、分隔线和表面层级共同组织信息；使用系统中文字体，无需联网字体。常规面板不加装饰渐变、重阴影或持续动画，悬停不改变布局；选中与键盘焦点独立，保留 prefers-reduced-motion 的降级覆盖。正文与次要信息的设计对比度目标均为至少 4.5:1，照片叠字、透明表面及深浅主题需按实际背景复核，不能仅以令牌色对比或自动检查无明确违规作为全部通过的证明。

回归入口：[浏览布局](../tests/browser-layout.test.tsx)、[网格锚点](../tests/virtual-media-grid-viewport.test.tsx)、[共享预览](../tests/media-preview.test.tsx)、[对比](../tests/photo-comparison.test.tsx)，以及[原生窗口检查](../tests/electron/README.md)。人工检查尺寸、主题和状态的统一要求见[贡献指南](../CONTRIBUTING.md)。

系统应用由 [open-with.ts](../src/main/services/open-with.ts) 枚举 Desktop Entry，使用 GIO 参数数组启动，拒绝未枚举应用；不能直接执行桌面文件里的 Exec 字符串。启动器采用分离进程和忽略标准流，等待短期启动器结果，不等待外部应用关闭。共用查看器仅在用户明确选择“记住”时按后缀保存关联；沿用 `reconcile.defaultApplications` 字段不代表能力只属于对账，恢复系统默认只清除当前后缀。

## 只读体检与性能边界

[timelapse-analysis.ts](../src/main/services/timelapse-analysis.ts) 是不依赖渲染器的分析模块；[timelapse-audit.ts](../src/main/services/timelapse-audit.ts) 管理扫描、取消、最多四项读取和最终状态复核。内容哈希使用 256 KiB 缓冲，元数据只保留分析字段；报告按路径建立局部映射，避免每个问题项重复遍历全部素材。任务 ID、主框架归属、停止后等待退出及旧进度过滤都必须保留。报告不是归类或清理授权。

通用目录属性读取每批最多 32 项，递归子目录逐个处理，避免并发量随层级相乘。导入扫描每批最多发送 250 项并让出事件循环；完整快照、计划和选择索引仍随文件数增长，固定的是复制缓冲，不是整个任务内存。不能用截断扫描结果换取速度后继续签发清理或复制授权。

浏览网格、胶片条、导入分组图库和对账列表按视口渲染；对账还需处理不同高度的冲突行。重复结果每页最多挂载 100 个文件，同一组可以跨页；选择、保留判断和清理确认仍使用完整组。组内已选数量每个可见组计算一次，避免为每行重复遍历超大组；扫描结果和清理确认路径仍随完整结果规模增长。重复扫描先用大小与 64 KiB 前缀排除候选，两项直接逐块比较，更多项用完整 SHA-256；确认清理时的重新逐块比较属于额外安全 I/O，不应计为扫描性能回退。

环境诊断位于 `environment-diagnostics.ts`，只以参数数组运行固定路径的版本查询，限制超时与输出。新维护 IPC 校验当前主窗口主框架且拒绝参数，在途诊断合并。设置模块按需挂载，离开后丢弃迟到结果；诊断不安装软件，不触及素材或恢复状态。

性能回归使用合成目录、可控响应和流验证并发、派发、虚拟化及进度限频。它们不能证明真实 200 GB 复制吞吐、所有 RAW/视频解码、实际拔卡或断电行为；验证方式及适用范围见[测试与验收依据](testing.md)。

普通目录列表复用准备任务 UUID 与主框架归属，渲染器三个消费入口通过 `directory-request.ts` 管理取消。来源扫描由 `import-scan-ipc.ts` 保留一份窗口归属直到完成结果被替换或撤销；退出同时清除扫描快照和待执行计划，已执行复制的本地冻结计划不受影响。见 [ADR-0019](adr/0019-owned-directory-reads.md)。

## 界面重建与活动文件任务

[WorkspaceBoundary](../src/renderer/components/WorkspaceBoundary.tsx) 在组件树失效时提供重试入口，事件处理和异步错误另记受限诊断信息。[window-recovery.ts](../src/main/window-recovery.ts) 在渲染进程异常退出后尝试重载，连续异常需明确选择。新主框架导航和窗口关闭使待重试动作失效。目录、缩略图和元数据的主动取消在 IPC 内用标记传递，预加载仍向调用者报告取消，其他错误保持原样。恢复策略与限制见 [ADR-0022](adr/0022-window-recovery.md)。

[file-task.ts](../src/main/file-task.ts) 只在内存保留最近任务的 UUID、轻量进度和简短终态。启动时优先接回仍在执行的导入、归类、撤销或恢复，按 UUID 轮询进度。执行器从计划或有效恢复记录取得范围后随进度提供目录，任务快照仅在同一任务内沿用这些根路径，不保留完整文件清单。当前文件和阶段计数每次以新进度为准。任务结束后重读恢复状态。该观察不授予写权限，不能跨主进程重启续跑，详见 [ADR-0017](adr/0017-in-memory-file-task-reattachment.md)。

`sidecars.ts` 的同目录主体索引由归类、对账与重复清理共享。匹配仍保留完整名和 darktable 版本候选、唯一 RAW 优先与歧义；归类在索引之上应用当前计划的手动指定和保持原位，准备任务继续按批次响应取消。

## 任务报告

`task-reports.ts` 保存导入、归类及浏览/对账/重复清理的最终结果快照，不与两种执行器共享传输或恢复状态机。主进程注入同一个报告存储对象，串行原子保存与保留最近 10 份记录；正常操作结果不因报告写入失败而回滚。历史读取通过普通文件描述符、UUID、格式及大小限制校验，损坏记录单独警告。完整报告和过滤结果仍随文件数增长，导入与归类的连续列表及清理报告的分页只限制界面挂载。

报告导出由原生文件选择器授权，使用排他新建、文件和目录同步；经过全局 `report` 操作锁、恢复门禁及预加载待完成写计数。导入来源及其别名禁止写入，失败仅清理身份仍一致的本次新建导出文件。报告始终不是执行授权或当前磁盘状态索引。

## 计划检查与预扫描

`preparation-ipc.ts` 按 UUID 管理主窗口主框架发起的准备任务，提供限频进度、取消及导航/退出收尾。`PreparationContext` 将 AbortSignal 和阶段进度送入目录批次、复制计划哈希及归类计划构建；取消后不发布计划。任务结束或失败时释放监听并中止剩余读取。

渲染器 `usePreparationTask` 在更换任务、范围或卸载时取消旧请求，按 ID 接收进度并丢弃迟到结果。准备任务不占用媒体执行锁，不替代执行前重新校验；复制计划的硬链接能力探测仍有目标端临时写入与 finally 清理。取舍见 [ADR-0013](adr/0013-cancellable-preparation-tasks.md)。

## 本地存储

应用使用 Electron 的 `app.getPath('userData')`，具体路径随系统和运行环境而异。

| 文件或目录 | 内容 | 性质 |
| --- | --- | --- |
| `preferences.json` | 用户规则、路径及工作区偏好 | 持久设置；损坏时先备份再恢复默认值 |
| `task-reports/` | 最近 10 份导入、归类与清理结果快照 | 可查看/导出的历史报告，非恢复依据 |
| `thumbnail-cache/` | 版本化的图片、RAW 内嵌图及视频海报缓存 | 可重建技术缓存 |
| `classification-recovery.json` | 归类/撤销恢复检查点（兼容旧单文件记录） | 待恢复时必须保留 |
| `classification-journal/` | 检查点引用的计划快照与追加状态日志 | 与归类恢复检查点一并保留 |
| `classification-undo.json` | 最近一次成功归类的撤销依据 | 不构成长期操作历史 |
| `import-recovery-plan.json`、`import-recovery-checkpoint.json`、`import-recovery-folders.jsonl` | 未完成复制的计划、检查点和目录依据 | 用于确认并清理本任务半成品 |

部分查看偏好保存在渲染器本地存储中；视频不保存播放位置。缓存、设置和恢复记录的作用不同，不能通过删除整个应用数据目录解决预览或启动问题。排查时使用界面的重新生成、重试或恢复入口；共享记录前先脱敏。

## 验证入口

测试集中在 [tests/](../tests/)，以临时文件系统夹具验证无覆盖、来源只读、取消、回滚、文件替换及恢复门禁，React 测试覆盖查看器和工作区状态。行为与测试的对应关系见[测试与验收依据](testing.md)。真实 Electron 窗口检查单独维护在 [tests/electron/](../tests/electron/README.md)。

基于路径的系统移动、删除和回收站调用仍存在最后一次校验后的竞态窗口。缩小窗口和记录恢复依据不能等同于操作系统级隔离；更换该边界需重新评估执行及恢复契约。

任务报告历史由 `task-reports.ts` 的轻量摘要与有界内存观察缓存支持。摘要读取核对完整报告文件的身份、mtime 和 ctime；摘要自身仍经普通文件、大小和读取前后变化校验。旧版或缓存异常仅回退一次完整读取，同一观察后续复用摘要；列表不重建磁盘文件，详情与导出始终读取原报告。保存新报告时生成摘要，淘汰时清理对应和孤立普通摘要；详见 [ADR-0016](adr/0016-lightweight-report-summaries.md)。
