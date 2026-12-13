# 架构决策

ADR 记录决策原因与代价，当前行为以[功能规格](../functional-specification.md)为准。重要取舍新增顺序编号的 ADR，并在替代旧约束时更新双方状态。

| 编号 | 决策 | 状态 |
| --- | --- | --- |
| [0001](0001-local-desktop-gui.md) | 本地桌面 GUI | 已接受 |
| [0002](0002-live-filesystem-without-media-catalog.md) | 实时文件系统，不建立素材库 | 已接受 |
| [0003](0003-linux-first.md) | Linux 优先 | 已接受 |
| [0004](0004-journaled-reversible-classification.md) | 计划化、可恢复的同盘归类 | 部分约束由 0008、0009 扩展，恢复原则仍有效 |
| [0005](0005-electron-desktop-runtime.md) | Electron 与 TypeScript | 已接受 |
| [0006](0006-classification-multi-source-flatten.md) | 多来源归类到一级目标目录 | 目标层级及空目录策略由 0008 取代 |
| [0007](0007-separate-mounted-media-import.md) | 独立的只读来源复制 | 已接受 |
| [0008](0008-classification-target-paths.md) | 相对目标路径与可撤销空目录清理 | 已接受 |
| [0009](0009-classification-purpose-groups.md) | 按用途分流与延时拍摄组 | 已接受，包含显式连续编号扩展 |
| [0010](0010-optional-full-import-verification.md) | 导入可选的发布前完整内容校验 | 已接受 |
| [0011](0011-local-task-reports.md) | 有界的本地导入与归类任务报告 | 已接受，分页展示由 0021 取代 |
| [0012](0012-incremental-classification-recovery.md) | 归类计划快照与增量恢复日志 | 已接受 |
| [0013](0013-cancellable-preparation-tasks.md) | 可取消的计划检查与目录预扫描 | 已接受 |
| [0014](0014-stoppable-batch-cleanup.md) | 批量清理按素材组停止，保留完成前缀 | 已接受 |
| [0015](0015-shared-metadata-readers.md) | 共享且可取消的元数据读取 | 已接受 |
| [0016](0016-lightweight-report-summaries.md) | 可重建的轻量任务报告摘要 | 已接受 |
| [0017](0017-in-memory-file-task-reattachment.md) | 界面重建接回主进程文件任务 | 已接受 |
| [0018](0018-cleanup-task-reports.md) | 有界清理任务结果报告 | 已接受 |
| [0019](0019-owned-directory-reads.md) | 目录读取与素材来源扫描的窗口归属 | 已接受 |
| [0020](0020-confirmed-browser-trash.md) | 浏览页的一次性回收站授权 | 已接受 |
| [0021](0021-continuous-review-and-preview.md) | 连续核对长列表与切换预览 | 已接受 |
| [0022](0022-window-recovery.md) | 工作区渲染异常与窗口恢复 | 已接受 |
| [0023](0023-import-session.md) | 素材导入的会话草稿与重新核对 | 已接受 |
| [0024](0024-folder-navigation.md) | 目录导航与任务范围分离 | 已接受 |
