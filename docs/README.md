# 项目文档

本项目已具备可运行的第一版实现。文档中的“第一版”均指 V1；功能规格和 GUI 信息架构继续作为实现与验收边界。

## 阅读顺序

1. [项目 README](../README.md)：开发、验证、封装方式与当前实现概览。
2. [V1 功能规格](v1-functional-specification.md)：定义应用必须做什么、文件系统边界及明确不做什么。
3. [GUI 信息架构](gui-information-architecture.md)：定义各工作区的布局、状态和用户操作流程。
4. [领域术语](../CONTEXT.md)：定义项目使用的规范词汇。
5. [目录对账概念稿](mockups/directory-reconciliation-dual-pane-v2.png)：展示左右双栏缩略图 Diff 的视觉方向。
6. [架构决策记录](adr/)：解释关键且不易逆转的技术和产品取舍。

## 性能检查

- [大目录预览性能检查](performance-review.md)：本次修复、验证范围与其他模块的后续关注项。

## 架构决策

- [0001：采用本地桌面 GUI](adr/0001-local-desktop-gui.md)
- [0002：以实时文件系统为准，不建立持久素材库](adr/0002-live-filesystem-without-media-catalog.md)
- [0003：第一版仅正式支持 Linux](adr/0003-linux-first.md)
- [0004：导入归类采用计划化、可恢复的同盘移动](adr/0004-journaled-reversible-classification.md)
- [0005：采用 Electron + TypeScript + React](adr/0005-electron-desktop-runtime.md)

源码与测试位于项目根目录。规格中的未完成能力应作为实现缺口处理，不通过修改术语或弱化安全边界规避。
