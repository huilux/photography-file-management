# 任务及测试

- [x] 实际预加载入口在所有写锁类别及未知响应时取消卸载，保护取得锁前的归类、导入及恢复请求，失败后释放计数且不阻塞只读请求：[preload-unload-guard.test.ts](../../../tests/preload-unload-guard.test.ts)。覆盖规格 1、4。
- [x] 主进程使用实时锁状态，拒绝时通知发起窗口、空闲时不发送错误提示：[window-unload-guard.test.ts](../../../tests/window-unload-guard.test.ts)。覆盖规格 1、4–5。
- [x] 说明可关闭、不抢焦点、重复尝试重置时间、卸载清理订阅：[window-operation-notice.test.tsx](../../../tests/window-operation-notice.test.tsx)。覆盖规格 3。
- [x] 原生关闭确认保持有效：[classification-close-guard.test.ts](../../../tests/classification-close-guard.test.ts)及 [import-recovery.test.ts](../../../tests/import-recovery.test.ts)。覆盖规格 2、6。
- [x] 同步规格、GUI 和功能索引，运行类型检查及全量测试。
- [x] 隔离 Electron 集成验证普通重载、忽略缓存重载及关闭在持锁期间被取消，释放后恢复。

原生验证将实际预加载、渲染器、操作锁和保护模块打包到临时测试窗口，仅任务开始/结束由受控桩维持。调用 Electron `reload`、`reloadIgnoringCache` 和 `close` 时，持锁页面标记与通知保留；释放后页面重载清除标记且窗口正常关闭。CDP 键盘输入未触发原生菜单加速键，因此不将其作为快捷键验证证据；原生重载接口覆盖这些菜单入口共用的卸载路径。该验证不读写摄影素材。

追加验证在真实点击后启动尚未取得锁的写请求：执行前检查阶段仍保留页面并显示提示，随后进入持锁阶段，忽略缓存重载与关闭均被取消；请求完成后重载和关闭恢复。无交互直接脚本启动场景观察到 Chromium 忽略卸载取消，因此按计划记录其限制，不作为正常界面路径已通过的证据。
