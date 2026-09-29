# 任务与测试对应

- [x] 增加当前目录元数据输入与一次性结果更新。验收：`tests/browser-metadata-filter.test.tsx` 中“元数据筛选只显示”测试。
- [x] 文件名与元数据搜索都能一键清除并保持输入焦点。验收：`tests/browser-metadata-filter.test.tsx` 中“文件名搜索可一键清除”和“元数据筛选只显示”测试。
- [x] 限制并发与取消旧查询提交。验收：`tests/browser-metadata-filter.test.tsx` 中“元数据筛选限制并发”测试。
- [x] 显示当前目录元数据读取进度，并在清空查询后移除。验收：`tests/browser-metadata-filter.test.tsx` 中“元数据筛选显示当前目录的读取进度”测试。
- [x] 个别元数据失败时继续筛选并提示不完整。验收：`tests/browser-metadata-filter.test.tsx` 中“单个元数据读取失败”测试。
- [x] 保持大目录虚拟网格与原有拍摄时间排序。验收：`tests/browser-performance.test.tsx`。
- [x] 运行类型检查和完整测试。验收：`npm run typecheck`、`npm test`。
