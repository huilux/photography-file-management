# 任务及测试

- [x] 复现并修复归类与撤销在 IPC 导入恢复检查期间丢失停止，取消无需等待该检查结束，迟到拒绝不会启动操作：[classification-start-stop.test.ts](../../../tests/classification-start-stop.test.ts)。覆盖规格 1、6。
- [x] 复现并修复撤销准备中停止失效、活动状态缺失及另一项归类替换撤销记录：[classification-start-stop.test.ts](../../../tests/classification-start-stop.test.ts)。覆盖规格 2、6。
- [x] 校验停止后跳过其余条目，不创建目标目录、不替换旧撤销记录；逐文件最后检查后不再启动重命名：[classification-start-stop.test.ts](../../../tests/classification-start-stop.test.ts)。覆盖规格 3–4。
- [x] 全部相同跳过的导入计划在门禁期间停止后返回已停止，来源与目标保持完整且无恢复状态：[import-executor.test.ts](../../../tests/import-executor.test.ts)。覆盖规格 5。
- [x] 保持持久完成边界、IPC 恢复门禁及导入恢复行为：[classification-finalization.test.ts](../../../tests/classification-finalization.test.ts)、[import-ipc-gate.test.ts](../../../tests/import-ipc-gate.test.ts)和[import-recovery.test.ts](../../../tests/import-recovery.test.ts)。覆盖规格 4、6。
- [x] 隔离 Electron 验证：真实界面发起两文件归类，在只读恢复检查暂停时点击停止，立即显示零移动结果；原文件名、内容哈希、inode、mtime、ctime 均一致，且未产生恢复或撤销记录。放行迟到检查后保持零移动，再次发起归类正常完成。
- [x] 更新功能索引、V1 规格和 GUI 契约，运行类型检查及全量测试。
