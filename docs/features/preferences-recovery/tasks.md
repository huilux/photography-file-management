# 任务及测试

- [x] 安全读取、只读恢复摘要、先备份再重置及并发保护：[preferences-recovery.test.ts](../../../tests/preferences-recovery.test.ts)。覆盖规格 2–5，检查素材及安全记录字节不变。
- [x] 启动重试、设置恢复界面、备份位置和素材恢复优先级：[app-startup-recovery.test.tsx](../../../tests/app-startup-recovery.test.tsx)。覆盖规格 1–3、6。
- [x] 设置重置使旧计划失效：[preferences-ipc.test.ts](../../../tests/preferences-ipc.test.ts)。覆盖规格 6；现有导航测试继续约束偏好更新行为。
- [x] 同步现行规格及 GUI 文档；运行类型检查与全量测试。

实际 Electron 验证使用临时配置和模拟素材，确认归类恢复先显示、设置重读不写文件、明确重置后备份内容与原文件相同且恢复普通工作区。
