# 项目文档导航

本项目已经有可运行的 V1。以下文档分为「当前依据」和「历史记录」；不要把旧实施计划中的未勾选步骤当成当前待办。

## 当前依据

1. [项目 README](../README.md)：安装、验证、封装与当前能力。
2. [V1 功能规格](v1-functional-specification.md)：功能与文件安全边界。
3. [GUI 信息架构](gui-information-architecture.md)：现行工作区与交互流程。
4. [领域术语](../CONTEXT.md)：项目内的规范用语。
5. [架构决策](adr/)：已接受及被后续决策取代的取舍。阅读时以各 ADR 的状态为准。

## 历史记录与提案

- [大目录预览性能检查](performance-review.md)：2026-09-08 的测试记录及 2026-09-18 的查重补充，测试数量不是当前总数。
- [视觉重构提案](ui-visual-redesign-proposal.md)：尚未实施，不作为当前界面说明。
- [缩略图设计](archive/thumbnail-sharp/spec.md)与[实施计划](archive/thumbnail-sharp/plan.md)、[素材导入设计](archive/mounted-media-import/spec.md)与[实施计划](archive/mounted-media-import/plan.md)：已完成项目的设计过程归档；具体接口和步骤可能已经过时。

## 已实现的后续功能

- [延时素材体检](features/timelapse-health-check/spec.md)：按顺序检查跨目录编号、拍摄间隔、参数变化和可选重复内容。对应[计划](features/timelapse-health-check/plan.md)和[任务及测试](features/timelapse-health-check/tasks.md)。

- [任意照片同步对比](features/arbitrary-photo-comparison/spec.md)：跨目录挑选 2～4 张照片，联动缩放和平移，可独立调整。对应[计划](features/arbitrary-photo-comparison/plan.md)和[任务及测试](features/arbitrary-photo-comparison/tasks.md)。

- [原图 100% 查看](features/original-image-view/spec.md)：按需读取原照片像素，保留 RAW 内嵌预览标注及解码失败恢复。对应[计划](features/original-image-view/plan.md)和[任务及测试](features/original-image-view/tasks.md)。

- [实时工作区导航与结果有效性](features/live-workspace-navigation/spec.md)：素材浏览的路径、历史、刷新及后台重排后的预览选择，以及对账和归类的旧结果失效。对应[计划](features/live-workspace-navigation/plan.md)和[任务及测试](features/live-workspace-navigation/tasks.md)。
- [当前目录元数据筛选](features/browser-metadata-filter/spec.md)：按相机、镜头或 ISO 等可读元数据筛选当前目录。对应[计划](features/browser-metadata-filter/plan.md)和[任务及测试](features/browser-metadata-filter/tasks.md)。
- [延时组连续编号](features/timelapse-sequence-numbering/spec.md)：跨相机 9999→0001 编号回绕时，按明确的目录顺序生成视频用连续文件名。对应[计划](features/timelapse-sequence-numbering/plan.md)和[任务及测试](features/timelapse-sequence-numbering/tasks.md)。
- [启动设置恢复](features/preferences-recovery/spec.md)：设置损坏时可重读本地状态，或明确备份原设置后恢复默认值；素材操作恢复优先。对应[计划](features/preferences-recovery/plan.md)和[任务及测试](features/preferences-recovery/tasks.md)。
- [元数据读取重试](features/metadata-read-retry/spec.md)：检查器和预览可刷新成功读取或重试失败，目录筛选及归类拍摄时间排序只重试失败文件并修正结果。对应[计划](features/metadata-read-retry/plan.md)和[任务及测试](features/metadata-read-retry/tasks.md)。
- [本地视频按需播放](features/local-video-preview/spec.md)：共享大图中的原生播放控件、只读范围流和播放失败恢复。对应[计划](features/local-video-preview/plan.md)和[任务及测试](features/local-video-preview/tasks.md)。
- [图片预览控制](features/preview-controls/spec.md)：放大/缩小按钮与快捷键，以及滚轮和键盘事件边界。对应[计划](features/preview-controls/plan.md)和[任务及测试](features/preview-controls/tasks.md)。
- [预览重新生成](features/preview-regeneration/spec.md)：失败缓存或损坏缓存图片可在检查器与大图中直接重新生成，保留文件选择及预览视图。对应[计划](features/preview-regeneration/plan.md)和[任务及测试](features/preview-regeneration/tasks.md)。
- [EXIF 预览方向](features/exif-preview-orientation/spec.md)：自动应用照片的旋转及镜像方向，RAW 内嵌图缺失方向时按可用父文件方向补齐；原片保持只读。对应[计划](features/exif-preview-orientation/plan.md)和[任务及测试](features/exif-preview-orientation/tasks.md)。
- [文件操作期间的窗口保护](features/window-operation-protection/spec.md)：文件操作持锁时取消页面重载或离页并保留任务界面，结束后恢复正常窗口操作。对应[计划](features/window-operation-protection/plan.md)和[任务及测试](features/window-operation-protection/tasks.md)。
- [执行前检查期间的停止](features/early-operation-stop/spec.md)：归类、撤销与导入在准备阶段保留停止请求，取消后的检查结果不会启动任务。对应[计划](features/early-operation-stop/plan.md)和[任务及测试](features/early-operation-stop/tasks.md)。

## 决策索引

- [0001 本地桌面 GUI](adr/0001-local-desktop-gui.md) · [0002 实时文件系统](adr/0002-live-filesystem-without-media-catalog.md) · [0003 Linux 优先](adr/0003-linux-first.md)
- [0004 计划化可恢复归类](adr/0004-journaled-reversible-classification.md) · [0005 Electron 桌面运行时](adr/0005-electron-desktop-runtime.md)
- [0006 多来源平铺](adr/0006-classification-multi-source-flatten.md)（目标层级与空目录策略已被 0008 取代）
- [0007 独立素材导入](adr/0007-separate-mounted-media-import.md) · [0008 相对目标路径](adr/0008-classification-target-paths.md) · [0009 用途分组](adr/0009-classification-purpose-groups.md)

## 后续功能的规格与测试约定

后续新功能按一个稳定的英文短名（例如 `batch-rename`）建立 `docs/features/<feature-slug>/`：`spec.md` 写目标、范围、行为和可验证的验收标准；`plan.md` 写设计取舍、模块边界、风险及迁移方案；`tasks.md` 写实施顺序，并链接到对应的 `tests/` 测试文件。影响现行 V1 契约时，同步更新本导航所列规格与 ADR；不要让新功能文档和现行规格长期矛盾。

TDD 是先写失败测试、实现、再重构的开发方式，不要求特定 `docs/` 目录。本项目的自动化测试继续集中在根目录 [tests/](../tests/)，按行为或公开接口命名；`tasks.md` 记录验收标准到测试的对应关系，而不是复制测试代码。历史实施计划中的未勾选框不是当前执行状态。已完成的 Superpowers 规格和计划统一放在 `docs/archive/`，根目录被忽略的 `.superpowers/` 只保留本地过程产物，不作为项目文档。
