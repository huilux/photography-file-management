# 任务及测试

- [x] 单文件预览的错误/降级结果原位重试，保留旋转并禁用重复请求，丢弃旧文件响应：[metadata-retry.test.tsx](../../../tests/metadata-retry.test.tsx)，覆盖规格 1–2。
- [x] 浏览检查器重试不刷新目录、不清除选择，失败结果不污染成功缓存：同一测试文件，覆盖规格 2–3。
- [x] 目录筛选仅重试失败项、更新统计和匹配，修正拍摄时间，清空查询后丢弃旧结果：同一测试文件及现有 [browser-metadata-filter.test.tsx](../../../tests/browser-metadata-filter.test.tsx)，覆盖规格 4–5。
- [x] 双侧对比只重读当前侧，保留 100% 视图：[reconcile-workspace.test.tsx](../../../tests/reconcile-workspace.test.tsx)，覆盖规格 2。
- [x] 同步现行规格、GUI 与功能索引，运行类型检查及全量测试。

素材只读边界沿用现有元数据 IPC；测试以可控读取结果复现工具失败和恢复，不向素材写入参数。

实际 Electron 验证使用独立临时配置：先以不可读样本触发错误，再由测试准备步骤恢复为带 EXIF 相机信息的 JPEG；预览及浏览检查器原位重试成功，保留 90° 旋转和文件选择。重试前后文件 SHA-256、inode、大小及修改时间一致。
